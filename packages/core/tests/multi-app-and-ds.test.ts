import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildContextualPrompt,
  CanvasDocumentSchema,
  CanvasService,
  createSaasAppFlowsJson,
  DesignSystemNotFoundError,
  DesignSystemRegistryService,
  InvalidWorkspaceIdError,
  PresentationFlowsDocumentSchema,
  resolveWorkspaceDesignSystem,
  validateDesignSystemDir,
  WorkspaceAlreadyExistsError,
  WorkspaceService,
} from "../src/index.js";
import {
  getHeadSha,
  hasWorkingChanges,
  unregisterExternalGitDir,
} from "../src/infra/git-sandbox.js";

const tempDirs: string[] = [];

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const DEFAULT_TOKENS = {
  primitive: {
    color: {
      brand: { $type: "color", $value: "#2563eb" },
    },
  },
  semantic: {
    accent: { primary: { $type: "color", $value: "{primitive.color.brand}" } },
  },
};

async function writeMinimalDsDir(
  dir: string,
  input: { id: string; name: string; tokens?: unknown },
): Promise<void> {
  await writeJson(path.join(dir, "ds.json"), {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: `${input.name} design system`,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(dir, "tokens", "tokens.dtcg.json"), input.tokens ?? DEFAULT_TOKENS);
}

async function setupAssetWorkspace(homeDir: string): Promise<{
  registryService: DesignSystemRegistryService;
  workspaceService: WorkspaceService;
  workspaceSandboxPath: string;
}> {
  const registryService = new DesignSystemRegistryService({ homeDir });
  const workspaceService = new WorkspaceService({ homeDir, registryService });
  const seedWorkspace = await workspaceService.init({ id: "ws-9-seed", name: "Ext DS Seed" });
  const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "ext-ds");

  await writeJson(path.join(sourceDir, "ds.json"), {
    schemaVersion: "1",
    id: "ext-ds",
    name: "Ext DS",
    description: "External registry design system",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(sourceDir, "tokens", "tokens.dtcg.json"), {
    primitive: {
      color: {
        ext: { $type: "color", $value: "#7c3aed" },
      },
    },
    semantic: {
      primary: { ext: { $type: "color", $value: "{primitive.color.ext}" } },
    },
  });
  await writeJson(path.join(sourceDir, "patterns", "index.json"), {
    patterns: [
      {
        id: "hero-grid",
        name: "Hero Grid",
        description: "Landing hero pattern",
        slots: [
          { name: "header", required: true, description: "Top header slot" },
          { name: "body", required: true, description: "Main body slot" },
        ],
        triggers: ["scroll", "hover"],
        components: ["btn", "badge"],
      },
    ],
  });
  await writeJson(path.join(sourceDir, "exemplars", "index.json"), {
    exemplars: [
      {
        id: "dashboard-ref",
        name: "Dashboard Reference",
        description: "Dashboard exemplar page",
        route: "/dashboard",
        patterns: ["hero-grid"],
      },
    ],
  });
  const published = await registryService.publish({
    workspaceId: seedWorkspace.id,
    dsId: "ext-ds",
    bump: "minor",
    title: "Initial ext-ds",
  });
  expect(published.version).toBe("0.1.0");

  const workspace = await workspaceService.init({
    id: "ws-9",
    name: "Asset WS",
    designSystems: [{ id: "ext-ds", version: "0.1.0" }],
  });

  const localDir = path.join(workspace.sandboxPath, "design-systems", "local-ds");
  await writeJson(path.join(localDir, "ds.json"), {
    schemaVersion: "1",
    id: "local-ds",
    name: "Local DS",
    description: "Local workspace design system",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await writeJson(path.join(localDir, "tokens", "tokens.dtcg.json"), {
    primitive: {
      color: {
        local: { $type: "color", $value: "#0ea5e9" },
      },
    },
    semantic: {
      primary: { local: { $type: "color", $value: "{primitive.color.local}" } },
    },
  });
  await writeJson(path.join(localDir, "components", "btn.component.json"), {
    id: "btn",
    name: "Button",
    category: "actions",
    description: "Primary button component",
    specimen: { file: "code/Button.tsx", export: "Button" },
    props: [
      {
        name: "variant",
        type: '"solid" | "ghost"',
        default: '"solid"',
        required: false,
        description: "Visual variant of the button",
      },
    ],
    usage: {
      whenToUse: ["Primary action"],
      whenNotToUse: ["Pure route navigation"],
      instead: [{ scenario: "Route change", use: "Link" }],
    },
    motion: ["press-scale"],
    responsive: ["mobile"],
    keyboard: ["Enter / Space"],
    a11y: ["Native button semantics"],
    related: ["btn-ghost"],
  });
  await mkdir(path.join(localDir, "code"), { recursive: true });
  await writeFile(
    path.join(localDir, "code", "Button.tsx"),
    "export function Button() { return <button>OK</button>; }\n",
    "utf8",
  );
  await writeJson(path.join(localDir, "motions", "index.json"), {
    motions: [
      {
        id: "fade-in",
        name: "Fade In",
        description: "Fade in entrance motion",
        duration: "200ms",
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        reducedMotion: "opacity: 0",
      },
    ],
  });
  await writeJson(path.join(localDir, "collections", "charts", "bar-chart.json"), {
    id: "bar-chart",
    name: "Bar Chart",
    category: "data",
    description: "Bar chart visualization asset",
  });

  await workspaceService.createApp("ws-9", {
    id: "app-a",
    name: "App A",
    targets: ["web-desktop"],
    designSystems: ["ext-ds"],
  });

  return {
    registryService,
    workspaceService,
    workspaceSandboxPath: workspace.sandboxPath,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("TC-01: Unified blank Workspace init, external DS prebind, ID validation & external Git lookup", () => {
  it("initializes the blank starter contract, resolves external Git without cache, and validates IDs/trash collisions", async () => {
    const homeDir = await createTempDir("murasaki-tc01-");
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const seedWorkspace = await workspaceService.init({ id: "ws-tc01-seed", name: "TC01 Seed" });
    const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "ink-ui");
    await writeMinimalDsDir(sourceDir, { id: "ink-ui", name: "Ink UI" });
    const release = await registryService.publish({
      workspaceId: seedWorkspace.id,
      dsId: "ink-ui",
      bump: "minor",
    });
    expect(release.version).toBe("0.1.0");

    const workspace = await workspaceService.init({
      id: "ws-a1b2c3",
      name: "测试工作区",
      designSystems: [{ id: "ink-ui", version: "0.1.0" }],
    });

    const manifest = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "workspace.json"), "utf8"),
    ) as {
      schemaVersion: string;
      id: string;
      apps: unknown[];
      designSystems: Array<Record<string, unknown>>;
    };
    expect(manifest.schemaVersion).toBe("1");
    expect(manifest.id).toBe("ws-a1b2c3");
    expect(manifest.apps).toEqual([]);
    expect(manifest.designSystems).toEqual([{ id: "ink-ui", version: "0.1.0" }]);
    expect("tag" in (manifest.designSystems[0] ?? {})).toBe(false);

    const canvas = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "canvas.json"), "utf8"),
    ) as {
      activePage?: string;
      pages: Array<Record<string, unknown>>;
      frames: Record<string, unknown>;
    };
    expect(canvas.pages).toEqual([]);
    expect("activePage" in canvas).toBe(false);
    expect(canvas.frames).toEqual({});

    const flows = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "flows.json"), "utf8"),
    ) as { flows: unknown[] };
    expect(flows.flows).toEqual([]);

    const packageJson = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "package.json"), "utf8"),
    ) as { murasaki?: { zeroNodeModules?: boolean } };
    expect(packageJson.murasaki?.zeroNodeModules).toBe(true);

    const tsconfig = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "tsconfig.json"), "utf8"),
    ) as { compilerOptions?: { paths?: Record<string, string[]> } };
    expect(tsconfig.compilerOptions?.paths?.["@packages/*"]).toEqual(["packages/*"]);

    for (const dirName of ["apps", "packages", "design-systems"]) {
      const dirPath = path.join(workspace.sandboxPath, dirName);
      expect(existsSync(dirPath)).toBe(true);
      const entries = await readdir(dirPath);
      expect(entries.filter((name) => !name.startsWith("."))).toEqual([]);
    }

    expect(existsSync(path.join(workspace.sandboxPath, ".git"))).toBe(false);
    unregisterExternalGitDir(workspace.sandboxPath);
    const headSha = await getHeadSha(workspace.sandboxPath);
    expect(headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(existsSync(path.join(homeDir, "git-stores", "ws-a1b2c3.git"))).toBe(true);

    await expect(
      workspaceService.init({ id: "Bad_ID", name: "Invalid Upper" }),
    ).rejects.toBeInstanceOf(InvalidWorkspaceIdError);
    await expect(workspaceService.init({ id: "a", name: "Too Short" })).rejects.toBeInstanceOf(
      InvalidWorkspaceIdError,
    );

    await workspaceService.init({ id: "ws-dup001", name: "Trash Collision" });
    await workspaceService.trash("ws-dup001");
    await expect(
      workspaceService.init({ id: "ws-dup001", name: "Duplicate While Trashed" }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof WorkspaceAlreadyExistsError &&
        (error.details as { inTrash?: boolean } | undefined)?.inTrash === true,
    );

    // A trash directory without a readable workspace.json still blocks id reuse.
    await mkdir(path.join(homeDir, ".trash", "workspaces", "ws-orphan-trash"), {
      recursive: true,
    });
    await expect(
      workspaceService.init({ id: "ws-orphan-trash", name: "Orphan Trash Collision" }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof WorkspaceAlreadyExistsError &&
        (error.details as { inTrash?: boolean } | undefined)?.inTrash === true,
    );
  });

  it("writes a valid 3-step presentation flow for the saas-app preset", async () => {
    const homeDir = await createTempDir("murasaki-saas-preset-");
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({
      id: "saas-app-preset",
      name: "SaaS 应用示例",
      template: "saas-app",
    });

    const rawFlows = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "flows.json"), "utf8"),
    ) as unknown;
    const flowsDoc = PresentationFlowsDocumentSchema.parse(rawFlows);
    expect(flowsDoc).toEqual(createSaasAppFlowsJson());
    expect(flowsDoc.flows).toHaveLength(1);

    const flow = flowsDoc.flows[0];
    expect(flow?.startFrameId).toBe("desktop-overview");
    expect(flow?.steps).toHaveLength(3);
    expect(flow?.steps.map((step) => step.ref)).toEqual([
      "main h1",
      "header button",
      "div.bg-zinc-950",
    ]);
    expect(flow?.steps.some((step) => step.navigate === "mobile-summary")).toBe(true);

    const canvas = CanvasDocumentSchema.parse(
      JSON.parse(await readFile(path.join(workspace.sandboxPath, "canvas.json"), "utf8")),
    );
    expect(canvas.frames["desktop-overview"]).toBeDefined();
    expect(canvas.frames["mobile-summary"]).toBeDefined();
    for (const step of flow?.steps ?? []) {
      if (step.navigate) {
        expect(canvas.frames[step.navigate]).toBeDefined();
      }
    }
  });
});

