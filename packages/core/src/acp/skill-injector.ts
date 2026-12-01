import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";

export interface SkillMaterializeItem {
  id: string;
  description: string;
  content: string;
}

export interface MaterializeSkillsResult {
  skillsDir: string;
  writtenSkills: Array<{ id: string; skillFilePath: string }>;
  extraEnv: Record<string, string>;
}

interface ManagedSkillsManifest {
  adapterId: string;
  skillsDir: string;
  skillIds: string[];
}

const MANAGED_MANIFEST_REL = path.join(".palladio", ".managed-skills.json");
const EXCLUDED_SKILL_DIRS = [
  ".claude/skills/",
  ".opencode/skills/",
  ".agents/skills/",
  ".palladio/.managed-skills.json",
];

/**
 * Resolve the provider-native workspace skills directory matching how each coding agent CLI
 * discovers project-level skills (inspired by Multica's execenv skill materialization).
 */
export function resolveProviderSkillsDir(workDir: string, adapterId: string): string {
  switch (adapterId) {
    case "claude-code":
      return path.join(workDir, ".claude", "skills");
    case "opencode":
      return path.join(workDir, ".opencode", "skills");
    default:
      // Gemini CLI, Codex, Antigravity, and generic ACP adapters discover workspace skills under `.agents/skills`
      return path.join(workDir, ".agents", "skills");
  }
}

/**
 * Guarantee every materialized SKILL.md starts with valid YAML frontmatter containing
 * `name` and `description` so strict parsers (OpenCode, Codex, Claude Code) never drop it.
 */
