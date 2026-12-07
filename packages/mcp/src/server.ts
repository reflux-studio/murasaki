import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AuditService,
  CommentService,
  DesignCommentStatusSchema,
  DesignSystemService,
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

export interface CreateMurasakiMcpServerOptions {
  homeDir?: string;
  previewManager?: PreviewRuntimeManager;
  commentService?: CommentService;
  diagnostics?: LivePreviewDiagnostics;
  onCommentsChanged?: (event: McpCommentsChangedEvent) => void;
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
  const homeDir = resolveMurasakiHome(options.homeDir);
  const dsService = new DesignSystemService({ homeDir });
  const projectService = new ProjectService({
    homeDir,
    designSystemService: dsService,
  });
  const draftService = new DraftService({
    homeDir,
    projectService,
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
            if (!args.projectId) {
              throw new MurasakiError("INVALID_INPUT", "projectId is required.");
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
        "Run deterministic Baseline Audit (syntax/typecheck, token drift, unregistered components) and compute structured DS Delta on a Draft or Project.",
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const report = await auditService.runAudit(args.projectId, { draftId: args.draftId });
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

  return server;
}

export async function runMcpStdioServer(
  options: CreateMurasakiMcpServerOptions = {},
): Promise<void> {
  const server = createMurasakiMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
