import { existsSync } from "node:fs";
import { mkdir, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { type AuditReport, AuditService } from "../audit/service.js";
import { DraftService } from "../draft/service.js";
import {
  GovernanceService,
  type PromoteGovernanceInput,
  type PromoteGovernanceResult,
} from "../governance/service.js";
import {
  addDetachedWorktree,
  getHeadSha,
  listChangedFilesBetweenRefs,
  listRecentCommits,
  listTags,
  listWorktreeDiffFromRef,
  pruneWorktrees,
  removeWorktree,
  resolveRefSha,
} from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import { PreviewRuntimeManager } from "../runtime/preview-server.js";
import type { DomNodeSnapshot } from "./source-resolver.js";

export interface ReviewDiffServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  draftService?: DraftService;
  auditService?: AuditService;
  governanceService?: GovernanceService;
  previewManager?: PreviewRuntimeManager;
}

export interface ReviewRefOption {
  id: string;
  kind: "draft" | "branch" | "tag" | "commit";
  ref: string;
  label: string;
  description?: string;
}

export interface StartReviewSessionInput {
  projectId: string;
  draftId?: string;
  baseRefId?: string;
  targetRefId?: string;
  route?: string;
  runTypecheck?: boolean;
}

export interface ReviewSessionInfo {
  sessionId: string;
  projectId: string;
  draftId: string | null;
  route: string;
  baseRefId: string;
  targetRefId: string;
  baseLabel: string;
  targetLabel: string;
  canMergeDraft: boolean;
  v1Key: string;
  v2Key: string;
  v1Url: string;
  v2Url: string;
  v1Port: number;
  v2Port: number;
  v1Pid: number;
  v2Pid: number;
  v1WorktreePath: string;
  v2WorktreePath: string;
  baseCommitSha: string;
  changedFiles: {
    added: string[];
    modified: string[];
    deleted: string[];
  };
  auditReport: AuditReport;
}

export interface DomDiffEntry {
  selector: string;
  kind: "added" | "modified" | "removed";
  componentName?: string;
  beforeText?: string;
  afterText?: string;
}

export interface DomDiffResult {
  added: string[];
  modified: string[];
  removed: string[];
  entries: DomDiffEntry[];
}

export interface CompleteReviewAndMergeInput {
  projectId: string;
  draftId: string;
  promotions?: PromoteGovernanceInput[];
  mergeMessage?: string;
  stopServers?: boolean;
}

export interface CompleteReviewAndMergeResult {
  promotionResults: PromoteGovernanceResult[];
  mergeCommitSha: string;
  changedFiles: {
    added: string[];
    modified: string[];
    deleted: string[];
  };
}

export function makeReviewV1ServerKey(projectId: string, draftId: string): string {
  return `review-v1::${projectId}::${draftId}`;
}

async function ensureNodeModulesLink(sourceRoot: string, targetRoot: string): Promise<void> {
  const sourceModules = path.join(sourceRoot, "node_modules");
  const targetModules = path.join(targetRoot, "node_modules");
  if (existsSync(sourceModules) && !existsSync(targetModules)) {
    await symlink(sourceModules, targetModules, "junction");
  }
}

async function removeNodeModulesSymlink(targetRoot: string): Promise<void> {
  const targetModules = path.join(targetRoot, "node_modules");
  if (existsSync(targetModules)) {
    await unlink(targetModules).catch(() => undefined);
  }
}

/**
 * Compute deterministic structural & visual bounding-box DOM differences between V1 and V2 snapshots.
 */
