import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasDocumentSchema,
  CanvasService,
  injectJsxSourceLocations,
  LivePreviewDiagnostics,
  PageCheckService,
  PreviewRuntimeManager,
  resolveChromiumExecutablePath,
  resolveDefaultWorkspaceEntry,
  resolveElementToWorkspaceSource,
  TimelineService,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "../src/index.js";
import { exportStaticHtmlBundle } from "../src/runtime/static-exporter.js";

const execFileAsync = promisify(execFile);

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-t2-"));
  tempHomes.push(dir);
  return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function collectAllFileTexts(dir: string): Promise<Array<{ rel: string; content: string }>> {
  const results: Array<{ rel: string; content: string }> = [];
  async function walk(current: string, prefix: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        results.push({ rel, content: await readFile(full, "utf8") });
      }
    }
  }
  await walk(dir, "");
  return results;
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
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

describe("TC-12a: injectJsxSourceLocations AST boundary, idempotence & syntax passthrough", () => {
  it("injects 1-based line:col into generic/native/component JSX and skips fragments, namespaces, vendor, .ts and broken TSX", () => {
    const source = [
      "// 中文注释：保持多字节文本后的行列号稳定",
      "export function Demo(props: { title: string }) {",
      "  return (",
      '    <main className="p-4">',
      '      <Select<Option> value="a">',
      "        <Card {...props} />",
      "      </Select>",
      "    </main>",
      "  );",
      "}",
      "",
    ].join("\n");
    const rel = "apps/main/src/pages/Demo.tsx";
    const injected = injectJsxSourceLocations(source, rel);
    expect(injected).toContain(`<main data-murasaki-source="${rel}:4:5" className="p-4">`);
    expect(injected).toContain(`<Select<Option> data-murasaki-source="${rel}:5:7" value="a">`);
    expect(injected).toContain(`<Card data-murasaki-source="${rel}:6:9" {...props} />`);
    expect(injected).not.toContain("</Select data-murasaki-source");
    // Idempotent: existing attributes are not duplicated on a second pass.
    expect(injectJsxSourceLocations(injected, rel)).toBe(injected);

    const fragmentSource = [
      "export function Frag() {",
      "  return (",
      "    <>",
      "      <Fragment>plain</Fragment>",
      "      <React.Fragment>member</React.Fragment>",
      "      <svg:path />",
      '      <div data-murasaki-source="x:1:1">existing</div>',
      "      <span>ok</span>",
      "    </>",
      "  );",
      "}",
      "",
    ].join("\n");
    const fragmentOut = injectJsxSourceLocations(fragmentSource, "apps/main/src/Frag.tsx");
    expect(fragmentOut).not.toContain("Fragment data-murasaki-source");
    expect(fragmentOut).not.toContain("svg:path data-murasaki-source");
    expect(fragmentOut.match(/data-murasaki-source=/g)).toHaveLength(2);
    expect(fragmentOut).toContain(
      '<span data-murasaki-source="apps/main/src/Frag.tsx:8:7">ok</span>',
    );

    const tsSource = "export const value = <string>input;\n";
    const vendorSource = "export const Widget = () => <div />;\n";
    const assertSkippedUnderThreshold = (inputSource: string, relPath: string): void => {
      // Warm up JIT/timer paths once, then assert the direct-skip path stays under 0.1ms.
      expect(injectJsxSourceLocations(inputSource, relPath)).toBe(inputSource);
      let fastest = Number.POSITIVE_INFINITY;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const startedAt = performance.now();
        const output = injectJsxSourceLocations(inputSource, relPath);
        const elapsed = performance.now() - startedAt;
        expect(output).toBe(inputSource);
        if (elapsed < fastest) fastest = elapsed;
      }
      expect(fastest).toBeLessThan(0.1);
    };
    assertSkippedUnderThreshold(tsSource, "apps/main/src/util.ts");
    assertSkippedUnderThreshold(vendorSource, "code/vendor/bundle.js");
    assertSkippedUnderThreshold(vendorSource, "apps/main/Vendor/Widget.tsx");
    expect(injectJsxSourceLocations(vendorSource, "apps/main/src/Widget.jsx")).toContain(
      'data-murasaki-source="apps/main/src/Widget.jsx:1:29"',
    );

    const broken = "export function Broken() { return <div><span>; }\n";
    expect(injectJsxSourceLocations(broken, "apps/main/src/pages/Broken.tsx")).toBe(broken);
  });
});

