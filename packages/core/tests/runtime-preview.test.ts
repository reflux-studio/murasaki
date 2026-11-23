import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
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

const REPO_NODE_MODULES = path.resolve(import.meta.dirname, "../../../node_modules");

const tempHomes: string[] = [];
const managersToCleanup: DevServerManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "palladio-runtime-test-"));
  tempHomes.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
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

describe("Seam 2: DevServerManager & Headless Chromium Viewport Capture (real React + Vite fixture)", () => {
  it("runs concurrent Project and Draft Vite servers on distinct dynamic ports, captures desktop/narrow PNGs and console/runtime errors, and cleans up orphan PIDs", async () => {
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

    // Link workspace node_modules (vite + react + react-dom) into both isolated sandboxes
    await symlink(REPO_NODE_MODULES, path.join(proj.sandboxPath, "node_modules"));
    await symlink(REPO_NODE_MODULES, path.join(draft.worktreePath, "node_modules"));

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
    expect(isPidAlive(mainServer.pid)).toBe(true);
    expect(isPidAlive(draftServer.pid)).toBe(true);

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
      // PNG signature bytes: 89 50 4E 47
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
    expect(isPidAlive(mainServer.pid)).toBe(false);
    expect(isPidAlive(draftServer.pid)).toBe(true);

    // Simulate Workbench restart after crash: fresh DevServerManager cleans up orphaned Draft PID
    const restartedManager = new DevServerManager({ homeDir, projectService, draftService });
    const swept = await restartedManager.cleanupOrphans();
    expect(swept.cleanedPids).toContain(draftServer.pid);
    expect(isPidAlive(draftServer.pid)).toBe(false);
    expect(await restartedManager.status()).toEqual([]);
  });

  it("automatically symlinks project node_modules into Draft worktrees lacking node_modules and cleans them on discard", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "link-ds", name: "Link DS" });
    await dsService.release("link-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "link-app",
      name: "Link App",
      designSystemId: "link-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.create("link-app", {
      id: "req-missing-nm",
      title: "Draft created before node_modules",
    });
    expect(existsSync(path.join(draft.worktreePath, "node_modules"))).toBe(false);

    // Install/link node_modules only on the root Project sandbox after Draft creation
    await symlink(REPO_NODE_MODULES, path.join(proj.sandboxPath, "node_modules"));

    const manager = new DevServerManager({ homeDir, projectService, draftService });
    managersToCleanup.push(manager);

    const server = await manager.start({ projectId: "link-app", draftId: "req-missing-nm" });
    expect(server.port).toBeGreaterThan(0);
    expect(isPidAlive(server.pid)).toBe(true);

    const nmStat = await lstat(path.join(draft.worktreePath, "node_modules"));
    expect(nmStat.isSymbolicLink()).toBe(true);

    // Runtime Vite wrapper injects /@palladio-bridge.js without touching repo files
    const indexHtmlRes = await fetch(server.url);
    expect(indexHtmlRes.ok).toBe(true);
    const indexHtmlText = await indexHtmlRes.text();
    expect(indexHtmlText).toContain("/@palladio-bridge.js");

    const bridgeRes = await fetch(`${server.url}/@palladio-bridge.js`);
    expect(bridgeRes.ok).toBe(true);
    const bridgeCode = await bridgeRes.text();
    expect(bridgeCode).toContain("window.__palladioInspector");
    expect(bridgeCode).toContain("palladio-preview");

    const { stdout: gitStatusOut } = await execFileAsync("git", ["status", "--short"], {
      cwd: draft.worktreePath,
    });
    expect(gitStatusOut.trim()).toBe("");

    await manager.stop({ projectId: "link-app", draftId: "req-missing-nm" });
    await draftService.discard("link-app", "req-missing-nm");
    expect(existsSync(draft.worktreePath)).toBe(false);

    // Creating a Draft when Project already has node_modules links immediately
    const draftWithNm = await draftService.create("link-app", {
      id: "req-with-nm",
      title: "Draft created after node_modules",
    });
    const immediateStat = await lstat(path.join(draftWithNm.worktreePath, "node_modules"));
    expect(immediateStat.isSymbolicLink()).toBe(true);
    await unlink(path.join(draftWithNm.worktreePath, "node_modules"));
  });
});
