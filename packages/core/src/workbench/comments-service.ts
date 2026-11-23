import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { DraftService } from "../draft/service.js";
import { GovernanceError } from "../errors.js";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import { HomeStore } from "../registry/home-store.js";

export const ElementBoundsSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const ElementAnchorSchema = z.object({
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

export type ElementAnchor = z.infer<typeof ElementAnchorSchema>;

export const CommentAttachmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  path: z.string().min(1),
  mimeType: z.string().optional(),
});

export type CommentAttachment = z.infer<typeof CommentAttachmentSchema>;

export const DesignCommentStatusSchema = z.enum(["open", "resolved"]);

export const DesignCommentSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  route: z.string().min(1),
  anchor: ElementAnchorSchema,
  body: z.string().min(1),
  attachments: z.array(CommentAttachmentSchema).default([]),
  status: DesignCommentStatusSchema,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type DesignComment = z.infer<typeof DesignCommentSchema>;

export const CommentsLedgerSchema = z.object({
  schemaVersion: z.literal("1"),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  comments: z.array(DesignCommentSchema),
});

export type CommentsLedger = z.infer<typeof CommentsLedgerSchema>;

export interface CreateCommentInput {
  route: string;
  anchor: ElementAnchor;
  body: string;
  attachments?: Array<{
    label: string;
    path?: string;
    dataUrl?: string;
    mimeType?: string;
  }>;
}

export interface UpdateCommentInput {
  body?: string;
  status?: DesignComment["status"];
}

export interface CommentServiceOptions {
  homeDir?: string;
  draftService?: DraftService;
}

function emptyLedger(projectId: string, draftId: string): CommentsLedger {
  return {
    schemaVersion: "1",
    projectId,
    draftId,
    comments: [],
  };
}

/**
 * Core service persisting element-anchored design review comments and reference
 * image attachments strictly scoped per (Project, Draft) outside Git worktrees.
 */
export class CommentService {
  readonly homeStore: HomeStore;
  readonly draftService: DraftService;

  constructor(options: CommentServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.draftService = options.draftService ?? new DraftService({ homeDir: options.homeDir });
  }

  private async readLedger(projectId: string, draftId: string): Promise<CommentsLedger> {
    await this.draftService.requireActiveDraft(projectId, draftId);
    const filePath = this.homeStore.getCommentsStatePath(projectId, draftId);
    if (!existsSync(filePath)) {
      return emptyLedger(projectId, draftId);
    }
    const raw = await readJsonFile(filePath);
    return CommentsLedgerSchema.parse(raw);
  }

  private async writeLedger(ledger: CommentsLedger): Promise<void> {
    const filePath = this.homeStore.getCommentsStatePath(ledger.projectId, ledger.draftId);
    await writeJsonAtomic(filePath, ledger);
  }

  private async persistAttachment(
    projectId: string,
    draftId: string,
    input: { label: string; path?: string; dataUrl?: string; mimeType?: string },
  ): Promise<CommentAttachment> {
    const id = `att-${randomUUID().slice(0, 8)}`;
    if (input.dataUrl) {
      const match = /^data:([^;]+);base64,(.+)$/.exec(input.dataUrl);
      if (!match?.[1] || !match[2]) {
        throw new GovernanceError(
          "INVALID_COMMENT_ATTACHMENT",
          "Attachment dataUrl must be base64.",
        );
      }
      const mimeType = input.mimeType ?? match[1];
      const ext = mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
      const assetsDir = path.join(this.homeStore.homeDir, "state", "comments", projectId, "assets");
      await mkdir(assetsDir, { recursive: true });
      const filePath = path.join(assetsDir, `${draftId}-${id}.${ext}`);
      await writeFile(filePath, Buffer.from(match[2], "base64"));
      return {
        id,
        label: input.label,
        path: filePath,
        mimeType,
      };
    }

    if (!input.path) {
      throw new GovernanceError(
        "INVALID_COMMENT_ATTACHMENT",
        "Attachment requires either path or base64 dataUrl.",
      );
    }

    return {
      id,
      label: input.label,
      path: input.path,
      mimeType: input.mimeType,
    };
  }

  async list(projectId: string, draftId: string): Promise<DesignComment[]> {
    const ledger = await this.readLedger(projectId, draftId);
    return ledger.comments;
  }

  async create(
    projectId: string,
    draftId: string,
    input: CreateCommentInput,
  ): Promise<DesignComment> {
    const ledger = await this.readLedger(projectId, draftId);
    const body = input.body.trim();
    if (!body) {
      throw new GovernanceError("INVALID_COMMENT_BODY", "Comment body must not be empty.");
    }

    const anchor = ElementAnchorSchema.parse(input.anchor);
    const attachments: CommentAttachment[] = [];
    for (const item of input.attachments ?? []) {
      attachments.push(await this.persistAttachment(projectId, draftId, item));
    }

    const now = new Date().toISOString();
    const comment: DesignComment = {
      id: `cmt-${randomUUID().slice(0, 8)}`,
      projectId,
      draftId,
      route: input.route || "/",
      anchor,
      body,
      attachments,
      status: "open",
      createdAt: now,
      updatedAt: now,
    };

    await this.writeLedger({
      ...ledger,
      comments: [...ledger.comments, comment],
    });
    return comment;
  }

  async update(
    projectId: string,
    draftId: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<DesignComment> {
    const ledger = await this.readLedger(projectId, draftId);
    const idx = ledger.comments.findIndex((c) => c.id === commentId);
    if (idx === -1) {
      throw new GovernanceError(
        "COMMENT_NOT_FOUND",
        `Comment "${commentId}" was not found on Draft "${draftId}".`,
      );
    }

    const current = ledger.comments[idx];
    if (!current) {
      throw new GovernanceError("COMMENT_NOT_FOUND", `Comment "${commentId}" was not found.`);
    }

    const nextBody = input.body !== undefined ? input.body.trim() : current.body;
    if (!nextBody) {
      throw new GovernanceError("INVALID_COMMENT_BODY", "Comment body must not be empty.");
    }

    const updated: DesignComment = {
      ...current,
      body: nextBody,
      status: input.status ?? current.status,
      updatedAt: new Date().toISOString(),
    };
    const nextComments = [...ledger.comments];
    nextComments[idx] = updated;
    await this.writeLedger({ ...ledger, comments: nextComments });
    return updated;
  }

  async resolve(projectId: string, draftId: string, commentId: string): Promise<DesignComment> {
    return this.update(projectId, draftId, commentId, { status: "resolved" });
  }

  async reopen(projectId: string, draftId: string, commentId: string): Promise<DesignComment> {
    return this.update(projectId, draftId, commentId, { status: "open" });
  }

  async remove(
    projectId: string,
    draftId: string,
    commentId: string,
  ): Promise<{ removed: boolean }> {
    const ledger = await this.readLedger(projectId, draftId);
    const filtered = ledger.comments.filter((c) => c.id !== commentId);
    if (filtered.length === ledger.comments.length) {
      return { removed: false };
    }
    await this.writeLedger({ ...ledger, comments: filtered });
    return { removed: true };
  }
}