export function computeDomDiff(
  v1Nodes: DomNodeSnapshot[],
  v2Nodes: DomNodeSnapshot[],
): DomDiffResult {
  const v1Map = new Map(v1Nodes.map((node) => [node.selector, node]));
  const v2Map = new Map(v2Nodes.map((node) => [node.selector, node]));

  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];
  const entries: DomDiffEntry[] = [];

  for (const [selector, v2Node] of v2Map.entries()) {
    const v1Node = v1Map.get(selector);
    if (!v1Node) {
      added.push(selector);
      entries.push({
        selector,
        kind: "added",
        componentName: v2Node.componentName,
        afterText: v2Node.text,
      });
      continue;
    }

    const sizeChanged =
      Math.abs(v1Node.bounds.width - v2Node.bounds.width) > 4 ||
      Math.abs(v1Node.bounds.height - v2Node.bounds.height) > 4;
    const textChanged = v1Node.text !== v2Node.text;
    const tagChanged = v1Node.tagName !== v2Node.tagName;
    if (textChanged || tagChanged || sizeChanged) {
      modified.push(selector);
      entries.push({
        selector,
        kind: "modified",
        componentName: v2Node.componentName ?? v1Node.componentName,
        beforeText: v1Node.text,
        afterText: v2Node.text,
      });
    }
  }

  for (const [selector, v1Node] of v1Map.entries()) {
    if (!v2Map.has(selector)) {
      removed.push(selector);
      entries.push({
        selector,
        kind: "removed",
        componentName: v1Node.componentName,
        beforeText: v1Node.text,
      });
    }
  }

  return { added, modified, removed, entries };
}

/**
 * Core service orchestrating side-by-side V1 (baseline comparison worktree) vs
 * V2 (active Draft worktree) dual-port runtime review and atomic Promote + Merge cleanup.
 */
export class ReviewDiffService {
  readonly homeStore: HomeStore;
  readonly projectService: ProjectService;
  readonly draftService: DraftService;
  readonly auditService: AuditService;
  readonly governanceService: GovernanceService;
  readonly previewManager: PreviewRuntimeManager;

  constructor(options: ReviewDiffServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
    this.auditService =
      options.auditService ??
      new AuditService({
        homeDir: options.homeDir,
        projectService: this.projectService,
        draftService: this.draftService,
      });
    this.governanceService =
      options.governanceService ??
      new GovernanceService({
        homeDir: options.homeDir,
        projectService: this.projectService,
        draftService: this.draftService,
      });
    this.previewManager =
      options.previewManager ??
      new PreviewRuntimeManager({
        homeDir: options.homeDir,
        projectService: this.projectService,
        draftService: this.draftService,
      });
  }

  async listReviewRefs(projectId: string): Promise<ReviewRefOption[]> {
    const project = await this.projectService.requireProjectEntry(projectId);
    const [draftList, tags, commits] = await Promise.all([
      this.draftService.list(projectId),
      listTags(project.sandboxPath).catch(() => [] as string[]),
      listRecentCommits(project.sandboxPath, 15).catch(() => []),
    ]);

    const options: ReviewRefOption[] = [];
    for (const draft of draftList.drafts) {
      options.push({
        id: `draft:${draft.id}`,
        kind: "draft",
        ref: draft.id,
        label: draft.title || draft.id,
        description: draft.id,
      });
    }
    options.push({
      id: "branch:main",
      kind: "branch",
      ref: "main",
      label: "main",
      description: "Project main baseline",
    });
    for (const tag of [...tags].reverse()) {
      options.push({
        id: `tag:${tag}`,
        kind: "tag",
        ref: tag,
        label: tag,
        description: "Git tag",
      });
    }
    for (const c of commits) {
      options.push({
        id: `commit:${c.sha}`,
        kind: "commit",
        ref: c.sha,
        label: c.shortSha,
        description: c.subject,
      });
    }
    return options;
  }

  private async cleanupDetachedReviewPath(repoDir: string, wtPath: string): Promise<boolean> {
    if (!existsSync(wtPath)) {
      return false;
    }
    await removeNodeModulesSymlink(wtPath);
    await removeWorktree(repoDir, wtPath).catch(() => undefined);
    await pruneWorktrees(repoDir).catch(() => undefined);
    await rm(wtPath, { recursive: true, force: true }).catch(() => undefined);
    return !existsSync(wtPath);
  }

