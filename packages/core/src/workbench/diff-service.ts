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
  listWorktreeDiffFromRef,
  pruneWorktrees,
  removeWorktree,
} from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import { DevServerManager } from "../runtime/dev-server-manager.js";
import type { DomNodeSnapshot } from "./source-resolver.js";

export interface ReviewDiffServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  draftService?: DraftService;
  auditService?: AuditService;
  governanceService?: GovernanceService;
  devServerManager?: DevServerManager;
}

export interface StartReviewSessionInput {
  projectId: string;
  draftId: string;
  route?: string;
  viteBinPath?: string;
  runTypecheck?: boolean;
  startupTimeoutMs?: number;
}

export interface ReviewSessionInfo {
  sessionId: string;
  projectId: string;
  draftId: string;
  route: string;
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
  readonly devServerManager: DevServerManager;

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
    this.devServerManager =
      options.devServerManager ??
      new DevServerManager({
        homeDir: options.homeDir,
        projectService: this.projectService,
        draftService: this.draftService,
      });
  }

  async startReviewSession(input: StartReviewSessionInput): Promise<ReviewSessionInfo> {
    const project = await this.projectService.requireProjectEntry(input.projectId);
    const draft = await this.draftService.requireActiveDraft(input.projectId, input.draftId);
    const v1WorktreePath = this.homeStore.getReviewWorktreeDir(input.projectId, input.draftId);
    const v1Key = makeReviewV1ServerKey(input.projectId, input.draftId);
    const v2Key = `${input.projectId}::${input.draftId}`;

    // Clean any stale V1 review worktree/server before preparing baseline V1
    await this.devServerManager.stopByKey(v1Key).catch(() => undefined);
    if (existsSync(v1WorktreePath)) {
      await removeNodeModulesSymlink(v1WorktreePath);
      await removeWorktree(project.sandboxPath, v1WorktreePath).catch(() => undefined);
      await pruneWorktrees(project.sandboxPath).catch(() => undefined);
      await rm(v1WorktreePath, { recursive: true, force: true }).catch(() => undefined);
    }

    await mkdir(path.dirname(v1WorktreePath), { recursive: true });
    await addDetachedWorktree(project.sandboxPath, v1WorktreePath, draft.baseCommitSha);

    try {
      await ensureNodeModulesLink(project.sandboxPath, v1WorktreePath);
      await ensureNodeModulesLink(project.sandboxPath, draft.worktreePath);

      const v1Server = await this.devServerManager.startDirectory({
        key: v1Key,
        projectId: input.projectId,
        draftId: `review-v1-${input.draftId}`,
        dir: v1WorktreePath,
        viteBinPath: input.viteBinPath,
        startupTimeoutMs: input.startupTimeoutMs,
      });
      const v2Server = await this.devServerManager.start({
        projectId: input.projectId,
        draftId: input.draftId,
        viteBinPath: input.viteBinPath,
        startupTimeoutMs: input.startupTimeoutMs,
      });
      const [changedFiles, auditReport] = await Promise.all([
        listWorktreeDiffFromRef(draft.worktreePath, draft.baseCommitSha),
        this.auditService.runAudit(input.projectId, {
          draftId: input.draftId,
          runTypecheck: input.runTypecheck ?? false,
        }),
      ]);

      return {
        sessionId: `rev::${input.projectId}::${input.draftId}`,
        projectId: input.projectId,
        draftId: input.draftId,
        route: input.route ?? "/",
        v1Key,
        v2Key,
        v1Url: v1Server.url,
        v2Url: v2Server.url,
        v1Port: v1Server.port,
        v2Port: v2Server.port,
        v1Pid: v1Server.pid,
        v2Pid: v2Server.pid,
        v1WorktreePath,
        v2WorktreePath: draft.worktreePath,
        baseCommitSha: draft.baseCommitSha,
        changedFiles,
        auditReport,
      };
    } catch (error) {
      await this.stopReviewSession({
        projectId: input.projectId,
        draftId: input.draftId,
        stopDraftServer: false,
      }).catch(() => undefined);
      throw error;
    }
  }

  async stopReviewSession(input: {
    projectId: string;
    draftId: string;
    stopDraftServer?: boolean;
  }): Promise<{ stoppedV1: boolean; stoppedV2: boolean; cleanedWorktree: boolean }> {
    const project = await this.projectService.requireProjectEntry(input.projectId);
    const v1Key = makeReviewV1ServerKey(input.projectId, input.draftId);
    const v1WorktreePath = this.homeStore.getReviewWorktreeDir(input.projectId, input.draftId);

    const v1Stop = await this.devServerManager.stopByKey(v1Key).catch(() => ({ stopped: false }));
    let v2Stop = { stopped: false };
    if (input.stopDraftServer) {
      v2Stop = await this.devServerManager
        .stop({ projectId: input.projectId, draftId: input.draftId })
        .catch(() => ({ stopped: false }));
    }

    let cleanedWorktree = false;
    if (existsSync(v1WorktreePath)) {
      await removeNodeModulesSymlink(v1WorktreePath);
      await removeWorktree(project.sandboxPath, v1WorktreePath).catch(() => undefined);
      await pruneWorktrees(project.sandboxPath).catch(() => undefined);
      await rm(v1WorktreePath, { recursive: true, force: true }).catch(() => undefined);
      cleanedWorktree = !existsSync(v1WorktreePath);
    }

    return {
      stoppedV1: v1Stop.stopped,
      stoppedV2: v2Stop.stopped,
      cleanedWorktree,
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
