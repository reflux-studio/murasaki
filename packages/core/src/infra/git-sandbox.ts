import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { GitSandboxError } from "../errors.js";

const GIT_IDENTITY_ENV = {
  GIT_AUTHOR_NAME: "Murasaki",
  GIT_AUTHOR_EMAIL: "studio@murasaki.local",
  GIT_COMMITTER_NAME: "Murasaki",
  GIT_COMMITTER_EMAIL: "studio@murasaki.local",
};

const CHECKPOINT_REF_PREFIX = "refs/murasaki/checkpoints/";
const DEFAULT_MAX_CHECKPOINTS = 30;

/**
 * Maps workspace working-tree paths to their physically isolated external `.git` directory
 * (e.g. `~/.murasaki/git-stores/project-<id>.git`), ensuring zero `.git` exists in workspaces.
 */
const externalGitDirRegistry = new Map<string, string>();

export function registerExternalGitDir(workTreeDir: string, gitDir: string): void {
  externalGitDirRegistry.set(path.resolve(workTreeDir), path.resolve(gitDir));
}

export function unregisterExternalGitDir(workTreeDir: string): void {
  externalGitDirRegistry.delete(path.resolve(workTreeDir));
}

/**
 * Resolve the external git-dir for a workspace working tree when `.git` is physically isolated.
 * Checks explicit registrations first, then falls back to deterministic `<homeDir>/git-stores/` layout.
 */
export function resolveExternalGitDir(workTreeDir: string): string | null {
  const absWorkTree = path.resolve(workTreeDir);
  if (existsSync(path.join(absWorkTree, ".git"))) {
    return null;
  }

  const registered = externalGitDirRegistry.get(absWorkTree);
  if (registered && existsSync(registered)) {
    return registered;
  }

  // Deterministic layout: <homeDir>/(projects|design-systems)/<id>/main -> <homeDir>/git-stores/<kind>-<id>.git
  if (path.basename(absWorkTree) === "main") {
    const workspaceDir = path.dirname(absWorkTree);
    const id = path.basename(workspaceDir);
    const groupDir = path.dirname(workspaceDir);
    const groupName = path.basename(groupDir);
    if (groupName === "projects" || groupName === "design-systems") {
      const parentOfGroup = path.dirname(groupDir);
      const homeDir =
        path.basename(parentOfGroup) === ".trash" ? path.dirname(parentOfGroup) : parentOfGroup;
      const assetKind = groupName === "projects" ? "project" : "design-system";
      const candidate = path.join(homeDir, "git-stores", `${assetKind}-${id}.git`);
      if (existsSync(candidate)) {
        externalGitDirRegistry.set(absWorkTree, candidate);
        return candidate;
      }
    }
  }

  return null;
}

function buildGitArgs(dir: string, args: string[], explicitGitDir?: string): string[] {
  const gitDir = explicitGitDir ? path.resolve(explicitGitDir) : resolveExternalGitDir(dir);
  if (!gitDir) {
    return args;
  }
  return ["--git-dir", gitDir, "--work-tree", path.resolve(dir), ...args];
}

async function runGit(
  dir: string,
  args: string[],
  extraEnv: Record<string, string> = {},
  explicitGitDir?: string,
): Promise<string> {
  const finalArgs = buildGitArgs(dir, args, explicitGitDir);
  const result = await execa("git", finalArgs, {
    cwd: dir,
    reject: false,
    env: {
      ...process.env,
      ...GIT_IDENTITY_ENV,
      ...extraEnv,
    },
  });

  if (result.exitCode !== 0) {
    throw new GitSandboxError(`Git command failed: git ${args.join(" ")}`, {
      cwd: dir,
      exitCode: result.exitCode,
      stderr: result.stderr,
      stdout: result.stdout,
    });
  }

  return result.stdout;
}

/**
 * Initialize an isolated local git repository with deterministic main branch and identity.
 * When `options.gitDir` is provided, `.git` is stored physically outside the working tree.
 */
