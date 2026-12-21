import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasDocumentSchema,
  CanvasPageSchema,
  collapseCssBox,
  DesignAssetSchema,
  DesignSystemRegistryService,
  type DesignSystemSnapshot,
  diffDesignSystemSnapshots,
  generateCommitSummary,
  generateReleaseSummary,
  TimelineService,
  WorkspaceService,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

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

function makeSnapshot(input: {
  tokenValue: string;
  assets: Array<{ id: string; collectionId?: string; description?: string }>;
}): DesignSystemSnapshot {
  return {
    manifest: {
      schemaVersion: "1",
      id: "affect-ui",
      name: "AffectUI",
      description: "Reference design system snapshot",
      createdAt: "2026-12-17T00:00:00.000Z",
    },
    foundation: {
      principles: ["Clarity first"],
      productGoals: ["Ship consistent interfaces"],
      toneOfVoice: "Direct",
      layoutFramework: {
        shell: "sidebar-top-header",
        gridColumns: 12,
        density: "comfortable",
        headerPattern: "page-title-primary-actions",
      },
      principlesMarkdown: "",
    },
    tokens: {
      primitive: {
        color: {
          brand: { $type: "color", $value: input.tokenValue },
        },
      },
    },
    assets: input.assets.map((asset) =>
      DesignAssetSchema.parse({
        id: asset.id,
        collectionId: asset.collectionId ?? "components",
        name: asset.id,
        description: asset.description ?? `${asset.id} description`,
      }),
    ),
    ddrs: [],
  };
}

