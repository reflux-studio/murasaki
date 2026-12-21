import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  capturePreviewRoute,
  PreviewRuntimeManager,
  TimelineService,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-runtime-test-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const manager = managersToCleanup.pop();
    if (manager) {
      await manager.stopAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Seam 2: Native ESM Single-File Transform, Per-Frame Fault Isolation & Headless Chromium Capture (ADR-0005)", () => {
  it("serves concurrent zero-node_modules workspace sandboxes, captures desktop/narrow PNGs and runtime errors, and stops cleanly", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "preview-app", name: "Preview App" });
    const brokenWs = await workspaceService.init({
      id: "preview-broken",
      name: "Broken Preview App",
    });
    await writeStarterLocalDesignSystem(path.join(ws.sandboxPath, "design-systems", "preview-ds"), {
      id: "preview-ds",
      name: "Preview DS",
      description: "Preview design system",
    });
    await writeStarterLocalDesignSystem(
      path.join(brokenWs.sandboxPath, "design-systems", "preview-ds"),
      { id: "preview-ds", name: "Preview DS", description: "Preview design system" },
    );
    await workspaceService.createApp("preview-app", { id: "main", name: "Preview App" });
    await workspaceService.createApp("preview-broken", {
      id: "main",
      name: "Broken Preview App",
    });

    // Zero node_modules required in either sandbox!
    expect(existsSync(path.join(ws.sandboxPath, "node_modules"))).toBe(false);
    expect(existsSync(path.join(brokenWs.sandboxPath, "node_modules"))).toBe(false);

    // Inject intentional console.error + uncaught runtime throw into brokenWs's HomePage
    const brokenHomePath = path.join(
      brokenWs.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "HomePage.tsx",
    );
    await writeFile(
      brokenHomePath,
      [
        'import { useEffect } from "react";',
        "export function HomePage() {",
        "  useEffect(() => {",
        '    console.error("murasaki-console-boom");',
        '    setTimeout(() => { throw new Error("murasaki-runtime-boom"); }, 10);',
        "  }, []);",
        "  return <main>Broken Preview</main>;",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const manager = new PreviewRuntimeManager({
      homeDir,
      workspaceService,
    });
    managersToCleanup.push(manager);

    const mainServer = await manager.start({ workspaceId: "preview-app" });
    const brokenServer = await manager.start({ workspaceId: "preview-broken" });
    expect(mainServer.port).toBe(brokenServer.port);
    expect(mainServer.url).not.toBe(brokenServer.url);
    expect(mainServer.url).toContain("/s/");

    const statuses = await manager.status();
    expect(statuses).toHaveLength(2);
    expect(statuses.every((s) => s.alive)).toBe(true);

    // Capture clean main workspace route at desktop + narrow viewports via Headless Chromium
    const cleanOutDir = path.join(homeDir, "captures", "main");
    const cleanCapture = await capturePreviewRoute({
      baseUrl: mainServer.url,
      route: "/",
      outputDir: cleanOutDir,
    });

    expect(cleanCapture.consoleErrors).toEqual([]);
    expect(cleanCapture.pageErrors).toEqual([]);
    expect(cleanCapture.screenshots).toHaveLength(2);
    for (const shot of cleanCapture.screenshots) {
      expect(existsSync(shot.filePath)).toBe(true);
      const buf = await readFile(shot.filePath);
      expect(buf.byteLength).toBeGreaterThan(1000);
      expect(buf[0]).toBe(0x89);
      expect(buf[1]).toBe(0x50);
    }

    // Capture broken workspace route -> detects console error and uncaught runtime error
    const brokenOutDir = path.join(homeDir, "captures", "broken");
    const brokenCapture = await capturePreviewRoute({
      baseUrl: brokenServer.url,
      route: "/",
      outputDir: brokenOutDir,
      settleMs: 350,
    });
    expect(brokenCapture.consoleErrors.some((msg) => msg.includes("murasaki-console-boom"))).toBe(
      true,
    );
    expect(brokenCapture.pageErrors.some((msg) => msg.includes("murasaki-runtime-boom"))).toBe(
      true,
    );

    const stopMain = await manager.stop({ workspaceId: "preview-app" });
    expect(stopMain.stopped).toBe(true);
    const remaining = await manager.status();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.key).toBe("preview-broken");

    await manager.cleanupOrphans();
    expect(await manager.status()).toEqual([]);
  }, 30_000);

  it("isolates per-frame syntax errors without breaking healthy frames, redirects directory index imports, keeps git clean, and exports offline static HTML", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "static-app", name: "Static App" });
    await writeStarterLocalDesignSystem(path.join(ws.sandboxPath, "design-systems", "static-ds"), {
      id: "static-ds",
      name: "Static DS",
      description: "Static design system",
    });
    await workspaceService.createApp("static-app", { id: "main", name: "Static App" });
    const localDsDir = path.join(ws.sandboxPath, "design-systems", "local");
    await writeStarterLocalDesignSystem(localDsDir, {
      id: "local",
      name: "Local DS",
      description: "Local design system",
    });
    const localOverrideDir = path.join(localDsDir, "code", "react");
    await writeFile(
      path.join(localOverrideDir, "Button.tsx"),
      "export function Button() { return <button className='bg-[var(--semantic-bg-surface)]'>Local</button>; }\n",
      "utf8",
    );
    const timeline = new TimelineService({ homeDir, workspaceService });
    await timeline.commitMilestone({
      workspaceId: "static-app",
      type: "milestone",
      title: "Initialize static app",
      summary: "Initial starter workspace.",
    });
    const manager = new PreviewRuntimeManager({
      homeDir,
      workspaceService,
    });
    managersToCleanup.push(manager);

    const server = await manager.start({ workspaceId: "static-app" });

    // Git working tree remains completely clean (no .murasaki/dist or .entries written during preview!)
    const gitDir = workspaceService.homeStore.getGitStoreDir("static-app");
    const { stdout: gitStatusOut } = await execFileAsync(
      "git",
      ["--git-dir", gitDir, "--work-tree", ws.sandboxPath, "status", "--short"],
      { cwd: ws.sandboxPath },
    );
    expect(gitStatusOut.trim()).toBe("");

    // Write a broken page next to the healthy HomePage -> HomePage stays 100% healthy!
    await writeFile(
      path.join(ws.sandboxPath, "apps", "main", "src", "pages", "BrokenPage.tsx"),
      "export function BrokenPage() { return <<<< SYNTAX_BOOM; }",
      "utf8",
    );

    const runtimeOrigin = new URL(server.url).origin;
    const [brokenModRes, healthyModRes, jsxDevRes] = await Promise.all([
      fetch(`${server.url}/__murasaki/module/apps/main/src/pages/BrokenPage.tsx`),
      fetch(`${server.url}/__murasaki/module/apps/main/src/pages/HomePage.tsx`),
      fetch(`${runtimeOrigin}/__murasaki/runtime/react-jsx-dev-runtime.js`),
    ]);
    expect(brokenModRes.status).toBe(200);
    expect(await brokenModRes.text()).toContain("throw new SyntaxError");
    expect(healthyModRes.status).toBe(200);
    expect(await healthyModRes.text()).not.toContain("throw new SyntaxError");
    expect(jsxDevRes.status).toBe(200);
    const jsxDevSource = await jsxDevRes.text();
    expect(jsxDevSource).toContain("jsxDEV");
    expect(jsxDevSource).not.toContain("Minified React error");

    // Directory index.tsx canonical 302 redirect preserves relative ESM resolution
    const compoundDir = path.join(ws.sandboxPath, "src", "components", "radio");
    await mkdir(compoundDir, { recursive: true });
    await writeFile(
      path.join(compoundDir, "index.tsx"),
      "export function Radio() { return <div>Radio</div>; }\n",
      "utf8",
    );
    const dirRes = await fetch(`${server.url}/__murasaki/module/src/components/radio`, {
      redirect: "manual",
    });
    expect(dirRes.status).toBe(302);
    const dirLocation = dirRes.headers.get("location") ?? "";
    expect(dirLocation.startsWith("/s/")).toBe(true);
    expect(dirLocation.endsWith("/__murasaki/module/src/components/radio/index.tsx")).toBe(true);

    // Local design-systems/<dsId> layer & explicit namespaced `@ds/<source>/<comp>` resolution
    expect(existsSync(path.join(ws.sandboxPath, "design-systems", "static-ds", "ds.json"))).toBe(
      true,
    );
    const dsRes = await fetch(`${server.url}/__murasaki/ds/static-ds/code/react/button`, {
      redirect: "manual",
    });
    expect(dsRes.status).toBe(302);
    expect(dsRes.headers.get("location") ?? "").toContain(
      "/__murasaki/ds/static-ds/code/react/Button.tsx",
    );

    const localRes = await fetch(`${server.url}/__murasaki/ds/local/code/react/button`, {
      redirect: "manual",
    });
    expect(localRes.status).toBe(302);
    expect(localRes.headers.get("location") ?? "").toContain(
      "/__murasaki/ds/local/code/react/Button.tsx",
    );

    // Local DS CSS + arbitrary Tailwind var(...) utilities are served in /__murasaki/styles.css
    const stylesRes = await fetch(`${server.url}/__murasaki/styles.css`);
    expect(stylesRes.status).toBe(200);
    const stylesCss = await stylesRes.text();
    expect(stylesCss).toContain(".bg-\\[var\\(--semantic-bg-surface\\)\\]");
    const localDsCssPath = path.join(localDsDir, "code", "styles", "base.css");
    if (existsSync(localDsCssPath)) {
      const rawDsCss = await readFile(localDsCssPath, "utf8");
      if (rawDsCss.trim()) {
        expect(stylesCss).toContain(rawDsCss.trim().slice(0, 24));
      }
    }

    // Seed one canvas frame for export verification
    await writeFile(
      path.join(ws.sandboxPath, "canvas.json"),
      JSON.stringify(
        {
          schemaVersion: "1",
          activePage: "overview",
          pages: [{ id: "overview", name: "Overview" }],
          groups: {},
          frames: {
            "overview-default": {
              page: "overview",
              title: "Overview",
              file: "apps/main/src/pages/HomePage.tsx",
              export: "HomePage",
              x: 0,
              y: 0,
              w: 1280,
              h: 820,
            },
          },
          edges: [],
          notes: {},
        },
        null,
        2,
      ),
      "utf8",
    );

    // Offline static HTML export bundles runtime.js + styles.css + frames/*.html + HANDOFF.json
    const exportDir = path.join(homeDir, "exported");
    const exported = await workspaceService.exportWorkspace("static-app", exportDir);
    expect(exported.exportedFiles).toContain("HANDOFF.json");
    expect(exported.exportedFiles).toContain("dist/runtime.js");
    expect(exported.exportedFiles).toContain("dist/index.html");
    expect(exported.exportedFiles).toContain("dist/frames/overview-default.html");
    expect(exported.exportedFiles).not.toContain("src/design-system/llms.txt");

    await manager.stop({ workspaceId: "static-app" });
  });

  it("initializes pitch-deck, event-poster, and saas-app starter templates with valid grid canvas documents", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });

    await workspaceService.init({
      id: "deck-demo",
      name: "Q4 Pitch",
      template: "pitch-deck",
    });
    const deckCanvas = JSON.parse(
      await readFile(path.join(homeDir, "workspaces", "deck-demo", "canvas.json"), "utf8"),
    ) as { frames: Record<string, { x: number; y: number; w: number; h: number }> };
    const deckFrames = Object.values(deckCanvas.frames);
    expect(deckFrames).toHaveLength(4);
    expect(deckFrames.every((f) => f.w === 1280 && f.h === 720)).toBe(true);
    expect(new Set(deckFrames.map((f) => f.y)).size).toBe(2);

    await workspaceService.init({
      id: "poster-demo",
      name: "Autumn Fest",
      template: "event-poster",
    });
    const posterCanvas = JSON.parse(
      await readFile(path.join(homeDir, "workspaces", "poster-demo", "canvas.json"), "utf8"),
    ) as { frames: Record<string, { w: number; h: number }> };
    const posterFrames = Object.values(posterCanvas.frames);
    expect(posterFrames).toHaveLength(3);
    expect(posterFrames.every((f) => f.w === 900 && f.h === 1200)).toBe(true);

    await workspaceService.init({
      id: "saas-demo",
      name: "Acme Cloud",
      template: "saas-app",
    });
    const saasCanvas = JSON.parse(
      await readFile(path.join(homeDir, "workspaces", "saas-demo", "canvas.json"), "utf8"),
    ) as { frames: Record<string, { w: number; h: number }> };
    expect(Object.keys(saasCanvas.frames)).toHaveLength(2);
  });
});
