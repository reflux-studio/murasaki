import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import { DesignSystemService, type ReleaseBump } from "../design-system/service.js";
import {
  DesignSystemValidationError,
  DraftAlreadyExistsError,
  DraftMergeConflictError,
  DraftNotFoundError,
  GovernanceError,
  InvalidDraftIdError,
} from "../errors.js";
import { writeFileAtomic } from "../infra/atomic-file.js";
import {
  abortMerge,
  addWorktree,
  branchExists,
  commitAll,
  countCommitsBetween,
  createAnnotatedTag,
  deleteBranch,
  getBranchConfig,
  getHeadSha,
  isMergeInProgress,
  listAnnotatedTagsWithMeta,
  listChangedFilesBetweenRefs,
  listConflictedFiles,
  listTags,
  listWorktreeEntries,
  mergeBranchSquash,
  mergeSquashNoCommit,
  pruneWorktrees,
  removeWorktree,
  resetHard,
  setBranchConfig,
  showFileAtRef,
  stageFiles,
  startMergeNoCommit,
} from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import type { ReleaseRecord } from "../schemas/design-system.js";
import { type DraftAssetKind, DraftIdSchema, type DraftRecord } from "../schemas/project.js";
import { trySemanticThreeWayMergeFile } from "./semantic-merge.js";

export interface DraftFaultInjection {
  afterWorktreeBeforeRegister?: () => Promise<void> | void;
  afterMergeBeforeCleanup?: () => Promise<void> | void;
}

export interface DraftServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  designSystemService?: DesignSystemService;
  faultInjection?: DraftFaultInjection;
}

export interface CreateDraftInput {
  id: string;
  title: string;
  description?: string;
}

export interface OpenDraftInput {
  kind: DraftAssetKind;
  assetId: string;
  title: string;
  id?: string;
  description?: string;
}

export interface FinalizeDraftInput {
  kind: DraftAssetKind;
  assetId: string;
  draftId: string;
  summary?: string;
  bump?: ReleaseBump;
  continueAfterConflict?: boolean;
}

export type FinalizeDraftResult =
  | {
      status: "finalized";
      kind: DraftAssetKind;
      assetId: string;
      draftId: string;
      mergeCommitSha: string;
      versionTag: string;
      changedFiles: {
        added: string[];
        modified: string[];
        deleted: string[];
      };
    }
  | {
      status: "conflict";
      kind: DraftAssetKind;
      assetId: string;
      draftId: string;
      worktreePath: string;
      conflictedFiles: string[];
    };

export interface MergeDraftResult {
  projectId: string;
  draftId: string;
  mergeCommitSha: string;
  versionTag?: string;
  changedFiles: {
    added: string[];
    modified: string[];
    deleted: string[];
  };
}

interface BranchMetadataPayload {
  title?: string;
  description?: string;
  createdAt?: string;
  baseCommitSha?: string;
}