describe("M1: Physical .git Isolation & Global Registry", () => {
  it("stores .git strictly under ~/.murasaki/git-stores with zero .git inside workspace", async () => {
    const homeDir = await createTempDir("murasaki-isolation-");
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "isolated-app", name: "Isolated App" });
    await workspaceService.createApp("isolated-app", {
      id: "main",
      name: "Main",
      targets: ["web-desktop"],
    });

    // Workspace MUST NOT contain .git
    expect(existsSync(path.join(workspace.sandboxPath, ".git"))).toBe(false);

    // Git store MUST exist in isolated home directory
    const gitStoreDir = workspaceService.homeStore.getGitStoreDir("isolated-app");
    expect(existsSync(gitStoreDir)).toBe(true);
    expect(gitStoreDir.startsWith(path.join(homeDir, "git-stores"))).toBe(true);

    // Timeline commit + restore works seamlessly against isolated git store
    const timeline = new TimelineService({ homeDir, workspaceService });
    const pagePath = path.join(
      workspace.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    await writeFile(pagePath, "export function HomePage() { return <main>V1</main>; }\n", "utf8");
    const m1 = await timeline.commitMilestone({
      workspaceId: "isolated-app",
      type: "page",
      title: "V1",
      summary: "First milestone",
    });
    expect(m1.workspaceId).toBe("isolated-app");

    await writeFile(pagePath, "export function HomePage() { return <main>V2</main>; }\n", "utf8");
    await timeline.restoreSnapshot({
      workspaceId: "isolated-app",
      ref: m1.sha,
    });
    expect(await readFile(pagePath, "utf8")).toContain("V1");
    expect(existsSync(path.join(workspace.sandboxPath, ".git"))).toBe(false);
  });

  it("publishes monotonic immutable SemVer snapshots to global Registry and queries DesignAsset spec.json", async () => {
    const homeDir = await createTempDir("murasaki-registry-");
    const registry = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService: registry });
    const seedWorkspace = await workspaceService.init({
      id: "affect-ui-seed",
      name: "Affect UI Seed",
    });
    const sourceDir = path.join(seedWorkspace.sandboxPath, "design-systems", "affect-ui");

    await mkdir(path.join(sourceDir, "collections", "components", "primary-button"), {
      recursive: true,
    });
    await writeFile(
      path.join(sourceDir, "ds.json"),
      JSON.stringify(
        {
          schemaVersion: "1",
          id: "affect-ui",
          name: "Affect UI",
          description: "Reference design system",
          createdAt: "2026-12-17T00:00:00.000Z",
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(sourceDir, "collections", "components", "primary-button", "spec.json"),
      JSON.stringify(
        {
          id: "primary-button",
          name: "Primary Button",
          category: "actions",
          description: "Main call-to-action button for primary flows",
          usage: {
            whenToUse: ["Submit form", "Confirm modal"],
            whenNotToUse: ["Destructive actions"],
          },
          props: [
            {
              name: "variant",
              type: "'solid' | 'ghost'",
              default: "'solid'",
              description: "Visual emphasis of the button",
            },
          ],
          specimen: {
            file: "collections/components/primary-button/Specimen.tsx",
            export: "PrimaryButtonSpecimen",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(sourceDir, "collections", "components", "primary-button", "Specimen.tsx"),
      "export function PrimaryButtonSpecimen() { return <button>OK</button>; }\n",
      "utf8",
    );

    const r1 = await registry.publish({
      workspaceId: seedWorkspace.id,
      dsId: "affect-ui",
      bump: "minor",
    });
    expect(r1.version).toBe("0.1.0");
    expect(
      existsSync(
        path.join(r1.snapshotDir, "collections", "components", "primary-button", "spec.json"),
      ),
    ).toBe(true);
    expect(existsSync(path.join(r1.snapshotDir, "release.json"))).toBe(true);
    const publishedManifest = JSON.parse(
      await readFile(path.join(r1.snapshotDir, "ds.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(publishedManifest).not.toHaveProperty("version");
    expect(publishedManifest).not.toHaveProperty("currentVersion");
    expect(publishedManifest).not.toHaveProperty("releases");

    const r2 = await registry.publish({
      workspaceId: seedWorkspace.id,
      dsId: "affect-ui",
      bump: "minor",
    });
    expect(r2.version).toBe("0.2.0");

    const r3 = await registry.publish({
      workspaceId: seedWorkspace.id,
      dsId: "affect-ui",
      bump: "patch",
    });
    expect(r3.version).toBe("0.2.1");

    const versions = await registry.listPublishedVersions("affect-ui");
    expect(versions.map((v) => v.version)).toEqual(["0.2.1", "0.2.0", "0.1.0"]);

    const status = await registry.checkUpdateStatus("affect-ui", "0.1.0");
    expect(status.hasUpdate).toBe(true);
    expect(status.latestVersion).toBe("0.2.1");

    const upToDate = await registry.checkUpdateStatus("affect-ui", "0.2.1");
    expect(upToDate.hasUpdate).toBe(false);

    // Bind a workspace to the published Registry snapshot and query its homogeneous DesignAsset
    await workspaceService.init({
      id: "affect-ui",
      name: "Affect UI Client",
      designSystems: [{ id: "affect-ui", version: r3.version }],
    });
    const queried = await registry.queryDesignSystem({
      workspaceId: "affect-ui",
      query: "call-to-action",
    });
    expect(queried).toHaveLength(1);
    expect(queried[0]?.id).toBe("primary-button");
    expect(queried[0]?.kind).toBe("asset");
    expect(queried[0]?.collectionId).toBe("components");
    expect(queried[0]?.file).toBe("collections/components/primary-button/Specimen.tsx");
    const queriedSpec = queried[0]?.spec as { usage?: { whenToUse?: string[] } } | undefined;
    expect(queriedSpec?.usage?.whenToUse).toEqual(["Submit form", "Confirm modal"]);
    expect(existsSync(path.join(homeDir, "runtime", "workspace-ds"))).toBe(false);
  });

  it("computes deterministic milestone and release summaries with first-release diff baseline", async () => {
    const deterministic = generateCommitSummary({
      changedFiles: [
        "src/pages/SettingsPage.tsx",
        "tokens/tokens.dtcg.json",
        "components/button/index.tsx",
      ],
    });
    expect(deterministic.title.length).toBeGreaterThan(0);
    expect(deterministic.pages).toContain("SettingsPage");
    expect(deterministic.systemUpdates).toEqual(
      expect.arrayContaining(["Token: tokens.dtcg.json", "组件: button"]),
    );

    const baseSnapshot = makeSnapshot({
      tokenValue: "#111111",
      assets: [{ id: "button" }],
    });
    const firstDiff = diffDesignSystemSnapshots(null, baseSnapshot);
    expect(firstDiff.recommendedBump).toBe("minor");
    expect(firstDiff.tokens.added).toEqual(["primitive.color.brand"]);
    expect(firstDiff.assets.added).toEqual(["components:button"]);

    const firstRelease = generateReleaseSummary({
      dsName: "AffectUI",
      diff: firstDiff,
      isFirstRelease: true,
    });
    expect(firstRelease.recommendedBump).toBe("minor");
    expect(firstRelease.title).toContain("AffectUI");
    expect(firstRelease.components).toContain("components:button");

    const tokenChangedSnapshot = makeSnapshot({
      tokenValue: "#222222",
      assets: [{ id: "button" }],
    });
    const patchDiff = diffDesignSystemSnapshots(baseSnapshot, tokenChangedSnapshot);
    expect(patchDiff.recommendedBump).toBe("patch");
    expect(patchDiff.tokens.changed).toContain("primitive.color.brand");
    expect(generateReleaseSummary({ dsName: "AffectUI", diff: patchDiff }).recommendedBump).toBe(
      "patch",
    );

    const addedSnapshot = makeSnapshot({
      tokenValue: "#111111",
      assets: [{ id: "button" }, { id: "badge" }, { id: "bar-chart", collectionId: "charts" }],
    });
    const minorDiff = diffDesignSystemSnapshots(baseSnapshot, addedSnapshot);
    expect(minorDiff.recommendedBump).toBe("minor");
    expect(minorDiff.assets.added).toEqual(["charts:bar-chart", "components:badge"]);

    const removedSnapshot = makeSnapshot({
      tokenValue: "#111111",
      assets: [],
    });
    const majorDiff = diffDesignSystemSnapshots(baseSnapshot, removedSnapshot);
    expect(majorDiff.recommendedBump).toBe("major");
    expect(majorDiff.assets.removed).toEqual(["components:button"]);
    expect(generateReleaseSummary({ dsName: "AffectUI", diff: majorDiff }).recommendedBump).toBe(
      "major",
    );

    // Integrated deterministic summary from the workspace working tree
    const homeDir = await createTempDir("murasaki-summary-");
    const workspaceService = new WorkspaceService({ homeDir });
    const timeline = new TimelineService({ homeDir, workspaceService });
    const workspace = await workspaceService.init({ id: "summary-ws", name: "Summary WS" });
    await workspaceService.createApp("summary-ws", {
      id: "ios",
      name: "iOS",
      targets: ["ios-mobile"],
    });
    await mkdir(path.join(workspace.sandboxPath, "packages", "core-state"), { recursive: true });
    await writeFile(
      path.join(workspace.sandboxPath, "packages", "core-state", "index.ts"),
      "export const stateVersion = 1;\n",
      "utf8",
    );
    await mkdir(path.join(workspace.sandboxPath, "design-systems", "ink", "tokens"), {
      recursive: true,
    });
    await writeFile(
      path.join(workspace.sandboxPath, "design-systems", "ink", "tokens", "tokens.dtcg.json"),
      JSON.stringify({
        primitive: { color: { ink: { $type: "color", $value: "#0f172a" } } },
      }),
      "utf8",
    );
    await timeline.commitMilestone({
      workspaceId: workspace.id,
      type: "milestone",
      title: "Starter app",
      summary: "Initial workspace app",
    });
    await writeFile(
      path.join(workspace.sandboxPath, "apps", "ios", "src", "pages", "Feed.tsx"),
      "export function Feed() { return <main>Feed</main>; }\n",
      "utf8",
    );
    await writeFile(
      path.join(workspace.sandboxPath, "packages", "core-state", "index.ts"),
      "export const stateVersion = 2;\n",
      "utf8",
    );
    await writeFile(
      path.join(workspace.sandboxPath, "design-systems", "ink", "tokens", "tokens.dtcg.json"),
      JSON.stringify({
        primitive: {
          color: {
            ink: { $type: "color", $value: "#0f172a" },
            paper: { $type: "color", $value: "#f8fafc" },
          },
        },
      }),
      "utf8",
    );

    const commitSummary = await timeline.generateCommitSummary(workspace.id);
    expect(commitSummary.pages).toEqual(["Feed"]);
    expect(commitSummary.systemUpdates).toEqual(
      expect.arrayContaining(["Token: tokens.dtcg.json", "共享包: core-state"]),
    );
    expect(commitSummary.title).toContain("同步页面与设计体系");
  });
});

describe("M4 & M5: Canvas Schema Shells & Element Context Compression", () => {
  it("validates CanvasDocumentSchema shells, pages, groups, edges, notes, and simplified page kinds", () => {
    const parsed = CanvasDocumentSchema.parse({
      schemaVersion: "1",
      activePage: "ds-btn",
      pages: [
        { id: "ds-root", name: "Overview", kind: "ds-language" },
        {
          id: "ds-btn",
          name: "Button",
          parentId: "ds-root",
          kind: "ds-collection",
          collectionId: "components",
        },
        { id: "cross-flow", name: "Cross App Flow", appId: "main", group: "Product Flows" },
      ],
      groups: {
        "grp-choose": {
          page: "cross-flow",
          title: "Choose layout direction",
          kind: "variants",
          frames: ["btn-main", "watch-card"],
          choose: true,
          recommend: "btn-main",
        },
      },
      frames: {
        "btn-main": {
          page: "ds-btn",
          appId: "main",
          title: "Desktop Window",
          file: "components/button/board.tsx",
          x: 0,
          y: 0,
          w: 1280,
          h: 800,
          shell: "macos-inset",
        },
        "watch-card": {
          page: "cross-flow",
          appId: "watch",
          title: "Watch Heart Rate",
          file: "apps/watch/src/pages/HeartRate.tsx",
          x: 1360,
          y: 0,
          w: 198,
          h: 242,
          shell: "watchos",
        },
      },
      edges: [
        {
          id: "edge-main-watch",
          page: "cross-flow",
          from: "btn-main",
          to: "watch-card",
          label: "Sync to watch",
        },
      ],
      notes: {
        "note-1": {
          page: "cross-flow",
          kind: "sticky",
          x: 10,
          y: 20,
          text: "Remember to verify responsive states",
        },
      },
    });

    expect(parsed.pages[1]?.parentId).toBe("ds-root");
    expect(parsed.pages[1]?.kind).toBe("ds-collection");
    expect(parsed.pages[1]?.collectionId).toBe("components");
    expect(parsed.pages[2]?.appId).toBe("main");
    expect(parsed.pages[2]?.group).toBe("Product Flows");
    expect(parsed.pages[0]?.group).toBeUndefined();
    expect(parsed.groups["grp-choose"]?.choose).toBe(true);
    expect(parsed.groups["grp-choose"]?.recommend).toBe("btn-main");
    expect(parsed.groups["grp-choose"]?.frames).toEqual(["btn-main", "watch-card"]);
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.edges[0]).toMatchObject({
      from: "btn-main",
      to: "watch-card",
      label: "Sync to watch",
    });
    expect(parsed.notes["note-1"]?.text).toContain("responsive states");
    expect(parsed.frames["btn-main"]?.shell).toBe("macos-inset");
    expect(parsed.frames["watch-card"]?.shell).toBe("watchos");

    const emptyParsed = CanvasDocumentSchema.parse({ schemaVersion: "1", pages: [] });
    expect(emptyParsed.pages).toEqual([]);
    expect(emptyParsed.activePage).toBeUndefined();
    expect(emptyParsed.groups).toEqual({});

    const omittedPagesParsed = CanvasDocumentSchema.parse({ schemaVersion: "1" });
    expect(omittedPagesParsed.pages).toEqual([]);
    expect(
      CanvasPageSchema.safeParse({ id: "empty-group", name: "Empty Group", group: "" }).success,
    ).toBe(false);
  });

  it("folds CSS box values into minimal shorthand", () => {
    expect(collapseCssBox("12px", "12px", "12px", "12px")).toBe("12px");
    expect(collapseCssBox("8px", "16px", "8px", "16px")).toBe("8px 16px");
    expect(collapseCssBox("4px", "8px", "12px", "8px")).toBe("4px 8px 12px");
    expect(collapseCssBox("1px", "2px", "3px", "4px")).toBe("1px 2px 3px 4px");
  });
});

describe("M0 & M7: Legacy Copy Cleanup & Skill-MCP Contract Consistency", () => {
  it("contains zero legacy '改稿' copy in skills and workbench i18n", async () => {
    const skillsRoot = path.join(REPO_ROOT, "packages", "skills", "skills");
    const skillDirs = await readdir(skillsRoot);
    for (const dir of skillDirs) {
      const skillFile = path.join(skillsRoot, dir, "SKILL.md");
      if (existsSync(skillFile)) {
        const content = await readFile(skillFile, "utf8");
        expect(content, `${dir}/SKILL.md should not mention 改稿`).not.toContain("改稿");
      }
    }

    const i18nDir = path.join(REPO_ROOT, "apps", "workbench", "src", "renderer", "src", "i18n");
    const i18nFiles = await readdir(i18nDir);
    for (const file of i18nFiles) {
      if (file.endsWith(".ts")) {
        const content = await readFile(path.join(i18nDir, file), "utf8");
        expect(content, `i18n/${file} should not mention 改稿`).not.toContain("改稿");
      }
    }
  });

  it("keeps core MCP tools registered and aligned with skills", async () => {
    const mcpServerSrc = await readFile(
      path.join(REPO_ROOT, "packages", "mcp", "src", "server.ts"),
      "utf8",
    );
    const requiredTools = [
      "murasaki_commit",
      "murasaki_ds_query",
      "murasaki_ds_publish",
      "murasaki_plan",
    ];
    for (const tool of requiredTools) {
      expect(mcpServerSrc, `MCP server should register ${tool}`).toContain(`"${tool}"`);
    }

    const usingMurasaki = await readFile(
      path.join(REPO_ROOT, "packages", "skills", "skills", "using-murasaki", "SKILL.md"),
      "utf8",
    );
    expect(usingMurasaki).toContain("murasaki_commit");
    expect(usingMurasaki).toContain("murasaki_ds_query");
    expect(usingMurasaki).toContain("murasaki_ds_publish");
  });
});
