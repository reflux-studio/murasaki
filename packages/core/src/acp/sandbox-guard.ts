import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

function canonicalizePath(targetPath: string): string {
  let probe = path.resolve(targetPath);
  const tail: string[] = [];
  while (!existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  let base = probe;
  if (existsSync(probe)) {
    try {
      base = realpathSync(probe);
    } catch {
      base = probe;
    }
  }
  return tail.length > 0 ? path.join(base, ...tail) : base;
}

export type AgentPermissionMode = "ask" | "supervised" | "auto";

export interface AgentSandboxPolicy {
  permissionMode: AgentPermissionMode;
  isBaseline: boolean;
  workspaceRoot?: string;
  activeDraftId?: string | null;
  allowedReadRoots?: string[];
  allowedWriteRoots: string[];
  murasakiHomeDir: string;
  adapterId?: string;
}

export type ToolGuardDecision =
  | { action: "allow" }
  | { action: "prompt"; reason: string; highImpact?: boolean }
  | {
      action: "deny";
      code: "ASK_MODE" | "BASELINE_READ_ONLY" | "OUTSIDE_WORKSPACE";
      reason: string;
    };

const MUTATING_TOOL_KINDS = new Set(["edit", "write", "delete", "execute", "run", "command"]);
const MUTATING_TOOL_NAME_RE =
  /^(?:write|edit|multiedit|notebookedit|delete|remove|patch|bash|sh|shell|exec|run_command|write_file|edit_file|delete_file|replace_file_content|multi_replace_file_content)$/i;

const READ_ONLY_SAFE_MCP_RE =
  /^(?:(?:mcp__)?murasaki(?:__|[:./]))?(?:murasaki_inspect|murasaki_ask_user|murasaki_run_audit|preview_console|preview_screenshot|preview_inspect|preview_interact|comment_list)$/i;

const HIGH_IMPACT_LIFECYCLE_MCP_RE =
  /^(?:(?:mcp__)?murasaki(?:__|[:./]))?(?:murasaki_finalize_draft|murasaki_discard_draft)$/i;
const OPEN_DRAFT_MCP_RE = /^(?:(?:mcp__)?murasaki(?:__|[:./]))?murasaki_open_draft$/i;

function isInsideRoot(rootDir: string, candidatePath: string): boolean {
  const root = canonicalizePath(rootDir);
  const abs = canonicalizePath(candidatePath);
  const rel = path.relative(root, abs);
  if (rel === "") return true;
  if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const firstSegment = rel.split(path.sep)[0];
  return firstSegment !== ".git" && firstSegment !== ".murasaki";
}

function collectCandidatePaths(rawInput: unknown, out: string[] = []): string[] {
  if (!rawInput || typeof rawInput !== "object") return out;
  if (Array.isArray(rawInput)) {
    for (const item of rawInput) collectCandidatePaths(item, out);
    return out;
  }
  const rec = rawInput as Record<string, unknown>;
  for (const [k, v] of Object.entries(rec)) {
    if (
      typeof v === "string" &&
      /^(?:path|file|filePath|file_path|target|targetFile|target_file|cwd|dir|directory|dest|destination)$/i.test(
        k,
      )
    ) {
      out.push(v);
    } else if (v && typeof v === "object") {
      collectCandidatePaths(v, out);
    }
  }
  return out;
}

/**
 * Protocol/application-level 3-mode permission guard (`ask` | `supervised` | `auto`),
 * orthogonal to workspace version while preserving baseline integrity and high-impact approval gates.
 */
export function evaluateToolPermissionGuard(
  req: { title: string; kind?: string; rawInput?: unknown },
  policy: AgentSandboxPolicy,
  cwd?: string,
): ToolGuardDecision {
  const titleTrimmed = req.title.trim();
  const titleLower = titleTrimmed.toLowerCase();
  const kindLower = (req.kind ?? "").trim().toLowerCase();

  if (READ_ONLY_SAFE_MCP_RE.test(titleTrimmed)) {
    return { action: "allow" };
  }

  // Codex / external runtimes may request an outer MCP elicitation before invoking Murasaki's
  // built-in inline-approved lifecycle tools (`murasaki_open_draft` / `finalize` / `discard`).
  // Defer confirmation to the MCP tool's own inline approval card unless Ask mode blocks writes.
  if (kindLower === "mcp-elicitation") {
    const rawRec =
      req.rawInput && typeof req.rawInput === "object"
        ? (req.rawInput as Record<string, unknown>)
        : {};
    const serverName = typeof rawRec.serverName === "string" ? rawRec.serverName : "";
    if (serverName === "murasaki") {
      return { action: "allow" };
    }
    return {
      action: "prompt",
      reason: `Allow MCP server "${serverName || "external"}" request?`,
    };
  }

  if (HIGH_IMPACT_LIFECYCLE_MCP_RE.test(titleTrimmed)) {
    if (policy.permissionMode === "ask") {
      return {
        action: "deny",
        code: "ASK_MODE",
        reason:
          "Currently in Ask (read-only) mode. Switch permission mode to open or finalize a Draft.",
      };
    }
    return {
      action: "prompt",
      highImpact: true,
      reason: "Finalizing or discarding a Draft requires explicit confirmation.",
    };
  }

  if (OPEN_DRAFT_MCP_RE.test(titleTrimmed)) {
    if (policy.permissionMode === "ask") {
      return {
        action: "deny",
        code: "ASK_MODE",
        reason: "Currently in Ask (read-only) mode. Switch permission mode before opening a Draft.",
      };
    }
    return { action: "allow" };
  }

  const isMutating =
    MUTATING_TOOL_KINDS.has(kindLower) ||
    MUTATING_TOOL_NAME_RE.test(titleLower) ||
    /\b(write|edit|delete|bash|shell|exec)\b/i.test(titleLower);

  if (!isMutating) {
    return { action: "allow" };
  }

  if (policy.isBaseline) {
    return {
      action: "deny",
      code: "BASELINE_READ_ONLY",
      reason:
        "The official version is read-only. Open a Draft via murasaki_open_draft before modifying files.",
    };
  }

  if (policy.permissionMode === "ask") {
    return {
      action: "deny",
      code: "ASK_MODE",
      reason: "Currently in Ask (read-only) mode.",
    };
  }

  const rawPaths = collectCandidatePaths(req.rawInput);
  const baseDir = cwd ?? policy.allowedWriteRoots[0];
  for (const rawPath of rawPaths) {
    const resolved = path.isAbsolute(rawPath)
      ? path.resolve(rawPath)
      : baseDir
        ? path.resolve(baseDir, rawPath)
        : path.resolve(rawPath);
    const allowed = policy.allowedWriteRoots.some((root) => isInsideRoot(root, resolved));
    if (!allowed) {
      const targetHint = policy.activeDraftId
        ? ` Target files inside "drafts/${policy.activeDraftId}/" instead.`
        : "";
      return {
        action: "deny",
        code: "OUTSIDE_WORKSPACE",
        reason: `Write path "${rawPath}" is outside the active Draft workspace.${targetHint}`,
      };
    }
  }

  if (policy.permissionMode === "supervised") {
    return {
      action: "prompt",
      reason: "Confirmation required in Supervised mode.",
    };
  }

  return { action: "allow" };
}

/**
 * Resolve any path inside a set of allowed Draft roots while protecting `.git` and `.murasaki`.
 */
export function resolveInsideAllowedRoots(
  allowedRoots: string[],
  defaultRoot: string,
  targetPath: string,
): { ok: true; absPath: string } | { ok: false; reason: string } {
  const abs = canonicalizePath(
    path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.resolve(defaultRoot, targetPath),
  );

  for (const root of allowedRoots) {
    const resolvedRoot = canonicalizePath(root);
    const rel = path.relative(resolvedRoot, abs);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      const firstSegment = rel.split(path.sep)[0];
      if (firstSegment === ".git" || firstSegment === ".murasaki") {
        return {
          ok: false,
          reason: `ACP filesystem access rejected: protected "${firstSegment}" metadata cannot be modified directly.`,
        };
      }
      return { ok: true, absPath: abs };
    }
  }

  return {
    ok: false,
    reason: `ACP filesystem access rejected: "${targetPath}" escapes the active Draft workspace.`,
  };
}
