import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasDocumentSchema,
  collapseCssBox,
  compressDomHtml,
  DesignSystemRegistryService,
  DesignSystemService,
  ProjectService,
  SummaryGeneratorService,
  TimelineService,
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

describe("M1: Physical .git Isolation & Global Registry", () => {
  it("stores .git strictly under ~/.murasaki/git-stores with zero .git inside workspace", async () => {
    const homeDir = await createTempDir("murasaki-isolation-");
    const dsService = new DesignSystemService({ homeDir });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({ id: "isolated-app", name: "Isolated App" });

    // Workspace MUST NOT contain .git
    expect(existsSync(path.join(proj.sandboxPath, ".git"))).toBe(false);

    // Git store MUST exist in isolated home directory
    const gitStoreDir = projectService.homeStore.getGitStoreDir("project", "isolated-app");
    expect(existsSync(gitStoreDir)).toBe(true);
    expect(gitStoreDir.startsWith(path.join(homeDir, "git-stores"))).toBe(true);

    // Timeline commit + restore works seamlessly against isolated git store
    const timeline = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
    const pagePath = path.join(proj.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx");
    await writeFile(pagePath, "export function HomePage() { return <main>V1</main>; }\n", "utf8");
    const m1 = await timeline.commitMilestone({
      assetKind: "project",
      assetId: "isolated-app",
      type: "page",
      title: "V1",
      summary: "First milestone",
    });

    await writeFile(pagePath, "export function HomePage() { return <main>V2</main>; }\n", "utf8");
    await timeline.restoreSnapshot({
      assetKind: "project",
      assetId: "isolated-app",
      ref: m1.sha,
    });
    expect(await readFile(pagePath, "utf8")).toContain("V1");
    expect(existsSync(path.join(proj.sandboxPath, ".git"))).toBe(false);
  });

  it("publishes monotonic immutable SemVer snapshots to global Registry and queries spec.json", async () => {
    const homeDir = await createTempDir("murasaki-registry-");
    const sourceDir = await createTempDir("murasaki-ds-src-");

    await mkdir(path.join(sourceDir, "components", "primary-button"), { recursive: true });
    await writeFile(
      path.join(sourceDir, "components", "primary-button", "spec.json"),
      JSON.stringify(
        {
          id: "primary-button",
          name: "Primary Button",
          category: "actions",
          description: "Main call-to-action button for primary flows",
          whenToUse: ["Submit form", "Confirm modal"],
          whenNotToUse: ["Destructive actions"],
          props: [{ name: "variant", type: "'solid' | 'ghost'", default: "'solid'" }],
        },
        null,
        2,
      ),
      "utf8",
    );
    await writeFile(
      path.join(sourceDir, "components", "primary-button", "index.tsx"),
      "export function PrimaryButton() { return <button>OK</button>; }\n",
      "utf8",
    );

    const registry = new DesignSystemRegistryService({ homeDir });
    const r1 = await registry.publish({
      dsId: "affect-ui",
      sourceDir,
      bump: "minor",
    });
    expect(r1.version).toBe("0.1.0");
    expect(existsSync(path.join(r1.snapshotDir, "components", "primary-button", "spec.json"))).toBe(
      true,
    );

    const r2 = await registry.publish({
      dsId: "affect-ui",
      sourceDir,
      bump: "minor",
    });
    expect(r2.version).toBe("0.2.0");

    const r3 = await registry.publish({
      dsId: "affect-ui",
      sourceDir,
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

    const queried = await registry.queryDesignSystem({
      dsDir: sourceDir,
      query: "Submit form",
    });
    expect(queried).toHaveLength(1);
    expect(queried[0]?.id).toBe("primary-button");
    expect(queried[0]?.kind).toBe("component");
  });

  it("generates structured milestone and release summaries via utility model or deterministic fallback", async () => {
    const deterministic = new SummaryGeneratorService();
    const ms = await deterministic.generateMilestoneSummary({
      changedFiles: [
        "src/pages/SettingsPage.tsx",
        "tokens/tokens.dtcg.json",
        "components/button/index.tsx",
      ],
    });
    expect(ms.source).toBe("deterministic");
    expect(ms.title.length).toBeGreaterThan(0);
    expect(ms.pages).toContain("SettingsPage");
    expect(ms.systemUpdates.length).toBeGreaterThan(0);

    const rel = await deterministic.generateReleaseSummary({
      dsName: "AffectUI",
      changedFiles: ["components/button/index.tsx"],
      isFirstRelease: false,
    });
    expect(rel.source).toBe("deterministic");
    expect(rel.recommendedBump).toBe("minor");
    expect(rel.components.length).toBeGreaterThan(0);

    const withUtilityModel = new SummaryGeneratorService({
      complete: async () =>
        JSON.stringify({
          type: "polish",
          title: "Refine billing table spacing",
          summary: "Adjusted cell padding and contrast on billing page.",
          pages: ["BillingPage"],
          systemUpdates: ["spacing-token"],
        }),
    });
    const aiMs = await withUtilityModel.generateMilestoneSummary({
      changedFiles: ["src/pages/BillingPage.tsx"],
      diffText: "+ padding: 16px;",
    });
    expect(aiMs.source).toBe("utility-model");
    expect(aiMs.type).toBe("polish");
    expect(aiMs.title).toBe("Refine billing table spacing");
  });
});

describe("M4 & M5: Canvas Schema Shells & Element Context Compression", () => {
  it("validates CanvasDocumentSchema shells (macos-inset, watchos) and simplified page kinds", () => {
    const parsed = CanvasDocumentSchema.parse({
      schemaVersion: "1",
      pages: [
        { id: "ds-root", name: "Overview", kind: "ds-language" },
        {
          id: "ds-btn",
          name: "Button",
          parentId: "ds-root",
          kind: "ds-collection",
        },
      ],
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
          page: "ds-btn",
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
    });

    expect(parsed.pages[1]?.parentId).toBe("ds-root");
    expect(parsed.pages[1]?.kind).toBe("ds-collection");
    expect(parsed.frames["btn-main"]?.shell).toBe("macos-inset");
    expect(parsed.frames["watch-card"]?.shell).toBe("watchos");
  });

  it("folds CSS box values and compresses DOM HTML with SVG collapse & 80/20 truncation", () => {
    expect(collapseCssBox("12px", "12px", "12px", "12px")).toBe("12px");
    expect(collapseCssBox("8px", "16px", "8px", "16px")).toBe("8px 16px");
    expect(collapseCssBox("4px", "8px", "12px", "8px")).toBe("4px 8px 12px");
    expect(collapseCssBox("1px", "2px", "3px", "4px")).toBe("1px 2px 3px 4px");

    const svgHtml =
      '<button class="btn"><svg viewBox="0 0 24 24"><path d="M0 0 L24 24"/><circle cx="12" cy="12" r="5"/></svg><span>Save</span></button>';
    const compressedSvg = compressDomHtml(svgHtml, 400);
    expect(compressedSvg).toContain("<svg />");
    expect(compressedSvg).not.toContain("M0 0 L24 24");
    expect(compressedSvg).toContain("<span>Save</span>");

    const hugeHtml = `<div>${"<span>content</span>".repeat(200)}</div>`;
    const truncated = compressDomHtml(hugeHtml, 400);
    expect(truncated.length).toBeLessThanOrEqual(450);
    expect(truncated).toContain("omitted");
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
