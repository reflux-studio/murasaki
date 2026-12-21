import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  type DesignAsset,
  type DesignSystemSnapshot,
  diffDesignSystemSnapshots,
  generateCommitSummary,
  NothingToCommitError,
  TimelineService,
  WorkspaceService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);
const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-timeline-"));
  tempHomes.push(dir);
  return dir;
}

function makeAsset(
  id: string,
  collectionId: string,
  overrides: Partial<DesignAsset> = {},
): DesignAsset {
  return {
    id,
    collectionId,
    name: id,
    description: `${id} description`,
    props: [],
    slots: [],
    triggers: [],
    components: [],
    patterns: [],
    motion: [],
    responsive: [],
    keyboard: [],
    a11y: [],
    related: [],
    ...overrides,
  };
}

function makeSnapshot(input: {
  tokens?: DesignSystemSnapshot["tokens"];
  assets?: DesignAsset[];
}): DesignSystemSnapshot {
  return {
    manifest: {
      schemaVersion: "1",
      id: "snap-ds",
      name: "Snapshot DS",
      description: "Snapshot fixture",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    foundation: {
      principles: ["Keep it clear"],
      productGoals: ["Ship a coherent interface"],
      toneOfVoice: "Direct",
      layoutFramework: {
        shell: "sidebar-plus-topbar",
        gridColumns: 12,
        density: "comfortable",
        headerPattern: "sticky-page-header",
      },
      principlesMarkdown: "",
    },
    tokens: input.tokens ?? {},
    assets: input.assets ?? [],
    ddrs: [],
  };
}

afterEach(async () => {
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("TimelineService: Structured Milestones, Non-Invasive Auto-Checkpoints & Safe Restore", () => {
  it("commits structured milestones, rejects empty commits, and parses timeline cleanly", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "tl-app", name: "Timeline App" });
    const timeline = new TimelineService({ homeDir, workspaceService });

    // Clean working tree -> throws NOTHING_TO_COMMIT
    await expect(
      timeline.commitMilestone({
        workspaceId: "tl-app",
        type: "page",
        title: "Nothing changed",
        summary: "No edits made",
      }),
    ).rejects.toBeInstanceOf(NothingToCommitError);

    // Modify workspace and commit structured milestone
    const billingPath = path.join(
      workspace.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "BillingPage.tsx",
    );
    await mkdir(path.dirname(billingPath), { recursive: true });
    await writeFile(
      billingPath,
      "export function BillingPage() { return <main>Billing</main>; }\n",
      "utf8",
    );
    const res = await timeline.commitMilestone({
      workspaceId: "tl-app",
      type: "page",
      title: "Add Billing overview page",
      summary: "Added monthly usage summary and invoice table.",
      pages: ["BillingPage"],
      systemUpdates: ["invoice-table-pattern", "ddr-billing-currency"],
    });
    expect(res.workspaceId).toBe("tl-app");
    expect(res.type).toBe("page");
    expect(res.title).toBe("Add Billing overview page");
    expect(res.systemUpdates).toEqual(["invoice-table-pattern", "ddr-billing-currency"]);

    const snapshot = await timeline.listTimeline({ workspaceId: "tl-app", limit: 10 });
    expect(snapshot.hasUncommittedChanges).toBe(false);
    expect(snapshot.milestones[0]?.type).toBe("page");
    expect(snapshot.milestones[0]?.title).toBe("Add Billing overview page");
    expect(snapshot.milestones[0]?.systemUpdates).toEqual([
      "invoice-table-pattern",
      "ddr-billing-currency",
    ]);
  });

  it("captures non-invasive auto-checkpoints without polluting git status or git log and prunes to 30", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "cp-app", name: "Checkpoint App" });
    const timeline = new TimelineService({ homeDir, workspaceService });

    const gitDir = workspaceService.homeStore.getGitStoreDir("cp-app");
    const logBefore = (
      await execFileAsync(
        "git",
        ["--git-dir", gitDir, "--work-tree", workspace.sandboxPath, "rev-list", "--count", "HEAD"],
        { cwd: workspace.sandboxPath },
      )
    ).stdout.trim();

    const targetFile = path.join(
      workspace.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    await mkdir(path.dirname(targetFile), { recursive: true });
    for (let i = 1; i <= 34; i += 1) {
      await writeFile(targetFile, `export function HomePage() { return <main>v${i}</main>; }\n`);
      await timeline.captureAutoCheckpoint({
        workspaceId: "cp-app",
        label: `turn-${i}`,
      });
    }

    // git log count MUST remain unchanged
    const logAfter = (
      await execFileAsync(
        "git",
        ["--git-dir", gitDir, "--work-tree", workspace.sandboxPath, "rev-list", "--count", "HEAD"],
        { cwd: workspace.sandboxPath },
      )
    ).stdout.trim();
    expect(logAfter).toBe(logBefore);

    // Checkpoints pruned to max 30
    const snap = await timeline.listTimeline({ workspaceId: "cp-app" });
    expect(snap.hasUncommittedChanges).toBe(true);
    expect(snap.checkpoints.length).toBeLessThanOrEqual(30);
    expect(snap.checkpoints.length).toBeGreaterThanOrEqual(25);
  }, 60000);

  it("resets cleanly to an earlier milestone via reset --hard and forks an independent copy from any milestone", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "rs-app", name: "Restore App" });
    const timeline = new TimelineService({ homeDir, workspaceService });

    const homePath = path.join(
      workspace.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    await mkdir(path.dirname(homePath), { recursive: true });
    await writeFile(homePath, "export function HomePage() { return <main>Version 1</main>; }\n");
    const m1 = await timeline.commitMilestone({
      workspaceId: "rs-app",
      type: "page",
      title: "Version 1",
      summary: "Initial version 1",
    });

    await writeFile(homePath, "export function HomePage() { return <main>Version 2</main>; }\n");
    await timeline.commitMilestone({
      workspaceId: "rs-app",
      type: "polish",
      title: "Version 2",
      summary: "Polished version 2",
    });

    // Fork from m1 -> new independent workspace contains Version 1 while original keeps Version 2
    const forked = await timeline.forkFromSnapshot({
      workspaceId: "rs-app",
      ref: m1.sha,
      name: "Restore App Fork",
    });
    expect(forked.newWorkspaceName).toBe("Restore App Fork");
    const forkedHome = path.join(
      workspaceService.homeStore.getWorkspaceSandboxDir(forked.newWorkspaceId),
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    expect(await readFile(forkedHome, "utf8")).toContain("Version 1");
    expect(await readFile(homePath, "utf8")).toContain("Version 2");

    // Rename workspace cleanly
    const renamed = await workspaceService.rename("rs-app", "Renamed Restore App");
    expect(renamed.name).toBe("Renamed Restore App");

    // Hard reset original back to m1
    await writeFile(homePath, "export function HomePage() { return <main>Unsaved V3</main>; }\n");
    const restored = await timeline.restoreSnapshot({
      workspaceId: "rs-app",
      ref: m1.sha,
    });
    expect(restored.restoredSha).toBe(m1.sha);
    expect(await readFile(homePath, "utf8")).toContain("Version 1");
  });

  it("generates deterministic commit summary from working-tree changes (TC-11)", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "ws-sum", name: "Summary WS" });
    const timeline = new TimelineService({ homeDir, workspaceService });

    const feedPath = path.join(workspace.sandboxPath, "apps", "ios", "src", "pages", "Feed.tsx");
    const packagePath = path.join(workspace.sandboxPath, "packages", "core-state", "index.ts");
    const tokensPath = path.join(
      workspace.sandboxPath,
      "design-systems",
      "ink",
      "tokens",
      "tokens.dtcg.json",
    );
    await Promise.all([
      mkdir(path.dirname(feedPath), { recursive: true }),
      mkdir(path.dirname(packagePath), { recursive: true }),
      mkdir(path.dirname(tokensPath), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(feedPath, "export function Feed() { return <main>Feed v1</main>; }\n"),
      writeFile(packagePath, "export const feedCount = 1;\n"),
      writeFile(
        tokensPath,
        JSON.stringify(
          { primitive: { color: { feed: { $type: "color", $value: "#111111" } } } },
          null,
          2,
        ),
      ),
    ]);

    // Commit a clean baseline so subsequent edits show up as modified tracked files.
    await timeline.commitMilestone({
      workspaceId: "ws-sum",
      type: "milestone",
      title: "Baseline",
      summary: "Baseline files",
    });

    await Promise.all([
      writeFile(feedPath, "export function Feed() { return <main>Feed v2</main>; }\n"),
      writeFile(packagePath, "export const feedCount = 2;\n"),
      writeFile(
        tokensPath,
        JSON.stringify(
          { primitive: { color: { feed: { $type: "color", $value: "#222222" } } } },
          null,
          2,
        ),
      ),
    ]);

    const summary = await timeline.generateCommitSummary("ws-sum");
    expect(summary.pages).toEqual(["Feed"]);
    expect(summary.systemUpdates).toContain("Token: tokens.dtcg.json");
    expect(summary.systemUpdates).toContain("共享包: core-state");
    expect(summary.summary).toContain("涉及页面：Feed");
  });

  it("includes non-token design-systems files in commit summary systemUpdates", () => {
    const summary = generateCommitSummary({
      changedFiles: [
        "design-systems/ink/ds.json",
        "design-systems/ink/foundation/foundation.json",
        "design-systems/ink/collections/charts/bar-chart.json",
      ],
    });
    expect(summary.type).toBe("system");
    expect(summary.systemUpdates.some((update) => update.includes("ds.json"))).toBe(true);
    expect(summary.systemUpdates.some((update) => update.includes("foundation.json"))).toBe(true);
    expect(summary.systemUpdates.some((update) => update.includes("bar-chart.json"))).toBe(true);
  });
});

