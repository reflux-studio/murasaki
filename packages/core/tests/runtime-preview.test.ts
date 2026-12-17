import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  capturePreviewRoute,
  DesignSystemService,
  PreviewRuntimeManager,
  ProjectService,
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
  it("serves concurrent zero-node_modules Project sandboxes, captures desktop/narrow PNGs and runtime errors, and stops cleanly", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "preview-ds", name: "Preview DS" });
    await dsService.release("preview-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "preview-app",
      name: "Preview App",
      designSystemId: "preview-ds",
    });
    const brokenProj = await projectService.init({
      id: "preview-broken",
      name: "Broken Preview App",
      designSystemId: "preview-ds",
    });

    // Zero node_modules required in either sandbox!
    expect(existsSync(path.join(proj.sandboxPath, "node_modules"))).toBe(false);
    expect(existsSync(path.join(brokenProj.sandboxPath, "node_modules"))).toBe(false);

    // Inject intentional console.error + uncaught runtime throw into brokenProj's HomePage
    const brokenHomePath = path.join(
      brokenProj.sandboxPath,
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
      designSystemService: dsService,
      projectService,
    });
    managersToCleanup.push(manager);

    const mainServer = await manager.start({ projectId: "preview-app" });
    const brokenServer = await manager.start({ projectId: "preview-broken" });
    expect(mainServer.port).toBe(brokenServer.port);
    expect(mainServer.url).not.toBe(brokenServer.url);
    expect(mainServer.url).toContain("/s/");

    const statuses = await manager.status();
    expect(statuses).toHaveLength(2);
    expect(statuses.every((s) => s.alive)).toBe(true);

    // Capture clean main Project route at desktop + narrow viewports via Headless Chromium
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

    // Capture broken project route -> detects console error and uncaught runtime error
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

    const stopMain = await manager.stop({ projectId: "preview-app" });
    expect(stopMain.stopped).toBe(true);
    const remaining = await manager.status();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.key).toBe("preview-broken");

    await manager.cleanupOrphans();
    expect(await manager.status()).toEqual([]);
  });

  it("isolates per-frame syntax errors without breaking healthy frames, redirects directory index imports, keeps git clean, and exports offline static HTML", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "static-ds", name: "Static DS" });
    await dsService.release("static-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "static-app",
      name: "Static App",
      designSystemId: "static-ds",
    });

    const manager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
    });
    managersToCleanup.push(manager);

    const server = await manager.start({ projectId: "static-app" });

    // Git working tree remains completely clean (no .murasaki/dist or .entries written during preview!)
    const gitDir = projectService.homeStore.getGitStoreDir("project", "static-app");
    const { stdout: gitStatusOut } = await execFileAsync(
      "git",
      ["--git-dir", gitDir, "--work-tree", proj.sandboxPath, "status", "--short"],
      { cwd: proj.sandboxPath },
    );
    expect(gitStatusOut.trim()).toBe("");

    // Write a broken page next to the healthy HomePage -> HomePage stays 100% healthy!
    await writeFile(
      path.join(proj.sandboxPath, "apps", "main", "src", "pages", "BrokenPage.tsx"),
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
    expect(jsxDevSource).toContain("jsxs");

    // Directory index.tsx canonical 302 redirect preserves relative ESM resolution
    const compoundDir = path.join(proj.sandboxPath, "src", "components", "radio");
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

    // Out-of-tree DesignSystem store & explicit namespaced `@ds/<source>/<comp>` resolution
    expect(
      existsSync(path.join(homeDir, "store", "ds", "static-ds@0.1.0", ".murasaki-store-ready")),
    ).toBe(true);
    const dsRes = await fetch(`${server.url}/__murasaki/ds/static-ds/code/react/button`, {
      redirect: "manual",
    });
    expect(dsRes.status).toBe(302);
    expect(dsRes.headers.get("location") ?? "").toContain(
      "/__murasaki/ds/static-ds/code/react/Button.tsx",
    );

    const localOverrideDir = path.join(proj.sandboxPath, "design-system", "code", "react");
    await mkdir(localOverrideDir, { recursive: true });
    await writeFile(
      path.join(localOverrideDir, "Button.tsx"),
      "export function Button() { return <button className='bg-[var(--semantic-bg-surface)]'>Local</button>; }\n",
      "utf8",
    );
    const localRes = await fetch(`${server.url}/__murasaki/ds/local/code/react/button`, {
      redirect: "manual",
    });
    expect(localRes.status).toBe(302);
    expect(localRes.headers.get("location") ?? "").toContain(
      "/__murasaki/ds/local/code/react/Button.tsx",
    );

    // Upstream DS CSS + arbitrary Tailwind var(...) utilities are served in /__murasaki/styles.css
    const stylesRes = await fetch(`${server.url}/__murasaki/styles.css`);
    expect(stylesRes.status).toBe(200);
    const stylesCss = await stylesRes.text();
    expect(stylesCss).toContain(".bg-\\[var\\(--semantic-bg-surface\\)\\]");
    const upstreamDsCssPath = path.join(
      homeDir,
      "design-systems",
      "static-ds",
      "code",
      "styles",
      "base.css",
    );
    if (existsSync(upstreamDsCssPath)) {
      const rawDsCss = await readFile(upstreamDsCssPath, "utf8");
      if (rawDsCss.trim()) {
        expect(stylesCss).toContain(rawDsCss.trim().slice(0, 24));
      }
    }

    // Seed one canvas frame for export verification
    await writeFile(
      path.join(proj.sandboxPath, "canvas.json"),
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
    const exported = await projectService.exportProject("static-app", exportDir);
    expect(exported.exportedFiles).toContain("HANDOFF.json");
    expect(exported.exportedFiles).toContain("dist/runtime.js");
    expect(exported.exportedFiles).toContain("dist/index.html");
    expect(exported.exportedFiles).toContain("dist/frames/overview-default.html");
    expect(exported.exportedFiles).not.toContain("src/design-system/llms.txt");

    await manager.stop({ projectId: "static-app" });
  });

  it("initializes pitch-deck, event-poster, and saas-app starter templates with valid grid canvas documents", async () => {
    const homeDir = await createTempHome();
    const projectService = new ProjectService({ homeDir });

    await projectService.init({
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

    await projectService.init({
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

    await projectService.init({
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
