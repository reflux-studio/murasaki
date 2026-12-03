import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";
import { DraftService } from "../draft/service.js";
import { GovernanceError } from "../errors.js";
import { readJsonFile } from "../infra/atomic-file.js";
import { persistAttachmentImage } from "../infra/image-utils.js";
import { PalladioStateDb, type PersistedCommentThreadRow } from "../infra/state-db.js";
import { HomeStore } from "../registry/home-store.js";

export const ElementBoundsSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const ElementAnchorSchema = z.object({
  kind: z.literal("element").default("element"),
  frameId: z.string().optional(),
  selector: z.string().min(1),
  componentName: z.string().optional(),
  productComponentId: z.string().optional(),
  sourceFile: z.string().optional(),
  sourceLine: z.number().int().positive().optional(),
  sourceColumn: z.number().int().positive().optional(),
  tagName: z.string().optional(),
  textSnippet: z.string().optional(),
  bounds: ElementBoundsSchema.optional(),
});

export const PointAnchorSchema = z.union([
  z.object({
    kind: z.literal("point"),
    frameId: z.string().min(1),
    xPercent: z.number().min(0).max(100),
    yPercent: z.number().min(0).max(100),
  }),
  z.object({
    kind: z.literal("point"),
    pageId: z.string().optional(),
    canvasX: z.number(),
    canvasY: z.number(),
  }),
]);

export const RegionAnchorSchema = z.union([
  z.object({
    kind: z.literal("region"),
    frameId: z.string().min(1),
    xPercent: z.number().min(0).max(100),
    yPercent: z.number().min(0).max(100),
    widthPercent: z.number().min(0).max(100),
    heightPercent: z.number().min(0).max(100),
  }),
  z.object({
    kind: z.literal("region"),
    pageId: z.string().optional(),
    canvasX: z.number(),
    canvasY: z.number(),
    canvasW: z.number().positive(),
    canvasH: z.number().positive(),
  }),
]);

export const GeneralAnchorSchema = z.object({
  kind: z.literal("general"),
});

export const CommentAnchorSchema = z.union([
  ElementAnchorSchema,
  PointAnchorSchema,
  RegionAnchorSchema,
  GeneralAnchorSchema,
]);

export type ElementAnchor = z.infer<typeof ElementAnchorSchema>;
export type PointAnchor = z.infer<typeof PointAnchorSchema>;
export type RegionAnchor = z.infer<typeof RegionAnchorSchema>;
export type GeneralAnchor = z.infer<typeof GeneralAnchorSchema>;
export type CommentAnchor = z.infer<typeof CommentAnchorSchema>;
export type CommentAnchorKind = CommentAnchor["kind"];

export const CommentAttachmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  path: z.string().min(1),
  mimeType: z.string().optional(),
});

export type CommentAttachment = z.infer<typeof CommentAttachmentSchema>;

export const DesignCommentStatusSchema = z.enum([
  "open",
  "in_progress",
  "waiting_review",
  "closed",
]);

export type DesignCommentStatus = z.infer<typeof DesignCommentStatusSchema>;