describe("Multi-App Monorepo, Canvas & Prompt", () => {
  it("supports App CRUD, allows deleting the last App, and cleans canvas appId bindings", async () => {
    const homeDir = await createTempDir("murasaki-multiapp-");
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "health-suite", name: "Health Suite" });

    expect(existsSync(path.join(workspace.sandboxPath, "packages", ".gitkeep"))).toBe(true);
    const inspected0 = await workspaceService.inspect("health-suite");
    expect(inspected0.manifest.apps).toEqual([]);

    const createdWatch = await workspaceService.createApp("health-suite", {
      id: "watch",
      name: "Apple Watch 端",
      targets: ["watchos"],
      designSystems: [],
    });
    expect(createdWatch.apps.map((app) => app.id)).toEqual(["watch"]);
    expect(
      existsSync(path.join(workspace.sandboxPath, "apps", "watch", "src", "pages", "HomePage.tsx")),
    ).toBe(true);

    const createdDeck = await workspaceService.createApp("health-suite", {
      id: "deck",
      name: "发布会 PPT",
      targets: ["responsive"],
      designSystems: [],
    });
    expect(createdDeck.apps.find((app) => app.id === "deck")?.targets).toEqual(["responsive"]);

    await expect(
      workspaceService.createApp("health-suite", { id: "watch", name: "Dup" }),
    ).rejects.toThrow(/already exists/);

    const updated = await workspaceService.updateApp("health-suite", "watch", {
      name: "Watch 健康伴侣",
      targets: ["watchos", "ios-mobile"],
    });
    expect(updated.apps.find((app) => app.id === "watch")?.name).toBe("Watch 健康伴侣");
    expect(updated.apps.find((app) => app.id === "watch")?.targets).toEqual([
      "watchos",
      "ios-mobile",
    ]);

    // Deleting one App leaves the rest.
    const deletedDeck = await workspaceService.deleteApp("health-suite", "deck");
    expect(deletedDeck.apps.map((app) => app.id)).toEqual(["watch"]);

    // Deleting the last App is allowed: workspace degrades to `apps: []` and cleans canvas bindings.
    const canvasService = new CanvasService({ workspaceService });
    await canvasService.save({
      workspaceId: "health-suite",
      canvas: CanvasDocumentSchema.parse({
        schemaVersion: "1",
        pages: [{ id: "p1", name: "Watch Page", appId: "watch" }],
        frames: {
          f1: {
            page: "p1",
            appId: "watch",
            title: "Watch Home",
            file: "apps/watch/src/pages/HomePage.tsx",
            x: 0,
            y: 0,
            w: 198,
            h: 242,
            shell: "watchos",
          },
        },
        edges: [],
      }),
    });

    const deletedWatch = await workspaceService.deleteApp("health-suite", "watch");
    expect(deletedWatch.apps).toEqual([]);
    const canvasAfterDelete = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "canvas.json"), "utf8"),
    ) as {
      pages: Array<Record<string, unknown>>;
      frames: Record<string, Record<string, unknown>>;
    };
    expect(canvasAfterDelete.pages[0]?.appId).toBeUndefined();
    expect(canvasAfterDelete.frames.f1?.appId).toBeUndefined();
  });

  it("supports cross-app unified canvas pages, @packages discovery, and ACP multi-app prompt injection", async () => {
    const homeDir = await createTempDir("murasaki-crossapp-");
    const workspaceService = new WorkspaceService({ homeDir });

    await workspaceService.init({ id: "sync-health", name: "Sync Health" });
    await workspaceService.createApp("sync-health", {
      id: "watch",
      name: "Watch",
      targets: ["watchos"],
      designSystems: [],
    });
    await workspaceService.createApp("sync-health", {
      id: "ios",
      name: "iOS",
      targets: ["ios-mobile"],
      designSystems: [],
    });

    const canvasService = new CanvasService({ workspaceService });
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
    const saved = await canvasService.save({ workspaceId: "sync-health", canvas: doc });
    expect(saved.canvas.edges).toHaveLength(1);
    expect(
      saved.discoveredModules.some((m) => m.file === "apps/watch/src/pages/HomePage.tsx"),
    ).toBe(true);
    expect(saved.discoveredModules.some((m) => m.file === "apps/ios/src/pages/HomePage.tsx")).toBe(
      true,
    );

    const prompt = buildContextualPrompt("优化手表开始按钮", {
      workspaceId: "sync-health",
      activeAppId: "watch",
      workspaceApps: [
        { id: "watch", name: "Watch", targets: ["watchos"], designSystems: [] },
        { id: "ios", name: "iOS", targets: ["ios-mobile"], designSystems: [] },
      ],
    });
    expect(prompt.text).toContain("Workspace Apps (2):");
    expect(prompt.text).toContain("Active App: watch");
    expect(prompt.text).toContain("Multi-Page Flow Contract");
  });
});

