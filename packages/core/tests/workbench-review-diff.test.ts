import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  AuditService,
  computeDomDiff,
  createInspectorOverlayScript,
  DesignSystemService,
  type DomNodeSnapshot,
  DraftService,
  GovernanceService,
  PreviewRuntimeManager,
  ProjectService,
  ReviewDiffService,
  resolveChromiumExecutablePath,
} from "../src/index.js";

const REPO_NODE_MODULES = path.resolve(import.meta.dirname, "../../../node_modules");

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-wb-review-"));
  tempHomes.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const mgr = managersToCleanup.pop();
    if (mgr) {
      await mgr.stopAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Seam 2: Side-by-Side V1/V2 Concurrent Worktrees, DOM Diff Highlight, Exception & Explicit Promote Merge (Ticket 12)", () => {
  it("runs V1 baseline and V2 Draft concurrently on separate dynamic ports, highlights DOM diff in Chromium, registers a controlled Exception to clear audit blocker, and cleanly tears down V1 after Promote & Merge", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "rev-ds", name: "Review DS" });
    await dsService.release("rev-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "rev-app",
      name: "Review App",
      designSystemId: "rev-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("rev-app", {
      id: "req-diff",
      title: "Update Header Copy + Controlled Exception",
    });

    await symlink(REPO_NODE_MODULES, path.join(proj.sandboxPath, "node_modules"));

    // Modify Draft V2: alter hero heading AND add one intentional raw hex token drift + a Proposed DDR
    const v2HomePage = path.join(draft.worktreePath, "src", "pages", "HomePage.tsx");
    const basePage = await readFile(v2HomePage, "utf8");
    await writeFile(
      v2HomePage,
      basePage.replace(
        '<h1 className="text-xl font-semibold tracking-tight m-0">{"Review App"}</h1>',
        '<span style={{ color: "#0f766e" }}>V2 Updated Operations Console</span><div data-murasaki-added="banner">Live V2 Banner</div>',
      ),
    );

    const governanceService = new GovernanceService({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    const proposedDdr = await governanceService.propose("rev-app", {
      draftId: "req-diff",
      kind: "ddr",
      scope: "design-system",
      title: "Adopt live status banner header slot",
      payload: {
        id: "ddr-010-live-banner",
        rationale: "Operations consoles benefit from pinned environment banners above KPIs.",
        decision: "Allow optional top status banner slot inside HomePage header zone.",
      },
    });

    const previewManager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    managersToCleanup.push(previewManager);
    const auditService = new AuditService({ homeDir, projectService, draftService });
    const reviewDiffService = new ReviewDiffService({
      homeDir,
      projectService,
      draftService,
      auditService,
      governanceService,
      previewManager,
    });

    // Launch concurrent dual-worktree V1 & V2 preview servers
    const session = await reviewDiffService.startReviewSession({
      projectId: "rev-app",
      draftId: "req-diff",
      route: "/",
    });

    expect(session.v1Port).toBe(session.v2Port);
    expect(session.v1Url).not.toBe(session.v2Url);
    expect(session.v1Url).toContain("/s/");
    expect(session.v2Url).toContain("/s/");
    expect(isPidAlive(session.v1Pid)).toBe(true);
    expect(isPidAlive(session.v2Pid)).toBe(true);
    expect(existsSync(session.v1WorktreePath)).toBe(true);
    expect(session.auditReport.passed).toBe(false);
    expect(session.auditReport.blockingIssues.some((i) => i.category === "token-drift")).toBe(true);
    expect(session.auditReport.dsDelta.pendingProposals).toHaveLength(1);

    // Render BOTH V1 and V2 concurrently in Headless Chromium & compute + highlight DOM diff
    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });

    try {
      const [pageV1, pageV2] = await Promise.all([
        browser.newPage({ viewport: { width: 1280, height: 800 } }),
        browser.newPage({ viewport: { width: 1280, height: 800 } }),
      ]);

      await Promise.all([
        pageV1.goto(session.v1Url, { waitUntil: "networkidle" }),
        pageV2.goto(session.v2Url, { waitUntil: "networkidle" }),
      ]);

      const overlayScript = createInspectorOverlayScript({ selectionEnabled: false });
      await Promise.all([pageV1.evaluate(overlayScript), pageV2.evaluate(overlayScript)]);

      const [v1Nodes, v2Nodes] = await Promise.all([
        pageV1.evaluate<DomNodeSnapshot[]>(() =>
          (
            window as unknown as {
              __murasakiInspector: { collectDomSnapshot: () => DomNodeSnapshot[] };
            }
          ).__murasakiInspector.collectDomSnapshot(),
        ),
        pageV2.evaluate<DomNodeSnapshot[]>(() =>
          (
            window as unknown as {
              __murasakiInspector: { collectDomSnapshot: () => DomNodeSnapshot[] };
            }
          ).__murasakiInspector.collectDomSnapshot(),
        ),
      ]);

      const domDiff = computeDomDiff(v1Nodes, v2Nodes);
      expect(domDiff.added.length + domDiff.modified.length).toBeGreaterThan(0);

      const v2HighlightsCount = await pageV2.evaluate(
        (payload) =>
          (
            window as unknown as {
              __murasakiInspector: {
                highlightDiff: (d: {
                  added: string[];
                  modified: string[];
                  removed: string[];
                }) => number;
              };
            }
          ).__murasakiInspector.highlightDiff(payload),
        { added: domDiff.added, modified: domDiff.modified, removed: [] },
      );
      expect(v2HighlightsCount).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }

    // Register controlled Exception to satisfy Baseline Audit cleanly without altering DS rules
    const blockingIssue = session.auditReport.blockingIssues[0];
    if (!blockingIssue) {
      throw new Error("Expected initial Baseline Audit blocking issue.");
    }
    await governanceService.recordException("rev-app", {
      draftId: "req-diff",
      page: blockingIssue.file,
      element: blockingIssue.element,
      targetRule: blockingIssue.targetRule,
      category: "token-drift",
      reason: "Brand campaign one-off teal header tint",
    });

    const postExceptionAudit = await auditService.runAudit("rev-app", {
      draftId: "req-diff",
      runTypecheck: false,
    });
    expect(postExceptionAudit.passed).toBe(true);

    // Explicit Promote to DesignSystem v0.2.0 + Merge Draft + clean V1/V2 teardown
    const completeResult = await reviewDiffService.completeReviewAndMerge({
      projectId: "rev-app",
      draftId: "req-diff",
      promotions: [
        {
          proposalId: proposedDdr.id,
          draftId: "req-diff",
          targetScope: "design-system",
          releaseBump: "minor",
          releaseNotes: "Promote banner header DDR",
        },
      ],
      stopServers: true,
    });

    expect(completeResult.promotionResults).toHaveLength(1);
    expect(completeResult.promotionResults[0]?.designSystemRelease?.version).toBe("0.2.0");

    // Verify clean V1/V2 server shutdown + zero lingering review worktree on disk or git metadata
    const remainingServers = await previewManager.status();
    expect(remainingServers.filter((s) => s.alive)).toEqual([]);
    expect(existsSync(session.v1WorktreePath)).toBe(false);
    expect(existsSync(draft.worktreePath)).toBe(false);

    const wtRes = await execa("git", ["worktree", "list", "--porcelain"], {
      cwd: proj.sandboxPath,
    });
    expect(wtRes.stdout).not.toContain(session.v1WorktreePath);
    expect(wtRes.stdout).not.toContain(draft.worktreePath);

    // Merged code landed cleanly in main Project sandbox
    const mergedHome = await readFile(
      path.join(proj.sandboxPath, "src", "pages", "HomePage.tsx"),
      "utf8",
    );
    expect(mergedHome).toContain("V2 Updated Operations Console");

    // Arbitrary git tag / branch compare on main without an active Draft
    await execa("git", ["tag", "-a", "v1.0.0", "-m", "v1.0.0 milestone"], {
      cwd: proj.sandboxPath,
    });
    const refs = await reviewDiffService.listReviewRefs("rev-app");
    expect(refs.some((r) => r.id === "branch:main")).toBe(true);
    expect(refs.some((r) => r.id === "tag:v1.0.0")).toBe(true);
    expect(refs.some((r) => r.kind === "commit")).toBe(true);

    const tagSession = await reviewDiffService.startReviewSession({
      projectId: "rev-app",
      baseRefId: "tag:v1.0.0",
      targetRefId: "branch:main",
      route: "/",
    });
    expect(tagSession.canMergeDraft).toBe(false);
    expect(tagSession.baseRefId).toBe("tag:v1.0.0");
    expect(tagSession.targetRefId).toBe("branch:main");
    expect(existsSync(tagSession.v1WorktreePath)).toBe(true);
    await reviewDiffService.stopReviewSession({ projectId: "rev-app", draftId: null });
    expect(existsSync(tagSession.v1WorktreePath)).toBe(false);
  });
});
