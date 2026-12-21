import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type Frame, type Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  DesignSystemRegistryService,
  PreviewRuntimeManager,
  resolveChromiumExecutablePath,
  WorkspaceService,
} from "../src/index.js";

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-t2-board-"));
  tempHomes.push(dir);
  return dir;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeText(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFrame(page: Page, serverUrl: string): Promise<Frame> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const frame = page.frames().find((candidate) => candidate.url().startsWith(serverUrl));
    if (frame) {
      await frame.waitForSelector('[data-testid="deep-button"]');
      return frame;
    }
    await sleep(50);
  }
  throw new Error("Timed out waiting for preview iframe.");
}

async function sendToFrame(page: Page, message: Record<string, unknown>): Promise<void> {
  await page.evaluate((payload) => {
    const iframe = document.querySelector("iframe");
    iframe?.contentWindow?.postMessage({ source: "murasaki-host", ...payload }, "*");
  }, message);
}

async function clearHostMessages(page: Page): Promise<void> {
  await page.evaluate(() => {
    const host = window as unknown as { __hostMessages: unknown[] };
    host.__hostMessages = [];
  });
}

async function getHostMessages(page: Page): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(() => {
    const host = window as unknown as { __hostMessages?: Array<Record<string, unknown>> };
    return host.__hostMessages ?? [];
  });
}

async function waitForHostMessage(
  page: Page,
  predicate: (message: Record<string, unknown>) => boolean,
  timeoutMs = 6000,
): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const messages = await getHostMessages(page);
    const found = messages.find(predicate);
    if (found) return found;
    await sleep(50);
  }
  throw new Error(
    `Timed out waiting for host message. Received: ${JSON.stringify(await getHostMessages(page))}`,
  );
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

const DS_TOKENS = {
  primitive: {
    color: {
      brand: { $type: "color", $value: "#7c3aed" },
      ink: { $type: "color", $value: "#0f172a" },
    },
    font: {
      sans: { $type: "fontFamily", $value: "Inter, ui-sans-serif, sans-serif" },
    },
    fontSize: {
      base: { $type: "dimension", $value: "14px" },
    },
    space: {
      2: { $type: "dimension", $value: "8px" },
      4: { $type: "dimension", $value: "16px" },
    },
    radius: {
      md: { $type: "borderRadius", $value: "7px" },
    },
    shadow: {
      card: { $type: "shadow", $value: "0 1px 2px rgba(0, 0, 0, 0.05)" },
    },
    duration: {
      quick: { $type: "duration", $value: "160ms" },
    },
  },
  semantic: {
    accent: {
      primary: { $type: "color", $value: "{primitive.color.brand}" },
    },
    text: {
      primary: { $type: "color", $value: "{primitive.color.ink}" },
    },
  },
};