describe("TC-08: Explicit DS binding, zero implicit inheritance, upgrade & missing upstream recovery", () => {
  it("resolves only explicit bindings, previews/upgrades Registry snapshots, tolerates missing upstreams, and cascades unbind", async () => {
    const homeDir = await createTempDir("murasaki-tc08-");
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const seedWorkspace = await workspaceService.init({ id: "ws-8-seed", name: "TC08 Seed" });
    const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "ink-ui");

    await writeMinimalDsDir(sourceDir, { id: "ink-ui", name: "Ink UI" });
    const v1 = await registryService.publish({
      workspaceId: seedWorkspace.id,
      dsId: "ink-ui",
      bump: "minor",
      title: "v0.1.0",
    });
    expect(v1.version).toBe("0.1.0");

    // Publish 0.2.0: change brand token + add badge component.
    await writeJson(path.join(sourceDir, "tokens", "tokens.dtcg.json"), {
      primitive: {
        color: {
          brand: { $type: "color", $value: "#dc2626" },
        },
      },
      semantic: {
        accent: { primary: { $type: "color", $value: "{primitive.color.brand}" } },
      },
    });
    await writeJson(path.join(sourceDir, "components", "badge.component.json"), {
      id: "badge",
      name: "Badge",
      description: "Status badge component",
    });
    const v2 = await registryService.publish({
      workspaceId: seedWorkspace.id,
      dsId: "ink-ui",
      bump: "minor",
      title: "v0.2.0",
    });
    expect(v2.version).toBe("0.2.0");

    const workspace = await workspaceService.init({
      id: "ws-2",
      name: "Versioned WS",
      designSystems: [{ id: "ink-ui", version: "0.1.0" }],
    });

    const brandDir = path.join(workspace.sandboxPath, "design-systems", "brand");
    await writeMinimalDsDir(brandDir, {
      id: "brand",
      name: "Brand Local",
      tokens: {
        primitive: {
          color: {
            brand: { $type: "color", $value: "#22c55e" },
          },
        },
        semantic: {
          brand: { surface: { $type: "color", $value: "{primitive.color.brand}" } },
        },
      },
    });
    await writeJson(path.join(brandDir, "components", "mark.component.json"), {
      id: "mark",
      name: "Brand Mark",
      description: "Brand mark component",
    });

    await workspaceService.createApp("ws-2", {
      id: "empty-app",
      name: "Empty App",
      targets: ["web-desktop"],
      designSystems: [],
    });
    await workspaceService.createApp("ws-2", {
      id: "web-app",
      name: "Web App",
      targets: ["web-desktop"],
      designSystems: ["ink-ui", "brand"],
    });
    await expect(
      workspaceService.createApp("ws-2", {
        id: "bad-app",
        name: "Bad App",
        designSystems: ["missing-ds"],
      }),
    ).rejects.toBeInstanceOf(DesignSystemNotFoundError);

    // 1. Zero implicit inheritance for empty-app.
    const resolvedEmpty = await resolveWorkspaceDesignSystem({
      workspaceDir: workspace.sandboxPath,
      appId: "empty-app",
      homeDir,
    });
    expect(resolvedEmpty.sources).toEqual([]);
    expect(resolvedEmpty.assets).toEqual([]);
    expect(resolvedEmpty.snapshot.tokens).toEqual({});
    expect(resolvedEmpty.tokenSources).toEqual({});

    const resolvedWeb = await resolveWorkspaceDesignSystem({
      workspaceDir: workspace.sandboxPath,
      appId: "web-app",
      homeDir,
    });
    expect(resolvedWeb.sources.map((source) => source.id)).toEqual(["ink-ui", "brand"]);
    expect(resolvedWeb.sources.map((source) => source.label)).toEqual(["Ink UI", "Brand Local"]);
    expect(resolvedWeb.tokenSources["semantic.accent.primary"]?.sourceId).toBe("ink-ui");
    expect(resolvedWeb.tokenSources["semantic.brand.surface"]?.sourceId).toBe("brand");
    expect(resolvedWeb.assets.some((asset) => asset.id === "badge")).toBe(false);

    // 2. No deprecated workspace-ds secondary runtime cache directory is generated.
    expect(existsSync(path.join(homeDir, "runtime", "workspace-ds"))).toBe(false);
    expect(existsSync(path.join(workspace.sandboxPath, "runtime", "workspace-ds"))).toBe(false);

    // 3. Update status, upgrade preview and upgrade commit.
    const status = await registryService.checkUpdateStatus("ink-ui", "0.1.0");
    expect(status.hasUpdate).toBe(true);
    expect(status.latestVersion).toBe("0.2.0");

    const preview = await workspaceService.previewUpgrade("ws-2", "ink-ui", "0.2.0");
    expect(preview.currentVersion).toBe("0.1.0");
    expect(preview.targetVersion).toBe("0.2.0");
    expect(preview.diff.assets.added).toContain("components:badge");
    expect(preview.diff.tokens.changed).toContain("primitive.color.brand");
    expect(preview.diff.recommendedBump).toBe("minor");

    const upgraded = await workspaceService.upgradeDesignSystem("ws-2", "ink-ui", "0.2.0");
    expect(upgraded.fromVersion).toBe("0.1.0");
    expect(upgraded.toVersion).toBe("0.2.0");
    expect(upgraded.commitSha).toMatch(/^[0-9a-f]{40}$/);
    const inspectedAfterUpgrade = await workspaceService.inspect("ws-2");
    expect(inspectedAfterUpgrade.manifest.designSystems).toEqual([
      { id: "ink-ui", version: "0.2.0" },
    ]);

    // 4. Missing upstream does not break local layer resolution.
    const versionDir = registryService.homeStore.getRegistryDesignSystemVersionDir(
      "ink-ui",
      "0.2.0",
    );
    await rename(versionDir, path.join(homeDir, "moved-ink-0.2.0"));
    const resolvedMissing = await resolveWorkspaceDesignSystem({
      workspaceDir: workspace.sandboxPath,
      appId: "web-app",
      homeDir,
    });
    expect(resolvedMissing.missingUpstreams).toEqual([{ id: "ink-ui", version: "0.2.0" }]);
    expect(resolvedMissing.localDesignSystems.map((ds) => ds.id)).toContain("brand");
    expect(resolvedMissing.sources.map((source) => source.id)).toEqual(["brand"]);
    expect(resolvedMissing.tokenSources["semantic.brand.surface"]?.sourceId).toBe("brand");
    expect(resolvedMissing.assets.some((asset) => asset.sourceId === "brand")).toBe(true);

    // 5. Unbind removes the DS from workspace.json and cascades to apps[].designSystems[].
    await workspaceService.unbindDesignSystem("ws-2", "ink-ui");
    const inspectedAfterUnbind = await workspaceService.inspect("ws-2");
    expect(inspectedAfterUnbind.manifest.designSystems).toEqual([]);
    expect(
      inspectedAfterUnbind.manifest.apps.find((app) => app.id === "web-app")?.designSystems,
    ).toEqual(["brand"]);
  });

  it("rolls back workspace.json and keeps the working tree clean when upgrade fails before commit", async () => {
    const homeDir = await createTempDir("murasaki-tc08-rollback-");
    const registryService = new DesignSystemRegistryService({ homeDir });
    const seedWorkspaceService = new WorkspaceService({ homeDir, registryService });
    const seedWorkspace = await seedWorkspaceService.init({ id: "ws-rb-seed", name: "RB Seed" });
    const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "ink-ui");
    await writeMinimalDsDir(sourceDir, { id: "ink-ui", name: "Ink UI" });
    await registryService.publish({ workspaceId: seedWorkspace.id, dsId: "ink-ui", bump: "minor" });
    await registryService.publish({ workspaceId: seedWorkspace.id, dsId: "ink-ui", bump: "minor" });

    let injectedFailure = false;
    const workspaceService = new WorkspaceService({
      homeDir,
      registryService,
      faultInjection: {
        afterManifestBeforeCommit: () => {
          injectedFailure = true;
          throw new Error("injected upgrade failure");
        },
      },
    });
    const workspace = await workspaceService.init({
      id: "ws-rb",
      name: "Rollback WS",
      designSystems: [{ id: "ink-ui", version: "0.1.0" }],
    });
    const beforeHead = await getHeadSha(workspace.sandboxPath);

    await expect(workspaceService.upgradeDesignSystem("ws-rb", "ink-ui", "0.2.0")).rejects.toThrow(
      "injected upgrade failure",
    );
    expect(injectedFailure).toBe(true);

    const manifest = JSON.parse(
      await readFile(path.join(workspace.sandboxPath, "workspace.json"), "utf8"),
    ) as { designSystems: Array<{ id: string; version: string }> };
    expect(manifest.designSystems).toEqual([{ id: "ink-ui", version: "0.1.0" }]);
    expect(await getHeadSha(workspace.sandboxPath)).toBe(beforeHead);
    expect(await hasWorkingChanges(workspace.sandboxPath)).toBe(false);
  });
});