export async function initRepo(dir: string, options: { gitDir?: string } = {}): Promise<void> {
  if (options.gitDir) {
    const absGitDir = path.resolve(options.gitDir);
    await mkdir(absGitDir, { recursive: true });
    registerExternalGitDir(dir, absGitDir);
    await runGit(dir, ["init", "-b", "main"], {}, absGitDir);
    await runGit(dir, ["config", "user.name", GIT_IDENTITY_ENV.GIT_AUTHOR_NAME], {}, absGitDir);
    await runGit(dir, ["config", "user.email", GIT_IDENTITY_ENV.GIT_AUTHOR_EMAIL], {}, absGitDir);
    return;
  }
  await runGit(dir, ["init", "-b", "main"]);
  await runGit(dir, ["config", "user.name", GIT_IDENTITY_ENV.GIT_AUTHOR_NAME]);
  await runGit(dir, ["config", "user.email", GIT_IDENTITY_ENV.GIT_AUTHOR_EMAIL]);
}

/**
 * Return true when the working tree has staged, modified, or untracked changes.
 */
export async function hasWorkingChanges(dir: string): Promise<boolean> {
  const stdout = await runGit(dir, ["status", "--porcelain"]);
  return stdout.trim().length > 0;
}

/**
 * List changed (modified, added, untracked) relative file paths in the working tree.
 */
export async function listChangedWorkingFiles(dir: string): Promise<string[]> {
  const stdout = await runGit(dir, ["status", "--porcelain"]).catch(() => "");
  return stdout
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length >= 4)
    .map((line) =>
      line
        .slice(3)
        .trim()
        .replace(/^"(.*)"$/, "$1"),
    )
    .filter((p) => p.length > 0)
    .sort();
}

/**
 * Return a bounded diff summary of the working tree against HEAD for lightweight summary generation.
 */
export async function getWorkingDiffSummary(dir: string, maxChars = 6000): Promise<string> {
  const [statOut, diffOut] = await Promise.all([
    runGit(dir, ["diff", "--stat", "HEAD"]).catch(() => ""),
    runGit(dir, ["diff", "--unified=2", "HEAD"]).catch(() => ""),
  ]);
  const combined = [statOut.trim(), diffOut.trim()].filter(Boolean).join("\n\n");
  if (combined.length <= maxChars) return combined;
  const headBudget = Math.floor(maxChars * 0.8);
  const tailBudget = maxChars - headBudget;
  return `${combined.slice(0, headBudget)}\n…[truncated]…\n${combined.slice(combined.length - tailBudget)}`;
}

/**
 * Stage all working tree changes and create a commit, returning the resulting HEAD SHA.
 */
export async function commitAll(dir: string, message: string): Promise<string> {
  await runGit(dir, ["add", "-A"]);
  if (await hasWorkingChanges(dir)) {
    await runGit(dir, ["commit", "-m", message]);
  }
  return getHeadSha(dir);
}

/**
 * Create an annotated git tag pointing to HEAD.
 */
export async function createAnnotatedTag(dir: string, tag: string, message: string): Promise<void> {
  await runGit(dir, ["tag", "-a", tag, "-m", message]);
}

/**
 * Delete a tag if it exists.
 */
export async function deleteTag(dir: string, tag: string): Promise<void> {
  const existing = await listTags(dir);
  if (existing.includes(tag)) {
    await runGit(dir, ["tag", "-d", tag]);
  }
}

/**
 * List tags sorted by version-aware refname order.
 */
export async function listTags(dir: string): Promise<string[]> {
  const stdout = await runGit(dir, ["tag", "-l", "--sort=v:refname"]);
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Resolve the current HEAD commit SHA.
 */
export async function getHeadSha(dir: string): Promise<string> {
  const stdout = await runGit(dir, ["rev-parse", "HEAD"]);
  return stdout.trim();
}

/**
 * Resolve a git ref (branch, tag, or commit) to its full SHA.
 */
export async function resolveRefSha(dir: string, ref: string): Promise<string> {
  const stdout = await runGit(dir, ["rev-parse", "--verify", ref]);
  return stdout.trim();
}

/**
 * List recent commits in chronological order (newest first).
 */
export async function listRecentCommits(
  dir: string,
  limit = 15,
): Promise<Array<{ sha: string; shortSha: string; subject: string; committedAt: string }>> {
  const stdout = await runGit(dir, [
    "log",
    "-n",
    String(limit),
    "--format=%H%x1f%h%x1f%s%x1f%cI",
  ]).catch(() => "");
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [sha = "", shortSha = "", subject = "", committedAt = ""] = line.split("\x1f");
      return { sha, shortSha, subject, committedAt };
    })
    .filter((c) => c.sha.length > 0);
}