export const CommentMessageSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  authorRole: z.enum(["human", "agent"]),
  authorName: z.string().optional(),
  body: z.string().min(1),
  attachments: z.array(CommentAttachmentSchema).default([]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type CommentMessage = z.infer<typeof CommentMessageSchema>;

export const DesignCommentSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  route: z.string().min(1),
  anchorKind: z.enum(["element", "point", "region", "general"]),
  anchor: CommentAnchorSchema,
  body: z.string().min(1),
  attachments: z.array(CommentAttachmentSchema).default([]),
  messages: z.array(CommentMessageSchema).default([]),
  status: DesignCommentStatusSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type DesignComment = z.infer<typeof DesignCommentSchema>;

export const CommentsLedgerSchema = z.object({
  schemaVersion: z.literal("1"),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  comments: z.array(z.unknown()),
});

export type CommentsLedger = z.infer<typeof CommentsLedgerSchema>;

export interface CommentAttachmentInput {
  label: string;
  path?: string;
  dataUrl?: string;
  mimeType?: string;
}

export interface CreateCommentInput {
  route?: string;
  anchor: CommentAnchor | Omit<ElementAnchor, "kind">;
  body: string;
  authorName?: string;
  attachments?: CommentAttachmentInput[];
}

export interface ReplyCommentInput {
  authorRole: "human" | "agent";
  authorName?: string;
  body: string;
  attachments?: CommentAttachmentInput[];
  nextStatus?: DesignCommentStatus;
}

export interface UpdateCommentInput {
  body?: string;
  status?: DesignCommentStatus | "resolved";
}

export interface CommentServiceOptions {
  homeDir?: string;
  draftService?: DraftService;
  stateDb?: PalladioStateDb;
}

function makeDraftKey(projectId: string, draftId: string): string {
  return `${projectId}::${draftId}`;
}

function normalizeAnchorInput(raw: unknown): CommentAnchor {
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    if (!rec.kind) {
      if (typeof rec.selector === "string" && rec.selector.trim()) {
        return ElementAnchorSchema.parse({ ...rec, kind: "element" });
      }
      return GeneralAnchorSchema.parse({ kind: "general" });
    }
  }
  return CommentAnchorSchema.parse(raw);
}

function normalizeStatusInput(status: string | undefined): DesignCommentStatus {
  if (status === "resolved" || status === "closed") return "closed";
  if (status === "in_progress") return "in_progress";
  if (status === "waiting_review") return "waiting_review";
  return "open";
}

/**
 * Core service persisting 4-anchor design review comment threads, multi-turn human/agent
 * messages, and standard status lifecycle in WAL-backed SQLite (`palladio.db`).
 */
export class CommentService {
  readonly homeStore: HomeStore;
  readonly draftService: DraftService;
  readonly stateDb: PalladioStateDb;
  private readonly ownsStateDb: boolean;
  private readonly migratedDrafts = new Set<string>();

  constructor(options: CommentServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.draftService = options.draftService ?? new DraftService({ homeDir: options.homeDir });
    if (options.stateDb) {
      this.stateDb = options.stateDb;
      this.ownsStateDb = false;
    } else {
      this.stateDb = new PalladioStateDb(this.homeStore.homeDir);
      this.ownsStateDb = true;
    }
  }

  close(): void {
    if (this.ownsStateDb) {
      this.stateDb.close();
    }
  }

