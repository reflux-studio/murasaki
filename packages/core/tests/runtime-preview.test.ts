import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  capturePreviewRoute,
  DesignSystemService,
  DevServerManager,
  DraftService,
  ProjectService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempHomes: string[] = [];
const managersToCleanup: DevServerManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "palladio-runtime-test-"));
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

describe("Seam 2: In-Process Compiler, Pre-Bundled @ui-sdk Runtime & Headless Chromium Capture (ADR-0005)", () => {
  it("compiles and serves concurrent zero-node_modules Project and Draft sandboxes, captures desktop/narrow PNGs and console/runtime errors, and stops cleanly", async () => {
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

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("preview-app", {
      id: "req-broken",
      title: "Runtime Error Draft",
    });

    // Zero node_modules required in either sandbox!
    expect(existsSync(path.join(proj.sandboxPath, "node_modules"))).toBe(false);
    expect(existsSync(path.join(draft.worktreePath, "node_modules"))).toBe(false);

    // Inject intentional console.error + uncaught runtime throw into the Draft only
    await writeFile(
      path.join(draft.worktreePath, "src", "App.tsx"),
      [
        'import { useEffect } from "react";',
        'import { HomePage } from "./pages/HomePage";',
        "export function App() {",
        "  useEffect(() => {",
        '    console.error("palladio-console-boom");',
        '    setTimeout(() => { throw new Error("palladio-runtime-boom"); }, 10);',
        "  }, []);",
        "  return <HomePage />;",
        "}",
      ].join("\n"),
    );

    const manager = new DevServerManager({ homeDir, projectService, draftService });
    managersToCleanup.push(manager);

    // Start both Project main and Draft concurrently on dynamic free ports
    const mainServer = await manager.start({ projectId: "preview-app" });
    const draftServer = await manager.start({ projectId: "preview-app", draftId: "req-broken" });

    expect(mainServer.port).not.toBe(draftServer.port);

    const statuses = await manager.status();
    expect(statuses).toHaveLength(2);
    expect(statuses.every((s) => s.alive && s.buildStatus?.status === "ready")).toBe(true);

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
      expect(buf[2]).toBe(0x4e);
      expect(buf[3]).toBe(0x47);
    }

    // Capture Draft route -> must detect console error and uncaught runtime error
    const draftOutDir = path.join(homeDir, "captures", "draft");
    const draftCapture = await capturePreviewRoute({
      baseUrl: draftServer.url,
      route: "/",
      outputDir: draftOutDir,
      settleMs: 350,
    });
    expect(draftCapture.consoleErrors.some((msg) => msg.includes("palladio-console-boom"))).toBe(
      true,
    );
    expect(draftCapture.pageErrors.some((msg) => msg.includes("palladio-runtime-boom"))).toBe(true);

    // Manual stop terminates Project main server only
    const stopMain = await manager.stop({ projectId: "preview-app" });
    expect(stopMain.stopped).toBe(true);
    const remaining = await manager.status();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.key).toBe("preview-app::req-broken");

    // Cleanup sweeps all servers cleanly
    await manager.cleanupOrphans();
    expect(await manager.status()).toEqual([]);
  });

  it("emits static HTML scenes & component frames with bundled runtime.js, captures exact compile diagnostics, and keeps git worktree clean", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "static-ds", name: "Static DS" });
    await dsService.release("static-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "static-app",
      name: "Static App",
      designSystemId: "static-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("static-app", {
      id: "req-static",
      title: "Static Artifact Draft",
    });
    expect(existsSync(path.join(draft.worktreePath, "node_modules"))).toBe(false);

    const manager = new DevServerManager({ homeDir, projectService, draftService });
    managersToCleanup.push(manager);

    const server = await manager.start({ projectId: "static-app", draftId: "req-static" });
    expect(server.port).toBeGreaterThan(0);

    // Verify static HTML scene, live component frame, runtime.js, and bridge script
    const [appRes, sceneRes, compRes, runtimeRes, bridgeRes] = await Promise.all([
      fetch(`${server.url}/`),
      fetch(`${server.url}/__palladio/scene?scene=home/OverviewDefault`),
      fetch(`${server.url}/__palladio/component?id=button`),
      fetch(`${server.url}/runtime.js`),
      fetch(`${server.url}/@palladio-bridge.js`),
    ]);
    expect(appRes.ok).toBe(true);
    expect(sceneRes.ok).toBe(true);
    expect(compRes.ok).toBe(true);
    expect(runtimeRes.ok).toBe(true);
    expect(bridgeRes.ok).toBe(true);

    const [appHtml, runtimeJs, bridgeJs] = await Promise.all([
      appRes.text(),
      runtimeRes.text(),
      bridgeRes.text(),
    ]);
    expect(appHtml).toContain("runtime.js");
    expect(runtimeJs).toContain("__PALLADIO_RUNTIME__");
    expect(runtimeJs).toContain("__PALLADIO_AGENT__");
    expect(bridgeJs).toContain("window.__palladioInspector");
    expect(bridgeJs).toContain("agent-act");

    // Git working tree remains completely clean because .palladio/dist/ is gitignored
    const { stdout: gitStatusOut } = await execFileAsync("git", ["status", "--short"], {
      cwd: draft.worktreePath,
    });
    expect(gitStatusOut.trim()).toBe("");

    // Exact structured compile diagnostic on syntax error
    const appTsxPath = path.join(draft.worktreePath, "src", "App.tsx");
    const origApp = await readFile(appTsxPath, "utf8");
    await writeFile(appTsxPath, "export function App() { return ( <<<< BROKEN; }", "utf8");
    const errManifest = await manager.rebuild({ projectId: "static-app", draftId: "req-static" });
    expect(errManifest.status).toBe("error");
    expect(errManifest.errors.length).toBeGreaterThan(0);
    expect(errManifest.errors[0]?.file).toContain("src/App.tsx");
    expect(errManifest.errors[0]?.line).toBe(1);

    // Restore and verify clean recovery
    await writeFile(appTsxPath, origApp, "utf8");
    const okManifest = await manager.rebuild({ projectId: "static-app", draftId: "req-static" });
    expect(okManifest.status).toBe("ready");
    expect(okManifest.errors).toEqual([]);

    // Exported project includes compiled static dist/ + HANDOFF.json + llms.txt
    const exportDir = path.join(homeDir, "exported");
    const exported = await projectService.exportProject("static-app", exportDir);
    expect(exported.exportedFiles).toContain("HANDOFF.json");
    expect(exported.exportedFiles).toContain("dist/runtime.js");
    expect(exported.exportedFiles).toContain("dist/app.html");
    expect(exported.exportedFiles).toContain("src/design-system/llms.txt");

    await manager.stop({ projectId: "static-app", draftId: "req-static" });
    await draftService.discard("static-app", "req-static");
    expect(existsSync(draft.worktreePath)).toBe(false);
  });
});