  private async prepareComparisonSide(options: {
    side: "v1" | "v2";
    refId: string;
    sessionSlot: string;
    projectId: string;
    sandboxPath: string;
  }): Promise<{
    key: string;
    url: string;
    port: number;
    pid: number;
    worktreePath: string;
    sha: string;
    label: string;
    draftId: string | null;
    isDetached: boolean;
  }> {
    const { side, refId, sessionSlot, projectId, sandboxPath } = options;

    if (refId.startsWith("draft:")) {
      const targetDraftId = refId.slice("draft:".length);
      const draft = await this.draftService.requireActiveDraft(projectId, targetDraftId);
      await ensureNodeModulesLink(sandboxPath, draft.worktreePath);
      const server = await this.previewManager.start({ projectId, draftId: targetDraftId });
      const sha = await getHeadSha(draft.worktreePath);
      return {
        key: `${projectId}::${targetDraftId}`,
        url: server.url,
        port: server.port,
        pid: server.pid,
        worktreePath: draft.worktreePath,
        sha,
        label: targetDraftId,
        draftId: targetDraftId,
        isDetached: false,
      };
    }

    if (refId === "branch:main") {
      const server = await this.previewManager.start({ projectId });
      const sha = await getHeadSha(sandboxPath);
      return {
        key: `${projectId}::main`,
        url: server.url,
        port: server.port,
        pid: server.pid,
        worktreePath: sandboxPath,
        sha,
        label: "main",
        draftId: null,
        isDetached: false,
      };
    }

    const rawRef = refId.startsWith("tag:")
      ? refId.slice("tag:".length)
      : refId.startsWith("commit:")
        ? refId.slice("commit:".length)
        : refId;
    const label = refId.startsWith("tag:")
      ? rawRef
      : refId.startsWith("commit:")
        ? rawRef.slice(0, 7)
        : rawRef;
    const sha = await resolveRefSha(sandboxPath, rawRef);
    const slotName = side === "v1" ? sessionSlot : `${sessionSlot}--v2`;
    const wtPath = this.homeStore.getReviewWorktreeDir(projectId, slotName);
    const serverKey =
      side === "v1"
        ? makeReviewV1ServerKey(projectId, sessionSlot)
        : `review-v2::${projectId}::${sessionSlot}`;

    await this.previewManager.stopByKey(serverKey).catch(() => undefined);
    await this.cleanupDetachedReviewPath(sandboxPath, wtPath);

    await mkdir(path.dirname(wtPath), { recursive: true });
    await addDetachedWorktree(sandboxPath, wtPath, sha);
    await ensureNodeModulesLink(sandboxPath, wtPath);

    const server = await this.previewManager.startDirectory({
      key: serverKey,
      projectId,
      draftId: `review-${side}-${sessionSlot}`,
      dir: wtPath,
    });

    return {
      key: serverKey,
      url: server.url,
      port: server.port,
      pid: server.pid,
      worktreePath: wtPath,
      sha,
      label,
      draftId: null,
      isDetached: true,
    };
  }

  async startReviewSession(input: StartReviewSessionInput): Promise<ReviewSessionInfo> {
    const project = await this.projectService.requireProjectEntry(input.projectId);
    const activeDraft = input.draftId
      ? await this.draftService.requireActiveDraft(input.projectId, input.draftId)
      : null;

    const sessionSlot = input.draftId ?? "project";
    const baseShaForSlot = activeDraft?.baseCommitSha;
    const resolvedBaseRefId =
      input.baseRefId ?? (baseShaForSlot ? `commit:${baseShaForSlot}` : "branch:main");
    const resolvedTargetRefId =
      input.targetRefId ?? (activeDraft ? `draft:${activeDraft.id}` : "branch:main");

    // Clean any stale review worktrees/servers for this slot first
    await this.stopReviewSession({
      projectId: input.projectId,
      draftId: sessionSlot,
      stopDraftServer: false,
    }).catch(() => undefined);

    const v1 = await this.prepareComparisonSide({
      side: "v1",
      refId: resolvedBaseRefId,
      sessionSlot,
      projectId: input.projectId,
      sandboxPath: project.sandboxPath,
    });

    try {
      const v2 = await this.prepareComparisonSide({
        side: "v2",
        refId: resolvedTargetRefId,
        sessionSlot,
        projectId: input.projectId,
        sandboxPath: project.sandboxPath,
      });

      const targetDraft =
        v2.draftId !== null
          ? await this.draftService.requireActiveDraft(input.projectId, v2.draftId)
          : null;

      const [changedFiles, auditReport] = await Promise.all([
        v2.draftId
          ? listWorktreeDiffFromRef(v2.worktreePath, v1.sha)
          : listChangedFilesBetweenRefs(project.sandboxPath, v1.sha, v2.sha),
        this.auditService.runAudit(input.projectId, {
          draftId: v2.draftId ?? undefined,
          runTypecheck: input.runTypecheck ?? false,
        }),
      ]);

      const canMergeDraft = Boolean(
        targetDraft &&
          (resolvedBaseRefId === "branch:main" || v1.sha === targetDraft.baseCommitSha),
      );

      return {
        sessionId: `rev::${input.projectId}::${sessionSlot}`,
        projectId: input.projectId,
        draftId: v2.draftId ?? input.draftId ?? null,
        route: input.route ?? "/",
        baseRefId: resolvedBaseRefId,
        targetRefId: resolvedTargetRefId,
        baseLabel:
          baseShaForSlot && resolvedBaseRefId === `commit:${baseShaForSlot}`
            ? `main (${baseShaForSlot.slice(0, 7)})`
            : v1.label,
        targetLabel: v2.label,
        canMergeDraft,
        v1Key: v1.key,
        v2Key: v2.key,
        v1Url: v1.url,
        v2Url: v2.url,
        v1Port: v1.port,
        v2Port: v2.port,
        v1Pid: v1.pid,
        v2Pid: v2.pid,
        v1WorktreePath: v1.worktreePath,
        v2WorktreePath: v2.worktreePath,
        baseCommitSha: v1.sha,
        changedFiles,
        auditReport,
      };
    } catch (error) {
      await this.stopReviewSession({
        projectId: input.projectId,
        draftId: sessionSlot,
        stopDraftServer: false,
      }).catch(() => undefined);
      throw error;
    }
  }