describe("TC-02: 0-App & non-main App preview default routing", () => {
  it("renders apps/<non-main> pages on / and returns a 200 empty stage once the last App is deleted", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const canvasService = new CanvasService({ workspaceService });
    await workspaceService.init({ id: "ws-1", name: "Route WS" });
    await workspaceService.createApp("ws-1", {
      id: "watch",
      name: "手表端",
      targets: ["watchos"],
    });
    const workspaceEntry = await workspaceService.requireWorkspaceEntry("ws-1");
    const pageFile = path.join(
      workspaceEntry.sandboxPath,
      "apps",
      "watch",
      "src",
      "pages",
      "HomePage.tsx",
    );
    const watchSource = [
      "export function HomePage() {",
      '  return <main data-testid="watch-home">Watch Home Ready</main>;',
      "}",
      "",
    ].join("\n");
    await writeFile(pageFile, watchSource, "utf8");

    const modules = await canvasService.listModules({ workspaceId: "ws-1" });
    const watchModule = modules.find((m) => m.file === "apps/watch/src/pages/HomePage.tsx");
    expect(watchModule?.appId).toBe("watch");

    const doc = CanvasDocumentSchema.parse({
      schemaVersion: "1",
      activePage: "p1",
      pages: [{ id: "p1", name: "Watch Page", appId: "watch" }],
      frames: {
        f1: {
          page: "p1",
          appId: "watch",
          title: "Watch Home",
          file: "apps/watch/src/pages/HomePage.tsx",
          export: "HomePage",
          x: 0,
          y: 0,
          w: 198,
          h: 242,
          shell: "watchos",
        },
      },
      edges: [],
    });
    await canvasService.save({ workspaceId: "ws-1", canvas: doc });
    await workspaceService.updateApp("ws-1", "watch", {
      name: "Watch Pro",
      targets: ["watchos", "ios-mobile"],
    });

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "ws-1" });

    // Level 2 fallback (no canvas frames): dynamic apps/watch scan, never hardcoded apps/main.
    await writeFile(
      path.join(workspaceEntry.sandboxPath, "canvas.json"),
      JSON.stringify(
        {
          schemaVersion: "1",
          activePage: "overview",
          pages: [{ id: "overview", name: "概览" }],
          groups: {},
          frames: {},
          edges: [],
          notes: {},
        },
        null,
        2,
      ),
      "utf8",
    );
    const rootRes = await fetch(`${server.url}/`);
    expect(rootRes.status).toBe(200);
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain("apps/watch/src/pages/HomePage.tsx");
    expect(rootHtml).not.toContain("apps/main");

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="watch-home"]');
      expect(await page.textContent('[data-testid="watch-home"]')).toContain("Watch Home Ready");
    } finally {
      await browser.close();
    }

    // Deleting the last App degrades to apps: [] and / serves a 200 empty stage page.
    const deleted = await workspaceService.deleteApp("ws-1", "watch");
    expect(deleted.apps).toEqual([]);
    const emptyEntry = await resolveDefaultWorkspaceEntry(workspaceEntry.sandboxPath, homeDir);
    expect(emptyEntry).toEqual({ kind: "empty" });
    const emptyRes = await fetch(`${server.url}/`);
    expect(emptyRes.status).toBe(200);
    const emptyHtml = await emptyRes.text();
    expect(emptyHtml).toContain('data-murasaki-empty-stage="true"');
  }, 45_000);
});

