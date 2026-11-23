import { realpathSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  AuditService,
  DesignSystemService,
  DraftService,
  GovernanceProposalKindSchema,
  GovernanceProposalScopeSchema,
  GovernanceService,
  PalladioError,
  ProjectService,
  SandboxBoundaryError,
  writeFileAtomic,
} from "@palladio/core";
import { z } from "zod";

export interface CreatePalladioMcpServerOptions {
  homeDir?: string;
}

function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(error: unknown) {
  const payload =
    error instanceof PalladioError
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
 * Resolve a relative path strictly within a sandbox root directory, blocking traversal,
 * absolute paths, .git internals, and protected governance ledgers.
 */
function resolveSafeSandboxPath(
  sandboxRoot: string,
  relativePath: string,
  options: { allowProtectedRead?: boolean } = {},
): { absPath: string; normalizedRelative: string } {
  if (!relativePath || relativePath.trim().length === 0) {
    throw new SandboxBoundaryError("Relative path must not be empty.");
  }
  if (path.isAbsolute(relativePath)) {
    throw new SandboxBoundaryError(
      `Absolute paths are not permitted inside sandbox primitives: "${relativePath}".`,
      { relativePath },
    );
  }

  const realRoot = realpathSync(sandboxRoot);
  const candidate = path.resolve(realRoot, relativePath);
  const rel = path.relative(realRoot, candidate);

  if (rel.startsWith("..") || path.isAbsolute(rel) || rel === "") {
    throw new SandboxBoundaryError(`Path escapes authorized sandbox boundary: "${relativePath}".`, {
      relativePath,
      sandboxRoot: realRoot,
    });
  }

  const posixRel = rel.split(path.sep).join("/");
  if (posixRel === ".git" || posixRel.startsWith(".git/")) {
    throw new SandboxBoundaryError(
      `Direct access to ".git" internals is prohibited: "${relativePath}".`,
      { relativePath },
    );
  }

  if (
    !options.allowProtectedRead &&
    (posixRel === ".palladio" || posixRel.startsWith(".palladio/"))
  ) {
    throw new SandboxBoundaryError(
      `Direct writes to protected governance ledger ".palladio" are prohibited; use palladio_propose_governance.`,
      { relativePath },
    );
  }

  return { absPath: candidate, normalizedRelative: posixRel };
}

/**
 * Build an MCP server backed directly by Palladio Core, exposing strictly
 * four high-semantic safe primitives to Coding Agents.
 */
export function createPalladioMcpServer(options: CreatePalladioMcpServerOptions = {}): McpServer {
  const dsService = new DesignSystemService({ homeDir: options.homeDir });
  const projectService = new ProjectService({
    homeDir: options.homeDir,
    designSystemService: dsService,
  });
  const draftService = new DraftService({
    homeDir: options.homeDir,
    projectService,
  });
  const auditService = new AuditService({
    homeDir: options.homeDir,
    projectService,
    draftService,
  });
  const governanceService = new GovernanceService({
    homeDir: options.homeDir,
    designSystemService: dsService,
    projectService,
    draftService,
  });

  const server = new McpServer({
    name: "palladio-mcp",
    version: "0.1.0",
  });

  // 1. Read / Inspect primitive
  server.registerTool(
    "palladio_inspect",
    {
      description:
        "Read-only inspection of DesignSystem assets (Foundation, Tokens, Components, Patterns, Exemplars, DDR), Projects, Drafts, Exception Ledger, Proposals, or files strictly inside an authorized sandbox.",
      inputSchema: {
        kind: z.enum([
          "design-systems",
          "design-system",
          "projects",
          "project",
          "drafts",
          "exceptions",
          "proposals",
          "file",
        ]),
        designSystemId: z.string().optional(),
        version: z.string().optional(),
        projectId: z.string().optional(),
        draftId: z.string().optional(),
        relativePath: z.string().optional(),
      },
    },
    async (args) => {
      try {
        switch (args.kind) {
          case "design-systems":
            return okResult({ designSystems: await dsService.list() });
          case "design-system": {
            if (!args.designSystemId) {
              throw new PalladioError("INVALID_INPUT", "designSystemId is required.");
            }
            return okResult(
              await dsService.inspect(args.designSystemId, { version: args.version }),
            );
          }
          case "projects":
            return okResult({ projects: await projectService.list() });
          case "project": {
            if (!args.projectId) {
              throw new PalladioError("INVALID_INPUT", "projectId is required.");
            }
            const target = await draftService.resolveTargetDir(args.projectId, args.draftId);
            return okResult(await projectService.inspect(args.projectId, target.dir));
          }
          case "drafts": {
            if (!args.projectId) {
              throw new PalladioError("INVALID_INPUT", "projectId is required.");
            }
            return okResult(await draftService.list(args.projectId));
          }
          case "exceptions": {
            if (!args.projectId) {
              throw new PalladioError("INVALID_INPUT", "projectId is required.");
            }
            return okResult(
              await governanceService.listExceptions(args.projectId, { draftId: args.draftId }),
            );
          }
          case "proposals": {
            if (!args.projectId) {
              throw new PalladioError("INVALID_INPUT", "projectId is required.");
            }
            return okResult({
              proposals: await governanceService.listProposals(args.projectId, {
                draftId: args.draftId,
              }),
            });
          }
          case "file": {
            if (!args.projectId || !args.relativePath) {
              throw new PalladioError(
                "INVALID_INPUT",
                "projectId and relativePath are required to inspect a file.",
              );
            }
            const target = await draftService.resolveTargetDir(args.projectId, args.draftId);
            const { absPath, normalizedRelative } = resolveSafeSandboxPath(
              target.dir,
              args.relativePath,
              { allowProtectedRead: true },
            );
            const content = await readFile(absPath, "utf8");
            return okResult({
              projectId: args.projectId,
              draftId: target.draft?.id ?? null,
              relativePath: normalizedRelative,
              content,
            });
          }
        }
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 2. Edit Workspace Content primitive (strictly scoped to active Draft worktree)
  server.registerTool(
    "palladio_edit_draft",
    {
      description:
        "Write or delete UI source/mock files strictly inside an active isolated Draft worktree. Direct edits to main Project trees, .git, .palladio governance files, or outside sandbox boundaries are rejected.",
      inputSchema: {
        projectId: z.string().min(1),
        draftId: z.string().min(1),
        operation: z.enum(["write", "delete"]).default("write"),
        relativePath: z.string().min(1),
        content: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const draft = await draftService.requireActiveDraft(args.projectId, args.draftId);
        const { absPath, normalizedRelative } = resolveSafeSandboxPath(
          draft.worktreePath,
          args.relativePath,
          { allowProtectedRead: false },
        );

        if (args.operation === "delete") {
          await rm(absPath, { force: true });
          return okResult({
            ok: true,
            projectId: args.projectId,
            draftId: args.draftId,
            operation: "delete",
            relativePath: normalizedRelative,
          });
        }

        if (args.content === undefined) {
          throw new PalladioError("INVALID_INPUT", "content is required when operation is write.");
        }

        await writeFileAtomic(absPath, args.content);
        return okResult({
          ok: true,
          projectId: args.projectId,
          draftId: args.draftId,
          operation: "write",
          relativePath: normalizedRelative,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // 3. Run Baseline Audit primitive
  server.registerTool(
    "palladio_run_audit",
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

  // 4. Propose Governance Change primitive (always Proposed, never auto-promotes)
  server.registerTool(
    "palladio_propose_governance",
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
  options: CreatePalladioMcpServerOptions = {},
): Promise<void> {
  const server = createPalladioMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