export function ensureSkillFrontmatter(content: string, id: string, description: string): string {
  const trimmed = content.trimStart();
  if (trimmed.startsWith("---\n") || trimmed.startsWith("---\r\n")) {
    const endIdx = trimmed.indexOf("\n---", 3);
    if (endIdx !== -1) {
      const fm = trimmed.slice(4, endIdx);
      if (/^name\s*:\s*\S+/m.test(fm)) {
        return content;
      }
    }
  }
  const safeDesc = description.replace(/\r?\n/g, " ").replace(/"/g, '\\"');
  return `---\nname: ${id}\ndescription: "${safeDesc}"\n---\n\n${content}`;
}

/**
 * Extract explicit `/skill-id` mentions from a user chat message (matching Multica's slash skill UX).
 */
export function extractExplicitSlashSkills(
  userText: string,
  validSkillIds: Iterable<string>,
): string[] {
  const validSet = new Set(validSkillIds);
  const found: string[] = [];
  const seen = new Set<string>();
  const re = /(?:^|\s)\/([a-z0-9][a-z0-9-]{1,62})(?=\s|$|[.,;:!?])/gi;
  for (const match of userText.matchAll(re)) {
    const id = match[1]?.toLowerCase();
    if (id && validSet.has(id) && !seen.has(id)) {
      seen.add(id);
      found.push(id);
    }
  }
  return found;
}

/**
 * Add materialized skill directories to the worktree's private `.git/info/exclude` so
 * `git status` and Review Diff never see injected agent skills.
 */
async function ensureGitInfoExclude(workDir: string): Promise<void> {
  try {
    const res = await execa("git", ["rev-parse", "--git-path", "info/exclude"], {
      cwd: workDir,
      reject: false,
    });
    if (res.exitCode !== 0 || !res.stdout.trim()) return;
    const excludePath = path.resolve(workDir, res.stdout.trim());
    await mkdir(path.dirname(excludePath), { recursive: true });
    const existing = existsSync(excludePath) ? await readFile(excludePath, "utf8") : "";
    const existingLines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
    const missing = EXCLUDED_SKILL_DIRS.filter((entry) => !existingLines.has(entry));
    if (missing.length > 0) {
      const suffix = `${existing.endsWith("\n") || existing.length === 0 ? "" : "\n"}${missing.join("\n")}\n`;
      await writeFile(excludePath, `${existing}${suffix}`, "utf8");
    }
  } catch {
    // Non-fatal in non-git directories
  }
}

/**
 * Prepare a lightweight per-draft CODEX_HOME that symlinks the user's shared `~/.codex/auth.json`,
 * copies `config.toml`, and hydrates Palladio skills into `$CODEX_HOME/skills/` without touching
 * the user's global `~/.codex/`.
 */
async function prepareIsolatedCodexHome(
  codexHomeDir: string,
  skills: SkillMaterializeItem[],
): Promise<Record<string, string>> {
  const sharedCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  await mkdir(codexHomeDir, { recursive: true });

  const sharedAuth = path.join(sharedCodexHome, "auth.json");
  const targetAuth = path.join(codexHomeDir, "auth.json");
  if (existsSync(sharedAuth) && !existsSync(targetAuth)) {
    await symlink(sharedAuth, targetAuth).catch(() => undefined);
  }

  const sharedConfig = path.join(sharedCodexHome, "config.toml");
  const targetConfig = path.join(codexHomeDir, "config.toml");
  if (existsSync(sharedConfig)) {
    await copyFile(sharedConfig, targetConfig).catch(() => undefined);
  }

  const skillsDir = path.join(codexHomeDir, "skills");
  await rm(skillsDir, { recursive: true, force: true });
  await mkdir(skillsDir, { recursive: true });
  for (const skill of skills) {
    const targetFile = path.join(skillsDir, skill.id, "SKILL.md");
    await writeFileAtomic(
      targetFile,
      ensureSkillFrontmatter(skill.content, skill.id, skill.description),
    );
  }

  return { CODEX_HOME: codexHomeDir };
}

/**
 * Materialize enabled Palladio Skills into the active Draft worktree using the coding agent's
 * native skill discovery path, cleaning up any previously managed skills that were disabled.
 */
export async function materializeProviderSkills(input: {
  workDir: string;
  adapterId: string;
  skills: SkillMaterializeItem[];
  codexHomeDir?: string;
}): Promise<MaterializeSkillsResult> {
  const skillsDir = resolveProviderSkillsDir(input.workDir, input.adapterId);
  const manifestPath = path.join(input.workDir, MANAGED_MANIFEST_REL);

  await ensureGitInfoExclude(input.workDir);

  // Clean up previously managed skills that are no longer enabled (or moved providers)
  if (existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(await readFile(manifestPath, "utf8")) as ManagedSkillsManifest;
      const nextIds = new Set(input.skills.map((s) => s.id));
      for (const oldId of prev.skillIds ?? []) {
        if (prev.skillsDir !== skillsDir || !nextIds.has(oldId)) {
          await rm(path.join(prev.skillsDir, oldId), { recursive: true, force: true }).catch(
            () => undefined,
          );
        }
      }
    } catch {
      // Ignore corrupt manifest
    }
  }

  await mkdir(skillsDir, { recursive: true });
  const writtenSkills: Array<{ id: string; skillFilePath: string }> = [];

  for (const skill of input.skills) {
    const skillFilePath = path.join(skillsDir, skill.id, "SKILL.md");
    await writeFileAtomic(
      skillFilePath,
      ensureSkillFrontmatter(skill.content, skill.id, skill.description),
    );
    writtenSkills.push({ id: skill.id, skillFilePath });
  }

  const manifest: ManagedSkillsManifest = {
    adapterId: input.adapterId,
    skillsDir,
    skillIds: input.skills.map((s) => s.id),
  };
  await writeJsonAtomic(manifestPath, manifest);

  let extraEnv: Record<string, string> = {};
  if (input.adapterId === "codex" && input.codexHomeDir) {
    extraEnv = await prepareIsolatedCodexHome(input.codexHomeDir, input.skills);
  }

  return { skillsDir, writtenSkills, extraEnv };
}
