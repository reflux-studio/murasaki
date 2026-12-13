import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AuditService,
  CommentService,
  DesignCommentStatusSchema,
  DesignSystemService,
  type DraftAssetKind,
  DraftAssetKindSchema,
  DraftService,
  GovernanceProposalKindSchema,
  GovernanceProposalScopeSchema,
  GovernanceService,
  LivePreviewDiagnostics,
  MurasakiError,
  PreviewRuntimeManager,
  ProjectService,
  resolveMurasakiHome,
} from "@murasaki/core";
import { z } from "zod";

export interface McpCommentsChangedEvent {
  projectId: string;
  draftId: string;
  commentId?: string;
}

export interface McpInlineApprovalRequest {
  kind: "open_draft" | "finalize_draft" | "discard_draft";
  assetKind: DraftAssetKind;
  assetId: string;
  draftId?: string;
  title: string;
  summary: string;
  highImpact: boolean;
  sessionKey?: string;
  signal?: AbortSignal;
}

export interface McpDraftLifecycleEvent {
  action: "opened" | "finalized" | "discarded";
  assetKind: DraftAssetKind;
  assetId: string;
  draftId: string;
  title?: string;
  versionTag?: string;
}

export interface McpAskUserQuestionOption {
  label: string;
  description?: string;
  frameId?: string;
}

export interface McpAskUserQuestionItem {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: McpAskUserQuestionOption[];
}

export interface McpAskUserQuestionInput {
  assetKind: DraftAssetKind;
  assetId: string;
  draftId?: string;
  title?: string;
  questions: McpAskUserQuestionItem[];
  sessionKey?: string;
  signal?: AbortSignal;
}

export interface McpAskUserQuestionAnswer {
  questionId: string;
  selectedLabels: string[];
  customText?: string;
}

export interface McpAskUserQuestionResult {
  answered: boolean;
  answers: McpAskUserQuestionAnswer[];
  reason?: string;
}

export interface CreateMurasakiMcpServerOptions {
  homeDir?: string;
  draftService?: DraftService;
  previewManager?: PreviewRuntimeManager;
  commentService?: CommentService;
  diagnostics?: LivePreviewDiagnostics;
  onCommentsChanged?: (event: McpCommentsChangedEvent) => void;
  requestInlineApproval?: (
    input: McpInlineApprovalRequest,
  ) => Promise<{ approved: boolean; reason?: string }>;
  requestUserQuestions?: (input: McpAskUserQuestionInput) => Promise<McpAskUserQuestionResult>;
  onDraftLifecycleChanged?: (event: McpDraftLifecycleEvent) => void;
  /** Shared server-side ledger of draft keys whose approved finalize returned a merge conflict. */
  approvedConflictContinuations?: Map<string, number>;
}

const CONFLICT_GRANT_TTL_MS = 15 * 60 * 1000;

function hasValidConflictGrant(grants: Map<string, number>, key: string): boolean {
  const ts = grants.get(key);
  if (ts === undefined) return false;
  if (Date.now() - ts > CONFLICT_GRANT_TTL_MS) {
    grants.delete(key);
    return false;
  }
  return true;
}

function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(error: unknown) {
  const payload =
    error instanceof MurasakiError
      ? {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          },
        }
      : {
          ok: false,
          error: {
            code: "UNEXPECTED_ERROR",
            message: error instanceof Error ? error.message : String(error),
          },
        };

  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

/**
 * Build an MCP server backed by Murasaki Core, exposing read-only asset inspection,
 * live preview diagnostics, design comment collaboration, baseline audit, and governance proposals.
 *
 * File reading/writing in the draft worktree is deliberately NOT exposed here — agents use
 * their native file tools directly inside the authorized draft worktree.
 */