function parseBranchMetadata(raw: string | undefined, fallbackId: string): BranchMetadataPayload {
  if (!raw?.trim()) {
    return { title: fallbackId, description: "" };
  }
  try {
    const parsed = JSON.parse(raw) as BranchMetadataPayload;
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {
    // Plain text fallback if branch description was set manually
  }
  return { title: raw.trim(), description: "" };
}

function generateDraftId(title: string, existingIds: Set<string>): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  for (let i = 0; i < 8; i++) {
    const suffix = randomUUID().slice(0, 6);
    const candidate = ascii ? `d-${ascii}-${suffix}` : `d-${suffix}`;
    if (!existingIds.has(candidate) && DraftIdSchema.safeParse(candidate).success) {
      return candidate;
    }
  }
  return `d-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

async function resolveThreeWayFileConflict(
  worktreePath: string,
  relFile: string,
): Promise<boolean> {
  const [baseText, oursText, theirsText] = await Promise.all([
    showFileAtRef(worktreePath, ":1", relFile).catch(() => null),
    showFileAtRef(worktreePath, ":2", relFile).catch(() => null),
    showFileAtRef(worktreePath, ":3", relFile).catch(() => null),
  ]);
  const res = trySemanticThreeWayMergeFile(relFile, baseText, oursText, theirsText);
  if (!res.ok) {
    return false;
  }
  await writeFileAtomic(path.join(worktreePath, relFile), res.mergedText);
  await stageFiles(worktreePath, [relFile]);
  return true;
}

/**
 * Pure deterministic service managing single-asset Drafts (Project or DesignSystem)
 * via encapsulated Git worktrees and `1 Draft = 1 Commit = 1 Tag` squash finalization.
 */
export class DraftService {
  readonly homeStore: HomeStore;
  readonly designSystemService: DesignSystemService;
  readonly projectService: ProjectService;
  private readonly faultInjection?: DraftFaultInjection;

  constructor(options: DraftServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.projectService =
      options.projectService ??
      new ProjectService({
        homeDir: options.homeDir,
        designSystemService: this.designSystemService,
      });
    this.faultInjection = options.faultInjection;
  }

  private getWorktreesDir(kind: DraftAssetKind, assetId: string): string {
    return kind === "design-system"
      ? this.homeStore.getDesignSystemWorktreesDir(assetId)
      : this.homeStore.getProjectWorktreesDir(assetId);
  }

  private async resolveRepoDir(kind: DraftAssetKind, assetId: string): Promise<string> {
    if (kind === "design-system") {
      const inspected = await this.designSystemService.inspect(assetId);
      return inspected.sandboxPath;
    }
    const project = await this.projectService.requireProjectEntry(assetId);
    return project.sandboxPath;
  }

  private async readActiveDraftsFromGit(
    kind: DraftAssetKind,
    assetId: string,
    repoDir: string,
  ): Promise<DraftRecord[]> {
    const entries = await listWorktreeEntries(repoDir);
    const records: DraftRecord[] = [];
    for (const entry of entries) {
      if (!entry.branch?.startsWith("draft/") || !existsSync(entry.path)) {
        continue;
      }
      const id = entry.branch.slice("draft/".length);
      if (!DraftIdSchema.safeParse(id).success) {
        continue;
      }
      const rawMeta = await getBranchConfig(repoDir, entry.branch, "description");
      const meta = parseBranchMetadata(rawMeta, id);
      const merging = await isMergeInProgress(entry.path).catch(() => false);
      const conflictFiles = merging
        ? await listConflictedFiles(entry.path).catch(() => [] as string[])
        : [];
      records.push({
        id,
        assetKind: kind,
        title: meta.title?.trim() || id,
        description: meta.description?.trim() ?? "",
        branch: entry.branch,
        worktreePath: entry.path,
        baseCommitSha: meta.baseCommitSha || entry.headSha || "HEAD",
        createdAt: meta.createdAt || new Date().toISOString(),
        status: "active",
        ...(conflictFiles.length > 0 ? { conflictFiles } : {}),
      });
    }
    void assetId;
    return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async requireActiveAssetDraft(
    kind: DraftAssetKind,
    assetId: string,
    draftId: string,
  ): Promise<DraftRecord> {
    const repoDir = await this.resolveRepoDir(kind, assetId);
    const active = await this.readActiveDraftsFromGit(kind, assetId, repoDir);
    const draft = active.find((item) => item.id === draftId);
    if (!draft) {
      throw new DraftNotFoundError(assetId, draftId);
    }
    return draft;
  }

  async requireActiveDraft(projectId: string, draftId: string): Promise<DraftRecord> {
    return this.requireActiveAssetDraft("project", projectId, draftId);
  }

  /**
   * Resolve either a specific active Draft worktree or the main asset directory.
   */
  async resolveAssetTargetDir(
    kind: DraftAssetKind,
    assetId: string,
    draftId?: string,
  ): Promise<{ dir: string; draft?: DraftRecord }> {
    const repoDir = await this.resolveRepoDir(kind, assetId);
    if (draftId !== undefined) {
      const draft = await this.requireActiveAssetDraft(kind, assetId, draftId);
      return { dir: draft.worktreePath, draft };
    }
    return { dir: repoDir };
  }

  async resolveTargetDir(
    projectId: string,
    draftId?: string,
  ): Promise<{ dir: string; draft?: DraftRecord }> {
    return this.resolveAssetTargetDir("project", projectId, draftId);
  }

  async openDraft(input: OpenDraftInput): Promise<DraftRecord> {
    const { kind, assetId } = input;
    const repoDir = await this.resolveRepoDir(kind, assetId);
    await pruneWorktrees(repoDir).catch(() => undefined);
    const existingActive = await this.readActiveDraftsFromGit(kind, assetId, repoDir);

    let draftId: string;
    if (input.id !== undefined) {
      const idCheck = DraftIdSchema.safeParse(input.id);
      if (!idCheck.success) {
        throw new InvalidDraftIdError(input.id);
      }
      draftId = idCheck.data;
    } else {
      draftId = generateDraftId(input.title, new Set(existingActive.map((d) => d.id)));
    }

    const worktreePath = path.join(this.getWorktreesDir(kind, assetId), draftId);
    if (existingActive.some((d) => d.id === draftId) || existsSync(worktreePath)) {
      throw new DraftAlreadyExistsError(assetId, draftId);
    }

    const branch = `draft/${draftId}`;
    const baseCommitSha = await getHeadSha(repoDir);
    const createdAt = new Date().toISOString();
    const normalizedTitle = input.title.replace(/\s+/g, " ").trim();
    const record: DraftRecord = {
      id: draftId,
      assetKind: kind,
      title: normalizedTitle || draftId,
      description: input.description?.trim() ?? "",
      branch,
      worktreePath,
      baseCommitSha,
      createdAt,
      status: "active",
    };

    try {
      await mkdir(path.dirname(worktreePath), { recursive: true });
      if (await branchExists(repoDir, branch)) {
        await deleteBranch(repoDir, branch).catch(() => undefined);
      }
      await addWorktree(repoDir, worktreePath, branch, baseCommitSha);
      await setBranchConfig(
        repoDir,
        branch,
        "description",
        JSON.stringify({
          title: record.title,
          description: record.description,
          createdAt,
          baseCommitSha,
        }),
      );
      const sourceModules = path.join(repoDir, "node_modules");
      const draftModules = path.join(worktreePath, "node_modules");
      if (existsSync(sourceModules) && !existsSync(draftModules)) {
        const statTarget = await lstat(draftModules).catch(() => null);
        if (statTarget?.isSymbolicLink()) {
          await unlink(draftModules).catch(() => undefined);
        }
        await symlink(sourceModules, draftModules, "junction");
      }
      await this.faultInjection?.afterWorktreeBeforeRegister?.();
      return record;
    } catch (error) {
      await removeWorktree(repoDir, worktreePath).catch(() => undefined);
      await deleteBranch(repoDir, branch).catch(() => undefined);
      await pruneWorktrees(repoDir).catch(() => undefined);
      await rm(worktreePath, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async create(projectId: string, input: CreateDraftInput): Promise<DraftRecord> {
    return this.openDraft({
      kind: "project",
      assetId: projectId,
      id: input.id,
      title: input.title,
      description: input.description,
    });
  }

  async listDrafts(
    kind: DraftAssetKind,
    assetId: string,
    options: { includeClosed?: boolean } = {},
  ): Promise<{
    kind: DraftAssetKind;
    assetId: string;
    activeDraftId: string | null;
    drafts: DraftRecord[];
  }> {
    const repoDir = await this.resolveRepoDir(kind, assetId);
    const active = await this.readActiveDraftsFromGit(kind, assetId, repoDir);
    if (!options.includeClosed) {
      return {
        kind,
        assetId,
        activeDraftId: null,
        drafts: active,
      };
    }

    const tags = await listAnnotatedTagsWithMeta(repoDir).catch(() => []);
    const archived: DraftRecord[] = tags.map((t) => {
      const safeId = `ver-${t.tag
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")}`.slice(0, 62);
      return {
        id: safeId,
        assetKind: kind,
        title: t.subject || t.tag,
        description: "",
        branch: `draft/${safeId}`,
        worktreePath: repoDir,
        baseCommitSha: t.sha || "HEAD",
        createdAt: t.createdAt || new Date().toISOString(),
        status: "merged",
        versionTag: t.tag,
        mergeCommitSha: t.sha || undefined,
        finalizedAt: t.createdAt || undefined,
      };
    });

    return {
      kind,
      assetId,
      activeDraftId: null,
      drafts: [...active, ...archived],
    };
  }

  async list(
    projectId: string,
    options: { includeClosed?: boolean } = {},
  ): Promise<{ projectId: string; activeDraftId: string | null; drafts: DraftRecord[] }> {
    const res = await this.listDrafts("project", projectId, options);
    return {
      projectId,
      activeDraftId: res.activeDraftId,
      drafts: res.drafts,
    };
  }

  async getDraft(kind: DraftAssetKind, assetId: string, draftId: string): Promise<DraftRecord> {
    return this.requireActiveAssetDraft(kind, assetId, draftId);
  }

  async switchAssetDraft(
    kind: DraftAssetKind,
    assetId: string,
    draftId: string | null,
  ): Promise<DraftRecord | null> {
    await this.resolveRepoDir(kind, assetId);
    if (draftId === null) {
      return null;
    }
    return this.requireActiveAssetDraft(kind, assetId, draftId);
  }

  async switch(projectId: string, draftId: string): Promise<DraftRecord> {
    const draft = await this.switchAssetDraft("project", projectId, draftId);
    if (!draft) {
      throw new DraftNotFoundError(projectId, draftId);
    }
    return draft;
  }

  async discardDraft(input: {
    kind: DraftAssetKind;
    assetId: string;
    draftId: string;
  }): Promise<DraftRecord> {
    const { kind, assetId, draftId } = input;
    const repoDir = await this.resolveRepoDir(kind, assetId);
    const draft = await this.requireActiveAssetDraft(kind, assetId, draftId);

    const draftNodeModules = path.join(draft.worktreePath, "node_modules");
    const statNm = await lstat(draftNodeModules).catch(() => null);
    if (statNm?.isSymbolicLink()) {
      await unlink(draftNodeModules).catch(() => undefined);
    }

    await abortMerge(draft.worktreePath).catch(() => undefined);
    await removeWorktree(repoDir, draft.worktreePath).catch(() => undefined);
    await deleteBranch(repoDir, draft.branch).catch(() => undefined);
    await pruneWorktrees(repoDir).catch(() => undefined);
    await rm(draft.worktreePath, { recursive: true, force: true }).catch(() => undefined);

    return {
      ...draft,
      assetKind: kind,
      status: "discarded",
      finalizedAt: new Date().toISOString(),
      conflictFiles: undefined,
    };
  }

  async discard(projectId: string, draftId: string): Promise<DraftRecord> {
    return this.discardDraft({ kind: "project", assetId: projectId, draftId });
  }

  /**
   * Pure deterministic squash-finalize (`1 Draft = 1 Commit = 1 Tag`).
   * Never calls any LLM; on merge conflict `main` remains completely untouched and conflicts
   * are returned inside `draft.worktreePath` so the Agent can resolve them and retry with
   * `continueAfterConflict: true`.
   */
  async finalizeDraft(input: FinalizeDraftInput): Promise<FinalizeDraftResult> {
    const { kind, assetId, draftId } = input;
    const repoDir = await this.resolveRepoDir(kind, assetId);
    const draft = await this.requireActiveAssetDraft(kind, assetId, draftId);

    const preMergeMainSha = await getHeadSha(repoDir);
    const commitMsg = input.summary?.trim() || `${draft.title} (${draftId})`;

    // Keep transient node_modules symlink out of git staging
    const draftNodeModules = path.join(draft.worktreePath, "node_modules");
    const statNm = await lstat(draftNodeModules).catch(() => null);
    if (statNm?.isSymbolicLink()) {
      await unlink(draftNodeModules).catch(() => undefined);
    }

    // Phase 1: Sync main into draft worktree so conflicts NEVER touch main
    if (input.continueAfterConflict) {
      if (!(await isMergeInProgress(draft.worktreePath))) {
        throw new GovernanceError(
          "NO_MERGE_CONFLICT_IN_PROGRESS",
          "Cannot use continueAfterConflict: true when no merge conflict is in progress in this Draft worktree.",
        );
      }
      const remaining = await listConflictedFiles(draft.worktreePath).catch(() => [] as string[]);
      if (remaining.length > 0) {
        return {
          status: "conflict",
          kind,
          assetId,
          draftId,
          worktreePath: draft.worktreePath,
          conflictedFiles: remaining,
        };
      }
      await commitAll(draft.worktreePath, "chore(draft): resolve merge conflicts");
    } else {
      await commitAll(draft.worktreePath, commitMsg);
      const behindCount = await countCommitsBetween(repoDir, draft.branch, "main").catch(() => 0);
      if (behindCount > 0) {
        const mergeAttempt = await startMergeNoCommit(draft.worktreePath, "main");
        if (mergeAttempt.conflicted) {
          for (const relFile of mergeAttempt.conflictedFiles) {
            await resolveThreeWayFileConflict(draft.worktreePath, relFile);
          }
          const remaining = await listConflictedFiles(draft.worktreePath).catch(
            () => [] as string[],
          );
          if (remaining.length > 0) {
            return {
              status: "conflict",
              kind,
              assetId,
              draftId,
              worktreePath: draft.worktreePath,
              conflictedFiles: remaining,
            };
          }
        }
        await commitAll(draft.worktreePath, "chore(draft): sync official baseline");
      }
    }

    const draftHeadSha = await getHeadSha(draft.worktreePath);
    const changedFiles = await listChangedFilesBetweenRefs(repoDir, preMergeMainSha, draftHeadSha);

    // Phase 2: Squash draft branch into main as 1 commit + 1 version tag
    let mergeCommitSha: string;
    let versionTag: string;

    if (kind === "design-system") {
      const validation = await this.designSystemService.validate(assetId, {
        dirOverride: draft.worktreePath,
      });
      if (!validation.valid) {
        throw new DesignSystemValidationError(assetId, validation.issues);
      }

      try {
        await mergeSquashNoCommit(repoDir, draft.branch);
        const released = await this.designSystemService.release(assetId, {
          bump: input.bump ?? "minor",
          notes: commitMsg,
        });
        mergeCommitSha = released.commitSha;
        versionTag = released.tag;
        await this.faultInjection?.afterMergeBeforeCleanup?.();
      } catch (error) {
        await abortMerge(repoDir).catch(() => undefined);
        await resetHard(repoDir, preMergeMainSha).catch(() => undefined);
        throw error;
      }
    } else {
      try {
        const existingTags = await listTags(repoDir);
        const latestVer = existingTags
          .map((t) => t.replace(/^v/, ""))
          .filter((v) => semver.valid(v) !== null)
          .sort(semver.compare)
          .pop();
        const nextVer = latestVer ? semver.inc(latestVer, input.bump ?? "patch") : "0.1.0";
        versionTag = `v${nextVer ?? "0.1.0"}`;

        mergeCommitSha = await mergeBranchSquash(repoDir, draft.branch, commitMsg);
        await createAnnotatedTag(repoDir, versionTag, commitMsg);
        await this.faultInjection?.afterMergeBeforeCleanup?.();
      } catch (error) {
        await abortMerge(repoDir).catch(() => undefined);
        await resetHard(repoDir, preMergeMainSha).catch(() => undefined);
        throw new DraftMergeConflictError(assetId, draftId, {
          cause: error instanceof Error ? error.message : String(error),
        });
      }
    }

    // Phase 3: Destroy temporary worktree & branch; branch config auto-cleans
    await removeWorktree(repoDir, draft.worktreePath).catch(() => undefined);
    await deleteBranch(repoDir, draft.branch).catch(() => undefined);
    await pruneWorktrees(repoDir).catch(() => undefined);
    await rm(draft.worktreePath, { recursive: true, force: true }).catch(() => undefined);

    return {
      status: "finalized",
      kind,
      assetId,
      draftId,
      mergeCommitSha,
      versionTag,
      changedFiles,
    };
  }

  async merge(
    projectId: string,
    draftId: string,
    options: { message?: string; bump?: ReleaseBump } = {},
  ): Promise<MergeDraftResult> {
    const res = await this.finalizeDraft({
      kind: "project",
      assetId: projectId,
      draftId,
      summary: options.message,
      bump: options.bump,
    });
    if (res.status === "conflict") {
      // Legacy callers expect DraftMergeConflictError & clean worktree state
      const draft = await this.getDraft("project", projectId, draftId);
      await abortMerge(draft.worktreePath).catch(() => undefined);
      throw new DraftMergeConflictError(projectId, draftId, {
        conflictedFiles: res.conflictedFiles,
      });
    }
    return {
      projectId,
      draftId,
      mergeCommitSha: res.mergeCommitSha,
      versionTag: res.versionTag,
      changedFiles: res.changedFiles,
    };
  }

  async listAssetVersions(kind: DraftAssetKind, assetId: string): Promise<ReleaseRecord[]> {
    if (kind === "design-system") {
      return this.designSystemService.listVersions(assetId);
    }
    const repoDir = await this.resolveRepoDir("project", assetId);
    const tags = await listAnnotatedTagsWithMeta(repoDir).catch(() => []);
    return tags
      .map((item) => {
        const version = item.tag.replace(/^v/, "");
        return { ...item, version };
      })
      .filter((item) => semver.valid(item.version) !== null)
      .sort((a, b) => semver.compare(a.version, b.version))
      .map((item) => ({
        version: item.version,
        tag: item.tag,
        releasedAt: item.createdAt,
        notes: item.subject,
      }));
  }
}
