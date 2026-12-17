import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesignSystemService,
  NothingToCommitError,
  ProjectService,
  TimelineService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);
const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-timeline-"));
  tempHomes.push(dir);
  return dir;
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
  it("commits structured milestones, rejects empty commits, and parses timeline cleanly (TC-01, TC-02)", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({ id: "tl-app", name: "Timeline App" });
    const timeline = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    // Clean working tree -> throws NOTHING_TO_COMMIT
    await expect(
      timeline.commitMilestone({
        assetKind: "project",
        assetId: "tl-app",
        type: "page",
        title: "Nothing changed",
        summary: "No edits made",
      }),
    ).rejects.toBeInstanceOf(NothingToCommitError);

    // Modify workspace and commit structured milestone
    await writeFile(
      path.join(proj.sandboxPath, "apps", "main", "src", "pages", "BillingPage.tsx"),
      "export function BillingPage() { return <main>Billing</main>; }\n",
      "utf8",
    );
    const res = await timeline.commitMilestone({
      assetKind: "project",
      assetId: "tl-app",
      type: "page",
      title: "Add Billing overview page",
      summary: "Added monthly usage summary and invoice table.",
      pages: ["BillingPage"],
      systemUpdates: ["invoice-table-pattern", "ddr-billing-currency"],
    });
    expect(res.type).toBe("page");
    expect(res.title).toBe("Add Billing overview page");
    expect(res.systemUpdates).toEqual(["invoice-table-pattern", "ddr-billing-currency"]);

    const snapshot = await timeline.listTimeline({ assetKind: "project", assetId: "tl-app" });
    expect(snapshot.hasUncommittedChanges).toBe(false);
    expect(snapshot.milestones[0]?.type).toBe("page");
    expect(snapshot.milestones[0]?.title).toBe("Add Billing overview page");
    expect(snapshot.milestones[0]?.systemUpdates).toEqual([
      "invoice-table-pattern",
      "ddr-billing-currency",
    ]);
  });

  it("captures non-invasive auto-checkpoints without polluting git status or git log and prunes to 30 (TC-03)", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({ id: "cp-app", name: "Checkpoint App" });
    const timeline = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    const gitDir = projectService.homeStore.getGitStoreDir("project", "cp-app");
    const logBefore = (
      await execFileAsync(
        "git",
        ["--git-dir", gitDir, "--work-tree", proj.sandboxPath, "rev-list", "--count", "HEAD"],
        { cwd: proj.sandboxPath },
      )
    ).stdout.trim();

    const targetFile = path.join(proj.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx");
    for (let i = 1; i <= 34; i += 1) {
      await writeFile(targetFile, `export function HomePage() { return <main>v${i}</main>; }\n`);
      await timeline.captureAutoCheckpoint({
        assetKind: "project",
        assetId: "cp-app",
        label: `turn-${i}`,
      });
    }

    // git log count MUST remain unchanged
    const logAfter = (
      await execFileAsync(
        "git",
        ["--git-dir", gitDir, "--work-tree", proj.sandboxPath, "rev-list", "--count", "HEAD"],
        { cwd: proj.sandboxPath },
      )
    ).stdout.trim();
    expect(logAfter).toBe(logBefore);

    // Checkpoints pruned to max 30
    const snap = await timeline.listTimeline({ assetKind: "project", assetId: "cp-app" });
    expect(snap.hasUncommittedChanges).toBe(true);
    expect(snap.checkpoints.length).toBeLessThanOrEqual(30);
    expect(snap.checkpoints.length).toBeGreaterThanOrEqual(25);
  });

  it("resets cleanly to an earlier milestone via reset --hard and forks an independent copy from any milestone (TC-04)", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({ id: "rs-app", name: "Restore App" });
    const timeline = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    const homePath = path.join(proj.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx");
    await writeFile(homePath, "export function HomePage() { return <main>Version 1</main>; }\n");
    const m1 = await timeline.commitMilestone({
      assetKind: "project",
      assetId: "rs-app",
      type: "page",
      title: "Version 1",
      summary: "Initial version 1",
    });

    await writeFile(homePath, "export function HomePage() { return <main>Version 2</main>; }\n");
    await timeline.commitMilestone({
      assetKind: "project",
      assetId: "rs-app",
      type: "polish",
      title: "Version 2",
      summary: "Polished version 2",
    });

    // Fork from m1 -> new independent project contains Version 1 while original keeps Version 2
    const forked = await timeline.forkFromSnapshot({
      assetKind: "project",
      assetId: "rs-app",
      ref: m1.sha,
      name: "Restore App Fork",
    });
    expect(forked.newAssetName).toBe("Restore App Fork");
    const forkedHome = path.join(
      projectService.homeStore.getProjectSandboxDir(forked.newAssetId),
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    expect(await readFile(forkedHome, "utf8")).toContain("Version 1");
    expect(await readFile(homePath, "utf8")).toContain("Version 2");

    // Rename project cleanly
    const renamed = await projectService.rename("rs-app", "Renamed Restore App");
    expect(renamed.name).toBe("Renamed Restore App");

    // Hard reset original back to m1
    await writeFile(homePath, "export function HomePage() { return <main>Unsaved V3</main>; }\n");
    const restored = await timeline.restoreSnapshot({
      assetKind: "project",
      assetId: "rs-app",
      ref: m1.sha,
    });
    expect(restored.restoredSha).toBe(m1.sha);
    expect(await readFile(homePath, "utf8")).toContain("Version 1");
  });

  it("bumps Design System SemVer release automatically when releaseBump is passed (TC-05)", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    const ds = await dsService.init({ id: "tl-ds", name: "Timeline DS" });
    await dsService.release("tl-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const timeline = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });

    const tokensPath = path.join(ds.sandboxPath, "tokens", "tokens.dtcg.json");
    const tokens = JSON.parse(await readFile(tokensPath, "utf8")) as {
      semantic: { bg: Record<string, unknown> };
    };
    tokens.semantic.bg.warm = { $type: "color", $value: "{primitive.color.slate50}" };
    await writeFile(tokensPath, JSON.stringify(tokens, null, 2));

    const res = await timeline.commitMilestone({
      assetKind: "design-system",
      assetId: "tl-ds",
      type: "system",
      title: "Add warm surface token",
      summary: "Added semantic.bg.warm token",
      releaseBump: "minor",
    });
    expect(res.releasedVersion).toBe("0.2.0");
    expect(res.releasedTag).toBe("v0.2.0");
  });
});
