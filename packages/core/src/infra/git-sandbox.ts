import { execa } from "execa";
import { GitSandboxError } from "../errors.js";

const GIT_IDENTITY_ENV = {
  GIT_AUTHOR_NAME: "Palladio Core",
  GIT_AUTHOR_EMAIL: "core@palladio.local",
  GIT_COMMITTER_NAME: "Palladio Core",
  GIT_COMMITTER_EMAIL: "core@palladio.local",
};

async function runGit(dir: string, args: string[]): Promise<string> {
  const result = await execa("git", args, {
    cwd: dir,
    reject: false,
    env: {
      ...process.env,
      ...GIT_IDENTITY_ENV,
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
 */
export async function initRepo(dir: string): Promise<void> {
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
    `-n`,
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
 * Create a new git worktree on a newly created branch starting from HEAD (or baseRef).
 */
export async function addWorktree(
  repoDir: string,
  worktreePath: string,
  branchName: string,
  baseRef = "HEAD",
): Promise<void> {
  await runGit(repoDir, ["worktree", "add", "-b", branchName, worktreePath, baseRef]);
}

/**
 * Create a detached read-only comparison git worktree pinned to a commit/ref without creating a branch.
 */
export async function addDetachedWorktree(
  repoDir: string,
  worktreePath: string,
  ref: string,
): Promise<void> {
  await runGit(repoDir, ["worktree", "add", "--detach", worktreePath, ref]);
}

/**
 * Remove a git worktree and prune stale administrative metadata.
 */
export async function removeWorktree(repoDir: string, worktreePath: string): Promise<void> {
  await runGit(repoDir, ["worktree", "remove", "--force", worktreePath]);
  await runGit(repoDir, ["worktree", "prune"]);
}

/**
 * Prune stale git worktree records.
 */
export async function pruneWorktrees(repoDir: string): Promise<void> {
  await runGit(repoDir, ["worktree", "prune"]);
}

/**
 * Return true if a local git branch exists.
 */
export async function branchExists(repoDir: string, branchName: string): Promise<boolean> {
  const result = await execa(
    "git",
    ["show-ref", "--verify", "--quiet", `refs/heads/${branchName}`],
    {
      cwd: repoDir,
      reject: false,
    },
  );
  return result.exitCode === 0;
}

/**
 * Delete a local git branch forcefully if it exists.
 */
export async function deleteBranch(repoDir: string, branchName: string): Promise<void> {
  if (await branchExists(repoDir, branchName)) {
    await runGit(repoDir, ["branch", "-D", branchName]);
  }
}

/**
 * List registered worktree paths in a repository.
 */
export async function listWorktrees(repoDir: string): Promise<string[]> {
  const stdout = await runGit(repoDir, ["worktree", "list", "--porcelain"]);
  return stdout
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length).trim());
}

/**
 * Merge a branch using --no-ff; throws GitSandboxError on conflict or merge error.
 */
export async function mergeBranchNoFf(
  repoDir: string,
  branchName: string,
  message: string,
): Promise<string> {
  await runGit(repoDir, ["merge", "--no-ff", "-m", message, branchName]);
  return getHeadSha(repoDir);
}

/**
 * Abort an in-progress conflicted merge if present.
 */
export async function abortMerge(repoDir: string): Promise<void> {
  await execa("git", ["merge", "--abort"], { cwd: repoDir, reject: false });
}

/**
 * Check whether an exact path changed between two commits or refs.
 */
export async function listChangedFilesBetweenRefs(
  repoDir: string,
  fromRef: string,
  toRef: string,
): Promise<{ added: string[]; modified: string[]; deleted: string[] }> {
  const stdout = await runGit(repoDir, ["diff", "--name-status", `${fromRef}..${toRef}`]);
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const [status, ...rest] = trimmed.split("\t");
    const filePath = rest.join("\t");
    if (!status || !filePath) {
      continue;
    }
    if (status.startsWith("A")) {
      added.push(filePath);
    } else if (status.startsWith("D")) {
      deleted.push(filePath);
    } else {
      modified.push(filePath);
    }
  }

  return { added, modified, deleted };
}

/**
 * Compute changed + untracked working files in a worktree relative to a base commit/ref without mutating the index.
 */
export async function listWorktreeDiffFromRef(
  worktreeDir: string,
  baseRef: string,
): Promise<{ added: string[]; modified: string[]; deleted: string[] }> {
  const diffResult = await listChangedFilesBetweenRefs(worktreeDir, baseRef, "HEAD").catch(() => ({
    added: [] as string[],
    modified: [] as string[],
    deleted: [] as string[],
  }));
  const workingStdout = await runGit(worktreeDir, ["diff", "--name-status", baseRef]);
  const untrackedStdout = await runGit(worktreeDir, ["ls-files", "--others", "--exclude-standard"]);

  const addedSet = new Set<string>(diffResult.added);
  const modifiedSet = new Set<string>(diffResult.modified);
  const deletedSet = new Set<string>(diffResult.deleted);

  for (const line of workingStdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const [status, ...rest] = trimmed.split("\t");
    const filePath = rest.join("\t");
    if (!status || !filePath) {
      continue;
    }
    if (status.startsWith("A")) {
      addedSet.add(filePath);
    } else if (status.startsWith("D")) {
      deletedSet.add(filePath);
    } else {
      modifiedSet.add(filePath);
    }
  }

  for (const line of untrackedStdout.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) {
      addedSet.add(trimmed);
    }
  }

  return {
    added: [...addedSet].sort(),
    modified: [...modifiedSet].filter((f) => !addedSet.has(f)).sort(),
    deleted: [...deletedSet].sort(),
  };
}
