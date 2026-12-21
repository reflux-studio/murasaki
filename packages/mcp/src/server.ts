import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CommentService,
  DesignCommentStatusSchema,
  DesignSystemNotFoundError,
  LivePreviewDiagnostics,
  MurasakiError,
  PageCheckService,
  PreviewRuntimeManager,
  readRegistrySnapshot,
  resolveMurasakiHome,
  TimelineService,
  VersionNotFoundError,
  WorkspaceService,
} from "@murasaki/core";
import { z } from "zod";

const MilestoneTypeSchema = z.enum(["milestone", "page", "system", "polish", "refactor"]);

export interface McpCommentsChangedEvent {
  workspaceId: string;
  commentId?: string;
}

export interface McpInlineApprovalRequest {
  kind: "commit";
  workspaceId: string;
  dsId?: string;
  title: string;
  summary: string;
  highImpact: boolean;
  sessionKey?: string;
  signal?: AbortSignal;
}

export interface McpTimelineChangedEvent {
  action: "committed" | "restored";
  workspaceId: string;
  sha: string;
  title?: string;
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
  workspaceId: string;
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

export type McpPlanStepStatus = "pending" | "in_progress" | "done" | "failed" | "skipped";

export interface McpPlanStepInput {
  id?: string;
  title: string;
  detail?: string;
  status: McpPlanStepStatus;
  error?: string;
}

export interface McpUpdatePlanInput {
  workspaceId: string;
  title?: string;
  steps?: McpPlanStepInput[];
  clear?: boolean;
  sessionKey?: string;
}

export interface McpUpdatePlanResult {
  ok: boolean;
  stepCount: number;
  cleared?: boolean;
}

export interface CreateMurasakiMcpServerOptions {
  homeDir?: string;
  timelineService?: TimelineService;
  pageCheckService?: PageCheckService;
  previewManager?: PreviewRuntimeManager;
  commentService?: CommentService;
  diagnostics?: LivePreviewDiagnostics;
  onCommentsChanged?: (event: McpCommentsChangedEvent) => void;
  requestInlineApproval?: (
    input: McpInlineApprovalRequest,
  ) => Promise<{ approved: boolean; reason?: string }>;
  requestUserQuestions?: (input: McpAskUserQuestionInput) => Promise<McpAskUserQuestionResult>;
  onUpdatePlan?: (input: McpUpdatePlanInput) => Promise<McpUpdatePlanResult> | McpUpdatePlanResult;
  onTimelineChanged?: (event: McpTimelineChangedEvent) => void;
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
 * Build an MCP server backed by Murasaki Core's single Workspace service graph:
 * - Workspace & global Registry inspection (`murasaki_inspect`)
 * - Linear timeline (`murasaki_timeline`, `murasaki_commit`)
 * - Live preview & deterministic page sensor (`preview_*`, `murasaki_check_page`)
 * - Design comments (`comment_*`) & interactive questions (`murasaki_ask_user`)
 * - SemVer Design System Registry query & publish (`murasaki_ds_query`, `murasaki_ds_publish`)
 */
export function createMurasakiMcpServer(options: CreateMurasakiMcpServerOptions = {}): McpServer {
  const homeDir = resolveMurasakiHome(options.homeDir);
  const workspaceService = new WorkspaceService({ homeDir });
  const dsRegistry = workspaceService.registryService;
  const timelineService =
    options.timelineService ??
    new TimelineService({
      homeDir,
      workspaceService,
    });
  const previewManager =
    options.previewManager ??
    new PreviewRuntimeManager({
      homeDir,
      workspaceService,
    });
  const pageCheckService =
    options.pageCheckService ??
    new PageCheckService({
      homeDir,
      workspaceService,
      previewManager,
    });
  const commentService =
    options.commentService ?? new CommentService({ homeDir, workspaceService });
  const ownsDiagnostics = !options.diagnostics;
  const diagnostics =
    options.diagnostics ??
    new LivePreviewDiagnostics({
      previewManager,
      homeDir,
    });

  const server = new McpServer({
    name: "murasaki-mcp",
    version: "0.2.0",
  });

  if (ownsDiagnostics) {
    server.server.onclose = () => {
      void diagnostics.dispose();
    };
  }

  // 1. Read-only workspace / global Registry DesignSystem inspection
  server.registerTool(
    "murasaki_inspect",
    {
      description:
        "Read-only inspection of unified Workspaces and immutable SemVer Design Systems in the global Registry. For workspace source files, use native Read/Glob tools directly.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        kind: z.enum(["workspaces", "workspace", "registry-ds"]),
        workspaceId: z.string().min(1).optional(),
        dsId: z.string().min(1).optional(),
        version: z.string().optional(),
      },
    },
    async (args) => {
      try {
        switch (args.kind) {
          case "workspaces":
            return okResult({ workspaces: await workspaceService.list() });
          case "workspace": {
            if (!args.workspaceId) {
              throw new MurasakiError("INVALID_INPUT", "workspaceId is required.");
            }
            const workspace = await workspaceService.inspect(args.workspaceId);
            const designSystem = await workspaceService.inspectResolvedDesignSystem(
              args.workspaceId,
            );
            return okResult({ ok: true, workspace, designSystem });
          }
          case "registry-ds": {
            if (!args.dsId) {
              throw new MurasakiError("INVALID_INPUT", "dsId is required.");
            }
            const versions = await dsRegistry.listPublishedVersions(args.dsId);
            if (versions.length === 0) {
              throw new DesignSystemNotFoundError(args.dsId);
            }
            const version = args.version ?? versions[0]?.version;
            if (!version) {
              throw new DesignSystemNotFoundError(args.dsId);
            }
            const snapshot = await readRegistrySnapshot(homeDir, args.dsId, version);
            if (!snapshot) {
              throw new VersionNotFoundError(args.dsId, version);
            }
            const release = versions.find((item) => item.version === version) ?? null;
            return okResult({ ok: true, dsId: args.dsId, version, snapshot, release });
          }
        }
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 2. Read-only linear timeline inspection
  server.registerTool(
    "murasaki_timeline",
    {
      description:
        "Inspect the linear milestone timeline, uncommitted working changes, and recent auto-checkpoints for a Workspace.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (args) => {
      try {
        const timeline = await timelineService.listTimeline({
          workspaceId: args.workspaceId,
          limit: args.limit,
        });
        return okResult({ ok: true, timeline });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 3. Live preview console diagnostics
  server.registerTool(
    "preview_console",
    {
      description:
        "Inspect live rendered preview console errors, warnings, uncaught page exceptions, and failed network requests.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        route: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.inspectConsole({
          workspaceId: args.workspaceId,
          route: args.route,
        });
        return okResult({ ok: result.ok, result });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 4. Live preview screenshot capture
  server.registerTool(
    "preview_screenshot",
    {
      description:
        "Capture a real PNG screenshot of a live preview page or CSS element selector at a chosen viewport.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        route: z.string().optional(),
        selector: z.string().optional(),
        paddingPx: z.number().int().min(0).max(120).optional(),
        fullPage: z.boolean().optional(),
        width: z.number().int().min(320).max(2560).optional(),
        height: z.number().int().min(320).max(2560).optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.captureScreenshot({
          workspaceId: args.workspaceId,
          route: args.route,
          selector: args.selector,
          paddingPx: args.paddingPx,
          fullPage: args.fullPage,
          viewport:
            args.width && args.height ? { width: args.width, height: args.height } : undefined,
        });
        return okResult({ ok: true, screenshot: result });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 5. Live preview DOM & style inspector
  server.registerTool(
    "preview_inspect",
    {
      description:
        "Inspect a DOM element in the live preview, returning bounding box, computed layout/typography/color styles, role, and DOM snippet.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        route: z.string().optional(),
        selector: z.string().min(1),
      },
    },
    async (args) => {
      try {
        const inspection = await diagnostics.inspectElement({
          workspaceId: args.workspaceId,
          route: args.route,
          selector: args.selector,
        });
        return okResult({ ok: true, inspection });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 6. Live preview interaction verifier
  server.registerTool(
    "preview_interact",
    {
      description:
        "Perform a live interaction (click, fill, select, hover, wait) in the preview browser and verify zero runtime errors.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        route: z.string().optional(),
        action: z.enum(["click", "fill", "select", "hover", "wait"]),
        selector: z.string().optional(),
        value: z.string().optional(),
        waitMs: z.number().int().min(0).max(10_000).optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.interact({
          workspaceId: args.workspaceId,
          route: args.route,
          action: args.action,
          selector: args.selector,
          value: args.value,
          waitMs: args.waitMs,
        });
        return okResult({ ok: result.ok, result });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 7. Deterministic Page Health Sensor
  server.registerTool(
    "murasaki_check_page",
    {
      description:
        "Run the deterministic page health sensor combining live multi-viewport rendering checks (console/page errors, broken images, horizontal overflow, WCAG text contrast) with static anti-slop and Design System delta scans. Reports objective facts (floor, reflex, delta) without hard blocking.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        route: z.string().optional(),
        frameId: z.string().optional(),
        runTypecheck: z.boolean().optional(),
        skipRuntime: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const report = await pageCheckService.checkPage({
          workspaceId: args.workspaceId,
          route: args.route,
          frameId: args.frameId,
          runTypecheck: args.runTypecheck,
          skipRuntime: args.skipRuntime,
        });
        return okResult({ ok: true, report });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 8. Design Comments collaboration
  server.registerTool(
    "comment_list",
    {
      description:
        "List persisted design review comments for a Workspace, optionally filtered by status or route.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        status: DesignCommentStatusSchema.optional(),
        route: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const listed = await commentService.list(args.workspaceId, {
          status: args.status,
          includeClosed: args.status === "closed",
        });
        const comments = args.route
          ? listed.filter((comment) => comment.route === args.route)
          : listed;
        return okResult({ ok: true, comments });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "comment_reply",
    {
      description:
        "Append an agent reply to an existing design comment thread and optionally update its status (defaults to 'waiting_review').",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        commentId: z.string().min(1),
        body: z.string().min(1),
        nextStatus: z.enum(["open", "in_progress", "waiting_review"]).optional(),
      },
    },
    async (args) => {
      try {
        const comment = await commentService.reply(args.workspaceId, args.commentId, {
          authorRole: "agent",
          body: args.body,
          nextStatus: args.nextStatus ?? "waiting_review",
        });
        options.onCommentsChanged?.({
          workspaceId: args.workspaceId,
          commentId: comment.id,
        });
        return okResult({ ok: true, comment });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "comment_close",
    {
      description:
        "Close a design comment thread. Only call when explicitly instructed by the human user.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        commentId: z.string().min(1),
        note: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const comment = await commentService.resolve(args.workspaceId, args.commentId);
        options.onCommentsChanged?.({
          workspaceId: args.workspaceId,
          commentId: comment.id,
        });
        return okResult({ ok: true, comment });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 9. Single structured milestone commit tool (ALWAYS requires inline human confirmation)
  server.registerTool(
    "murasaki_commit",
    {
      description:
        "Record the current workspace changes as a structured milestone on the linear timeline. Always triggers an inline human confirmation card — only call after human UAT approval. Never run raw git commands.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        type: MilestoneTypeSchema.describe(
          "Milestone category: milestone | page | system | polish | refactor",
        ),
        title: z
          .string()
          .min(1)
          .describe("Short human-readable milestone title in the user's language."),
        summary: z.string().min(1).describe("Concise summary of what changed and why."),
        pages: z.array(z.string().min(1)).optional(),
        systemUpdates: z.array(z.string().min(1)).optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        if (options.requestInlineApproval) {
          const detailLines = [
            args.summary,
            ...(args.pages?.length ? [`涉及页面：${args.pages.join("、")}`] : []),
            ...(args.systemUpdates?.length ? [`沉淀体系：${args.systemUpdates.join("、")}`] : []),
          ].join("\n");
          const approval = await options.requestInlineApproval({
            kind: "commit",
            workspaceId: args.workspaceId,
            title: `定稿里程碑：${args.title}`,
            summary: detailLines,
            highImpact: true,
            sessionKey: args.sessionKey,
            signal: extra?.signal,
          });
          if (!approval.approved) {
            return okResult({
              ok: false,
              cancelled: true,
              reason: approval.reason ?? "User cancelled milestone commit.",
            });
          }
        }

        const result = await timelineService.commitMilestone({
          workspaceId: args.workspaceId,
          type: args.type,
          title: args.title,
          summary: args.summary,
          pages: args.pages,
          systemUpdates: args.systemUpdates,
        });

        options.onTimelineChanged?.({
          action: "committed",
          workspaceId: args.workspaceId,
          sha: result.sha,
          title: result.title,
        });

        return okResult({ ok: true, milestone: result });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 10. AskUserQuestion-style interactive clarification card inside Workbench chat
  server.registerTool(
    "murasaki_ask_user",
    {
      description:
        "Ask the user 1-4 concise multiple-choice questions via an interactive card inside Workbench chat (supports single/multi-select, free-text 'Other', and optional `frameId` per option). For visual direction choices, prefer rendering 2-3 frames inside a `choose: true` Canvas group so the user can pick directly on the Canvas.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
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
          multiSelect: q.multiSelect ?? false,
          options: q.options.map((opt) => ({
            label: opt.label.trim(),
            ...(opt.description?.trim() ? { description: opt.description.trim() } : {}),
            ...(opt.frameId?.trim() ? { frameId: opt.frameId.trim() } : {}),
          })),
        }));
        const result = await options.requestUserQuestions({
          workspaceId: args.workspaceId,
          title: args.title?.trim() || undefined,
          questions: normalizedQuestions,
          sessionKey: args.sessionKey,
          signal: extra?.signal,
        });
        if (!result.answered) {
          return okResult({
            ok: false,
            cancelled: true,
            reason: result.reason ?? "User skipped or cancelled the clarification questions.",
          });
        }
        return okResult({ ok: true, answered: true, answers: result.answers });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 11. Murasaki-owned multi-step plan / TODO progress card (harness-agnostic single source of truth)
  server.registerTool(
    "murasaki_plan",
    {
      description:
        "Publish or update the live multi-step task plan shown in the Murasaki Workbench chat sidebar. Use for tasks with 3+ steps so the user can follow progress in real time across any Agent Harness. Always pass the full ordered steps list; pass clear: true to dismiss the card when done.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        title: z.string().optional().describe("Short overall plan title in the user's language."),
        steps: z
          .array(
            z.object({
              id: z.string().min(1).optional(),
              title: z.string().min(1),
              detail: z.string().optional(),
              status: z.enum(["pending", "in_progress", "done", "failed", "skipped"]),
              error: z.string().optional(),
            }),
          )
          .max(12)
          .optional(),
        clear: z.boolean().optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const normalizedSteps: McpPlanStepInput[] = (args.steps ?? []).map((step, idx) => ({
          id: step.id?.trim() || `step-${idx + 1}`,
          title: step.title.trim(),
          ...(step.detail?.trim() ? { detail: step.detail.trim() } : {}),
          status: step.status,
          ...(step.error?.trim() ? { error: step.error.trim() } : {}),
        }));
        const cleared = Boolean(args.clear || normalizedSteps.length === 0);

        if (options.onUpdatePlan) {
          const res = await options.onUpdatePlan({
            workspaceId: args.workspaceId,
            title: args.title?.trim() || undefined,
            steps: normalizedSteps,
            clear: cleared,
            sessionKey: args.sessionKey,
          });
          return okResult(res);
        }

        return okResult({
          ok: true,
          stepCount: cleared ? 0 : normalizedSteps.length,
          cleared,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 12. Read-only Design System query (assets, tokens, motions, whenToUse specs)
  server.registerTool(
    "murasaki_ds_query",
    {
      description:
        "Query Design System assets (components, patterns, exemplars, motions, custom collections) and tokens for a Workspace, optionally scoped by appId, dsId, collectionId, kind, or free-text query.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        appId: z.string().min(1).optional(),
        dsId: z.string().min(1).optional(),
        collectionId: z.string().min(1).optional(),
        kind: z.enum(["all", "asset", "token"]).optional(),
        query: z.string().optional(),
      },
    },
    async (args) => {
      try {
        await workspaceService.requireWorkspaceEntry(args.workspaceId);
        const items = await dsRegistry.queryDesignSystem({
          workspaceId: args.workspaceId,
          appId: args.appId,
          dsId: args.dsId,
          collectionId: args.collectionId,
          kind: args.kind,
          query: args.query,
        });
        return okResult({ ok: true, count: items.length, items });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 13. Publish an immutable SemVer Design System snapshot to global Registry (ALWAYS inline-confirmed)
  server.registerTool(
    "murasaki_ds_publish",
    {
      description:
        "Publish a Workspace local Design System to the global immutable SemVer Registry. Always triggers inline human confirmation. When the workspace contains exactly one local DesignSystem, dsId may be omitted.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        workspaceId: z.string().min(1),
        dsId: z.string().min(1).optional(),
        bump: z.enum(["patch", "minor", "major"]).default("minor"),
        title: z.string().optional(),
        notes: z.string().optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        const preview = await workspaceService.previewLocalDesignSystemRelease(
          args.workspaceId,
          args.dsId,
          args.bump,
        );
        const title = args.title?.trim() || preview.title;
        const notes = args.notes?.trim() || preview.notes;
        if (options.requestInlineApproval) {
          const approval = await options.requestInlineApproval({
            kind: "commit",
            workspaceId: args.workspaceId,
            dsId: preview.dsId,
            title: `发布设计体系：${preview.dsId} v${preview.nextVersion}`,
            summary: [title, notes].filter(Boolean).join("\n"),
            highImpact: true,
            sessionKey: args.sessionKey,
            signal: extra?.signal,
          });
          if (!approval.approved) {
            return okResult({
              ok: false,
              cancelled: true,
              reason: approval.reason ?? "User cancelled Design System publish.",
            });
          }
        }

        const record = await workspaceService.publishLocalDesignSystem(
          args.workspaceId,
          preview.dsId,
          args.bump,
          { title, ...(notes ? { notes } : {}) },
        );
        return okResult({ ok: true, release: record, summary: preview.summary });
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
