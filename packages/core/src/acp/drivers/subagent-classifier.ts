const SUBAGENT_TOOL_NAME_RE =
  /^(?:agent|task|spawn_agent|collabagenttoolcall|invoke_subagent|subagent|subagent_fork|delegate|delegation|delegate_task)$/i;

export interface SubagentClassification {
  isSubagent: boolean;
  roleTitle?: string;
}

function pickFirstString(rec: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

/**
 * Identify native Subagent tool calls across supported harnesses:
 * - Claude Code: `Agent`, `Task`
 * - Codex: `spawn_agent`, `collabAgentToolCall`
 * - Antigravity (`agy acp`): `invoke_subagent`
 * - DeepSeek Harness (`dsh --profile acp`): `subagent`, `subagent_fork`
 * - MiniMax Code (`mcode acp`): `delegate`, `delegation`
 * - OpenCode: `task`
 */
export function classifySubagentToolCall(
  toolName: string | undefined,
  rawInput?: unknown,
): SubagentClassification {
  const normalized = (toolName ?? "").trim();
  const baseName = normalized.includes(":")
    ? (normalized.split(":").pop() ?? normalized)
    : normalized.includes("__")
      ? (normalized.split("__").pop() ?? normalized)
      : normalized;

  const isSubagent = SUBAGENT_TOOL_NAME_RE.test(baseName);
  if (!isSubagent) {
    return { isSubagent: false };
  }

  let roleTitle: string | undefined;
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const rec = rawInput as Record<string, unknown>;
    roleTitle = pickFirstString(rec, [
      "Role",
      "role",
      "subagent_type",
      "subagentType",
      "agent",
      "agentName",
      "description",
      "title",
      "TypeName",
      "typeName",
    ]);
    if (!roleTitle && Array.isArray(rec.Subagents) && rec.Subagents.length > 0) {
      const first = rec.Subagents[0];
      if (first && typeof first === "object") {
        roleTitle = pickFirstString(first as Record<string, unknown>, ["Role", "role", "TypeName"]);
      }
    }
  }

  return {
    isSubagent: true,
    roleTitle: roleTitle ? `Subagent · ${roleTitle}` : `Subagent · ${baseName}`,
  };
}
