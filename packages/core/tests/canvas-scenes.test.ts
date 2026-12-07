import { mkdtemp, rm, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasService,
  DesignSystemService,
  DraftService,
  PreviewRuntimeManager,
  ProjectService,
} from "../src/index.js";

describe("CanvasService and Native ESM RenderTarget Runtime (ADR-0005)", () => {
  let homeDir = "";
  let previewManager: PreviewRuntimeManager | null = null;

  afterEach(async () => {
    if (previewManager) {
      await previewManager.cleanupOrphans().catch(() => undefined);
      previewManager = null;
    }
    if (homeDir) {
      await rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
      homeDir = "";
    }
  });

  it("discovers workspace modules, loads/saves file+props murasaki.canvas.json & murasaki.flows.json, synthesizes fallback, and serves Native ESM render HTML with zero node_modules", async () => {
    homeDir = await mkdtemp(path.join(os.tmpdir(), "murasaki-canvas-esm-"));
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const draftService = new DraftService({ homeDir, projectService });
    const canvasService = new CanvasService({ homeDir, projectService, draftService });
    previewManager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });

    await dsService.init({ id: "acme-ds", name: "Acme DS" });
    await dsService.release("acme-ds", { bump: "minor", notes: "Initial release" });

    const proj = await projectService.init({
      id: "crm-esm",
      name: "CRM ESM",
      designSystemId: "acme-ds",
      designSystemVersion: "0.1.0",
    });

    const loaded = await canvasService.load({ projectId: proj.id });
    expect(loaded.persisted).toBe(true);
    expect(loaded.discoveredModules.some((m) => m.file === "src/pages/HomePage.tsx")).toBe(true);
    expect(loaded.canvas.frames["overview-empty"]?.file).toBe("src/pages/HomePage.tsx");
    expect(loaded.canvas.frames["overview-empty"]?.props?.empty).toBe(true);
    expect(loaded.canvas.edges.length).toBe(1);

    const flows = await canvasService.loadFlows({ projectId: proj.id });
    expect(flows.flows.length).toBe(1);
    expect(flows.flows[0]?.id).toBe("create-record-walkthrough");
    expect(flows.flows[0]?.startFrameId).toBe("overview-default");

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

    // Fallback synthesis when murasaki.canvas.json is absent
    await unlink(path.join(proj.sandboxPath, "murasaki.canvas.json"));
    const synthesized = await canvasService.load({ projectId: proj.id });
    expect(synthesized.persisted).toBe(false);
    expect(Object.keys(synthesized.canvas.frames).length).toBe(2);

    // Zero node_modules: Native ESM single-file transform + importmap + mount()
    const server = await previewManager.start({ projectId: proj.id });
    const renderRes = await fetch(
      `${server.url}/__murasaki/render?file=src/pages/HomePage.tsx&export=HomePage&mode=canvas`,
    );
    expect(renderRes.status).toBe(200);
    const renderHtml = await renderRes.text();
    expect(renderHtml).toContain('type="importmap"');
    expect(renderHtml).toContain("@murasaki/runtime");
    expect(renderHtml).toContain("/__murasaki/styles.css");

    const modRes = await fetch(`${server.url}/__murasaki/module/src/pages/HomePage.tsx`);
    expect(modRes.status).toBe(200);
    const modJs = await modRes.text();
    expect(modJs).toContain("react/jsx-runtime");

    const rtRes = await fetch(
      `${new URL(server.url).origin}/__murasaki/runtime/murasaki-runtime.js`,
    );
    expect(rtRes.status).toBe(200);

    // Standalone Design System preview server renders code/react/Button.tsx directly
    const dsServer = await previewManager.startDesignSystem({ designSystemId: "acme-ds" });
    const dsRenderRes = await fetch(
      `${dsServer.url}/__murasaki/render?file=code/react/Button.tsx&export=Button&mode=component`,
    );
    expect(dsRenderRes.status).toBe(200);
    const dsCssRes = await fetch(`${dsServer.url}/__murasaki/styles.css`);
    expect(dsCssRes.status).toBe(200);
    expect(await dsCssRes.text()).toContain("--semantic-accent-primary");
  }, 30_000);
});