describe("TC-09: Homogeneous DesignAssetSchema, collection dedup & queryDesignSystem scoping", () => {
  it("preserves all 14 extension metadata fields and scopes queries by appId/collectionId/kind/dsId for assets", async () => {
    const homeDir = await createTempDir("murasaki-tc09-");
    const { registryService, workspaceSandboxPath } = await setupAssetWorkspace(homeDir);

    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir: workspaceSandboxPath,
      homeDir,
    });
    const btn = resolved.assets.find(
      (asset) => asset.collectionId === "components" && asset.id === "btn",
    );
    expect(btn).toBeDefined();
    expect(btn?.props).toEqual([
      {
        name: "variant",
        type: '"solid" | "ghost"',
        default: '"solid"',
        required: false,
        description: "Visual variant of the button",
      },
    ]);
    expect(btn?.usage).toEqual({
      whenToUse: ["Primary action"],
      whenNotToUse: ["Pure route navigation"],
      instead: [{ scenario: "Route change", use: "Link" }],
    });
    expect(btn?.motion).toEqual(["press-scale"]);
    expect(btn?.responsive).toEqual(["mobile"]);
    expect(btn?.keyboard).toEqual(["Enter / Space"]);
    expect(btn?.a11y).toEqual(["Native button semantics"]);
    expect(btn?.related).toEqual(["btn-ghost"]);

    const hero = resolved.assets.find((asset) => asset.id === "hero-grid");
    expect(hero?.collectionId).toBe("patterns");
    expect(hero?.slots).toEqual([
      { name: "header", required: true, description: "Top header slot" },
      { name: "body", required: true, description: "Main body slot" },
    ]);
    expect(hero?.triggers).toEqual(["scroll", "hover"]);
    expect(hero?.components).toEqual(["btn", "badge"]);

    const dashboard = resolved.assets.find((asset) => asset.id === "dashboard-ref");
    expect(dashboard?.collectionId).toBe("exemplars");
    expect(dashboard?.route).toBe("/dashboard");
    expect(dashboard?.patterns).toEqual(["hero-grid"]);

    const fade = resolved.assets.find((asset) => asset.id === "fade-in");
    expect(fade?.collectionId).toBe("motions");
    expect(fade?.duration).toBe("200ms");
    expect(fade?.easing).toBe("cubic-bezier(0.2, 0, 0, 1)");
    expect(fade?.reducedMotion).toBe("opacity: 0");

    const chart = resolved.assets.find((asset) => asset.id === "bar-chart");
    expect(chart?.collectionId).toBe("charts");
    expect(chart?.category).toBe("data");

    // appId isolation: app-a only binds ext-ds, so local-ds charts asset is invisible.
    const appScoped = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      appId: "app-a",
      query: "bar-chart",
    });
    expect(appScoped).toEqual([]);

    // collectionId scope accurately finds the custom collections/charts/bar-chart asset.
    const collectionScoped = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      collectionId: "charts",
      query: "bar",
    });
    expect(collectionScoped).toHaveLength(1);
    expect(collectionScoped[0]).toMatchObject({
      kind: "asset",
      id: "bar-chart",
      collectionId: "charts",
    });

    // dsId scope isolates asset sources.
    const wrongDs = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      dsId: "ext-ds",
      query: "bar-chart",
    });
    expect(wrongDs).toEqual([]);
    const localDs = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      dsId: "local-ds",
      query: "bar-chart",
    });
    expect(localDs).toHaveLength(1);
    expect(localDs[0]?.id).toBe("bar-chart");

    // kind scope returns only the requested entity kind.
    const assetsOnly = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      kind: "asset",
      query: "button",
    });
    expect(assetsOnly.length).toBeGreaterThan(0);
    expect(assetsOnly.every((item) => item.kind === "asset")).toBe(true);
    expect(assetsOnly.some((item) => item.id === "btn")).toBe(true);
  });

  it("deduplicates collections/components against built-in components/ with collection priority", async () => {
    const homeDir = await createTempDir("murasaki-tc09-dedup-");
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "ws-dedup", name: "Dedup WS" });
    const dsDir = path.join(workspace.sandboxPath, "design-systems", "dedup-ds");
    await writeJson(path.join(dsDir, "ds.json"), {
      schemaVersion: "1",
      id: "dedup-ds",
      name: "Dedup DS",
      description: "Dedup fixture",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(dsDir, "components", "btn.component.json"), {
      id: "btn",
      name: "Built-in Button",
      description: "Built-in directory definition",
    });
    await writeJson(path.join(dsDir, "collections", "components", "btn.json"), {
      id: "btn",
      name: "Collection Button",
      description: "Collection directory override definition",
    });

    const validation = await validateDesignSystemDir(dsDir);
    expect(validation.valid).toBe(true);

    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir: workspace.sandboxPath,
      homeDir,
    });
    expect(resolved.sources.map((source) => source.id)).toContain("dedup-ds");
    const btnAssets = resolved.assets.filter(
      (asset) => asset.collectionId === "components" && asset.id === "btn",
    );
    expect(btnAssets).toHaveLength(1);
    expect(btnAssets[0]?.description).toBe("Collection directory override definition");
  });

  it("queryDesignSystem isolates token results by explicit dsId", async () => {
    const homeDir = await createTempDir("murasaki-tc09-token-");
    const { registryService } = await setupAssetWorkspace(homeDir);

    const tokens = await registryService.queryDesignSystem({
      workspaceId: "ws-9",
      dsId: "local-ds",
      kind: "token",
      query: "primary",
    });
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every((item) => item.kind === "token")).toBe(true);
    expect(tokens.some((item) => item.id === "semantic.primary.local")).toBe(true);
    expect(tokens.some((item) => item.id === "semantic.primary.ext")).toBe(false);
  });

  it("falls back to the latest global Registry snapshot for an unbound dsId query", async () => {
    const homeDir = await createTempDir("murasaki-tc09-registry-");
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const seed = await workspaceService.init({ id: "ws-reg-seed", name: "Registry Seed" });
    const sourceDir = path.join(seed.sandboxPath, "design-systems", "global-ds");
    await writeMinimalDsDir(sourceDir, { id: "global-ds", name: "Global DS" });
    await writeJson(path.join(sourceDir, "components", "cta.component.json"), {
      id: "cta",
      name: "CTA",
      description: "Call to action component",
    });
    const release = await registryService.publish({
      workspaceId: seed.id,
      dsId: "global-ds",
      bump: "minor",
    });
    expect(release.version).toBe("0.1.0");
    await workspaceService.init({ id: "ws-reg-query", name: "Registry Query WS" });

    const assets = await registryService.queryDesignSystem({
      workspaceId: "ws-reg-query",
      dsId: "global-ds",
      kind: "asset",
      query: "cta",
    });
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      kind: "asset",
      id: "cta",
      name: "CTA",
      collectionId: "components",
    });

    const tokens = await registryService.queryDesignSystem({
      workspaceId: "ws-reg-query",
      dsId: "global-ds",
      kind: "token",
      query: "primary",
    });
    expect(tokens.some((item) => item.id === "semantic.accent.primary")).toBe(true);
  });
});

