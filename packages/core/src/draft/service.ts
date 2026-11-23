import { existsSync } from "node:fs";
import { lstat, mkdir, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import {
  DraftAlreadyExistsError,
  DraftMergeConflictError,
  DraftNotFoundError,
  InvalidDraftIdError,
} from "../errors.js";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import {
  abortMerge,
  addWorktree,
  commitAll,
  deleteBranch,
  getHeadSha,
  listChangedFilesBetweenRefs,
  mergeBranchNoFf,
  pruneWorktrees,
  removeWorktree,
  resetHard,
} from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import {
  DraftIdSchema,
  type DraftRecord,
  type ProjectDraftState,
  ProjectDraftStateSchema,
} from "../schemas/project.js";

export interface DraftFaultInjection {
  afterWorktreeBeforeRegister?: () => Promise<void> | void;
  afterMergeBeforeCleanup?: () => Promise<void> | void;
}

export interface DraftServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  faultInjection?: DraftFaultInjection;
}

export interface CreateDraftInput {
  id: string;
  title: string;
  description?: string;
}

export interface MergeDraftResult {
  projectId: string;
  draftId: string;
  mergeCommitSha: string;
  changedFiles: {
    added: string[];
    modified: string[];
    deleted: string[];
  };
}

function emptyDraftState(projectId: string): ProjectDraftState {
  return {
    schemaVersion: "1",
    projectId,
    activeDraftId: null,
    drafts: {},
  };
}

/**
 * Core service managing isolated requirement Drafts via encapsulated Git worktrees.
 */
export class DraftService {
  readonly homeStore: HomeStore;
  readonly projectService: ProjectService;
  private readonly faultInjection?: DraftFaultInjection;

  constructor(options: DraftServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.faultInjection = options.faultInjection;
  }

  private async readState(projectId: string): Promise<ProjectDraftState> {
    const statePath = this.homeStore.getDraftStatePath(projectId);
    if (!existsSync(statePath)) {
      return emptyDraftState(projectId);
    }
    const raw = await readJsonFile(statePath);
    return ProjectDraftStateSchema.parse(raw);
  }

  private async writeState(projectId: string, state: ProjectDraftState): Promise<void> {
    await writeJsonAtomic(this.homeStore.getDraftStatePath(projectId), state);
  }

  async requireActiveDraft(projectId: string, draftId: string): Promise<DraftRecord> {
    await this.projectService.requireProjectEntry(projectId);
    const state = await this.readState(projectId);
    const draft = state.drafts[draftId];
    if (draft?.status !== "active" || !existsSync(draft.worktreePath)) {
      throw new DraftNotFoundError(projectId, draftId);
    }
    return draft;
  }

  /**
   * Resolve either a specific active Draft worktree or the main Project sandbox.
   */
  async resolveTargetDir(
    projectId: string,
    draftId?: string,
  ): Promise<{ dir: string; draft?: DraftRecord }> {
    const project = await this.projectService.requireProjectEntry(projectId);
    if (draftId !== undefined) {
      const draft = await this.requireActiveDraft(projectId, draftId);
      return { dir: draft.worktreePath, draft };
    }
    return { dir: project.sandboxPath };
  }

