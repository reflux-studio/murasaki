import { NothingToCommitError } from "../errors.js";
import {
  commitAll,
  createAutoCheckpoint,
  getHeadSha,
  hasWorkingChanges,
  listAutoCheckpoints,
  listChangedWorkingFiles,
  listDetailedCommits,
  restoreTreeFromRef,
} from "../infra/git-sandbox.js";
import { HomeStore } from "../registry/home-store.js";
import { WorkspaceService } from "../workspace/service.js";
import { type GeneratedMilestoneSummary, generateCommitSummary } from "./summary-generator.js";

export type MilestoneType = "milestone" | "page" | "system" | "polish" | "refactor";

export interface CommitMilestoneInput {
  workspaceId: string;
  type: MilestoneType;
  title: string;
  summary: string;
  pages?: string[];
  systemUpdates?: string[];
}

export interface CommitMilestoneResult {
  workspaceId: string;
  sha: string;
  shortSha: string;
  type: MilestoneType;
  title: string;
  summary: string;
  pages: string[];
  systemUpdates: string[];
  committedAt: string;
}

export interface TimelineEntry {
  kind: "milestone" | "checkpoint";
  ref: string;
  sha: string;
  shortSha: string;
  type?: MilestoneType;
  title: string;
  summary?: string;
  pages: string[];
  systemUpdates: string[];
  createdAt: string;
}

export interface TimelineSnapshot {
  workspaceId: string;
  headSha: string;
  hasUncommittedChanges: boolean;
  changedFiles: string[];
  milestones: TimelineEntry[];
  checkpoints: TimelineEntry[];
}

export interface RestoreSnapshotResult {
  workspaceId: string;
  restoredRef: string;
  restoredSha: string;
}

export interface ForkSnapshotResult {
  workspaceId: string;
  sourceWorkspaceId: string;
  newWorkspaceId: string;
  newWorkspaceName: string;
  forkedFromRef: string;
}

export interface TimelineServiceOptions {
  homeDir?: string;
  workspaceService?: WorkspaceService;
}

const VALID_TYPES = new Set<MilestoneType>(["milestone", "page", "system", "polish", "refactor"]);

export function formatMilestoneCommitMessage(input: {
  type: MilestoneType;
  title: string;
  summary: string;
  pages?: string[];
  systemUpdates?: string[];
}): string {
  const cleanTitle = input.title.replace(/\r?\n/g, " ").trim();
  const cleanSummary = input.summary.trim();
  const pages = (input.pages ?? []).map((p) => p.trim()).filter(Boolean);
  const systemUpdates = (input.systemUpdates ?? []).map((s) => s.trim()).filter(Boolean);

  const lines: string[] = [`${input.type}: ${cleanTitle}`];
  if (cleanSummary) {
    lines.push("", cleanSummary);
  }
  lines.push("", `Murasaki-Type: ${input.type}`, `Murasaki-Title: ${cleanTitle}`);
  if (pages.length > 0) {
    lines.push(`Murasaki-Pages: ${pages.join(", ")}`);
  }
  if (systemUpdates.length > 0) {
    lines.push(`Murasaki-System: ${systemUpdates.join(", ")}`);
  }
  return lines.join("\n");
}