describe("TC-12b: browser data-murasaki-source picking, Fiber breadcrumb & static export cleanliness", () => {
  it("picks exact injected sources including closest() fallback, builds Dev Fiber breadcrumbs, and keeps static export clean", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "src-app", name: "Source App" });
    await workspaceService.createApp("src-app", { id: "main", name: "Source App" });
    const entry = await workspaceService.requireWorkspaceEntry("src-app");

    const homeLines = [
      'import { createElement } from "react";',
      'import { CustomCard } from "../components/CustomCard";',
      "",
      "function NoPropsCard() {",
      "  return createElement(",
      '    "div",',
      '    { className: "no-props-card", "data-testid": "no-props-card" },',
      '    "No Props Card",',
      "  );",
      "}",
      "",
      "export function HomePage() {",
      "  return (",
      '    <main data-testid="source-main">',
      '      <button data-testid="native-button" type="button">',
      "        Native Action",
      "      </button>",
      '      <div data-testid="custom-wrap">',
      "        <CustomCard />",
      "      </div>",
      '      <div data-testid="no-props-wrap">',
      "        <NoPropsCard />",
      "      </div>",
      "    </main>",
      "  );",
      "}",
      "",
    ];
    const homeSource = homeLines.join("\n");
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      homeSource,
      "utf8",
    );
    const cardLines = [
      "export function CustomCard() {",
      "  return (",
      '    <article data-testid="custom-card" className="custom-card">',
      '      <span data-testid="custom-card-body">Custom Card Body</span>',
      "    </article>",
      "  );",
      "}",
      "",
    ];
    const cardSource = cardLines.join("\n");
    await mkdir(path.join(entry.sandboxPath, "apps", "main", "src", "components"), {
      recursive: true,
    });
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "components", "CustomCard.tsx"),
      cardSource,
      "utf8",
    );
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "util.ts"),
      "export const typeTag = '<div />';\n",
      "utf8",
    );
    await mkdir(path.join(entry.sandboxPath, "apps", "main", "vendor"), { recursive: true });
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "vendor", "VendorWidget.tsx"),
      "export function VendorWidget() { return <div>Vendor</div>; }\n",
      "utf8",
    );
    const utilSource = "export function SharedUtil() { return <div>Util</div>; }\n";
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "shared.tsx"),
      utilSource,
      "utf8",
    );
    await writeJson(path.join(entry.sandboxPath, "canvas.json"), {
      schemaVersion: "1",
      activePage: "overview",
      pages: [{ id: "overview", name: "Overview", appId: "main" }],
      groups: {},
      frames: {
        "home-frame": {
          page: "overview",
          appId: "main",
          title: "Home",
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
    });
    const timeline = new TimelineService({ homeDir, workspaceService });
    await timeline.commitMilestone({
      workspaceId: "src-app",
      type: "milestone",
      title: "Seed source app",
      summary: "Seed source app before preview inspection.",
    });

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "src-app" });

    const homeModule = await (
      await fetch(`${server.url}/__murasaki/module/apps/main/src/pages/HomePage.tsx`)
    ).text();
    expect(homeModule).toContain("data-murasaki-source");
    const tsModule = await (
      await fetch(`${server.url}/__murasaki/module/apps/main/src/util.ts`)
    ).text();
    expect(tsModule).not.toContain("data-murasaki-source");
    const vendorModule = await (
      await fetch(`${server.url}/__murasaki/module/apps/main/vendor/VendorWidget.tsx`)
    ).text();
    expect(vendorModule).not.toContain("data-murasaki-source");

    const nativeLine =
      homeLines.findIndex((line) => line.includes('data-testid="native-button"')) + 1;
    const nativeLineContent = homeLines[nativeLine - 1];
    if (!nativeLineContent) throw new Error("Missing native-button source line.");
    const nativeColumn = nativeLineContent.indexOf("<button") + 1;
    const customLine =
      cardLines.findIndex((line) => line.includes('data-testid="custom-card-body"')) + 1;
    const customLineContent = cardLines[customLine - 1];
    if (!customLineContent) throw new Error("Missing custom-card-body source line.");
    const customColumn = customLineContent.indexOf("<span") + 1;
    const wrapLine =
      homeLines.findIndex((line) => line.includes('data-testid="no-props-wrap"')) + 1;
    const wrapLineContent = homeLines[wrapLine - 1];
    if (!wrapLineContent) throw new Error("Missing no-props-wrap source line.");
    const wrapColumn = wrapLineContent.indexOf("<div") + 1;

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
      const consoleErrors: string[] = [];
      const consoleWarnings: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
        if (msg.type() === "warning") consoleWarnings.push(msg.text());
      });
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="native-button"]');
      await page.evaluate(() => {
        (
          window as unknown as {
            __murasakiInspector: { setSelectionMode: (enabled: boolean) => void };
          }
        ).__murasakiInspector.setSelectionMode(true);
      });

      await page.click('[data-testid="native-button"]');
      const nativePayload = await page.evaluate(
        () =>
          (window as unknown as { __murasakiLastSelection?: Record<string, unknown> })
            .__murasakiLastSelection ?? null,
      );
      expect(nativePayload).toBeTruthy();
      expect(nativePayload?.dataSource).toBe(
        `apps/main/src/pages/HomePage.tsx:${nativeLine}:${nativeColumn}`,
      );
      expect(nativePayload?.componentBreadcrumb).toContain("HomePage");
      const nativeAnchor = await resolveElementToWorkspaceSource(
        entry.sandboxPath,
        nativePayload as never,
      );
      expect(nativeAnchor.sourceFile).toBe("apps/main/src/pages/HomePage.tsx");
      expect(nativeAnchor.sourceLine).toBe(nativeLine);
      expect(nativeAnchor.sourceColumn).toBe(nativeColumn);

      await page.click('[data-testid="custom-card-body"]');
      const customPayload = await page.evaluate(
        () =>
          (window as unknown as { __murasakiLastSelection?: Record<string, unknown> })
            .__murasakiLastSelection ?? null,
      );
      expect(customPayload?.dataSource).toBe(
        `apps/main/src/components/CustomCard.tsx:${customLine}:${customColumn}`,
      );
      expect(customPayload?.componentBreadcrumb).toContain("CustomCard");
      const customAnchor = await resolveElementToWorkspaceSource(
        entry.sandboxPath,
        customPayload as never,
      );
      expect(customAnchor.sourceFile).toBe("apps/main/src/components/CustomCard.tsx");
      expect(customAnchor.sourceLine).toBe(customLine);

      await page.click('[data-testid="no-props-card"]');
      const noPropsPayload = await page.evaluate(
        () =>
          (window as unknown as { __murasakiLastSelection?: Record<string, unknown> })
            .__murasakiLastSelection ?? null,
      );
      expect(noPropsPayload?.dataSource).toBe(
        `apps/main/src/pages/HomePage.tsx:${wrapLine}:${wrapColumn}`,
      );
      expect(noPropsPayload?.componentBreadcrumb).toContain("NoPropsCard");
      expect(noPropsPayload?.componentBreadcrumb).toContain("HomePage");

      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings.filter((w) => /Fragment/i.test(w))).toEqual([]);
    } finally {
      await browser.close();
    }

    const outDir = path.join(homeDir, "static-export");
    const exported = await exportStaticHtmlBundle({
      workspaceDir: entry.sandboxPath,
      outDir,
      homeDir,
    });
    expect(exported.files.length).toBeGreaterThan(0);
    const exportedTexts = await collectAllFileTexts(outDir);
    for (const file of exportedTexts) {
      expect(file.content, `${file.rel} must not contain injected source attrs`).not.toContain(
        "data-murasaki-source",
      );
    }
    const sourceOnDisk = await readFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      "utf8",
    );
    expect(sourceOnDisk).not.toContain("data-murasaki-source");

    const gitDir = workspaceService.homeStore.getGitStoreDir("src-app");
    const { stdout: gitStatusOut } = await execFileAsync(
      "git",
      ["--git-dir", gitDir, "--work-tree", entry.sandboxPath, "status", "--short"],
      { cwd: entry.sandboxPath },
    );
    expect(gitStatusOut.trim()).toBe("");
  }, 45_000);
});