describe("TC-16: built-in DsLanguageBoard 5 sections, snapshot API, external Registry DS & specimen isolation", () => {
  it("serves snapshots/styles for local + Registry DS, renders all 5 sections bilingual, isolates specimen errors and reports comment anchors", async () => {
    const homeDir = await createTempHome();
    const registryService = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService });
    const seed = await workspaceService.init({ id: "ws-16-seed", name: "DS Seed" });
    const extSourceDir = path.join(seed.sandboxPath, "design-systems", "ext-ds");
    await writeJson(path.join(extSourceDir, "ds.json"), {
      schemaVersion: "1",
      id: "ext-ds",
      name: "Ext Design System",
      description: "External Registry design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(extSourceDir, "tokens", "tokens.dtcg.json"), DS_TOKENS);
    await writeJson(path.join(extSourceDir, "foundation", "perceptual.json"), {
      motionSpec: {
        easings: [{ name: "Ease out", value: "cubic-bezier(0.22, 1, 0.36, 1)", usage: "Default" }],
        durations: [{ name: "Fast", ms: 120, usage: "Hover" }],
        patterns: [
          {
            name: "Ext Rise",
            kind: "rise",
            property: "transform",
            usage: "External specimen",
            specimen: { file: "code/react/ExtSpecimen.tsx", export: "ExtSpecimen" },
          },
        ],
      },
    });
    await writeText(
      path.join(extSourceDir, "code", "react", "ExtSpecimen.tsx"),
      'export function ExtSpecimen() { return <div data-testid="ext-specimen">Ext Specimen Ready</div>; }\n',
    );
    const release = await registryService.publish({
      workspaceId: seed.id,
      dsId: "ext-ds",
      bump: "minor",
      title: "Initial ext-ds",
    });
    expect(release.version).toBe("0.1.0");

    const workspace = await workspaceService.init({
      id: "ws-16",
      name: "Board Workspace",
      designSystems: [{ id: "ext-ds", version: "0.1.0" }],
    });
    const localDsDir = path.join(workspace.sandboxPath, "design-systems", "local-ds");
    await writeJson(path.join(localDsDir, "ds.json"), {
      schemaVersion: "1",
      id: "local-ds",
      name: "Local Design System",
      description: "Workspace-local design system",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await writeJson(path.join(localDsDir, "tokens", "tokens.dtcg.json"), DS_TOKENS);
    await writeJson(path.join(localDsDir, "foundation", "perceptual.json"), {
      motionFeel: "Crisp and deliberate",
      motionSpec: {
        easings: [{ name: "Ease out", value: "cubic-bezier(0.22, 1, 0.36, 1)", usage: "Default" }],
        durations: [{ name: "Fast", ms: 120, usage: "Hover" }],
        patterns: [
          {
            name: "Good Motion",
            kind: "rise",
            property: "transform",
            usage: "Healthy specimen",
            specimen: { file: "code/react/GoodSpecimen.tsx", export: "GoodSpecimen" },
          },
          {
            name: "Broken Motion",
            kind: "pop",
            property: "transform",
            usage: "Failing specimen",
            specimen: { file: "code/react/BrokenSpecimen.tsx", export: "BrokenSpecimen" },
          },
        ],
      },
    });
    await writeText(
      path.join(localDsDir, "code", "react", "GoodSpecimen.tsx"),
      'export function GoodSpecimen() { return <div data-testid="good-specimen">Good Specimen Ready</div>; }\n',
    );
    await writeText(
      path.join(localDsDir, "code", "react", "BrokenSpecimen.tsx"),
      'export function BrokenSpecimen() { throw new Error("specimen boom"); }\n',
    );

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "ws-16" });

    const traversalRes = await fetch(
      `${server.url}/__murasaki/ds-snapshot?dsId=${encodeURIComponent("../../../outside-ds")}`,
    );
    expect(traversalRes.status).toBe(400);
    expect(await traversalRes.text()).toMatch(/Invalid DesignSystem id/);
    const traversalStylesRes = await fetch(
      `${server.url}/__murasaki/styles.css?dsId=${encodeURIComponent("../../../outside-ds")}`,
    );
    expect(traversalStylesRes.status).toBe(400);
    const traversalRenderRes = await fetch(
      `${server.url}/__murasaki/render?builtin=ds-language&dsId=${encodeURIComponent("../../../outside-ds")}`,
    );
    expect(traversalRenderRes.status).toBe(400);

    for (const dsId of ["ext-ds", "local-ds"]) {
      const snapshotRes = await fetch(
        `${server.url}/__murasaki/ds-snapshot?dsId=${encodeURIComponent(dsId)}`,
      );
      expect(snapshotRes.status).toBe(200);
      const payload = (await snapshotRes.json()) as {
        snapshot: { manifest: { id: string; name: string } };
        flatTokens: Array<{ path: string; resolvedValue: string; tier: string }>;
        tokenSources: Record<string, { sourceId: string; sourceLabel: string; sourceKind: string }>;
      };
      expect(payload.snapshot.manifest.id).toBe(dsId);
      const accent = payload.flatTokens.find((token) => token.path === "semantic.accent.primary");
      expect(accent?.resolvedValue).toBe("#7c3aed");
      expect(accent?.tier).toBe("semantic");
      expect(payload.tokenSources["semantic.accent.primary"]).toMatchObject({
        sourceId: dsId,
        sourceKind: dsId === "ext-ds" ? "upstream" : "local",
      });
      const stylesRes = await fetch(
        `${server.url}/__murasaki/styles.css?dsId=${encodeURIComponent(dsId)}`,
      );
      expect(stylesRes.status).toBe(200);
      expect(stylesRes.headers.get("content-type") ?? "").toContain("text/css");
      const stylesCss = await stylesRes.text();
      expect(stylesCss).toContain("--semantic-accent-primary: #7c3aed;");
    }

    // Root `/` falls back to the first DS built-in overview board when there are no apps/frames.
    const rootRes = await fetch(`${server.url}/`);
    expect(rootRes.status).toBe(200);
    const rootHtml = await rootRes.text();
    expect(rootHtml).toContain("DsLanguageBoard");
    expect(rootHtml).toContain("styles.css?dsId=ext-ds");

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
      const sections = ["overview", "colors", "typography", "spacing", "motion"] as const;

      for (const section of sections) {
        const errors: string[] = [];
        const onConsole = (msg: { type: () => string; text: () => string }): void => {
          if (msg.type() === "error") errors.push(msg.text());
        };
        page.on("console", onConsole as never);
        await page.goto(
          `${server.url}/__murasaki/render?builtin=ds-language&dsId=local-ds&section=${section}&locale=zh-CN`,
          { waitUntil: "networkidle" },
        );
        await page.waitForSelector('[data-ds-language-board="true"]');
        expect(await page.getAttribute('[data-ds-language-board="true"]', "data-ds-section")).toBe(
          section,
        );
        const stylesHref = await page.getAttribute('link[rel="stylesheet"]', "href");
        expect(stylesHref ?? "").toContain("styles.css?dsId=local-ds");
        expect(await page.locator('[data-murasaki-error="true"]').count()).toBe(0);
        if (section === "overview") {
          expect(await page.locator("[data-ds-section-card]").count()).toBe(4);
        } else if (section === "colors") {
          expect(await page.locator("[data-ds-token-type='color']").count()).toBeGreaterThan(0);
          expect(errors).toEqual([]);
        } else if (section === "typography") {
          const text = (await page.textContent("body")) ?? "";
          expect(text).toContain("字体家族");
          expect(text).toContain("字阶规范");
          expect(errors).toEqual([]);
        } else if (section === "spacing") {
          const text = (await page.textContent("body")) ?? "";
          expect(text).toContain("间距步进");
          expect(text).toContain("控件统一高度");
          expect(errors).toEqual([]);
        } else if (section === "motion") {
          await page.waitForSelector('[data-testid="good-specimen"]');
          expect(await page.textContent('[data-testid="good-specimen"]')).toContain(
            "Good Specimen Ready",
          );
          expect(await page.locator('[data-murasaki-specimen-error="true"]').count()).toBe(1);
          const specimenErrorText =
            (await page.textContent('[data-murasaki-specimen-error="true"]')) ?? "";
          expect(specimenErrorText).toContain("BrokenSpecimen.tsx");
          const motionText = (await page.textContent("body")) ?? "";
          expect(motionText).toContain("缓动曲线");
          expect(motionText).toContain("时长节拍");
        }
        page.off("console", onConsole as never);
      }

      // External Registry DS renders all five sections as well, importing upstream specimens.
      for (const section of sections) {
        await page.goto(
          `${server.url}/__murasaki/render?builtin=ds-language&dsId=ext-ds&section=${section}&locale=zh-CN`,
          { waitUntil: "networkidle" },
        );
        await page.waitForSelector('[data-ds-language-board="true"]');
        expect(
          await page.getAttribute('[data-ds-language-board="true"]', "data-ds-source-kind"),
        ).toBe("upstream");
        expect(await page.locator('[data-murasaki-error="true"]').count()).toBe(0);
        if (section === "motion") {
          await page.waitForSelector('[data-testid="ext-specimen"]');
          expect(await page.textContent('[data-testid="ext-specimen"]')).toContain(
            "Ext Specimen Ready",
          );
        }
      }

      // English locale dictionary.
      await page.goto(
        `${server.url}/__murasaki/render?builtin=ds-language&dsId=local-ds&section=colors&locale=en`,
        { waitUntil: "networkidle" },
      );
      await page.waitForSelector('[data-ds-language-board="true"]');
      expect(await page.getAttribute("html", "lang")).toBe("en");
      const enText = (await page.textContent("body")) ?? "";
      expect(enText).toContain("Colors");
      expect(enText).toContain("Semantic tokens");

      // Direct-mounted built-in boards ignore empty set-props payloads (host double-protection).
      const guardFailedResponses: string[] = [];
      const onGuardResponse = (response: { status: () => number; url: () => string }): void => {
        if (response.status() >= 400) {
          guardFailedResponses.push(`${response.status()} ${response.url()}`);
        }
      };
      page.on("response", onGuardResponse as never);
      try {
        await page.goto(
          `${server.url}/__murasaki/render?builtin=ds-language&dsId=local-ds&section=colors&locale=zh-CN`,
          { waitUntil: "networkidle" },
        );
        await page.waitForSelector('[data-ds-language-board="true"]');
        await page.evaluate(() => {
          window.postMessage({ source: "murasaki-host", type: "set-props", props: {} }, "*");
        });
        await sleep(200);
        expect(await page.getAttribute('[data-ds-language-board="true"]', "data-ds-section")).toBe(
          "colors",
        );
        expect(await page.locator('[data-murasaki-error="true"]').count()).toBe(0);
        expect(guardFailedResponses).toEqual([]);
      } finally {
        page.off("response", onGuardResponse as never);
      }

      // Comment mode on the colors board reports a comment-element anchor when clicking a swatch.
      await page.goto(
        `${server.url}/__murasaki/render?builtin=ds-language&dsId=local-ds&section=colors&locale=zh-CN`,
        { waitUntil: "networkidle" },
      );
      await page.waitForSelector("[data-ds-token-type='color']");
      await page.evaluate(() => {
        const w = window as unknown as {
          __commentPayloads: Array<Record<string, unknown>>;
          __murasakiInspector: { setInteractionMode: (mode: string) => void };
        };
        w.__commentPayloads = [];
        window.addEventListener("murasaki:comment-element", (event) => {
          w.__commentPayloads.push((event as CustomEvent).detail as Record<string, unknown>);
        });
        w.__murasakiInspector.setInteractionMode("comment");
      });
      await page.locator("[data-ds-token-type='color']").first().click();
      const commentPayload = await page.evaluate(() => {
        const w = window as unknown as {
          __commentPayloads: Array<Record<string, unknown>>;
        };
        return w.__commentPayloads[0] ?? null;
      });
      expect(commentPayload).toBeTruthy();
      expect(typeof commentPayload?.selector).toBe("string");
      expect(String(commentPayload?.selector ?? "").length).toBeGreaterThan(0);
      expect(commentPayload?.bounds).toBeTruthy();
    } finally {
      await browser.close();
    }
  }, 60_000);
});