describe("TC-11: Deterministic DesignSystem snapshot diff & recommended bump", () => {
  it("supports fromSnapshot: null first release and recommends patch / minor / major from asset changes", () => {
    const v1Tokens: DesignSystemSnapshot["tokens"] = {
      primitive: {
        color: {
          brand: { $type: "color", $value: "#111111" },
        },
      },
      semantic: {
        accent: { $type: "color", $value: "{primitive.color.brand}" },
      },
    };
    const v1 = makeSnapshot({
      tokens: v1Tokens,
      assets: [makeAsset("bar-chart", "charts")],
    });

    const firstRelease = diffDesignSystemSnapshots(null, v1);
    expect(firstRelease.recommendedBump).toBe("minor");
    expect(firstRelease.foundationChanged).toBe(true);
    expect(firstRelease.tokens.added).toEqual(["primitive.color.brand", "semantic.accent"]);
    expect(firstRelease.assets.added).toEqual(["charts:bar-chart"]);

    // Token value only -> patch
    const valueOnly = makeSnapshot({
      tokens: {
        primitive: {
          color: {
            brand: { $type: "color", $value: "#222222" },
          },
        },
        semantic: {
          accent: { $type: "color", $value: "{primitive.color.brand}" },
        },
      },
      assets: [makeAsset("bar-chart", "charts")],
    });
    const valueDiff = diffDesignSystemSnapshots(v1, valueOnly);
    expect(valueDiff.tokens.changed).toContain("primitive.color.brand");
    expect(valueDiff.assets).toEqual({ added: [], removed: [], changed: [] });
    expect(valueDiff.recommendedBump).toBe("patch");

    // Added token only -> minor
    const addedToken = makeSnapshot({
      tokens: {
        primitive: {
          color: {
            brand: { $type: "color", $value: "#111111" },
            accent: { $type: "color", $value: "#0ea5e9" },
          },
        },
        semantic: {
          accent: { $type: "color", $value: "{primitive.color.brand}" },
        },
      },
      assets: [makeAsset("bar-chart", "charts")],
    });
    const addedTokenDiff = diffDesignSystemSnapshots(v1, addedToken);
    expect(addedTokenDiff.tokens.added).toEqual(["primitive.color.accent"]);
    expect(addedTokenDiff.recommendedBump).toBe("minor");

    // Added asset (custom collectionId) -> minor
    const added = makeSnapshot({
      tokens: v1Tokens,
      assets: [makeAsset("bar-chart", "charts"), makeAsset("line-chart", "charts")],
    });
    const addedDiff = diffDesignSystemSnapshots(v1, added);
    expect(addedDiff.assets.added).toEqual(["charts:line-chart"]);
    expect(addedDiff.recommendedBump).toBe("minor");

    // Removed asset -> major
    const removed = makeSnapshot({
      tokens: v1Tokens,
      assets: [],
    });
    const removedDiff = diffDesignSystemSnapshots(v1, removed);
    expect(removedDiff.assets.removed).toEqual(["charts:bar-chart"]);
    expect(removedDiff.recommendedBump).toBe("major");
  });
});