describe("TC-13a: React 19 Development readable Hook diagnostics", () => {
  it("renders a readable hook-order error card and reports non-minified console errors while another frame stays healthy", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "hook-boom", name: "Hook Boom" });
    await workspaceService.init({ id: "hook-healthy", name: "Hook Healthy" });
    await workspaceService.createApp("hook-boom", { id: "main", name: "Hook Boom" });
    await workspaceService.createApp("hook-healthy", { id: "main", name: "Hook Healthy" });
    const boomEntry = await workspaceService.requireWorkspaceEntry("hook-boom");
    const healthyEntry = await workspaceService.requireWorkspaceEntry("hook-healthy");

    await writeFile(
      path.join(boomEntry.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        'import { useEffect, useState } from "react";',
        "export function HomePage() {",
        "  const [armed, setArmed] = useState(false);",
        "  useEffect(() => {",
        "    setArmed(true);",
        "  }, []);",
        "  if (armed) {",
        "    useState(0);",
        "  }",
        '  return <main data-testid="hook-boom-root">{armed ? "armed" : "initial"}</main>;',
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(healthyEntry.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        "export function HomePage() {",
        '  return <main data-testid="hook-healthy-root">Healthy Frame B</main>;',
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const boomServer = await manager.start({ workspaceId: "hook-boom" });
    const healthyServer = await manager.start({ workspaceId: "hook-healthy" });
    expect(boomServer.port).toBe(healthyServer.port);

    const diagnostics = new LivePreviewDiagnostics({
      previewManager: manager,
      homeDir,
    });
    try {
      const consoleResult = await diagnostics.inspectConsole({
        workspaceId: "hook-boom",
        waitMs: 500,
      });
      const combinedErrors = [...consoleResult.consoleErrors, ...consoleResult.pageErrors].join(
        "\n",
      );
      expect(combinedErrors).toContain("Rendered more hooks than during the previous render");
      expect(combinedErrors).not.toContain("Minified React error #310");
    } finally {
      await diagnostics.dispose();
    }

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
      const pageA = await context.newPage();
      const pageB = await context.newPage();
      await Promise.all([
        pageA.goto(boomServer.url, { waitUntil: "networkidle" }),
        pageB.goto(healthyServer.url, { waitUntil: "networkidle" }),
      ]);
      await pageA.waitForSelector('[data-murasaki-error="true"]');
      const errorText = (await pageA.textContent('[data-murasaki-error="true"]')) ?? "";
      expect(errorText).toContain("Rendered more hooks than during the previous render");
      expect(errorText).not.toContain("Minified React error #310");
      await pageB.waitForSelector('[data-testid="hook-healthy-root"]');
      expect(await pageB.textContent('[data-testid="hook-healthy-root"]')).toContain(
        "Healthy Frame B",
      );
      expect(await pageB.locator('[data-murasaki-error="true"]').count()).toBe(0);
    } finally {
      await browser.close();
    }
  }, 45_000);
});

