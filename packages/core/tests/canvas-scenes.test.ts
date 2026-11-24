import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasService,
  DesignSystemService,
  DevServerManager,
  DraftService,
  ProjectService,
} from "../src/index.js";

const REPO_NODE_MODULES = path.resolve(import.meta.dirname, "../../../node_modules");

describe("CanvasService and Vite scene harness (ADR-0004)", () => {
  let homeDir = "";
  let devManager: DevServerManager | null = null;

  afterEach(async () => {
    if (devManager) {
      await devManager.cleanupOrphans().catch(() => undefined);
      devManager = null;
    }
    if (homeDir) {
      await rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
      homeDir = "";
    }
  });

  it("discovers native .scenes.tsx exports, loads/saves palladio.canvas.json, synthesizes fallback, and serves /__palladio/scene via Vite", async () => {
    homeDir = await mkdtemp(path.join(os.tmpdir(), "palladio-canvas-scenes-"));
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({ homeDir, projectService });
    const canvasService = new CanvasService({ homeDir, projectService, draftService });
    devManager = new DevServerManager({ homeDir, projectService, draftService });

    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { bump: "minor", notes: "Initial release" });

    const proj = await projectService.init({
      id: "crm-scenes",
      name: "CRM Scenes",
      designSystemId: "acme-ds",
      designSystemVersion: "0.1.0",
    });

    const loaded = await canvasService.load({ projectId: proj.id });
    expect(loaded.persisted).toBe(true);
    expect(loaded.discoveredScenes.map((s) => s.id)).toEqual([
      "home/OverviewDefault",
      "home/OverviewEmpty",
    ]);
    expect(Object.keys(loaded.canvas.frames)).toContain("overview-empty");
    expect(loaded.canvas.edges.length).toBe(1);

    // Save custom update
    const updatedCanvas = {
      ...loaded.canvas,
      notes: {
        ...loaded.canvas.notes,
        "custom-note": {
          page: "overview",
          kind: "sticky" as const,
          x: 500,
          y: 960,
          w: 320,
          text: "Verify empty state CTA matches DDR-001.",
        },
      },
    };
    const saved = await canvasService.save({ projectId: proj.id, canvas: updatedCanvas });
    expect(saved.canvas.notes["custom-note"]?.text).toContain("DDR-001");

    // Backwards compatibility when palladio.canvas.json is removed
    await unlink(path.join(proj.sandboxPath, "palladio.canvas.json"));
    const synthesized = await canvasService.load({ projectId: proj.id });
    expect(synthesized.persisted).toBe(false);
    expect(Object.keys(synthesized.canvas.frames).length).toBe(2);

    // Real Vite runtime serves /__palladio/scene and virtual /@palladio-scene-runner.js
    await symlink(REPO_NODE_MODULES, path.join(proj.sandboxPath, "node_modules"));
    const server = await devManager.start({ projectId: proj.id });
    const sceneHtmlRes = await fetch(`${server.url}/__palladio/scene?scene=home/OverviewEmpty`);
    expect(sceneHtmlRes.status).toBe(200);
    const sceneHtml = await sceneHtmlRes.text();
    expect(sceneHtml).toContain("/@palladio-scene-runner.js");
    expect(sceneHtml).toContain("/@palladio-bridge.js");

    const runnerRes = await fetch(`${server.url}/@palladio-scene-runner.js`);
    expect(runnerRes.status).toBe(200);
    const runnerJs = await runnerRes.text();
    expect(runnerJs).toContain("/src/scenes/home.scenes.tsx");

    const sceneModRes = await fetch(`${server.url}/src/scenes/home.scenes.tsx`);
    expect(sceneModRes.status).toBe(200);
    const sceneModJs = await sceneModRes.text();
    expect(sceneModJs).toContain("OverviewEmpty");
  }, 30_000);
});