export function createMurasakiMcpServer(options: CreateMurasakiMcpServerOptions = {}): McpServer {
  const conflictGrants = options.approvedConflictContinuations ?? new Map<string, number>();
  const homeDir = resolveMurasakiHome(options.homeDir);
  const dsService = new DesignSystemService({ homeDir });
  const projectService = new ProjectService({
    homeDir,
    designSystemService: dsService,
  });
  const draftService =
    options.draftService ??
    new DraftService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
  const auditService = new AuditService({
    homeDir,
    projectService,
    draftService,
  });
  const governanceService = new GovernanceService({
    homeDir,
    designSystemService: dsService,
    projectService,
    draftService,
  });
  const previewManager =
    options.previewManager ??
    new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
  const commentService = options.commentService ?? new CommentService({ homeDir });
  const ownsDiagnostics = !options.diagnostics;
  const diagnostics =
    options.diagnostics ??
    new LivePreviewDiagnostics({
      previewManager,
      homeDir,
    });

  const server = new McpServer({
    name: "murasaki-mcp",
    version: "0.1.0",
  });

  if (ownsDiagnostics) {
    server.server.onclose = () => {
      void diagnostics.dispose();
    };
  }

  // 1. Read-only governance & asset inspection (worktree source files use Agent native Read)
  server.registerTool(
    "murasaki_inspect",
    {
      description:
        "Read-only inspection of DesignSystem assets (Foundation, Tokens, Components, Patterns, Exemplars, DDR), Projects, Drafts, Exception Ledger, and Governance Proposals. For source files in your working tree, use your native Read/Glob tools directly.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        kind: z.enum([
          "design-systems",
          "design-system",
          "projects",
          "project",
          "drafts",
          "exceptions",
          "proposals",
        ]),
        designSystemId: z.string().optional(),
        version: z.string().optional(),
        projectId: z.string().optional(),
        draftId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        switch (args.kind) {
          case "design-systems":
            return okResult({ designSystems: await dsService.list() });
          case "design-system": {
            if (!args.designSystemId) {
              throw new MurasakiError("INVALID_INPUT", "designSystemId is required.");
            }
            if (args.draftId) {
              const target = await draftService.resolveAssetTargetDir(
                "design-system",
                args.designSystemId,
                args.draftId,
              );
              return okResult(
                await dsService.inspect(args.designSystemId, { dirOverride: target.dir }),
              );
            }
            return okResult(
              await dsService.inspect(args.designSystemId, { version: args.version }),
            );
          }
          case "projects":
            return okResult({ projects: await projectService.list() });
          case "project": {
            if (!args.projectId) {
              throw new MurasakiError("INVALID_INPUT", "projectId is required.");
            }
            const target = await draftService.resolveTargetDir(args.projectId, args.draftId);
            return okResult(await projectService.inspect(args.projectId, target.dir));
          }
          case "drafts": {
            if (args.designSystemId) {
              return okResult(await draftService.listDrafts("design-system", args.designSystemId));
            }
            if (!args.projectId) {
              throw new MurasakiError("INVALID_INPUT", "projectId or designSystemId is required.");
            }
            return okResult(await draftService.list(args.projectId));
          }
          case "exceptions": {
            if (!args.projectId) {
              throw new MurasakiError("INVALID_INPUT", "projectId is required.");
            }
            return okResult(
              await governanceService.listExceptions(args.projectId, { draftId: args.draftId }),
            );
          }
          case "proposals": {
            if (!args.projectId) {
              throw new MurasakiError("INVALID_INPUT", "projectId is required.");
            }
            return okResult({
              proposals: await governanceService.listProposals(args.projectId, {
                draftId: args.draftId,
              }),
            });
          }
        }
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 2. Live Preview Console & Runtime Error Diagnostics
  server.registerTool(
    "preview_console",
    {
      description:
        "Inspect live rendered preview runtime errors, console warnings/errors, uncaught page exceptions, and failed HTTP requests in Chromium for a project/draft route.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        route: z.string().optional(),
        waitMs: z.number().int().min(0).max(5000).optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.inspectConsole(args);
        return okResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 3. Live Preview Screenshot Capture (< 3.5MB persisted in attachments)
  server.registerTool(
    "preview_screenshot",
    {
      description:
        "Capture a real Chromium screenshot of a project/draft route (or a +24px padded crop around a specific CSS selector) and return its local PNG/JPEG path under state/attachments.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        route: z.string().optional(),
        selector: z.string().optional(),
        paddingPx: z.number().int().min(0).max(96).optional(),
        fullPage: z.boolean().optional(),
        viewport: z
          .object({
            width: z.number().int().min(320).max(2560),
            height: z.number().int().min(320).max(2560),
          })
          .optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.captureScreenshot(args);
        return okResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 4. Live Preview DOM + Computed Style Inspector
  server.registerTool(
    "preview_inspect",
    {
      description:
        "Inspect the live rendered bounding box, denoised computed CSS styles, accessibility role/name, source hint, and sanitized DOM snippet (<= 2000 chars) of an element matching a CSS selector.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        route: z.string().optional(),
        selector: z.string().min(1),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.inspectElement(args);
        return okResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 5. Live Preview Real UI Interaction
  server.registerTool(
    "preview_interact",
    {
      description:
        "Interact with the live rendered preview page in Chromium (click, fill, select, hover, wait) and capture resulting URL, title, and any runtime console/page errors.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        route: z.string().optional(),
        action: z.enum(["click", "fill", "select", "hover", "wait"]),
        selector: z.string().optional(),
        value: z.string().optional(),
        waitMs: z.number().int().min(0).max(5000).optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.interact(args);
        return okResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 6. List Design Comments
  server.registerTool(
    "comment_list",
    {
      description:
        "List persisted design comment threads (element/point/region/general anchors, status, and multi-turn messages) for a project draft.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        includeClosed: z.boolean().optional(),
        status: DesignCommentStatusSchema.optional(),
      },
    },
    async (args) => {
      try {
        const draftId = args.draftId ?? "main";
        const comments = await commentService.list(args.projectId, draftId, {
          includeClosed: args.includeClosed,
          status: args.status,
        });
        return okResult({ projectId: args.projectId, draftId, comments });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 7. Reply to Design Comment Thread (agent role enforced; sets waiting_review by default)
  server.registerTool(
    "comment_reply",
    {
      description:
        "Append an agent reply message to a design comment thread (never modifies human messages) and transition its status to waiting_review by default.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        commentId: z.string().min(1),
        body: z.string().min(1),
        authorName: z.string().optional(),
        nextStatus: z.enum(["open", "in_progress", "waiting_review"]).optional(),
        attachments: z
          .array(
            z.object({
              label: z.string().min(1),
              path: z.string().optional(),
              dataUrl: z.string().optional(),
              mimeType: z.string().optional(),
            }),
          )
          .optional(),
      },
    },
    async (args) => {
      try {
        const draftId = args.draftId ?? "main";
        const comment = await commentService.reply(args.projectId, draftId, args.commentId, {
          authorRole: "agent",
          authorName: args.authorName,
          body: args.body,
          nextStatus: args.nextStatus ?? "waiting_review",
          attachments: args.attachments,
        });
        options.onCommentsChanged?.({
          projectId: args.projectId,
          draftId,
          commentId: comment.id,
        });
        return okResult({ ok: true, comment });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 8. Close Design Comment Thread (strictly only on explicit user instruction)
  server.registerTool(
    "comment_close",
    {
      description:
        "Close a comment thread ONLY when the user explicitly requests closing/archiving it (for example, 'close the previous round comments'). NEVER auto-close after fixing; use comment_reply with nextStatus='waiting_review' instead so the user can review first.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        commentId: z.string().min(1),
      },
    },
    async (args) => {
      try {
        const draftId = args.draftId ?? "main";
        const comment = await commentService.updateStatus(
          args.projectId,
          draftId,
          args.commentId,
          "closed",
        );
        options.onCommentsChanged?.({
          projectId: args.projectId,
          draftId,
          commentId: comment.id,
        });
        return okResult({ ok: true, comment });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 9. Run Baseline Audit primitive
  server.registerTool(
    "murasaki_run_audit",
    {
      description:
        "Run deterministic audit (syntax/typecheck, token drift, unregistered components) on a Project or Draft.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const report = await auditService.runAudit(args.projectId, {
          draftId: args.draftId,
        });
        return okResult({ ok: true, report });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 10. Propose Governance Change primitive (always Proposed, never auto-promotes)
  server.registerTool(
    "murasaki_propose_governance",
    {
      description:
        "Submit a Proposed governance change (new DDR, Product Component, Pattern, or Exemplar) for human review. Never promotes or publishes directly.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
        id: z.string().optional(),
        kind: GovernanceProposalKindSchema,
        scope: GovernanceProposalScopeSchema,
        title: z.string().min(1),
        supersedesId: z.string().optional(),
        payload: z.record(z.string(), z.unknown()),
      },
    },
    async (args) => {
      try {
        const proposal = await governanceService.propose(args.projectId, {
          draftId: args.draftId,
          id: args.id,
          kind: args.kind,
          scope: args.scope,
          title: args.title,
          supersedesId: args.supersedesId,
          payload: args.payload,
        });
        return okResult({ ok: true, proposal });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 11. Pure deterministic Draft lifecycle primitives (with inline approval gate)
  server.registerTool(
    "murasaki_open_draft",
    {
      description:
        "Open an isolated Draft workspace for a Project or DesignSystem. Pass a short, concise branch title (4-14 Chinese characters or 2-5 English words) strictly matching the user's conversation language (e.g. '迁移 shadcn 组件库' or 'Order drawer states'). Never use a full sentence as the title; put longer details in `description`. Returns the relative path under drafts/<id>/ where all edits must be written.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: DraftAssetKindSchema,
        assetId: z.string().min(1),
        title: z
          .string()
          .min(1)
          .describe(
            "Short, concise branch title (4-14 Chinese chars or 2-5 English words) matching the user's conversation language — never a full sentence.",
          ),
        description: z.string().optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const draft = await draftService.openDraft({
          kind: args.assetKind,
          assetId: args.assetId,
          title: args.title,
          description: args.description,
        });
        options.onDraftLifecycleChanged?.({
          action: "opened",
          assetKind: args.assetKind,
          assetId: args.assetId,
          draftId: draft.id,
          title: draft.title,
        });
        const relativePath = `drafts/${draft.id}`;
        return okResult({
          ok: true,
          draft,
          relativePath,
          note: `Draft worktree is ready at ${relativePath}/. All file modifications must target paths under ${relativePath}/.`,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "murasaki_finalize_draft",
    {
      description:
        "Finalize an active Draft into the official version (1 Draft = 1 Commit = 1 Tag) and destroy its temporary worktree. Pure deterministic primitive requiring inline approval; if conflicts exist, official version stays clean and conflictedFiles are returned so you can resolve them in place and call again with continueAfterConflict: true. Never pass continueAfterConflict: true unless a prior approved finalize returned status: 'conflict'. If approval is cancelled or times out, stop and inform the user instead of retrying.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: DraftAssetKindSchema,
        assetId: z.string().min(1),
        draftId: z.string().min(1),
        summary: z.string().min(1),
        bump: z.enum(["patch", "minor", "major"]).optional(),
        continueAfterConflict: z.boolean().optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        const grantKey = `${args.assetKind}:${args.assetId}:${args.draftId}`;
        const skipApproval = Boolean(
          args.continueAfterConflict && hasValidConflictGrant(conflictGrants, grantKey),
        );
        if (options.requestInlineApproval && !skipApproval) {
          const approval = await options.requestInlineApproval({
            kind: "finalize_draft",
            assetKind: args.assetKind,
            assetId: args.assetId,
            draftId: args.draftId,
            title: "确认定稿并更新正式版",
            summary: args.summary,
            highImpact: true,
            sessionKey: args.sessionKey,
            signal: extra?.signal,
          });
          if (!approval.approved) {
            return okResult({
              ok: false,
              cancelled: true,
              reason: approval.reason ?? "User cancelled finalizing Draft.",
            });
          }
        }

        const result = await draftService.finalizeDraft({
          kind: args.assetKind,
          assetId: args.assetId,
          draftId: args.draftId,
          summary: args.summary,
          bump: args.bump,
          continueAfterConflict: args.continueAfterConflict,
        });

        if (result.status === "conflict") {
          conflictGrants.set(grantKey, Date.now());
          return okResult({
            ok: false,
            ...result,
            note: "Merge conflicts detected while syncing the official version into this Draft worktree. Resolve the listed files cleanly and call murasaki_finalize_draft again with continueAfterConflict: true.",
          });
        }

        conflictGrants.delete(grantKey);
        options.onDraftLifecycleChanged?.({
          action: "finalized",
          assetKind: args.assetKind,
          assetId: args.assetId,
          draftId: result.draftId,
          versionTag: result.versionTag,
        });
        return okResult({ ok: true, ...result });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "murasaki_discard_draft",
    {
      description:
        "Discard an active Draft and remove its temporary worktree without touching the official version. Requires explicit inline approval.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: DraftAssetKindSchema,
        assetId: z.string().min(1),
        draftId: z.string().min(1),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        const grantKey = `${args.assetKind}:${args.assetId}:${args.draftId}`;
        if (options.requestInlineApproval) {
          const approval = await options.requestInlineApproval({
            kind: "discard_draft",
            assetKind: args.assetKind,
            assetId: args.assetId,
            draftId: args.draftId,
            title: "确认放弃本次改稿",
            summary: "丢弃当前未定稿的修改并回到正式版，正式版不会受到影响。",
            highImpact: true,
            sessionKey: args.sessionKey,
            signal: extra?.signal,
          });
          if (!approval.approved) {
            return okResult({
              ok: false,
              cancelled: true,
              reason: approval.reason ?? "User cancelled discarding Draft.",
            });
          }
        }

        const draft = await draftService.discardDraft({
          kind: args.assetKind,
          assetId: args.assetId,
          draftId: args.draftId,
        });
        conflictGrants.delete(grantKey);
        options.onDraftLifecycleChanged?.({
          action: "discarded",
          assetKind: args.assetKind,
          assetId: args.assetId,
          draftId: draft.id,
          title: draft.title,
        });
        return okResult({ ok: true, draft });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 12. AskUserQuestion-style interactive clarification card inside Workbench chat
  server.registerTool(
    "murasaki_ask_user",
    {
      description:
        "Ask the user 1-4 concise multiple-choice questions via an interactive card inside Workbench chat (supports single/multi-select, free-text 'Other', and optional `frameId` per option so the user can jump straight to a rendered canvas artifact). Whenever visual direction, style, or layout choices are ambiguous, render 2-3 real comparison frames on the Canvas FIRST, then call `murasaki_ask_user` referencing their `frameId`s. If skipped or timed out, stop and wait for the user to reply in chat.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: DraftAssetKindSchema,
        assetId: z.string().min(1),
        draftId: z.string().optional(),
        title: z.string().optional(),
        questions: z
          .array(
            z.object({
              id: z.string().optional(),
              question: z.string().min(1),
              multiSelect: z.boolean().optional(),
              options: z
                .array(
                  z.object({
                    label: z.string().min(1),
                    description: z.string().optional(),
                    frameId: z.string().optional(),
                  }),
                )
                .min(2)
                .max(6),
            }),
          )
          .min(1)
          .max(4),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        if (!options.requestUserQuestions) {
          return okResult({
            ok: false,
            cancelled: true,
            reason:
              "Interactive question prompt is unavailable in standalone CLI mode; ask the user directly in your text response.",
          });
        }
        const normalizedQuestions: McpAskUserQuestionItem[] = args.questions.map((q, idx) => ({
          id: q.id?.trim() || `q${idx + 1}`,
          question: q.question.trim(),
          ...(q.multiSelect !== undefined ? { multiSelect: q.multiSelect } : {}),
          options: q.options.map((o) => ({
            label: o.label.trim(),
            ...(o.description?.trim() ? { description: o.description.trim() } : {}),
            ...(o.frameId?.trim() ? { frameId: o.frameId.trim() } : {}),
          })),
        }));

        const res = await options.requestUserQuestions({
          assetKind: args.assetKind,
          assetId: args.assetId,
          draftId: args.draftId,
          title: args.title?.trim() || undefined,
          questions: normalizedQuestions,
          sessionKey: args.sessionKey,
          signal: extra?.signal,
        });
        if (!res.answered) {
          return okResult({
            ok: false,
            cancelled: true,
            reason: res.reason ?? "User skipped the question card.",
          });
        }
        return okResult({
          ok: true,
          answered: true,
          answers: res.answers,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}

export async function runMcpStdioServer(
  options: CreateMurasakiMcpServerOptions = {},
): Promise<void> {
  const server = createMurasakiMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