describe("TC-13b: TSX syntax error per-frame fault isolation", () => {
  it("returns a catchable SyntaxError module script and isolates the broken frame card from a healthy frame", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "syntax-a", name: "Syntax A" });
    await workspaceService.init({ id: "syntax-b", name: "Syntax B" });
    await workspaceService.createApp("syntax-a", { id: "main", name: "Syntax A" });
    await workspaceService.createApp("syntax-b", { id: "main", name: "Syntax B" });
    const entryA = await workspaceService.requireWorkspaceEntry("syntax-a");
    const entryB = await workspaceService.requireWorkspaceEntry("syntax-b");

    const brokenPath = path.join(
      entryA.sandboxPath,
      "apps",
      "main",
      "src",
      "pages",
      "BrokenPage.tsx",
    );
    await writeFile(
      brokenPath,
      "export function BrokenPage() { return <div><span>unclosed</div>; }\n",
      "utf8",
    );
    await writeFile(
      path.join(entryB.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        "export function HomePage() {",
        '  return <main data-testid="healthy-syntax-frame">Healthy Syntax B</main>;',
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const serverA = await manager.start({ workspaceId: "syntax-a" });
    const serverB = await manager.start({ workspaceId: "syntax-b" });

    const brokenModuleRes = await fetch(
      `${serverA.url}/__murasaki/module/apps/main/src/pages/BrokenPage.tsx`,
    );
    expect(brokenModuleRes.status).toBe(200);
    const brokenModule = await brokenModuleRes.text();
    expect(brokenModule).toContain("throw new SyntaxError(");
    expect(brokenModule).toContain("BrokenPage.tsx");

    const healthyModuleRes = await fetch(
      `${serverB.url}/__murasaki/module/apps/main/src/pages/HomePage.tsx`,
    );
    expect(healthyModuleRes.status).toBe(200);
    expect(await healthyModuleRes.text()).not.toContain("throw new SyntaxError");

    const brokenRenderUrl = `${serverA.url}/__murasaki/render?file=apps/main/src/pages/BrokenPage.tsx&export=BrokenPage&mode=canvas&appId=main`;
    const healthyRenderUrl = `${serverB.url}/`;
    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const pageA = await browser.newPage({ viewport: { width: 900, height: 700 } });
      const pageB = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await Promise.all([
        pageA.goto(brokenRenderUrl, { waitUntil: "networkidle" }),
        pageB.goto(healthyRenderUrl, { waitUntil: "networkidle" }),
      ]);
      await pageA.waitForSelector('[data-murasaki-error="true"]');
      const errorText = (await pageA.textContent('[data-murasaki-error="true"]')) ?? "";
      expect(errorText).toContain("BrokenPage.tsx");
      await pageB.waitForSelector('[data-testid="healthy-syntax-frame"]');
      expect(await pageB.textContent('[data-testid="healthy-syntax-frame"]')).toContain(
        "Healthy Syntax B",
      );
      // Process still serves healthy frames after syntax failures.
      const stillAlive = await fetch(
        `${serverB.url}/__murasaki/module/apps/main/src/pages/HomePage.tsx`,
      );
      expect(stillAlive.status).toBe(200);
    } finally {
      await browser.close();
    }
  }, 45_000);
});