  async create(projectId: string, input: CreateDraftInput): Promise<DraftRecord> {
    const idCheck = DraftIdSchema.safeParse(input.id);
    if (!idCheck.success) {
      throw new InvalidDraftIdError(input.id);
    }

    const draftId = idCheck.data;
    const project = await this.projectService.requireProjectEntry(projectId);
    const state = await this.readState(projectId);
    const existing = state.drafts[draftId];
    const worktreePath = path.join(this.homeStore.getProjectWorktreesDir(projectId), draftId);

    if (existing?.status === "active" || existsSync(worktreePath)) {
      throw new DraftAlreadyExistsError(projectId, draftId);
    }

    const branch = `draft/${draftId}`;
    const baseCommitSha = await getHeadSha(project.sandboxPath);
    const record: DraftRecord = {
      id: draftId,
      title: input.title,
      description: input.description?.trim() ?? "",
      branch,
      worktreePath,
      baseCommitSha,
      createdAt: new Date().toISOString(),
      status: "active",
    };

    try {
      await mkdir(path.dirname(worktreePath), { recursive: true });
      await deleteBranch(project.sandboxPath, branch).catch(() => undefined);
      await addWorktree(project.sandboxPath, worktreePath, branch, baseCommitSha);
      const sourceModules = path.join(project.sandboxPath, "node_modules");
      const draftModules = path.join(worktreePath, "node_modules");
      if (existsSync(sourceModules) && !existsSync(draftModules)) {
        const statTarget = await lstat(draftModules).catch(() => null);
        if (statTarget?.isSymbolicLink()) {
          await unlink(draftModules).catch(() => undefined);
        }
        await symlink(sourceModules, draftModules, "junction");
      }
      await this.faultInjection?.afterWorktreeBeforeRegister?.();

      const nextState: ProjectDraftState = {
        ...state,
        activeDraftId: draftId,
        drafts: {
          ...state.drafts,
          [draftId]: record,
        },
      };
      await this.writeState(projectId, nextState);
      return record;
    } catch (error) {
      await removeWorktree(project.sandboxPath, worktreePath).catch(() => undefined);
      await deleteBranch(project.sandboxPath, branch).catch(() => undefined);
      await pruneWorktrees(project.sandboxPath).catch(() => undefined);
      await rm(worktreePath, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async list(
    projectId: string,
    options: { includeClosed?: boolean } = {},
  ): Promise<{ projectId: string; activeDraftId: string | null; drafts: DraftRecord[] }> {
    await this.projectService.requireProjectEntry(projectId);
    const state = await this.readState(projectId);
    const allDrafts = Object.values(state.drafts).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
    const drafts = options.includeClosed
      ? allDrafts
      : allDrafts.filter((draft) => draft.status === "active");
    return {
      projectId,
      activeDraftId: state.activeDraftId,
      drafts,
    };
  }

  async switch(projectId: string, draftId: string): Promise<DraftRecord> {
    const draft = await this.requireActiveDraft(projectId, draftId);
    const state = await this.readState(projectId);
    await this.writeState(projectId, {
      ...state,
      activeDraftId: draftId,
    });
    return draft;
  }

  async discard(projectId: string, draftId: string): Promise<DraftRecord> {
    const project = await this.projectService.requireProjectEntry(projectId);
    const draft = await this.requireActiveDraft(projectId, draftId);
    const state = await this.readState(projectId);

    const draftNodeModules = path.join(draft.worktreePath, "node_modules");
    const statNm = await lstat(draftNodeModules).catch(() => null);
    if (statNm?.isSymbolicLink()) {
      await unlink(draftNodeModules).catch(() => undefined);
    }

    await removeWorktree(project.sandboxPath, draft.worktreePath).catch(() => undefined);
    await deleteBranch(project.sandboxPath, draft.branch).catch(() => undefined);
    await pruneWorktrees(project.sandboxPath).catch(() => undefined);
    await rm(draft.worktreePath, { recursive: true, force: true }).catch(() => undefined);

    const updated: DraftRecord = { ...draft, status: "discarded" };
    await this.writeState(projectId, {
      ...state,
      activeDraftId: state.activeDraftId === draftId ? null : state.activeDraftId,
      drafts: {
        ...state.drafts,
        [draftId]: updated,
      },
    });
    return updated;
  }

  async merge(
    projectId: string,
    draftId: string,
    options: { message?: string } = {},
  ): Promise<MergeDraftResult> {
    const project = await this.projectService.requireProjectEntry(projectId);
    const draft = await this.requireActiveDraft(projectId, draftId);
    const state = await this.readState(projectId);

    const preMergeMainSha = await getHeadSha(project.sandboxPath);
    const commitMsg = options.message?.trim() || `feat(draft): ${draft.title} (${draftId})`;

    // Remove transient symlinked node_modules if present so it is never staged across merges
    const draftNodeModules = path.join(draft.worktreePath, "node_modules");
    const statNm = await lstat(draftNodeModules).catch(() => null);
    if (statNm?.isSymbolicLink()) {
      await unlink(draftNodeModules).catch(() => undefined);
    }

    await commitAll(draft.worktreePath, commitMsg);
    const draftHeadSha = await getHeadSha(draft.worktreePath);
    const changedFiles = await listChangedFilesBetweenRefs(
      project.sandboxPath,
      preMergeMainSha,
      draftHeadSha,
    );

    let mergeCommitSha: string;
    try {
      mergeCommitSha = await mergeBranchNoFf(project.sandboxPath, draft.branch, commitMsg);
      await this.faultInjection?.afterMergeBeforeCleanup?.();
    } catch (error) {
      await abortMerge(project.sandboxPath).catch(() => undefined);
      await resetHard(project.sandboxPath, preMergeMainSha).catch(() => undefined);
      throw new DraftMergeConflictError(projectId, draftId, {
        cause: error instanceof Error ? error.message : String(error),
      });
    }

    await removeWorktree(project.sandboxPath, draft.worktreePath).catch(() => undefined);
    await deleteBranch(project.sandboxPath, draft.branch).catch(() => undefined);
    await pruneWorktrees(project.sandboxPath).catch(() => undefined);
    await rm(draft.worktreePath, { recursive: true, force: true }).catch(() => undefined);

    await this.writeState(projectId, {
      ...state,
      activeDraftId: state.activeDraftId === draftId ? null : state.activeDraftId,
      drafts: {
        ...state.drafts,
        [draftId]: { ...draft, status: "merged" },
      },
    });

    return {
      projectId,
      draftId,
      mergeCommitSha,
      changedFiles,
    };
  }
}