  async stopReviewSession(input: {
    projectId: string;
    draftId?: string | null;
    stopDraftServer?: boolean;
  }): Promise<{ stoppedV1: boolean; stoppedV2: boolean; cleanedWorktree: boolean }> {
    const project = await this.projectService.requireProjectEntry(input.projectId);
    const sessionSlot = input.draftId ?? "project";
    const v1Key = makeReviewV1ServerKey(input.projectId, sessionSlot);
    const v2ReviewKey = `review-v2::${input.projectId}::${sessionSlot}`;
    const v1WorktreePath = this.homeStore.getReviewWorktreeDir(input.projectId, sessionSlot);
    const v2WorktreePath = this.homeStore.getReviewWorktreeDir(
      input.projectId,
      `${sessionSlot}--v2`,
    );

    const v1Stop = await this.previewManager.stopByKey(v1Key).catch(() => ({ stopped: false }));
    let v2Stop = await this.previewManager.stopByKey(v2ReviewKey).catch(() => ({ stopped: false }));
    if (input.stopDraftServer && input.draftId && input.draftId !== "project") {
      const draftStop = await this.previewManager
        .stop({ projectId: input.projectId, draftId: input.draftId })
        .catch(() => ({ stopped: false }));
      v2Stop = { stopped: v2Stop.stopped || draftStop.stopped };
    }

    const cleanedV1 = await this.cleanupDetachedReviewPath(project.sandboxPath, v1WorktreePath);
    const cleanedV2 = await this.cleanupDetachedReviewPath(project.sandboxPath, v2WorktreePath);

    return {
      stoppedV1: v1Stop.stopped,
      stoppedV2: v2Stop.stopped,
      cleanedWorktree: cleanedV1 || cleanedV2,
    };
  }

  /**
   * Explicitly Promote selected proposals and atomically merge the Draft into Project main,
   * followed by complete teardown of V1 comparison worktree and review servers.
   */
  async completeReviewAndMerge(
    input: CompleteReviewAndMergeInput,
  ): Promise<CompleteReviewAndMergeResult> {
    const promotionResults: PromoteGovernanceResult[] = [];
    for (const promo of input.promotions ?? []) {
      const result = await this.governanceService.promote(input.projectId, {
        ...promo,
        draftId: promo.draftId ?? input.draftId,
      });
      promotionResults.push(result);
    }

    await this.stopReviewSession({
      projectId: input.projectId,
      draftId: input.draftId,
      stopDraftServer: input.stopServers ?? true,
    });

    const mergeResult = await this.draftService.merge(input.projectId, input.draftId, {
      message: input.mergeMessage,
    });

    return {
      promotionResults,
      mergeCommitSha: mergeResult.mergeCommitSha,
      changedFiles: mergeResult.changedFiles,
    };
  }
}