describe("TC-14: explicit Token / Manifest / Tailwind error exposure", () => {
  it("returns HTTP 500 with file paths, renders frame error cards and records PageCheck floor errors", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "err-tokens", name: "Err Tokens" });
    await workspaceService.createApp("err-tokens", { id: "main", name: "Err Tokens" });
    const entry = await workspaceService.requireWorkspaceEntry("err-tokens");
    const dsDir = path.join(entry.sandboxPath, "design-systems", "bad-ds");
    await writeStarterLocalDesignSystem(dsDir, {
      id: "bad-ds",
      name: "Bad DS",
      description: "Broken tokens fixture",
    });
    await writeJson(path.join(dsDir, "tokens", "tokens.dtcg.json"), {
      primitive: { color: { brand: { $type: "color", $value: "#2563eb" } } },
      semantic: {
        accent: { primary: { $type: "color", $value: "{missing.color}" } },
      },
    });

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "err-tokens" });

    const stylesRes = await fetch(`${server.url}/__murasaki/styles.css?appId=main`);
    expect(stylesRes.status).toBe(500);
    const stylesBody = await stylesRes.text();
    expect(stylesBody).toContain("tokens.dtcg.json");
    expect(stylesBody).toContain("missing.color");

    const tokensRes = await fetch(`${server.url}/__murasaki/tokens.css?appId=main`);
    expect(tokensRes.status).toBe(500);
    const tokensBody = await tokensRes.text();
    expect(tokensBody).toContain("tokens.dtcg.json");
    expect(tokensBody).toContain("missing.color");

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      const pageConsoleErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") pageConsoleErrors.push(msg.text());
      });
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-murasaki-error="true"]');
      const cardText = (await page.textContent('[data-murasaki-error="true"]')) ?? "";
      expect(cardText).toContain("tokens.dtcg.json");
      expect(cardText).toContain("missing.color");
      expect(pageConsoleErrors.join("\n")).toContain("tokens.dtcg.json");
    } finally {
      await browser.close();
    }

    const checker = new PageCheckService({ homeDir, workspaceService, previewManager: manager });
    const report = await checker.checkPage({
      workspaceId: "err-tokens",
      route: "/",
      runTypecheck: false,
      viewports: [{ name: "desktop", width: 1280, height: 800 }],
    });
    const floorText = JSON.stringify(report.floor);
    expect(floorText).toContain("tokens.dtcg.json");
    expect(floorText).toContain("missing.color");
  }, 60_000);

  it("exposes invalid ds.json / workspace.json schemas and CSS/Tailwind compile failures with precise paths", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "err-schema", name: "Err Schema" });
    await workspaceService.createApp("err-schema", { id: "main", name: "Err Schema" });
    const schemaEntry = await workspaceService.requireWorkspaceEntry("err-schema");
    const badDsDir = path.join(schemaEntry.sandboxPath, "design-systems", "bad-schema");
    await mkdir(badDsDir, { recursive: true });
    await writeJson(path.join(badDsDir, "ds.json"), {
      schemaVersion: "1",
      id: "Bad_Schema",
      name: "",
      description: "",
      createdAt: "",
    });
    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "err-schema" });

    const dsStyles = await fetch(`${server.url}/__murasaki/styles.css?appId=main`);
    expect(dsStyles.status).toBe(500);
    const dsStylesBody = await dsStyles.text();
    expect(dsStylesBody).toContain("ds.json");
    expect(dsStylesBody).toContain("bad-schema");
    const dsTokens = await fetch(`${server.url}/__murasaki/tokens.css?appId=main`);
    expect(dsTokens.status).toBe(500);
    expect(await dsTokens.text()).toContain("ds.json");

    // Fix the DS manifest, then break workspace.json schema.
    await writeJson(path.join(badDsDir, "ds.json"), {
      schemaVersion: "1",
      id: "bad-schema",
      name: "Fixed DS",
      description: "Valid after fix",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(badDsDir, "tokens", "tokens.dtcg.json"), {
      primitive: { color: { brand: { $type: "color", $value: "#0ea5e9" } } },
    });
    const manifestPath = path.join(schemaEntry.sandboxPath, "workspace.json");
    await writeFile(manifestPath, '{"schemaVersion":"1","id":"Bad_ID"}\n', "utf8");
    const wsStyles = await fetch(`${server.url}/__murasaki/styles.css?appId=main`);
    expect(wsStyles.status).toBe(500);
    const wsStylesBody = await wsStyles.text();
    expect(wsStylesBody).toContain("workspace.json");
    expect(wsStylesBody).toContain("Invalid workspace.json");
    const wsTokens = await fetch(`${server.url}/__murasaki/tokens.css?appId=main`);
    expect(wsTokens.status).toBe(500);
    expect(await wsTokens.text()).toContain("workspace.json");

    // Restore workspace.json and introduce an invalid CSS syntax to fail the stylesheet build.
    await writeJson(manifestPath, {
      schemaVersion: "1",
      id: "err-schema",
      name: "Err Schema",
      description: "Restored",
      createdAt: "2026-01-01T00:00:00.000Z",
      runtime: "murasaki-ui-sdk",
      apps: [
        {
          id: "main",
          name: "Err Schema",
          targets: ["web-desktop"],
          designSystems: [],
        },
      ],
      designSystems: [],
    });
    const badCssPath = path.join(
      schemaEntry.sandboxPath,
      "apps",
      "main",
      "src",
      "styles",
      "bad.css",
    );
    await mkdir(path.dirname(badCssPath), { recursive: true });
    await writeFile(badCssPath, "body { color: red;\n", "utf8");
    const cssRes = await fetch(`${server.url}/__murasaki/styles.css?appId=main`);
    expect(cssRes.status).toBe(500);
    const cssBody = await cssRes.text();
    expect(cssBody).toContain("bad.css");
    expect(cssBody).toMatch(/CSS|Tailwind/);
    const cssTokensRes = await fetch(`${server.url}/__murasaki/tokens.css?appId=main`);
    expect(cssTokensRes.status).toBe(500);
    const cssTokensBody = await cssTokensRes.text();
    expect(cssTokensBody.length).toBeGreaterThan(0);
    expect(cssTokensBody).toContain("bad.css");
    expect(cssTokensBody).toMatch(/CSS|Tailwind/);

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-murasaki-error="true"]');
      const text = (await page.textContent('[data-murasaki-error="true"]')) ?? "";
      expect(text).toContain("bad.css");
    } finally {
      await browser.close();
    }
  }, 60_000);
});