describe("TC-10: workspace.json#name hot edit & malformed JSON fault isolation", () => {
  it("reflects a name edit in list(), isolates malformed JSON per-workspace in list(), and makes inspect() throw", async () => {
    const homeDir = await createTempDir("murasaki-tc10-");
    const workspaceService = new WorkspaceService({ homeDir });
    const wsOk = await workspaceService.init({ id: "ws-ok", name: "OK Workspace" });
    const wsTarget = await workspaceService.init({ id: "ws-target", name: "Target Workspace" });

    const manifestPath = path.join(wsTarget.sandboxPath, "workspace.json");
    const rawManifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    rawManifest.name = "极简记账工作台";
    await writeFile(manifestPath, `${JSON.stringify(rawManifest, null, 2)}\n`, "utf8");

    const listedAfterRename = await workspaceService.list();
    const renamed = listedAfterRename.find((entry) => entry.id === "ws-target");
    expect(renamed?.name).toBe("极简记账工作台");
    expect(renamed?.sandboxPath).toBe(wsTarget.sandboxPath);
    expect(listedAfterRename.some((entry) => entry.id === "ws-ok")).toBe(true);
    expect(wsOk.sandboxPath).not.toBe(wsTarget.sandboxPath);

    // Corrupt workspace.json mid-edit: list() must degrade only this entry, never throw for the entire list.
    await writeFile(manifestPath, "{ bad", "utf8");
    const degradedList = await workspaceService.list();
    const degradedTarget = degradedList.find((entry) => entry.id === "ws-target");
    const healthy = degradedList.find((entry) => entry.id === "ws-ok");
    expect(healthy?.name).toBe("OK Workspace");
    expect(degradedTarget).toBeDefined();
    expect(degradedTarget?.diagnostic).toBeTruthy();

    // inspect() must surface the explicit JSON parse error instead of swallowing it.
    await expect(workspaceService.inspect("ws-target")).rejects.toThrow(
      /JSON|Unexpected|Expected|property name/i,
    );
  });
});