export interface DetailedGitCommit {
  sha: string;
  shortSha: string;
  subject: string;
  body: string;
  committedAt: string;
  tags: string[];
}

/**
 * List recent commits including full commit body (newest first).
 */
export async function listDetailedCommits(dir: string, limit = 30): Promise<DetailedGitCommit[]> {
  const stdout = await runGit(dir, [
    "log",
    "-n",
    String(limit),
    "--format=%H%x1f%h%x1f%s%x1f%b%x1f%cI%x1f%D%x1e",
  ]).catch(() => "");
  return stdout
    .split("\x1e")
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .map((chunk) => {
      const [sha = "", shortSha = "", subject = "", body = "", committedAt = "", decorations = ""] =
        chunk.split("\x1f");
      const tags = decorations
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.startsWith("tag: "))
        .map((part) => part.slice(5).trim())
        .filter(Boolean);
      return {
        sha: sha.trim(),
        shortSha: shortSha.trim(),
        subject: subject.trim(),
        body: body.trim(),
        committedAt: committedAt.trim(),
        tags,
      };
    })
    .filter((c) => c.sha.length > 0);
}

/**
 * Capture a non-invasive working-tree snapshot under hidden `refs/murasaki/checkpoints/*`
 * using a temporary GIT_INDEX_FILE so the real index and `git log` are never mutated.
 */
export async function createAutoCheckpoint(
  dir: string,
  label: string,
  maxKeep = DEFAULT_MAX_CHECKPOINTS,
): Promise<{ ref: string; sha: string; label: string; createdAt: string }> {
  const headSha = await getHeadSha(dir);
  const tmpIndex = path.join(os.tmpdir(), `murasaki-cp-index-${randomUUID().slice(0, 12)}`);
  const createdAt = new Date().toISOString();
  try {
    const env = { GIT_INDEX_FILE: tmpIndex };
    await runGit(dir, ["read-tree", headSha], env);
    await runGit(dir, ["add", "-A"], env);
    const treeSha = (await runGit(dir, ["write-tree"], env)).trim();
    const commitSha = (
      await runGit(dir, ["commit-tree", treeSha, "-p", headSha, "-m", label], env)
    ).trim();
    const refName = `${CHECKPOINT_REF_PREFIX}${Date.now()}-${randomUUID().slice(0, 6)}`;
    await runGit(dir, ["update-ref", refName, commitSha]);
    await pruneAutoCheckpoints(dir, maxKeep);
    return { ref: refName, sha: commitSha, label, createdAt };
  } finally {
    await rm(tmpIndex, { force: true }).catch(() => undefined);
  }
}

export interface AutoCheckpointEntry {
  ref: string;
  sha: string;
  shortSha: string;
  label: string;
  createdAt: string;
}

/**
 * List hidden auto-checkpoint refs sorted newest first.
 */
export async function listAutoCheckpoints(
  dir: string,
  limit = DEFAULT_MAX_CHECKPOINTS,
): Promise<AutoCheckpointEntry[]> {
  const stdout = await runGit(dir, [
    "for-each-ref",
    "--sort=-committerdate",
    `--count=${limit}`,
    "--format=%(refname)%09%(objectname)%09%(objectname:short)%09%(subject)%09%(committerdate:iso-strict)",
    CHECKPOINT_REF_PREFIX,
  ]).catch(() => "");

  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [ref = "", sha = "", shortSha = "", label = "", createdAt = ""] = line.split("\t");
      return { ref, sha, shortSha, label, createdAt };
    })
    .filter((entry) => entry.ref.length > 0 && entry.sha.length > 0);
}

/**
 * Keep only the most recent `maxKeep` hidden auto-checkpoint refs.
 */