export function parseMilestoneCommitMessage(
  subject: string,
  body: string,
): {
  type: MilestoneType;
  title: string;
  summary: string;
  pages: string[];
  systemUpdates: string[];
} {
  let type: MilestoneType = "milestone";
  let title = subject.trim();
  const prefixMatch = /^(milestone|page|system|polish|refactor):\s*(.+)$/i.exec(title);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    const candidate = prefixMatch[1].toLowerCase() as MilestoneType;
    if (VALID_TYPES.has(candidate)) {
      type = candidate;
      title = prefixMatch[2].trim();
    }
  }

  const summaryLines: string[] = [];
  let pages: string[] = [];
  let systemUpdates: string[] = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^Murasaki-Type:\s*/i.test(line)) {
      const val = line
        .replace(/^Murasaki-Type:\s*/i, "")
        .trim()
        .toLowerCase() as MilestoneType;
      if (VALID_TYPES.has(val)) type = val;
    } else if (/^Murasaki-Title:\s*/i.test(line)) {
      const val = line.replace(/^Murasaki-Title:\s*/i, "").trim();
      if (val) title = val;
    } else if (/^Murasaki-Pages:\s*/i.test(line)) {
      pages = line
        .replace(/^Murasaki-Pages:\s*/i, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (/^Murasaki-System:\s*/i.test(line)) {
      systemUpdates = line
        .replace(/^Murasaki-System:\s*/i, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      summaryLines.push(rawLine);
    }
  }

  return {
    type,
    title,
    summary: summaryLines.join("\n").trim(),
    pages,
    systemUpdates,
  };
}

/**
 * Linear single-workspace timeline service providing structured milestone commits,
 * non-invasive auto-checkpoints, and safe one-click snapshot restoration.
 */
export class TimelineService {
  readonly homeStore: HomeStore;
  readonly workspaceService: WorkspaceService;

  constructor(options: TimelineServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.workspaceService =
      options.workspaceService ?? new WorkspaceService({ homeDir: options.homeDir });
  }

  async generateCommitSummary(workspaceId: string): Promise<GeneratedMilestoneSummary> {
    const dir = await this.resolveWorkspaceDir(workspaceId);
    const changedFiles = await listChangedWorkingFiles(dir);
    return generateCommitSummary({ changedFiles });
  }

  async resolveWorkspaceDir(workspaceId: string): Promise<string> {
    const entry = await this.workspaceService.requireWorkspaceEntry(workspaceId);
    return entry.sandboxPath;
  }

  async commitMilestone(input: CommitMilestoneInput): Promise<CommitMilestoneResult> {
    const dir = await this.resolveWorkspaceDir(input.workspaceId);
    if (!(await hasWorkingChanges(dir))) {
      throw new NothingToCommitError(input.workspaceId);
    }

    const pages = (input.pages ?? []).map((p) => p.trim()).filter(Boolean);
    const systemUpdates = (input.systemUpdates ?? []).map((s) => s.trim()).filter(Boolean);
    const message = formatMilestoneCommitMessage({
      type: input.type,
      title: input.title,
      summary: input.summary,
      pages,
      systemUpdates,
    });

    const sha = await commitAll(dir, message);
    const committedAt = new Date().toISOString();

    return {
      workspaceId: input.workspaceId,
      sha,
      shortSha: sha.slice(0, 7),
      type: input.type,
      title: input.title.trim(),
      summary: input.summary.trim(),
      pages,
      systemUpdates,
      committedAt,
    };
  }

  async captureAutoCheckpoint(input: {
    workspaceId: string;
    label: string;
  }): Promise<TimelineEntry> {
    const dir = await this.resolveWorkspaceDir(input.workspaceId);
    const cp = await createAutoCheckpoint(dir, input.label);
    return {
      kind: "checkpoint",
      ref: cp.ref,
      sha: cp.sha,
      shortSha: cp.sha.slice(0, 7),
      title: cp.label,
      pages: [],
      systemUpdates: [],
      createdAt: cp.createdAt,
    };
  }

  async listTimeline(input: { workspaceId: string; limit?: number }): Promise<TimelineSnapshot> {
    const dir = await this.resolveWorkspaceDir(input.workspaceId);
    const limit = input.limit ?? 30;
    const [headSha, dirty, changedFiles, rawCommits, rawCheckpoints] = await Promise.all([
      getHeadSha(dir),
      hasWorkingChanges(dir),
      listChangedWorkingFiles(dir),
      listDetailedCommits(dir, limit),
      listAutoCheckpoints(dir, limit),
    ]);

    const milestones: TimelineEntry[] = rawCommits.map((c) => {
      const parsed = parseMilestoneCommitMessage(c.subject, c.body);
      return {
        kind: "milestone",
        ref: c.sha,
        sha: c.sha,
        shortSha: c.shortSha,
        type: parsed.type,
        title: parsed.title,
        summary: parsed.summary || undefined,
        pages: parsed.pages,
        systemUpdates: parsed.systemUpdates,
        createdAt: c.committedAt,
      };
    });

    const checkpoints: TimelineEntry[] = rawCheckpoints.map((cp) => ({
      kind: "checkpoint",
      ref: cp.ref,
      sha: cp.sha,
      shortSha: cp.shortSha,
      title: cp.label,
      pages: [],
      systemUpdates: [],
      createdAt: cp.createdAt,
    }));

    return {
      workspaceId: input.workspaceId,
      headSha,
      hasUncommittedChanges: dirty,
      changedFiles,
      milestones,
      checkpoints,
    };
  }

  async restoreSnapshot(input: {
    workspaceId: string;
    ref: string;
  }): Promise<RestoreSnapshotResult> {
    const dir = await this.resolveWorkspaceDir(input.workspaceId);
    const restoredSha = await restoreTreeFromRef(dir, input.ref);
    return {
      workspaceId: input.workspaceId,
      restoredRef: input.ref,
      restoredSha,
    };
  }

  async forkFromSnapshot(input: {
    workspaceId: string;
    ref: string;
    name?: string;
  }): Promise<ForkSnapshotResult> {
    const created = await this.workspaceService.duplicate(input.workspaceId, {
      name: input.name,
      fromRef: input.ref,
    });
    return {
      workspaceId: created.id,
      sourceWorkspaceId: input.workspaceId,
      newWorkspaceId: created.id,
      newWorkspaceName: created.name,
      forkedFromRef: input.ref,
    };
  }
}
