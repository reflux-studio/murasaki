import { mkdtemp, rm, unlink } from "node:fs/promises";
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

describe("CanvasService and In-Process Static HTML Scene Compiler (ADR-0004 & ADR-0005)", () => {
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

  it("discovers native .scenes.tsx exports, loads/saves palladio.canvas.json & palladio.flows.json, synthesizes fallback, and compiles static scene HTML with zero node_modules", async () => {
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
      "home/OverviewCreateDialog",
    ]);
    expect(Object.keys(loaded.canvas.frames)).toContain("overview-empty");
    expect(loaded.canvas.edges.length).toBe(1);

    const flows = await canvasService.loadFlows({ projectId: proj.id });
    expect(flows.flows.length).toBe(1);
    expect(flows.flows[0]?.id).toBe("create-record-walkthrough");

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
    expect(Object.keys(synthesized.canvas.frames).length).toBe(3);

    // Zero node_modules: in-process esbuild + @ui-sdk runtime serves compiled static scene HTML
    const server = await devManager.start({ projectId: proj.id });
    const sceneHtmlRes = await fetch(`${server.url}/__palladio/scene?scene=home/OverviewEmpty`);
    expect(sceneHtmlRes.status).toBe(200);
    const sceneHtml = await sceneHtmlRes.text();
    expect(sceneHtml).toContain("../runtime.js");
    expect(sceneHtml).toContain("../styles.css");
    expect(sceneHtml).toContain("./home--OverviewEmpty.js");

    const sceneJsRes = await fetch(`${server.url}/scenes/home--OverviewEmpty.js`);
    expect(sceneJsRes.status).toBe(200);
    const sceneJs = await sceneJsRes.text();
    expect(sceneJs).toContain("__PALLADIO_RUNTIME__");

    const statusRes = await fetch(`${server.url}/__palladio/status.json`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { status: string; scenes: unknown[] };
    expect(statusJson.status).toBe("ready");
    expect(statusJson.scenes.length).toBe(3);
  }, 30_000);
});
