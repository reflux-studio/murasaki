import { mkdtemp, rm, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasService,
  DesignSystemRegistryService,
  PreviewRuntimeManager,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "../src/index.js";

describe("CanvasService and Native ESM RenderTarget Runtime (ADR-0005)", () => {
  let homeDir = "";
  let previewManager: PreviewRuntimeManager | null = null;

  afterEach(async () => {
    if (previewManager) {
      await previewManager.stopAll().catch(() => undefined);
      previewManager = null;
    }
    if (homeDir) {
      await rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
      homeDir = "";
    }
  });

  it("discovers workspace modules, loads/saves multi-page canvas.json & flows.json, synthesizes fallback, and serves Native ESM render HTML with zero node_modules", async () => {
    homeDir = await mkdtemp(path.join(os.tmpdir(), "murasaki-canvas-esm-"));
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const canvasService = new CanvasService({ homeDir, workspaceService });
    previewManager = new PreviewRuntimeManager({ homeDir, workspaceService });

    const workspace = await workspaceService.init({ id: "crm-esm", name: "CRM ESM" });
    const localDsDir = path.join(workspace.sandboxPath, "design-systems", "acme-ds");
    await writeStarterLocalDesignSystem(localDsDir, {
      id: "acme-ds",
      name: "Acme DS",
      description: "Acme Design System",
    });
    const release = await workspaceService.publishLocalDesignSystem("crm-esm", "acme-ds", "minor", {
      title: "Initial release",
      notes: "Initial release",
    });
    expect(release.version).toBe("0.1.0");
    await workspaceService.bindDesignSystem("crm-esm", "acme-ds", release.version);
    await workspaceService.createApp("crm-esm", {
      id: "main",
      name: "CRM ESM Web",
      targets: ["web-desktop"],
      designSystems: ["acme-ds"],
    });

    const loaded = await canvasService.load({ workspaceId: workspace.id });
    expect(loaded.persisted).toBe(true);
    expect(
      loaded.discoveredModules.some((m) => m.file === "apps/main/src/pages/HomePage.tsx"),
    ).toBe(true);
    expect(Object.keys(loaded.canvas.frames)).toHaveLength(0);
    expect(loaded.canvas.pages).toEqual([]);
    expect(loaded.canvas.activePage).toBeUndefined();

    const flows = await canvasService.loadFlows({ workspaceId: workspace.id });
    expect(flows.flows).toHaveLength(0);

    // Save custom multi-page canvas with groups, edges and notes
    const updatedCanvas = {
      ...loaded.canvas,
      activePage: "overview",
      pages: [
        { id: "overview", name: "Overview", appId: "main" },
        { id: "checkout", name: "Checkout Flow", appId: "main" },
      ],
      groups: {
        "grp-choose": {
          page: "overview",
          title: "Choose layout direction",
          kind: "variants" as const,
          frames: ["desktop-main"],
          choose: true,
          recommend: "desktop-main",
        },
      },
      frames: {
        "desktop-main": {
          page: "overview",
          appId: "main",
          title: "Desktop Home",
          file: "apps/main/src/pages/HomePage.tsx",
          export: "HomePage",
          x: 0,
          y: 0,
          w: 1280,
          h: 820,
        },
        "checkout-step": {
          page: "checkout",
          appId: "main",
          title: "Checkout Step",
          file: "apps/main/src/pages/HomePage.tsx",
          export: "HomePage",
          x: 1360,
          y: 0,
          w: 1280,
          h: 820,
          shell: "macos-inset" as const,
        },
      },
      edges: [
        {
          id: "edge-home-checkout",
          page: "overview",
          from: "desktop-main",
          to: "checkout-step",
          label: "Proceed to checkout",
        },
      ],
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
    const saved = await canvasService.save({ workspaceId: workspace.id, canvas: updatedCanvas });
    expect(saved.canvas.notes["custom-note"]?.text).toContain("DDR-001");
    expect(saved.canvas.pages.map((p) => p.id)).toEqual(["overview", "checkout"]);
    expect(saved.canvas.groups["grp-choose"]?.choose).toBe(true);
    expect(saved.canvas.groups["grp-choose"]?.recommend).toBe("desktop-main");
    expect(saved.canvas.edges).toHaveLength(1);
    expect(saved.canvas.edges[0]).toMatchObject({
      from: "desktop-main",
      to: "checkout-step",
      label: "Proceed to checkout",
    });

    const reloaded = await canvasService.load({ workspaceId: workspace.id });
    expect(reloaded.persisted).toBe(true);
    expect(reloaded.canvas.pages).toHaveLength(2);
    expect(reloaded.canvas.groups["grp-choose"]?.frames).toEqual(["desktop-main"]);
    expect(reloaded.canvas.edges[0]?.page).toBe("overview");

    // Fallback synthesis when canvas.json is absent
    await unlink(path.join(workspace.sandboxPath, "canvas.json")).catch(() => undefined);
    const synthesized = await canvasService.load({ workspaceId: workspace.id });
    expect(synthesized.persisted).toBe(false);
    expect(Object.keys(synthesized.canvas.frames)).toHaveLength(1);
    expect(synthesized.canvas.frames["desktop-main"]?.file).toBe(
      "apps/main/src/pages/HomePage.tsx",
    );

    // Zero node_modules: Native ESM single-file transform + importmap + mount()
    const server = await previewManager.start({ workspaceId: workspace.id });
    const renderRes = await fetch(
      `${server.url}/__murasaki/render?file=apps/main/src/pages/HomePage.tsx&export=HomePage&mode=canvas&appId=main`,
    );
    expect(renderRes.status).toBe(200);
    const renderHtml = await renderRes.text();
    expect(renderHtml).toContain('type="importmap"');
    expect(renderHtml).toContain("@murasaki/runtime");
    expect(renderHtml).toContain("/__murasaki/styles.css");
    expect(renderHtml).toContain("@ds/acme-ds/");

    const modRes = await fetch(`${server.url}/__murasaki/module/apps/main/src/pages/HomePage.tsx`);
    expect(modRes.status).toBe(200);
    const modJs = await modRes.text();
    expect(modJs).toMatch(/react\/jsx-(?:dev-)?runtime/);

    const rtRes = await fetch(
      `${new URL(server.url).origin}/__murasaki/runtime/murasaki-runtime.js`,
    );
    expect(rtRes.status).toBe(200);

    // Workspace styles resolve local + Registry DS tokens
    const cssRes = await fetch(`${server.url}/__murasaki/styles.css?appId=main`);
    expect(cssRes.status).toBe(200);
    expect(await cssRes.text()).toContain("--semantic-accent-primary");

    // Render a local DesignSystem component directly from the workspace layer
    const dsRenderRes = await fetch(
      `${server.url}/__murasaki/render?file=code/react/Button.tsx&export=Button&mode=component&source=local:acme-ds&appId=main`,
    );
    expect(dsRenderRes.status).toBe(200);
    const dsRenderHtml = await dsRenderRes.text();
    expect(dsRenderHtml).toContain("/__murasaki/styles.css");
    expect(dsRenderHtml).toContain(
      "/__murasaki/module/design-systems/acme-ds/code/react/Button.tsx",
    );

    const dsModuleRes = await fetch(
      `${server.url}/__murasaki/module/design-systems/acme-ds/code/react/Button.tsx`,
    );
    expect(dsModuleRes.status).toBe(200);
    expect(await dsModuleRes.text()).toContain("Button");
  }, 30_000);
});
