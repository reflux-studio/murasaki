import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PageCheckService,
  PreviewRuntimeManager,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "../src/index.js";

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-page-check-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const mgr = managersToCleanup.pop();
    if (mgr) {
      await mgr.stopAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("PageCheckService: Objective Floor / Reflex / Delta Sensor (TC-07..TC-09)", () => {
  it("detects static reflex slop signals (hex hardcodes, raw buttons, banned fonts, placeholder copy) and unregistered components with graceful runtime fallback", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "chk-app", name: "Check App" });
    await writeStarterLocalDesignSystem(path.join(ws.sandboxPath, "design-systems", "chk-ds"), {
      id: "chk-ds",
      name: "Check DS",
      description: "Local design system for page check",
    });
    await workspaceService.createApp("chk-app", { id: "main", name: "Check App" });

    await writeFile(
      path.join(ws.sandboxPath, "apps", "main", "src", "pages", "SloppyPage.tsx"),
      [
        "function MysteryWidget() { return <div>Unregistered</div>; }",
        "export function SloppyPage() {",
        "  return (",
        '    <main className="bg-gradient-to-r from-indigo-500 to-purple-500" style={{ color: "#3b82f6" }}>',
        "      <h1>Lorem ipsum dolor sit amet</h1>",
        "      <MysteryWidget />",
        "      <button>Raw Click</button>",
        "    </main>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const checker = new PageCheckService({ homeDir, workspaceService });
    const report = await checker.checkPage({
      workspaceId: "chk-app",
      skipRuntime: true,
      runTypecheck: false,
    });

    expect(report.floor.horizontalOverflows).toEqual([]);
    expect(report.reflex.rawStyleHardcodes.length).toBeGreaterThan(0);
    expect(report.reflex.rawHtmlControls.length).toBeGreaterThan(0);
    expect(report.reflex.slopSignals.some((s) => s.rule === "no-placeholder-copy")).toBe(true);
    expect(report.reflex.slopSignals.some((s) => s.rule === "cliche-ai-gradient")).toBe(true);
    expect(report.delta.unregisteredComponents).toContain("MysteryWidget");
  });

  it("detects live horizontal overflow, broken images, and low-contrast text via Playwright", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "live-app", name: "Live App" });
    await writeStarterLocalDesignSystem(path.join(ws.sandboxPath, "design-systems", "live-ds"), {
      id: "live-ds",
      name: "Live DS",
      description: "Local design system for live page check",
    });
    await workspaceService.createApp("live-app", { id: "main", name: "Live App" });

    await writeFile(
      path.join(ws.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        "export function HomePage() {",
        "  return (",
        '    <main style={{ backgroundColor: "#ffffff", minHeight: "100vh" }}>',
        '      <div style={{ width: "2200px", height: "40px" }}>Wide overflow bar</div>',
        '      <p style={{ color: "#eeeeee", backgroundColor: "#ffffff", fontSize: "14px" }}>Unreadable faint text</p>',
        '      <img src="/does-not-exist-404.png" alt="Broken hero" width={120} height={80} />',
        "    </main>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const previewManager = new PreviewRuntimeManager({
      homeDir,
      workspaceService,
    });
    managersToCleanup.push(previewManager);

    const checker = new PageCheckService({ homeDir, workspaceService, previewManager });
    const report = await checker.checkPage({
      workspaceId: "live-app",
      route: "/",
      viewports: [{ name: "narrow", width: 390, height: 844 }],
      runTypecheck: false,
    });

    expect(report.runtimeUnavailableReason).toBeUndefined();
    expect(report.floor.horizontalOverflows.length).toBeGreaterThan(0);
    expect(report.floor.brokenImages.length).toBeGreaterThan(0);
    expect(report.floor.lowContrastTexts.length).toBeGreaterThan(0);
  }, 30_000);
});