export async function pruneAutoCheckpoints(
  dir: string,
  maxKeep = DEFAULT_MAX_CHECKPOINTS,
): Promise<void> {
  const all = await listAutoCheckpoints(dir, 500);
  if (all.length <= maxKeep) return;
  for (const stale of all.slice(maxKeep)) {
    await runGit(dir, ["update-ref", "-d", stale.ref]).catch(() => undefined);
  }
}

/**
 * Restore the working tree to match the exact tree of `ref` (milestone SHA or checkpoint ref),
 * removing extra untracked files while preserving `.git/` and `.murasaki/` runtime metadata.
 */
export async function restoreTreeFromRef(dir: string, ref: string): Promise<string> {
  const targetSha = await resolveRefSha(dir, ref);
  await runGit(dir, ["reset", "--hard", targetSha]);
  await runGit(dir, ["clean", "-fd", "-e", ".murasaki"]);
  return targetSha;
}

/**
 * Materialize the exact tracked tree of `ref` from `sourceRepoDir` into `destDir`
 * without touching `sourceRepoDir`'s working tree or index.
 */
export async function exportTreeAtRef(
  sourceRepoDir: string,
  ref: string,
  destDir: string,
): Promise<string> {
  const targetSha = await resolveRefSha(sourceRepoDir, ref);
  const resolvedGitDir = resolveExternalGitDir(sourceRepoDir) ?? path.join(sourceRepoDir, ".git");
  const tmpIndex = path.join(os.tmpdir(), `murasaki-export-idx-${randomUUID().slice(0, 12)}`);
  try {
    const env = { GIT_INDEX_FILE: tmpIndex };
    const result1 = await execa(
      "git",
      ["--git-dir", resolvedGitDir, "--work-tree", destDir, "read-tree", targetSha],
      {
        cwd: sourceRepoDir,
        reject: false,
        env: { ...process.env, ...GIT_IDENTITY_ENV, ...env },
      },
    );
    if (result1.exitCode !== 0) {
      throw new GitSandboxError("Git command failed: read-tree", {
        stderr: result1.stderr,
      });
    }
    const result2 = await execa(
      "git",
      ["--git-dir", resolvedGitDir, "--work-tree", destDir, "checkout-index", "-a", "-f"],
      {
        cwd: sourceRepoDir,
        reject: false,
        env: { ...process.env, ...GIT_IDENTITY_ENV, ...env },
      },
    );
    if (result2.exitCode !== 0) {
      throw new GitSandboxError("Git command failed: checkout-index", {
        stderr: result2.stderr,
      });
    }
    return targetSha;
  } finally {
    await rm(tmpIndex, { force: true }).catch(() => undefined);
  }
}

/**
 * Reset index and working tree to a target commit SHA.
 */
export async function resetHard(dir: string, sha: string): Promise<void> {
  await runGit(dir, ["reset", "--hard", sha]);
}

/**
 * Move HEAD and unstage index back to a target commit SHA while preserving working tree edits.
 */
export async function resetMixed(dir: string, sha: string): Promise<void> {
  await runGit(dir, ["reset", "--mixed", sha]);
}

/**
 * Read a file at a specific git ref without touching the working tree.
 */
export async function showFileAtRef(dir: string, ref: string, relPath: string): Promise<string> {
  const normalized = relPath.split("\\").join("/");
  return runGit(dir, ["show", `${ref}:${normalized}`]);
}

/**
 * List every tracked file in the repository at a specific git ref.
 */
export async function listAllFilesAtRef(dir: string, ref: string): Promise<string[]> {
  const stdout = await runGit(dir, ["ls-tree", "-r", "--name-only", ref]);
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * List file paths inside a directory at a specific git ref.
 */
export async function listFilesInDirAtRef(
  dir: string,
  ref: string,
  relDir: string,
): Promise<string[]> {
  const normalized = relDir.split("\\").join("/").replace(/\/+$/, "");
  const stdout = await runGit(dir, ["ls-tree", "-r", "--name-only", ref, "--", normalized]);
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Count commits reachable from `toRef` that are not reachable from `fromRef`.
 */
export async function countCommitsBetween(
  dir: string,
  fromRef: string,
  toRef: string,
): Promise<number> {
  const stdout = await runGit(dir, ["rev-list", "--count", `${fromRef}..${toRef}`]);
  return Number.parseInt(stdout.trim(), 10) || 0;
}
