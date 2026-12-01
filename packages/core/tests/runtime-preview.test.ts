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
  DraftService,
  PreviewRuntimeManager,
  ProjectService,
} from "../src/index.js";

const execFileAsync = promisify(execFile);

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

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

describe("Seam 2: Native ESM Single-File Transform, Per-Frame Fault Isolation & Headless Chromium Capture (ADR-0005)", () => {
  it("serves concurrent zero-node_modules Project and Draft sandboxes, captures desktop/narrow PNGs and runtime errors, and stops cleanly", async () => {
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

    // Inject intentional console.error + uncaught runtime throw into Draft's HomePage
    const draftHomePath = path.join(draft.worktreePath, "src", "pages", "HomePage.tsx");
    const origHome = await readFile(draftHomePath, "utf8");
    await writeFile(
      draftHomePath,
      origHome
        .replace(
          'import { useState } from "react";',
          'import { useEffect, useState } from "react";',
        )
        .replace(
          'const [newTitle, setNewTitle] = useState("");',
          [
            'const [newTitle, setNewTitle] = useState("");',
            "useEffect(() => {",
            '  console.error("palladio-console-boom");',
            '  setTimeout(() => { throw new Error("palladio-runtime-boom"); }, 10);',
            "}, []);",
          ].join("\n"),
        ),
    );

    const manager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    managersToCleanup.push(manager);

    const mainServer = await manager.start({ projectId: "preview-app" });
    const draftServer = await manager.start({ projectId: "preview-app", draftId: "req-broken" });
    expect(mainServer.port).toBe(draftServer.port);
    expect(mainServer.url).not.toBe(draftServer.url);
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

    // Capture Draft route -> detects console error and uncaught runtime error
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

    const stopMain = await manager.stop({ projectId: "preview-app" });
    expect(stopMain.stopped).toBe(true);
    const remaining = await manager.status();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.key).toBe("preview-app::req-broken");

    await manager.cleanupOrphans();
    expect(await manager.status()).toEqual([]);
  });

  it("isolates per-frame syntax errors without breaking healthy frames, redirects directory index imports, keeps git clean, and exports offline static HTML", async () => {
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
      title: "Isolation & Export Draft",
    });

    const manager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    managersToCleanup.push(manager);

    const server = await manager.start({ projectId: "static-app", draftId: "req-static" });

    // Git working tree remains completely clean (no .palladio/dist or .entries written during preview!)
    const { stdout: gitStatusOut } = await execFileAsync("git", ["status", "--short"], {
      cwd: draft.worktreePath,
    });
    expect(gitStatusOut.trim()).toBe("");

    // Write a broken page next to the healthy HomePage -> HomePage stays 100% healthy!
    await writeFile(
      path.join(draft.worktreePath, "src", "pages", "BrokenPage.tsx"),
      "export function BrokenPage() { return <<<< SYNTAX_BOOM; }",
      "utf8",
    );

    const [brokenModRes, healthyModRes] = await Promise.all([
      fetch(`${server.url}/__palladio/module/src/pages/BrokenPage.tsx`),
      fetch(`${server.url}/__palladio/module/src/pages/HomePage.tsx`),
    ]);
    expect(brokenModRes.status).toBe(200);
    expect(await brokenModRes.text()).toContain("throw new SyntaxError");
    expect(healthyModRes.status).toBe(200);
    expect(await healthyModRes.text()).not.toContain("throw new SyntaxError");

    // Directory index.tsx canonical 302 redirect preserves relative ESM resolution
    const compoundDir = path.join(draft.worktreePath, "src", "components", "radio");
    await mkdir(compoundDir, { recursive: true });
    await writeFile(
      path.join(compoundDir, "index.tsx"),
      "export function Radio() { return <div>Radio</div>; }\n",
      "utf8",
    );
    const dirRes = await fetch(`${server.url}/__palladio/module/src/components/radio`, {
      redirect: "manual",
    });
    expect(dirRes.status).toBe(302);
    const dirLocation = dirRes.headers.get("location") ?? "";
    expect(dirLocation.startsWith("/s/")).toBe(true);
    expect(dirLocation.endsWith("/__palladio/module/src/components/radio/index.tsx")).toBe(true);

    // Out-of-tree DesignSystem store & explicit namespaced `@ds/<source>/<comp>` resolution
    expect(
      existsSync(path.join(homeDir, "store", "ds", "static-ds@0.1.0", ".palladio-store-ready")),
    ).toBe(true);
    const dsRes = await fetch(`${server.url}/__palladio/ds/static-ds/code/react/button`, {
      redirect: "manual",
    });
    expect(dsRes.status).toBe(302);
    expect(dsRes.headers.get("location") ?? "").toContain(
      "/__palladio/ds/static-ds/code/react/Button.tsx",
    );

    const localOverrideDir = path.join(draft.worktreePath, "design-system", "code", "react");
    await mkdir(localOverrideDir, { recursive: true });
    await writeFile(
      path.join(localOverrideDir, "Button.tsx"),
      "export function Button() { return <button>Local</button>; }\n",
      "utf8",
    );
    const localRes = await fetch(`${server.url}/__palladio/ds/local/code/react/button`, {
      redirect: "manual",
    });
    expect(localRes.status).toBe(302);
    expect(localRes.headers.get("location") ?? "").toContain(
      "/__palladio/ds/local/code/react/Button.tsx",
    );

    // Offline static HTML export bundles runtime.js + styles.css + frames/*.html + HANDOFF.json
    const exportDir = path.join(homeDir, "exported");
    const exported = await projectService.exportProject("static-app", exportDir);
    expect(exported.exportedFiles).toContain("HANDOFF.json");
    expect(exported.exportedFiles).toContain("dist/runtime.js");
    expect(exported.exportedFiles).toContain("dist/index.html");
    expect(exported.exportedFiles).toContain("dist/frames/overview-default.html");
    expect(exported.exportedFiles).not.toContain("src/design-system/llms.txt");

    await manager.stop({ projectId: "static-app", draftId: "req-static" });
    await draftService.discard("static-app", "req-static");
    expect(existsSync(draft.worktreePath)).toBe(false);
  });
});