  private async ensureLegacyMigrated(projectId: string, draftId: string): Promise<void> {
    const draftKey = makeDraftKey(projectId, draftId);
    if (this.migratedDrafts.has(draftKey)) {
      return;
    }
    this.migratedDrafts.add(draftKey);

    const existing = this.stateDb.listCommentThreads(draftKey);
    if (existing.length > 0) {
      return;
    }

    const legacyPath = this.homeStore.getCommentsStatePath(projectId, draftId);
    if (!existsSync(legacyPath)) {
      return;
    }

    try {
      const raw = await readJsonFile<Record<string, unknown>>(legacyPath);
      const rawComments = Array.isArray(raw?.comments) ? raw.comments : [];
      for (const item of rawComments) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id : `cmt-${randomUUID().slice(0, 8)}`;
        const body = typeof rec.body === "string" ? rec.body.trim() : "";
        if (!body) continue;
        const anchor = normalizeAnchorInput(rec.anchor);
        const status = normalizeStatusInput(typeof rec.status === "string" ? rec.status : "open");
        const createdAt =
          typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString();
        const updatedAt = typeof rec.updatedAt === "string" ? rec.updatedAt : createdAt;
        const route = typeof rec.route === "string" && rec.route ? rec.route : "/";
        const attachments = Array.isArray(rec.attachments)
          ? rec.attachments
              .map((a) => CommentAttachmentSchema.safeParse(a))
              .filter((r) => r.success)
              .map((r) => r.data)
          : [];

        this.stateDb.insertCommentThread({
          id,
          draftKey,
          projectId,
          draftId,
          route,
          anchorKind: anchor.kind,
          anchorJson: JSON.stringify(anchor),
          status,
          createdAt,
          updatedAt,
        });
        this.stateDb.insertCommentMessage({
          id: `cmsg-${randomUUID().slice(0, 8)}`,
          threadId: id,
          authorRole: "human",
          body,
          attachmentsJson: JSON.stringify(attachments),
          createdAt,
          updatedAt,
        });
      }
    } catch {
      // Ignore corrupt legacy JSON
    }
  }

  private hydrateThread(row: PersistedCommentThreadRow): DesignComment {
    const msgRows = this.stateDb.listCommentMessages(row.id);
    const messages: CommentMessage[] = msgRows.map((m) => {
      let attachments: CommentAttachment[] = [];
      if (m.attachmentsJson) {
        try {
          const parsed = JSON.parse(m.attachmentsJson) as unknown[];
          if (Array.isArray(parsed)) {
            attachments = parsed
              .map((a) => CommentAttachmentSchema.safeParse(a))
              .filter((r) => r.success)
              .map((r) => r.data);
          }
        } catch {
          // ignore
        }
      }
      return {
        id: m.id,
        threadId: m.threadId,
        authorRole: m.authorRole,
        authorName: m.authorName,
        body: m.body,
        attachments,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      };
    });

    let anchor: CommentAnchor;
    try {
      anchor = normalizeAnchorInput(JSON.parse(row.anchorJson));
    } catch {
      anchor = { kind: "general" };
    }
    const rootMsg = messages[0];

    return {
      id: row.id,
      projectId: row.projectId,
      draftId: row.draftId,
      route: row.route,
      anchorKind: anchor.kind,
      anchor,
      body: rootMsg?.body ?? "",
      attachments: rootMsg?.attachments ?? [],
      messages,
      status: normalizeStatusInput(row.status),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async persistAttachments(
    projectId: string,
    draftId: string,
    items: CommentAttachmentInput[] | undefined,
  ): Promise<CommentAttachment[]> {
    const out: CommentAttachment[] = [];
    for (const item of items ?? []) {
      const saved = await persistAttachmentImage({
        homeDir: this.homeStore.homeDir,
        projectId,
        draftId,
        label: item.label,
        dataUrl: item.dataUrl,
        sourcePath: item.path,
        mimeType: item.mimeType,
      });
      out.push({
        id: saved.id,
        label: saved.label,
        path: saved.path,
        mimeType: saved.mimeType,
      });
    }
    return out;
  }

  async list(
    projectId: string,
    draftId: string,
    options: { includeClosed?: boolean; status?: DesignCommentStatus } = {},
  ): Promise<DesignComment[]> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    await this.ensureLegacyMigrated(projectId, draftId);
    const rows = this.stateDb.listCommentThreads(makeDraftKey(projectId, draftId));
    let threads = rows.map((row) => this.hydrateThread(row));
    if (options.status) {
      threads = threads.filter((t) => t.status === options.status);
    } else if (options.includeClosed === false) {
      threads = threads.filter((t) => t.status !== "closed");
    }
    return threads;
  }

  async create(
    projectId: string,
    draftId: string,
    input: CreateCommentInput,
  ): Promise<DesignComment> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    await this.ensureLegacyMigrated(projectId, draftId);
    const body = input.body.trim();
    if (!body) {
      throw new GovernanceError("INVALID_COMMENT_BODY", "Comment body must not be empty.");
    }

    const anchor = normalizeAnchorInput(input.anchor);
    const attachments = await this.persistAttachments(projectId, draftId, input.attachments);
    const now = new Date().toISOString();
    const id = `cmt-${randomUUID().slice(0, 8)}`;
    const draftKey = makeDraftKey(projectId, draftId);

    this.stateDb.insertCommentThread({
      id,
      draftKey,
      projectId,
      draftId,
      route: input.route || "/",
      anchorKind: anchor.kind,
      anchorJson: JSON.stringify(anchor),
      status: "open",
      createdAt: now,
      updatedAt: now,
    });
    this.stateDb.insertCommentMessage({
      id: `cmsg-${randomUUID().slice(0, 8)}`,
      threadId: id,
      authorRole: "human",
      authorName: input.authorName,
      body,
      attachmentsJson: JSON.stringify(attachments),
      createdAt: now,
      updatedAt: now,
    });

    const row = this.stateDb.getCommentThread(id);
    if (!row) {
      throw new GovernanceError("COMMENT_NOT_FOUND", `Failed to persist comment "${id}".`);
    }
    return this.hydrateThread(row);
  }

  async reply(
    projectId: string,
    draftId: string,
    commentId: string,
    input: ReplyCommentInput,
  ): Promise<DesignComment> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    await this.ensureLegacyMigrated(projectId, draftId);
    const row = this.stateDb.getCommentThread(commentId);
    if (!row || row.draftKey !== makeDraftKey(projectId, draftId)) {
      throw new GovernanceError(
        "COMMENT_NOT_FOUND",
        `Comment "${commentId}" was not found on Draft "${draftId}".`,
      );
    }

    const body = input.body.trim();
    if (!body) {
      throw new GovernanceError("INVALID_COMMENT_BODY", "Reply body must not be empty.");
    }

    const attachments = await this.persistAttachments(projectId, draftId, input.attachments);
    const now = new Date().toISOString();

    this.stateDb.insertCommentMessage({
      id: `cmsg-${randomUUID().slice(0, 8)}`,
      threadId: commentId,
      authorRole: input.authorRole,
      authorName: input.authorName,
      body,
      attachmentsJson: JSON.stringify(attachments),
      createdAt: now,
      updatedAt: now,
    });

    const nextStatus =
      input.nextStatus ??
      (input.authorRole === "agent"
        ? "waiting_review"
        : row.status === "closed"
          ? "open"
          : normalizeStatusInput(row.status));
    this.stateDb.updateCommentThreadStatus(commentId, nextStatus, now);

    const updated = this.stateDb.getCommentThread(commentId);
    if (!updated) {
      throw new GovernanceError("COMMENT_NOT_FOUND", `Comment "${commentId}" not found.`);
    }
    return this.hydrateThread(updated);
  }

  async updateStatus(
    projectId: string,
    draftId: string,
    commentId: string,
    status: DesignCommentStatus,
  ): Promise<DesignComment> {
    return this.update(projectId, draftId, commentId, { status });
  }

  async update(
    projectId: string,
    draftId: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<DesignComment> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    await this.ensureLegacyMigrated(projectId, draftId);
    const row = this.stateDb.getCommentThread(commentId);
    if (!row || row.draftKey !== makeDraftKey(projectId, draftId)) {
      throw new GovernanceError(
        "COMMENT_NOT_FOUND",
        `Comment "${commentId}" was not found on Draft "${draftId}".`,
      );
    }

    const now = new Date().toISOString();
    if (input.body !== undefined) {
      const nextBody = input.body.trim();
      if (!nextBody) {
        throw new GovernanceError("INVALID_COMMENT_BODY", "Comment body must not be empty.");
      }
      const messages = this.stateDb.listCommentMessages(commentId);
      const firstHuman = messages.find((m) => m.authorRole === "human");
      if (firstHuman) {
        this.stateDb.updateCommentMessageBody(firstHuman.id, nextBody, now);
      }
    }

    const nextStatus =
      input.status !== undefined
        ? normalizeStatusInput(input.status)
        : normalizeStatusInput(row.status);
    this.stateDb.updateCommentThreadStatus(commentId, nextStatus, now);

    const updated = this.stateDb.getCommentThread(commentId);
    if (!updated) {
      throw new GovernanceError("COMMENT_NOT_FOUND", `Comment "${commentId}" was not found.`);
    }
    return this.hydrateThread(updated);
  }

  async resolve(projectId: string, draftId: string, commentId: string): Promise<DesignComment> {
    return this.update(projectId, draftId, commentId, { status: "closed" });
  }

  async reopen(projectId: string, draftId: string, commentId: string): Promise<DesignComment> {
    return this.update(projectId, draftId, commentId, { status: "open" });
  }

  async remove(
    projectId: string,
    draftId: string,
    commentId: string,
  ): Promise<{ removed: boolean }> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    await this.ensureLegacyMigrated(projectId, draftId);
    const row = this.stateDb.getCommentThread(commentId);
    if (!row || row.draftKey !== makeDraftKey(projectId, draftId)) {
      return { removed: false };
    }
    const removed = this.stateDb.deleteCommentThread(commentId);
    return { removed };
  }
}