describe("TC-24: @packages/* resolution in live preview and offline static HTML export", () => {
  it("resolves @packages/* in live preview and static export with zero data-murasaki-source leakage", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "pkg-app", name: "Package App" });
    await workspaceService.createApp("pkg-app", { id: "main", name: "Package App" });
    const entry = await workspaceService.requireWorkspaceEntry("pkg-app");

    await mkdir(path.join(entry.sandboxPath, "packages", "shared-ui"), { recursive: true });
    await writeFile(
      path.join(entry.sandboxPath, "packages", "shared-ui", "index.tsx"),
      [
        "export function SharedBanner() {",
        '  return <section data-testid="shared-banner">Shared Package Banner</section>;',
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(entry.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        'import { SharedBanner } from "@packages/shared-ui";',
        "export function HomePage() {",
        "  return (",
        '    <main data-testid="pkg-home">',
        "      <SharedBanner />",
        "    </main>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeJson(path.join(entry.sandboxPath, "canvas.json"), {
      schemaVersion: "1",
      activePage: "overview",
      pages: [{ id: "overview", name: "Overview", appId: "main" }],
      groups: {},
      frames: {
        "pkg-frame": {
          page: "overview",
          appId: "main",
          title: "Package Home",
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
    });
    const timeline = new TimelineService({ homeDir, workspaceService });
    await timeline.commitMilestone({
      workspaceId: "pkg-app",
      type: "milestone",
      title: "Seed package app",
      summary: "Seed @packages/* fixture.",
    });

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "pkg-app" });

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="shared-banner"]');
      expect(await page.textContent('[data-testid="shared-banner"]')).toContain(
        "Shared Package Banner",
      );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }

    const outDir = path.join(homeDir, "pkg-static-export");
    await exportStaticHtmlBundle({
      workspaceDir: entry.sandboxPath,
      outDir,
      homeDir,
    });
    const frameHtmlPath = path.join(outDir, "frames", "pkg-frame.html");
    expect(existsSync(frameHtmlPath)).toBe(true);
    const allExported = await collectAllFileTexts(outDir);
    for (const file of allExported) {
      expect(file.content, `${file.rel} must stay free of source attrs`).not.toContain(
        "data-murasaki-source",
      );
    }

    const staticBrowser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await staticBrowser.newPage({ viewport: { width: 900, height: 700 } });
      await page.goto(`file://${frameHtmlPath}`, { waitUntil: "load" });
      await page.waitForSelector('[data-testid="shared-banner"]');
      expect(await page.textContent('[data-testid="shared-banner"]')).toContain(
        "Shared Package Banner",
      );
    } finally {
      await staticBrowser.close();
    }
  }, 60_000);

  it("discovers a non-main App default page for static export through the shared app-entry helper", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "pkg-static-watch", name: "Static Watch" });
    await workspaceService.createApp("pkg-static-watch", {
      id: "watch",
      name: "Watch",
      targets: ["watchos"],
    });
    const entry = await workspaceService.requireWorkspaceEntry("pkg-static-watch");
    await writeFile(
      path.join(entry.sandboxPath, "apps", "watch", "src", "pages", "HomePage.tsx"),
      'export function HomePage() { return <main data-testid="watch-static">Watch Static</main>; }\n',
      "utf8",
    );
    const outDir = path.join(homeDir, "watch-static-export");
    const exported = await exportStaticHtmlBundle({
      workspaceDir: entry.sandboxPath,
      outDir,
      homeDir,
    });
    expect(exported.files).toContain("index.html");
    expect(exported.files).toContain("frames/index.html");
    expect(exported.files).toContain("frames/index.js");
  }, 30_000);
});