describe("TC-17: preview-bridge.ts E2E (inspect, redline, hierarchy, freeze, anchors, tour spotlight)", () => {
  it("drives inspection picking, Alt redline, Arrow/Alt+wheel hierarchy, animation freeze, comment anchors and tour spotlight/step-error", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "ws-17", name: "Bridge Workspace" });
    await workspaceService.createApp("ws-17", { id: "main", name: "Bridge Workspace" });
    const workspace = await workspaceService.requireWorkspaceEntry("ws-17");
    await writeText(
      path.join(workspace.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        'import { useEffect } from "react";',
        'import { Button as UiButton } from "@ui-sdk/react/button";',
        "",
        "export function HomePage() {",
        "  useEffect(() => {",
        "    let raf = 0;",
        "    const tick = () => {",
        "      const w = window as unknown as { __rafCount?: number };",
        "      w.__rafCount = (w.__rafCount ?? 0) + 1;",
        "      raf = window.requestAnimationFrame(tick);",
        "    };",
        "    raf = window.requestAnimationFrame(tick);",
        "    return () => window.cancelAnimationFrame(raf);",
        "  }, []);",
        "  return (",
        '    <div data-testid="page-root" style={{ padding: 40, minHeight: 2400 }}>',
        "      <div",
        '        data-testid="anchor-target"',
        '        style={{ width: 160, height: 40, background: "#e0f2fe" }}',
        "      >",
        "        Anchor Target",
        "      </div>",
        "      <section",
        '        data-testid="parent-container"',
        '        style={{ display: "flex", gap: 16, padding: 24, marginTop: 24, background: "#f1f5f9" }}',
        "      >",
        '        <div data-testid="card-a" style={{ padding: 12, background: "#ffffff" }}>',
        "          <button",
        '            data-testid="deep-button"',
        '            type="button"',
        "            onClick={() => {",
        "              const w = window as unknown as { __clicked?: boolean };",
        "              w.__clicked = true;",
        "            }}",
        '            style={{ padding: "8px 16px" }}',
        "          >",
        "            Deep Action",
        "          </button>",
        "        </div>",
        '        <div data-testid="card-b" style={{ padding: 12, background: "#ffffff" }}>',
        "          Sibling Card B",
        "        </div>",
        "      </section>",
        "      <div",
        '        data-testid="tour-target"',
        '        data-agent-ref="tour-target"',
        '        style={{ marginTop: 24, padding: 12, border: "1px solid #ddd" }}',
        "      >",
        "        Tour Target Panel",
        "      </div>",
        "      <div style={{ marginTop: 24 }}>",
        "        <UiButton",
        '          data-testid="sd-button"',
        "          onClick={() => {",
        "            const w = window as unknown as { __sdClicked?: boolean };",
        "            w.__sdClicked = true;",
        "          }}",
        "        >",
        "          UI SDK Action",
        "        </UiButton>",
        "      </div>",
        '      <div data-testid="long-spacer" style={{ height: 1800 }} />',
        "    </div>",
        "  );",
        "}",
        "",
      ].join("\n"),
    );

    const manager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(manager);
    const server = await manager.start({ workspaceId: "ws-17" });

    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.setContent(
        `<!doctype html><html><body style="margin:0"><iframe id="frame" src="${server.url}" style="width:1240px;height:860px;border:0"></iframe><script>window.__hostMessages=[];window.addEventListener("message",function(event){if(event.data&&event.data.source==="murasaki-preview"){window.__hostMessages.push(event.data);}});</script></body></html>`,
      );
      const frame = await waitForFrame(page, server.url);
      await frame.waitForSelector('[data-testid="sd-button"]');
      const agentProbe = await frame.evaluate(() => {
        const agent = (
          window as unknown as {
            __MURASAKI_AGENT__?: {
              snapshot?: () => Array<Record<string, unknown>>;
              resolveRef?: (ref: string) => Element | null | undefined;
            };
          }
        ).__MURASAKI_AGENT__;
        const items = agent && typeof agent.snapshot === "function" ? agent.snapshot() : [];
        const entry = items.find((item) => typeof item.ref === "string");
        const resolved =
          entry && agent && typeof agent.resolveRef === "function"
            ? agent.resolveRef(String(entry.ref))
            : null;
        return {
          count: items.length,
          ref: entry?.ref ?? null,
          component: entry?.component ?? null,
          resolvedTag: resolved?.tagName ?? null,
          resolvedTestId: resolved?.getAttribute("data-testid") ?? null,
        };
      });
      expect(agentProbe.count).toBeGreaterThan(0);
      expect(agentProbe.ref).toBeTruthy();
      expect(agentProbe.resolvedTag).toBeTruthy();

      const readSelected = async (): Promise<{
        testid: string | null;
        selector: string | null;
        tag: string | null;
      }> =>
        frame.evaluate(() => {
          const last = (
            window as unknown as {
              __murasakiLastSelection?: { selector?: string };
            }
          ).__murasakiLastSelection;
          const selector = typeof last?.selector === "string" ? last.selector : null;
          let element: Element | null = null;
          if (selector) {
            try {
              element = document.querySelector(selector);
            } catch {
              element = null;
            }
          }
          return {
            testid: element?.getAttribute("data-testid") ?? null,
            selector,
            tag: element?.tagName ?? null,
          };
        });

      const waitForSelectedTestId = async (expected: string): Promise<void> => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < 3000) {
          const selected = await readSelected();
          if (selected.testid === expected) return;
          await sleep(30);
        }
        throw new Error(
          `Timed out waiting for selected testid "${expected}", got ${JSON.stringify(await readSelected())}`,
        );
      };

      await sendToFrame(page, { type: "set-interaction-mode", mode: "inspect" });
      await frame.locator('[data-testid="deep-button"]').click();
      await waitForSelectedTestId("deep-button");

      // ArrowUp walks ancestors and clamps at #root direct child; ArrowDown replays the path.
      await frame.locator('[data-testid="deep-button"]').press("ArrowUp");
      await waitForSelectedTestId("card-a");
      await frame.locator('[data-testid="deep-button"]').press("ArrowUp");
      await waitForSelectedTestId("parent-container");
      await frame.locator('[data-testid="deep-button"]').press("ArrowUp");
      await waitForSelectedTestId("page-root");
      await frame.locator('[data-testid="deep-button"]').press("ArrowUp");
      await sleep(60);
      expect((await readSelected()).testid).toBe("page-root");

      await frame.locator('[data-testid="deep-button"]').press("ArrowDown");
      await waitForSelectedTestId("parent-container");
      await frame.locator('[data-testid="deep-button"]').press("ArrowDown");
      await waitForSelectedTestId("card-a");
      await frame.locator('[data-testid="deep-button"]').press("ArrowDown");
      await waitForSelectedTestId("deep-button");
      await frame.locator('[data-testid="deep-button"]').press("ArrowDown");
      await sleep(60);
      expect((await readSelected()).testid).toBe("deep-button");

      // Alt + wheel up/down navigates the same hierarchy path.
      await frame.evaluate(() => {
        window.dispatchEvent(
          new WheelEvent("wheel", { deltaY: -120, altKey: true, bubbles: true, cancelable: true }),
        );
      });
      await waitForSelectedTestId("card-a");
      await frame.evaluate(() => {
        window.dispatchEvent(
          new WheelEvent("wheel", { deltaY: 120, altKey: true, bubbles: true, cancelable: true }),
        );
      });
      await waitForSelectedTestId("deep-button");

      // Alt redline while hovering a sibling card and then the parent container.
      await page.keyboard.down("Alt");
      await frame.locator('[data-testid="card-b"]').hover();
      await frame.waitForSelector('[data-murasaki-overlay="redline"]');
      const siblingRedlines = await frame.evaluate(() =>
        Array.from(document.querySelectorAll('[data-murasaki-overlay="redline"]')).map((node) => ({
          side: node.getAttribute("data-murasaki-redline-side"),
          value: node.getAttribute("data-murasaki-redline-value"),
          text: node.textContent,
        })),
      );
      expect(siblingRedlines).toHaveLength(4);
      expect(new Set(siblingRedlines.map((item) => item.side))).toEqual(
        new Set(["top", "right", "bottom", "left"]),
      );
      expect(siblingRedlines.some((item) => /px$/.test(item.text ?? ""))).toBe(true);
      expect(siblingRedlines.some((item) => Number(item.value ?? "0") > 0)).toBe(true);

      await frame.locator('[data-testid="parent-container"]').hover();
      await sleep(60);
      const parentRedlines = await frame.evaluate(() =>
        Array.from(document.querySelectorAll('[data-murasaki-overlay="redline"]')).map((node) => ({
          side: node.getAttribute("data-murasaki-redline-side"),
          value: Number(node.getAttribute("data-murasaki-redline-value") ?? "0"),
          opacity: node instanceof HTMLElement ? node.style.opacity : "",
        })),
      );
      expect(parentRedlines).toHaveLength(4);
      expect(parentRedlines.every((item) => item.value > 0)).toBe(true);
      expect(parentRedlines.every((item) => item.opacity === "1")).toBe(true);
      await page.keyboard.up("Alt");
      await frame.locator('[data-testid="page-root"]').hover({ position: { x: 2, y: 2 } });
      await sleep(60);
      expect(await frame.locator('[data-murasaki-overlay="redline"]').count()).toBe(0);

      // Animation freeze pauses rAF and marks the root element; unfreeze resumes.
      await sleep(180);
      const rafBeforeFreeze = await frame.evaluate(() => {
        const w = window as unknown as { __rafCount?: number };
        return w.__rafCount ?? 0;
      });
      expect(rafBeforeFreeze).toBeGreaterThan(0);
      await sendToFrame(page, { type: "set-frozen", frozen: true });
      await sleep(160);
      const frozenSnapshot = await frame.evaluate(() => {
        const w = window as unknown as { __rafCount?: number };
        return {
          rafCount: w.__rafCount ?? 0,
          htmlClass: document.documentElement.classList.contains("murasaki-frozen"),
          rootClass:
            document.getElementById("root")?.classList.contains("murasaki-frozen") ?? false,
        };
      });
      expect(frozenSnapshot.htmlClass).toBe(true);
      expect(frozenSnapshot.rootClass).toBe(true);
      await sleep(280);
      const frozenCountLater = await frame.evaluate(() => {
        const w = window as unknown as { __rafCount?: number };
        return w.__rafCount ?? 0;
      });
      expect(frozenCountLater).toBe(frozenSnapshot.rafCount);
      await sendToFrame(page, { type: "set-frozen", frozen: false });
      await sleep(250);
      const rafAfterUnfreeze = await frame.evaluate(() => {
        const w = window as unknown as { __rafCount?: number };
        return w.__rafCount ?? 0;
      });
      expect(rafAfterUnfreeze).toBeGreaterThan(frozenCountLater);
      expect(
        await frame.evaluate(() => document.documentElement.classList.contains("murasaki-frozen")),
      ).toBe(false);

      // Comment anchor tracking: visible -> scrolled out -> display:none -> restored.
      await clearHostMessages(page);
      await sendToFrame(page, {
        type: "set-comment-anchors",
        anchors: [{ id: "anchor-1", selector: '[data-testid="anchor-target"]' }],
      });
      const initialAnchor = await waitForHostMessage(page, (message) => {
        if (message.type !== "comment-anchor-rects") return false;
        const rects = (message.rects ?? {}) as Record<
          string,
          { visible?: boolean; inViewport?: boolean; rect?: unknown }
        >;
        const item = rects["anchor-1"];
        return Boolean(item && item.visible === true && item.inViewport === true && item.rect);
      });
      expect(initialAnchor).toBeTruthy();

      await clearHostMessages(page);
      await frame.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      await waitForHostMessage(page, (message) => {
        if (message.type !== "comment-anchor-rects") return false;
        const rects = (message.rects ?? {}) as Record<
          string,
          { visible?: boolean; inViewport?: boolean; rect?: unknown }
        >;
        const item = rects["anchor-1"];
        return Boolean(item && item.visible === true && item.inViewport === false && item.rect);
      });

      await clearHostMessages(page);
      await frame.evaluate(() => {
        const el = document.querySelector('[data-testid="anchor-target"]') as HTMLElement | null;
        if (el) el.style.display = "none";
      });
      await waitForHostMessage(page, (message) => {
        if (message.type !== "comment-anchor-rects") return false;
        const rects = (message.rects ?? {}) as Record<
          string,
          { visible?: boolean; inViewport?: boolean; rect?: unknown }
        >;
        const item = rects["anchor-1"];
        return Boolean(
          item && item.visible === false && item.inViewport === false && item.rect === null,
        );
      });

      await clearHostMessages(page);
      await frame.evaluate(() => {
        window.scrollTo(0, 0);
        const el = document.querySelector('[data-testid="anchor-target"]') as HTMLElement | null;
        if (el) el.style.display = "";
      });
      await waitForHostMessage(page, (message) => {
        if (message.type !== "comment-anchor-rects") return false;
        const rects = (message.rects ?? {}) as Record<
          string,
          { visible?: boolean; inViewport?: boolean; rect?: { width?: number; height?: number } }
        >;
        const item = rects["anchor-1"];
        return Boolean(
          item &&
            item.visible === true &&
            item.inViewport === true &&
            item.rect &&
            (item.rect.width ?? 0) > 0 &&
            (item.rect.height ?? 0) > 0,
        );
      });

      // Tour spotlight with virtual cursor; missing ref returns step-error.
      await clearHostMessages(page);
      await sendToFrame(page, {
        type: "tour-highlight",
        ref: "tour-target",
        narrate: "Click the tour target",
      });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]');
      await frame.waitForSelector('[data-murasaki-overlay="tour-cursor"]');
      await sleep(350);
      const tourGeometry = await frame.evaluate(() => {
        const spotlight = document.querySelector('[data-murasaki-overlay="tour-spotlight"]');
        const target = document.querySelector('[data-testid="tour-target"]');
        if (!spotlight || !target) return null;
        const spotlightRect = spotlight.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        return {
          narrate: spotlight.getAttribute("data-narrate"),
          spotlight: {
            x: spotlightRect.x,
            y: spotlightRect.y,
            width: spotlightRect.width,
            height: spotlightRect.height,
          },
          target: {
            x: targetRect.x,
            y: targetRect.y,
            width: targetRect.width,
            height: targetRect.height,
          },
        };
      });
      if (!tourGeometry) throw new Error("Expected tour spotlight geometry.");
      expect(tourGeometry.narrate).toBe("Click the tour target");
      expect(tourGeometry.spotlight.x).toBeLessThanOrEqual(tourGeometry.target.x);
      expect(tourGeometry.spotlight.y).toBeLessThanOrEqual(tourGeometry.target.y);
      expect(tourGeometry.spotlight.width).toBeGreaterThanOrEqual(tourGeometry.target.width);
      await sendToFrame(page, { type: "tour-clear" });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]', {
        state: "detached",
      });

      // flows.json refs may also be CSS selectors targeting real DOM elements.
      await sendToFrame(page, {
        type: "tour-highlight",
        ref: '[data-testid="deep-button"]',
        narrate: "CSS selector target",
      });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]');
      await sendToFrame(page, { type: "tour-clear" });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]', {
        state: "detached",
      });

      await clearHostMessages(page);
      await sendToFrame(page, { type: "tour-highlight", ref: "bad-ref" });
      const stepError = await waitForHostMessage(
        page,
        (message) => message.type === "step-error" && message.ref === "bad-ref",
      );
      expect(String(stepError.message ?? "")).toContain("bad-ref");
      expect(await frame.locator('[data-murasaki-overlay="tour-spotlight"]').count()).toBe(0);

      // window.__MURASAKI_AGENT__ resolver path is preferred before the [data-agent-ref] fallback.
      await frame.evaluate(() => {
        const w = window as unknown as {
          __MURASAKI_AGENT__?: { resolveRef?: (ref: string) => Element | null };
        };
        if (w.__MURASAKI_AGENT__) {
          w.__MURASAKI_AGENT__.resolveRef = (ref: string) =>
            ref === "agent-only-target"
              ? document.querySelector('[data-testid="deep-button"]')
              : null;
        }
      });
      await sendToFrame(page, { type: "tour-highlight", ref: "agent-only-target" });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]');
      await sendToFrame(page, { type: "tour-clear" });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]', {
        state: "detached",
      });

      // Unmounting the tour target mid-tour clears spotlight + cursor instead of leaking a dark overlay.
      await frame.evaluate(() => {
        const el = document.createElement("div");
        el.setAttribute("data-testid", "removable-tour-target");
        el.setAttribute("data-agent-ref", "removable-tour-target");
        el.textContent = "Removable Tour Target";
        el.style.cssText =
          "position:fixed;top:120px;left:24px;padding:8px 12px;background:#fff;border:1px solid #ddd;z-index:5;";
        document.body.appendChild(el);
      });
      await sendToFrame(page, { type: "tour-highlight", ref: "removable-tour-target" });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]');
      await frame.waitForSelector('[data-murasaki-overlay="tour-cursor"]');
      await frame.evaluate(() => {
        document.querySelector('[data-testid="removable-tour-target"]')?.remove();
      });
      await frame.waitForSelector('[data-murasaki-overlay="tour-spotlight"]', {
        state: "detached",
      });
      await frame.waitForSelector('[data-murasaki-overlay="tour-cursor"]', {
        state: "detached",
      });

      // @ui-sdk interactive button works when inspection mode is off.
      await sendToFrame(page, { type: "set-interaction-mode", mode: "off" });
      await frame.locator('[data-testid="sd-button"]').click();
      await sleep(60);
      expect(
        await frame.evaluate(
          () =>
            (window as unknown as { __sdClicked?: boolean; __clicked?: boolean }).__sdClicked ??
            false,
        ),
      ).toBe(true);
      expect(pageErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
