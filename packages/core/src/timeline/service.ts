import { DesignSystemService, type ReleaseBump } from "../design-system/service.js";
import { NothingToCommitError } from "../errors.js";
import {
  commitAll,
  createAutoCheckpoint,
  getHeadSha,
  getWorkingDiffSummary,
  hasWorkingChanges,
  listAutoCheckpoints,
  listChangedWorkingFiles,
  listDetailedCommits,
  restoreTreeFromRef,
} from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import {
  type GeneratedMilestoneSummary,
  SummaryGeneratorService,
  type UtilityModelCompleter,
} from "./summary-generator.js";

export type AssetKind = "project" | "design-system";

export type MilestoneType = "milestone" | "page" | "system" | "polish" | "refactor";

export interface CommitMilestoneInput {
  assetKind: AssetKind;
  assetId: string;
  type: MilestoneType;
  title: string;
  summary: string;
  pages?: string[];
  systemUpdates?: string[];
  releaseBump?: ReleaseBump;
}

export interface CommitMilestoneResult {
  assetKind: AssetKind;
  assetId: string;
  sha: string;
  shortSha: string;
  type: MilestoneType;
  title: string;
  summary: string;
  pages: string[];
  systemUpdates: string[];
  committedAt: string;
  releasedVersion?: string;
  releasedTag?: string;
}

export interface TimelineEntry {
  kind: "milestone" | "checkpoint";
  ref: string;
  sha: string;
  shortSha: string;
  type?: MilestoneType;
  tag?: string;
  title: string;
  summary?: string;
  pages: string[];
  systemUpdates: string[];
  createdAt: string;
}

export interface TimelineSnapshot {
  assetKind: AssetKind;
  assetId: string;
  headSha: string;
  hasUncommittedChanges: boolean;
  changedFiles: string[];
  milestones: TimelineEntry[];
  checkpoints: TimelineEntry[];
}

export interface RestoreSnapshotResult {
  assetKind: AssetKind;
  assetId: string;
  restoredRef: string;
  restoredSha: string;
}

export interface ForkSnapshotResult {
  assetKind: AssetKind;
  sourceAssetId: string;
  newAssetId: string;
  newAssetName: string;
  forkedFromRef: string;
}

export interface TimelineServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  designSystemService?: DesignSystemService;
}

const VALID_TYPES = new Set<MilestoneType>(["milestone", "page", "system", "polish", "refactor"]);

/**
 * Format a structured commit message readable both by humans on the timeline and by parsers.
 */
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

/**
 * Parse a structured Murasaki milestone commit message back into typed timeline metadata.
 */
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
  readonly designSystemService: DesignSystemService;
  readonly projectService: ProjectService;
  readonly summaryGenerator: SummaryGeneratorService;

  constructor(options: TimelineServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.projectService =
      options.projectService ??
      new ProjectService({
        homeDir: options.homeDir,
        designSystemService: this.designSystemService,
      });
    this.summaryGenerator = new SummaryGeneratorService();
  }

  async generateCommitSummary(input: {
    assetKind: AssetKind;
    assetId: string;
    llmFn?: UtilityModelCompleter;
  }): Promise<GeneratedMilestoneSummary> {
    const dir = await this.resolveWorkspaceDir(input.assetKind, input.assetId);
    const [changedFiles, diffText] = await Promise.all([
      listChangedWorkingFiles(dir),
      getWorkingDiffSummary(dir),
    ]);
    const generator = input.llmFn
      ? new SummaryGeneratorService({ complete: input.llmFn })
      : this.summaryGenerator;
    return generator.generateMilestoneSummary({ changedFiles, diffText });
  }

  async resolveWorkspaceDir(assetKind: AssetKind, assetId: string): Promise<string> {
    if (assetKind === "design-system") {
      const entry = await this.designSystemService.requireDesignSystemEntry(assetId);
      return entry.sandboxPath;
    }
    const entry = await this.projectService.requireProjectEntry(assetId);
    return entry.sandboxPath;
  }

  async commitMilestone(input: CommitMilestoneInput): Promise<CommitMilestoneResult> {
    const dir = await this.resolveWorkspaceDir(input.assetKind, input.assetId);
    if (!(await hasWorkingChanges(dir))) {
      throw new NothingToCommitError(input.assetId);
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

    let releasedVersion: string | undefined;
    let releasedTag: string | undefined;
    if (input.assetKind === "design-system" && input.releaseBump) {
      const release = await this.designSystemService.release(input.assetId, {
        bump: input.releaseBump,
        notes: `${input.title}${input.summary ? ` — ${input.summary}` : ""}`,
      });
      releasedVersion = release.version;
      releasedTag = release.tag;
    }

    return {
      assetKind: input.assetKind,
      assetId: input.assetId,
      sha,
      shortSha: sha.slice(0, 7),
      type: input.type,
      title: input.title.trim(),
      summary: input.summary.trim(),
      pages,
      systemUpdates,
      committedAt,
      ...(releasedVersion ? { releasedVersion, releasedTag } : {}),
    };
  }

  async captureAutoCheckpoint(input: {
    assetKind: AssetKind;
    assetId: string;
    label: string;
  }): Promise<TimelineEntry> {
    const dir = await this.resolveWorkspaceDir(input.assetKind, input.assetId);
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

  async listTimeline(input: {
    assetKind: AssetKind;
    assetId: string;
    limit?: number;
  }): Promise<TimelineSnapshot> {
    const dir = await this.resolveWorkspaceDir(input.assetKind, input.assetId);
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
      const versionTag = c.tags.find((t) => /^v?\d+\.\d+\.\d+/.test(t)) ?? c.tags[0];
      return {
        kind: "milestone",
        ref: c.sha,
        sha: c.sha,
        shortSha: c.shortSha,
        type: parsed.type,
        ...(versionTag ? { tag: versionTag } : {}),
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
      assetKind: input.assetKind,
      assetId: input.assetId,
      headSha,
      hasUncommittedChanges: dirty,
      changedFiles,
      milestones,
      checkpoints,
    };
  }

  async restoreSnapshot(input: {
    assetKind: AssetKind;
    assetId: string;
    ref: string;
  }): Promise<RestoreSnapshotResult> {
    const dir = await this.resolveWorkspaceDir(input.assetKind, input.assetId);
    const restoredSha = await restoreTreeFromRef(dir, input.ref);
    return {
      assetKind: input.assetKind,
      assetId: input.assetId,
      restoredRef: input.ref,
      restoredSha,
    };
  }

  async forkFromSnapshot(input: {
    assetKind: AssetKind;
    assetId: string;
    ref: string;
    name?: string;
  }): Promise<ForkSnapshotResult> {
    if (input.assetKind === "design-system") {
      const created = await this.designSystemService.duplicate(input.assetId, {
        name: input.name,
        fromRef: input.ref,
      });
      return {
        assetKind: "design-system",
        sourceAssetId: input.assetId,
        newAssetId: created.id,
        newAssetName: created.name,
        forkedFromRef: input.ref,
      };
    }
    const created = await this.projectService.duplicate(input.assetId, {
      name: input.name,
      fromRef: input.ref,
    });
    return {
      assetKind: "project",
      sourceAssetId: input.assetId,
      newAssetId: created.id,
      newAssetName: created.name,
      forkedFromRef: input.ref,
    };
  }
}
