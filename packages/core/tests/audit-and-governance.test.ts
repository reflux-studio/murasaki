import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AuditService,
  DesignSystemService,
  DraftService,
  GovernanceService,
  ProjectService,
} from "@palladio/core";
import { afterEach, describe, expect, it } from "vitest";

const tempHomes: string[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "palladio-audit-gov-"));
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

describe("Seam 1: Baseline Audit, DS Delta, Explicit Promote, DDR lifecycle & Exception Ledger (Tickets 05 & 06)", () => {
  async function setupProjectWithDraft(homeDir: string) {
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "core-ds", name: "Core DS" });
    await dsService.release("core-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "console-app",
      name: "Console App",
      designSystemId: "core-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("console-app", {
      id: "req-11",
      title: "Requirement 11",
    });

    const auditService = new AuditService({ homeDir, projectService, draftService });
    const governanceService = new GovernanceService({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });

    return { dsService, projectService, draftService, auditService, governanceService, draft };
  }

  it("detects token drift, unregistered raw buttons, syntax errors, and keeps Link/Button advisories non-blocking", async () => {
    const homeDir = await createTempHome();
    const { auditService, draft } = await setupProjectWithDraft(homeDir);

    // Clean baseline passes
    const cleanAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(cleanAudit.passed).toBe(true);
    expect(cleanAudit.blockingIssues).toEqual([]);
    expect(cleanAudit.dsDelta.reusedComponents).toContain("button");

    // Add valid page with Button variant="link" -> advisory only, still passes
    const goodPagePath = path.join(draft.worktreePath, "src", "pages", "GoodPage.tsx");
    await writeFile(
      goodPagePath,
      [
        'import { Button } from "../components/Button";',
        "export function GoodPage() {",
        '  return <main style={{ padding: "var(--primitive-space-4)" }}><Button variant="link">Details</Button></main>;',
        "}",
      ].join("\n"),
    );

    const advisoryAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(advisoryAudit.passed).toBe(true);
    expect(advisoryAudit.advisories.length).toBe(1);
    expect(advisoryAudit.advisories[0]?.targetRule).toBe("button-vs-link-semantics");
    expect(advisoryAudit.dsDelta.addedPages).toEqual(["src/pages/GoodPage.tsx"]);

    // Add drift page with hardcoded hex color, raw pixel dimension, and raw <button>
    const driftPagePath = path.join(draft.worktreePath, "src", "pages", "DriftPage.tsx");
    await writeFile(
      driftPagePath,
      [
        "export function DriftPage() {",
        '  return <div style={{ color: "#ff0000", padding: "18px" }}><button type="button">Raw</button></div>;',
        "}",
      ].join("\n"),
    );

    // Also add CSS file with raw color
    await writeFile(
      path.join(draft.worktreePath, "src", "pages", "drift.css"),
      ".box { background: #123456; }\n",
    );

    const driftAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(driftAudit.passed).toBe(false);
    expect(driftAudit.blockingIssues.some((i) => i.targetRule === "no-raw-color")).toBe(true);
    expect(driftAudit.blockingIssues.some((i) => i.targetRule === "no-raw-dimension")).toBe(true);
    expect(driftAudit.blockingIssues.some((i) => i.targetRule === "use-product-button")).toBe(true);
    expect(driftAudit.blockingIssues.some((i) => i.file === "src/pages/drift.css")).toBe(true);

    // Syntax error caught as build issue
    await writeFile(
      path.join(draft.worktreePath, "src", "pages", "BrokenPage.tsx"),
      "export function Broken() { return <div>; }\n",
    );
    const brokenAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(brokenAudit.passed).toBe(false);
    expect(brokenAudit.blockingIssues.some((i) => i.category === "build")).toBe(true);
  });

  it("enforces explicit Promote gate, DDR Superseded transitions, Exception Ledger exemption, and cross-page recurrence alerts", async () => {
    const homeDir = await createTempHome();
    const { dsService, projectService, auditService, governanceService, draft } =
      await setupProjectWithDraft(homeDir);

    // Create two pages with raw hex accent exception
    const pageA = "src/pages/AnalyticsPage.tsx";
    const pageB = "src/pages/PromoBannerPage.tsx";
    await writeFile(
      path.join(draft.worktreePath, pageA),
      'export function AnalyticsPage() { return <div style={{ color: "#ff5500" }}>Chart</div>; }\n',
    );
    await writeFile(
      path.join(draft.worktreePath, pageB),
      'export function PromoBannerPage() { return <div style={{ color: "#ff5500" }}>Banner</div>; }\n',
    );

    // Register controlled Exception ONLY for pageA -> pageA passes, pageB still fails!
    await governanceService.recordException("console-app", {
      draftId: draft.id,
      page: pageA,
      element: "<div>",
      targetRule: "no-raw-color",
      category: "token-drift",
      reason: "Brand campaign orange required before Q4 palette revision",
      approvedBy: "design-lead",
    });

    const partialAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(partialAudit.passed).toBe(false);
    expect(partialAudit.exemptedIssues.some((i) => i.file === pageA)).toBe(true);
    expect(partialAudit.blockingIssues.some((i) => i.file === pageB)).toBe(true);

    // Register same exception on pageB -> audit passes AND recurrence threshold (2 pages) triggers upgrade recommendation
    await governanceService.recordException("console-app", {
      draftId: draft.id,
      page: pageB,
      element: "<div>",
      targetRule: "no-raw-color",
      category: "token-drift",
      reason: "Campaign banner also needs brand orange",
    });

    const passAudit = await auditService.runAudit("console-app", {
      draftId: draft.id,
      runTypecheck: false,
    });
    expect(passAudit.passed).toBe(true);

    const ledger = await governanceService.listExceptions("console-app", {
      draftId: draft.id,
      recurrenceThreshold: 2,
    });
    expect(ledger.exceptions.length).toBe(2);
    expect(ledger.upgradeRecommendations.length).toBe(1);
    expect(ledger.upgradeRecommendations[0]?.pages).toEqual([pageA, pageB]);

    // Propose project-local DDR #1 -> must stay Proposed (no silent auto-acceptance)
    const prop1 = await governanceService.propose("console-app", {
      draftId: draft.id,
      id: "prop-ddr-1",
      kind: "ddr",
      scope: "project",
      title: "Use centered modal for entity edit",
      payload: {
        id: "ddr-local-1",
        rationale: "Initial quick forms had 3 fields",
        decision: "Use centered modal for entity editing",
      },
    });
    expect(prop1.status).toBe("Proposed");
    expect((await projectService.inspect("console-app", draft.worktreePath)).localDdrs).toEqual([]);

    // Explicit Promote accepts ddr-local-1
    const promoted1 = await governanceService.promote("console-app", {
      proposalId: "prop-ddr-1",
      draftId: draft.id,
      targetScope: "project",
    });
    expect(promoted1.promotedEntityId).toBe("ddr-local-1");

    // Propose & Promote superseding DDR -> ddr-local-1 becomes Superseded
    await governanceService.propose("console-app", {
      draftId: draft.id,
      id: "prop-ddr-2",
      kind: "ddr",
      scope: "project",
      title: "Use Drawer for >5 field forms",
      supersedesId: "ddr-local-1",
      payload: {
        id: "ddr-local-2",
        rationale: "Forms grew past 5 fields",
        decision: "Use 640px Drawer for entity editing",
      },
    });
    const promoted2 = await governanceService.promote("console-app", {
      proposalId: "prop-ddr-2",
      draftId: draft.id,
    });
    expect(promoted2.supersededDdrId).toBe("ddr-local-1");

    const localDdrs = (await projectService.inspect("console-app", draft.worktreePath)).localDdrs;
    expect(localDdrs.find((d) => d.id === "ddr-local-1")?.status).toBe("Superseded");
    expect(localDdrs.find((d) => d.id === "ddr-local-1")?.supersededBy).toBe("ddr-local-2");
    expect(localDdrs.find((d) => d.id === "ddr-local-2")?.status).toBe("Accepted");

    // Propose & Promote a new Product Component upstream to DesignSystem -> releases v0.2.0
    await governanceService.propose("console-app", {
      draftId: draft.id,
      id: "prop-drawer",
      kind: "component",
      scope: "design-system",
      title: "Add ProductDrawer component",
      payload: {
        id: "drawer",
        name: "Drawer",
        description: "Right slide-over edit drawer",
        variants: { width: { values: ["400px", "640px"], default: "640px" } },
        usage: {
          whenToUse: ["Entity edit with >5 fields"],
          avoid: ["Destructive confirm"],
          instead: [],
        },
        targetMapping: { "react-base-ui": { component: "Drawer" } },
      },
    });

    const upstreamPromote = await governanceService.promote("console-app", {
      proposalId: "prop-drawer",
      draftId: draft.id,
      releaseBump: "minor",
    });
    expect(upstreamPromote.designSystemRelease?.version).toBe("0.2.0");

    const dsV2 = await dsService.inspect("core-ds", { version: "0.2.0" });
    expect(dsV2.snapshot.components.some((c) => c.id === "drawer")).toBe(true);

    // Project pinned to 0.1.0 remains safely pinned at 0.1.0 until explicitly upgraded
    const projManifest = JSON.parse(
      await readFile(path.join(draft.worktreePath, "palladio.project.json"), "utf8"),
    ) as { designSystem: { version: string } };
    expect(projManifest.designSystem.version).toBe("0.1.0");
  });
});
