import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildContextualPrompt,
  CanvasDocumentSchema,
  CanvasService,
  DesignSystemService,
  ProjectService,
  resolveWorkspaceDesignSystem,
} from "../src/index.js";

const tempDirs: string[] = [];

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Multi-App Monorepo, Explicit DS Binding, Multi-Local DS & Extensible Collections", () => {
  it("initializes Monorepo project layout and supports full App CRUD with validation", async () => {
    const homeDir = await createTempDir("murasaki-multiapp-");
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });

    const proj = await projectService.init({ id: "health-suite", name: "Health Suite" });
    expect(
      existsSync(path.join(proj.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx")),
    ).toBe(true);
    expect(existsSync(path.join(proj.sandboxPath, "packages", ".gitkeep"))).toBe(true);

    const inspected0 = await projectService.inspect("health-suite");
    expect(inspected0.manifest.apps).toHaveLength(1);
    expect(inspected0.manifest.apps[0]?.id).toBe("main");
    expect(inspected0.manifest.apps[0]?.targets).toEqual(["web-desktop"]);
    expect(inspected0.manifest.apps[0]?.designSystems).toEqual([]);

    // Cannot delete the last remaining App
    await expect(projectService.deleteApp("health-suite", "main")).rejects.toThrow(
      /last remaining app/,
    );

    // Create watch + poster apps with watchos & responsive targets
    const createdWatch = await projectService.createApp("health-suite", {
      id: "watch",
      name: "Apple Watch 端",
      targets: ["watchos"],
      designSystems: [],
    });
    expect(createdWatch.apps.map((a) => a.id)).toEqual(["main", "watch"]);
    expect(
      existsSync(path.join(proj.sandboxPath, "apps", "watch", "src", "pages", "HomePage.tsx")),
    ).toBe(true);

    const createdDeck = await projectService.createApp("health-suite", {
      id: "deck",
      name: "发布会 PPT",
      targets: ["responsive"],
      designSystems: [],
    });
    expect(createdDeck.apps.find((a) => a.id === "deck")?.targets).toEqual(["responsive"]);

    // Duplicate app id rejected
    await expect(
      projectService.createApp("health-suite", { id: "watch", name: "Dup" }),
    ).rejects.toThrow(/already exists/);

    // Update app name & targets
    const updated = await projectService.updateApp("health-suite", "watch", {
      name: "Watch 健康伴侣",
      targets: ["watchos", "ios-mobile"],
    });
    expect(updated.apps.find((a) => a.id === "watch")?.name).toBe("Watch 健康伴侣");
    expect(updated.apps.find((a) => a.id === "watch")?.targets).toEqual(["watchos", "ios-mobile"]);

    // Delete app
    const deleted = await projectService.deleteApp("health-suite", "deck");
    expect(deleted.apps.map((a) => a.id)).toEqual(["main", "watch"]);
  });

  it("enforces strict explicit DS binding (zero implicit inheritance) and cascades cleanup on unbind", async () => {
    const homeDir = await createTempDir("murasaki-explicit-ds-");
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });

    // Create and release an external DS
    await dsService.init({ id: "aurora-ds", name: "Aurora DS" });
    await dsService.release("aurora-ds", { bump: "minor", summary: "Initial release" });

    // Create project without binding external DS
    const proj = await projectService.init({ id: "strict-proj", name: "Strict Proj" });

    // Author a local DS under design-systems/brand-local/
    const localDsDir = path.join(proj.sandboxPath, "design-systems", "brand-local");
    await mkdir(path.join(localDsDir, "collections", "icons", "heart"), { recursive: true });
    await writeFile(
      path.join(localDsDir, "ds.json"),
      JSON.stringify(
        {
          schemaVersion: "1",
          id: "brand-local",
          name: "Brand Local DS",
          version: "0.1.0",
          collections: [{ id: "icons", name: "品牌图标" }],
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(localDsDir, "tokens.json"),
      JSON.stringify(
        {
          primitive: {
            color: {
              brand: { $type: "color", $value: "#ff5500" },
            },
          },
          semantic: {
            accent: { $type: "color", $value: "{primitive.color.brand}" },
          },
          component: {},
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(localDsDir, "collections", "icons", "heart", "spec.json"),
      JSON.stringify(
        {
          id: "heart",
          name: "Heart Icon",
          category: "health",
          description: "Pulse icon for health flows",
          specimen: { file: "collections/icons/heart/board.tsx", export: "HeartBoard" },
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(localDsDir, "collections", "icons", "heart", "board.tsx"),
      "export function HeartBoard() { return <svg data-icon='heart' />; }\n",
      "utf8",
    );

    // Zero implicit inheritance: main app has designSystems: [] -> MUST receive zero DS tokens
    const resolvedUnbound = await resolveWorkspaceDesignSystem({
      workspaceDir: proj.sandboxPath,
      appId: "main",
      homeDir,
    });
    expect(resolvedUnbound.localDesignSystems.map((d) => d.id)).toContain("brand-local");
    expect(resolvedUnbound.sources).toHaveLength(0);
    expect(Object.keys(resolvedUnbound.tokenSources)).toHaveLength(0);

    // Explicitly bind both external aurora-ds (pinned at project level) and local brand-local to main app
    await projectService.bindDesignSystem("strict-proj", "aurora-ds");
    await projectService.updateApp("strict-proj", "main", {
      designSystems: ["aurora-ds", "brand-local"],
    });

    const resolvedBound = await resolveWorkspaceDesignSystem({
      workspaceDir: proj.sandboxPath,
      appId: "main",
      homeDir,
    });
    expect(resolvedBound.sources.map((s) => s.id)).toEqual(["aurora-ds", "brand-local"]);
    expect(resolvedBound.tokenSources["semantic.accent"]?.sourceId).toBe("brand-local");
    // Dynamic custom collection `icons` is resolved into snapshot & assets
    expect(resolvedBound.snapshot.collections.some((c) => c.id === "icons")).toBe(true);
    expect(resolvedBound.assets.some((a) => a.collectionId === "icons" && a.id === "heart")).toBe(
      true,
    );

    // Unbinding external DS from project cascades removal from apps[].designSystems[]
    await projectService.unbindDesignSystem("strict-proj", "aurora-ds");
    const inspectedAfterUnbind = await projectService.inspect("strict-proj");
    expect(inspectedAfterUnbind.manifest.designSystems).toEqual([]);
    expect(inspectedAfterUnbind.manifest.apps[0]?.designSystems).toEqual(["brand-local"]);
  });

  it("supports cross-app unified canvas pages, @packages discovery, and ACP multi-app prompt injection", async () => {
    const homeDir = await createTempDir("murasaki-crossapp-");
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });

    await projectService.init({ id: "sync-health", name: "Sync Health" });
    await projectService.createApp("sync-health", {
      id: "watch",
      name: "Watch",
      targets: ["watchos"],
      designSystems: [],
    });
    await projectService.createApp("sync-health", {
      id: "ios",
      name: "iOS",
      targets: ["ios-mobile"],
      designSystems: [],
    });

    const canvasService = new CanvasService({ projectService, designSystemService: dsService });
    const doc = CanvasDocumentSchema.parse({
      schemaVersion: "1",
      pages: [
        { id: "cross-flow", name: "跨端运动同步流" },
        { id: "watch-screens", name: "手表页面", appId: "watch" },
      ],
      frames: {
        "watch-start": {
          page: "cross-flow",
          appId: "watch",
          title: "开始跑步",
          file: "apps/watch/src/pages/HomePage.tsx",
          x: 0,
          y: 0,
          w: 198,
          h: 242,
          shell: "watchos",
        },
        "ios-live": {
          page: "cross-flow",
          appId: "ios",
          title: "手机实时心率",
          file: "apps/ios/src/pages/HomePage.tsx",
          x: 320,
          y: 0,
          w: 393,
          h: 852,
          shell: "ios-iphone",
        },
      },
      edges: [
        {
          id: "e1",
          page: "cross-flow",
          from: "watch-start",
          to: "ios-live",
          label: "蓝牙同步触发",
        },
      ],
    });
    const saved = await canvasService.save({ projectId: "sync-health", canvas: doc });
    expect(saved.canvas.edges).toHaveLength(1);
    expect(
      saved.discoveredModules.some((m) => m.file === "apps/watch/src/pages/HomePage.tsx"),
    ).toBe(true);
    expect(saved.discoveredModules.some((m) => m.file === "apps/ios/src/pages/HomePage.tsx")).toBe(
      true,
    );

    // ACP prompt injects Project Apps + Active App + Multi-Page Flow Contract
    const prompt = buildContextualPrompt("优化手表开始按钮", {
      projectId: "sync-health",
      assetKind: "project",
      activeAppId: "watch",
      projectApps: [
        { id: "watch", name: "Watch", targets: ["watchos"], designSystems: [] },
        { id: "ios", name: "iOS", targets: ["ios-mobile"], designSystems: [] },
      ],
    });
    expect(prompt.text).toContain("Project Apps (2):");
    expect(prompt.text).toContain("Active App: watch");
    expect(prompt.text).toContain("Multi-Page Flow Contract");
  });
});
