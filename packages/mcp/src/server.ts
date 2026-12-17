import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  type AssetKind,
  CommentService,
  DesignCommentStatusSchema,
  DesignSystemRegistryService,
  DesignSystemService,
  LivePreviewDiagnostics,
  MurasakiError,
  PageCheckService,
  PreviewRuntimeManager,
  ProjectService,
  resolveMurasakiHome,
  SummaryGeneratorService,
  TimelineService,
} from "@murasaki/core";
import { z } from "zod";

const AssetKindSchema = z.enum(["project", "design-system"]);
const MilestoneTypeSchema = z.enum(["milestone", "page", "system", "polish", "refactor"]);

export interface McpCommentsChangedEvent {
  projectId: string;
  draftId: string;
  commentId?: string;
}

export interface McpInlineApprovalRequest {
  kind: "commit";
  assetKind: AssetKind;
  assetId: string;
  title: string;
  summary: string;
  highImpact: boolean;
  sessionKey?: string;
  signal?: AbortSignal;
}

export interface McpTimelineChangedEvent {
  action: "committed" | "restored";
  assetKind: AssetKind;
  assetId: string;
  sha: string;
  title?: string;
  releasedVersion?: string;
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
  assetKind: AssetKind;
  assetId: string;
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
  assetKind: AssetKind;
  assetId: string;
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
 * Build an MCP server backed by Murasaki Core:
 * - Asset inspection & linear timeline (`murasaki_inspect`, `murasaki_timeline`)
 * - Live preview & deterministic page sensor (`preview_*`, `murasaki_check_page`)
 * - Design comments (`comment_*`) & interactive questions (`murasaki_ask_user`)
 * - Single structured milestone commit tool (`murasaki_commit`, always inline-approved)
 */
export function createMurasakiMcpServer(options: CreateMurasakiMcpServerOptions = {}): McpServer {
  const homeDir = resolveMurasakiHome(options.homeDir);
  const dsService = new DesignSystemService({ homeDir });
  const projectService = new ProjectService({
    homeDir,
    designSystemService: dsService,
  });
  const timelineService =
    options.timelineService ??
    new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
  const previewManager =
    options.previewManager ??
    new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
    });
  const pageCheckService =
    options.pageCheckService ??
    new PageCheckService({
      homeDir,
      projectService,
      previewManager,
    });
  const commentService = options.commentService ?? new CommentService({ homeDir, projectService });
  const dsRegistry = new DesignSystemRegistryService({ homeDir });
  const summaryGenerator = new SummaryGeneratorService();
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

  // 1. Read-only asset inspection
  server.registerTool(
    "murasaki_inspect",
    {
      description:
        "Read-only inspection of DesignSystems (Purpose & Principles, Perceptual Patterns, Tokens, Functional Components, Patterns, Exemplars, Shared Language) and Projects. For workspace source files, use native Read/Glob tools directly.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        kind: z.enum(["design-systems", "design-system", "projects", "project"]),
        designSystemId: z.string().optional(),
        version: z.string().optional(),
        projectId: z.string().optional(),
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
            return okResult(await projectService.inspect(args.projectId));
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
        "Inspect the linear milestone timeline, uncommitted working changes, and recent auto-checkpoints for a Project or DesignSystem.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: AssetKindSchema,
        assetId: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (args) => {
      try {
        const timeline = await timelineService.listTimeline({
          assetKind: args.assetKind,
          assetId: args.assetId,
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
        projectId: z.string().min(1),
        route: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const result = await diagnostics.inspectConsole({
          projectId: args.projectId,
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
        projectId: z.string().min(1),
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
          projectId: args.projectId,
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
        projectId: z.string().min(1),
        route: z.string().optional(),
        selector: z.string().min(1),
      },
    },
    async (args) => {
      try {
        const inspection = await diagnostics.inspectElement({
          projectId: args.projectId,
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
        projectId: z.string().min(1),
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
          projectId: args.projectId,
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

  // 7. Deterministic Page Health Sensor (replaces legacy murasaki_run_audit)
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
        projectId: z.string().min(1),
        route: z.string().optional(),
        frameId: z.string().optional(),
        runTypecheck: z.boolean().optional(),
        skipRuntime: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const report = await pageCheckService.checkPage({
          projectId: args.projectId,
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
        "List persisted design review comments for a Project, optionally filtered by status or route.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectId: z.string().min(1),
        status: DesignCommentStatusSchema.optional(),
        route: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const comments = await commentService.list(args.projectId, "main", {
          status: args.status,
          includeClosed: args.status === "closed",
        });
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
        projectId: z.string().min(1),
        commentId: z.string().min(1),
        body: z.string().min(1),
        nextStatus: z.enum(["open", "in_progress", "waiting_review"]).optional(),
      },
    },
    async (args) => {
      try {
        const comment = await commentService.reply(args.projectId, "main", args.commentId, {
          authorRole: "agent",
          body: args.body,
          nextStatus: args.nextStatus ?? "waiting_review",
        });
        options.onCommentsChanged?.({
          projectId: args.projectId,
          draftId: "main",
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
        projectId: z.string().min(1),
        commentId: z.string().min(1),
        note: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const comment = await commentService.resolve(args.projectId, "main", args.commentId);
        options.onCommentsChanged?.({
          projectId: args.projectId,
          draftId: "main",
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
        assetKind: AssetKindSchema,
        assetId: z.string().min(1),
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
        releaseBump: z.enum(["patch", "minor", "major"]).optional(),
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
            assetKind: args.assetKind,
            assetId: args.assetId,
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
          assetKind: args.assetKind,
          assetId: args.assetId,
          type: args.type,
          title: args.title,
          summary: args.summary,
          pages: args.pages,
          systemUpdates: args.systemUpdates,
          releaseBump: args.releaseBump,
        });

        options.onTimelineChanged?.({
          action: "committed",
          assetKind: args.assetKind,
          assetId: args.assetId,
          sha: result.sha,
          title: result.title,
          releasedVersion: result.releasedVersion,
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
        assetKind: AssetKindSchema,
        assetId: z.string().min(1),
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
          assetKind: args.assetKind,
          assetId: args.assetId,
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
        assetKind: AssetKindSchema,
        assetId: z.string().min(1),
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
            assetKind: args.assetKind,
            assetId: args.assetId,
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

  // 12. Read-only Design System query (components, tokens, motions, whenToUse specs)
  server.registerTool(
    "murasaki_ds_query",
    {
      description:
        "Query components (spec.json / *.component.json), tokens, and motions inside a Design System or Project local design-system layer.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        assetKind: AssetKindSchema,
        assetId: z.string().min(1),
        query: z.string().optional(),
        componentSlug: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const workspaceDir = await timelineService.resolveWorkspaceDir(
          args.assetKind,
          args.assetId,
        );
        const dsDir =
          args.assetKind === "design-system" ? workspaceDir : `${workspaceDir}/design-system`;
        const items = await dsRegistry.queryDesignSystem({
          dsDir,
          query: args.query,
          componentSlug: args.componentSlug,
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
        "Publish a Design System to the global immutable SemVer Registry (decoupled from daily commits, no git tags). Always triggers inline human confirmation.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        designSystemId: z.string().min(1),
        bump: z.enum(["patch", "minor", "major"]).default("minor"),
        title: z.string().optional(),
        notes: z.array(z.string()).optional(),
        sessionKey: z.string().optional(),
      },
    },
    async (args, extra) => {
      try {
        const entry = await dsService.requireDesignSystemEntry(args.designSystemId);
        const nextVersion = await dsRegistry.computeNextVersion(args.designSystemId, args.bump);
        if (options.requestInlineApproval) {
          const approval = await options.requestInlineApproval({
            kind: "commit",
            assetKind: "design-system",
            assetId: args.designSystemId,
            title: `发布设计体系：${args.designSystemId} v${nextVersion}`,
            summary: args.title ?? `发布 ${args.bump} 版本至全局 Design System Registry`,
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

        const autoSummary = await summaryGenerator.generateReleaseSummary({
          dsName: entry.name,
          changedFiles: [],
          isFirstRelease:
            (await dsRegistry.getLatestPublishedVersion(args.designSystemId)) === null,
        });
        const record = await dsRegistry.publish({
          dsId: args.designSystemId,
          sourceDir: entry.sandboxPath,
          bump: args.bump,
          summary: {
            ...autoSummary,
            ...(args.title ? { title: args.title } : {}),
            ...(args.notes?.length ? { notes: args.notes } : {}),
          },
        });
        return okResult({ ok: true, release: record });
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
