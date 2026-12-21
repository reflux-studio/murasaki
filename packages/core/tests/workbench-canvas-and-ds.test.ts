import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  CommentService,
  DesignSystemRegistryService,
  PreviewRuntimeManager,
  resolveChromiumExecutablePath,
  resolveElementToWorkspaceSource,
  resolveWorkspaceDesignSystem,
  validateDesignSystemDir,
  WorkspaceService,
  writeStarterLocalDesignSystem,
} from "../src/index.js";

const tempHomes: string[] = [];
const managersToCleanup: PreviewRuntimeManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-wb-canvas-"));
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

describe("Seam 2: Workbench Canvas Selection, Comments & Live DS Collaboration", () => {
  it("resolves clicked React DOM elements, persists workspace-scoped comments with reopen, and collaborates between local and Registry DesignSystems", async () => {
    const homeDir = await createTempHome();
    const registry = new DesignSystemRegistryService({ homeDir });
    const workspaceService = new WorkspaceService({ homeDir, registryService: registry });
    const workspace = await workspaceService.init({ id: "crm-ui", name: "CRM UI" });
    const localDsDir = path.join(workspace.sandboxPath, "design-systems", "studio-ds");
    await writeStarterLocalDesignSystem(localDsDir, {
      id: "studio-ds",
      name: "Studio Design System",
      description: "Workspace-local studio design system",
    });
    const initialRelease = await workspaceService.publishLocalDesignSystem(
      "crm-ui",
      "studio-ds",
      "minor",
      { title: "Initial release", notes: "Starter design system" },
    );
    expect(initialRelease.version).toBe("0.1.0");
    await workspaceService.bindDesignSystem("crm-ui", "studio-ds", initialRelease.version);
    await workspaceService.createApp("crm-ui", {
      id: "main",
      name: "CRM UI Web",
      targets: ["web-desktop"],
      designSystems: ["studio-ds"],
    });

    await writeFile(
      path.join(workspace.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
      [
        'import { Button } from "@ds/studio-ds/button";',
        "",
        "export function HomePage() {",
        "  return (",
        '    <main className="p-6">',
        "      <Button onClick={() => undefined}>Create Record</Button>",
        "    </main>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const devManager = new PreviewRuntimeManager({ homeDir, workspaceService });
    managersToCleanup.push(devManager);
    const server = await devManager.start({ workspaceId: "crm-ui" });

    // 1. Headless Chromium selection + React stack/source mapping + live variation HMR verification
    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath(),
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });

    let selectedFromBrowser: {
      selector: string;
      tagName?: string;
      componentName?: string;
      productComponentId?: string;
      textSnippet?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      dataSource?: string;
      debugStack?: string;
    } | null = null;

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(server.url, { waitUntil: "load" });
      await page.waitForSelector('[data-murasaki-component="button"]');
      await page.evaluate(() => {
        (
          window as unknown as {
            __murasakiInspector: { setSelectionMode: (enabled: boolean) => void };
          }
        ).__murasakiInspector.setSelectionMode(true);
      });

      // Click rendered DS Button inside live app
      await page.click('[data-murasaki-component="button"]');
      selectedFromBrowser = await page.evaluate(
        () =>
          (window as unknown as { __murasakiLastSelection?: typeof selectedFromBrowser })
            .__murasakiLastSelection ?? null,
      );

      if (!selectedFromBrowser) {
        throw new Error("Expected selectedFromBrowser payload from canvas click.");
      }
      expect(selectedFromBrowser.productComponentId).toBe("button");
      expect(selectedFromBrowser.textSnippet).toContain("Create Record");

      const resolvedAnchor = await resolveElementToWorkspaceSource(
        workspace.sandboxPath,
        selectedFromBrowser,
      );
      expect(resolvedAnchor.productComponentId).toBe("button");
      expect(resolvedAnchor.sourceFile).toBeTruthy();

      // 2. Test SQLite 4-Anchor CommentService isolation, reply thread, resolve/reopen & image persistence
      const commentService = new CommentService({ homeDir, workspaceService });
      let reloadedService: CommentService | null = null;
      try {
        const createdComment = await commentService.create("crm-ui", {
          route: "/",
          anchor: resolvedAnchor,
          body: "Use high-contrast accent border for primary CTA",
          attachments: [
            {
              label: "ref-sketch.png",
              dataUrl:
                "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
              mimeType: "image/png",
            },
          ],
        });
        expect(createdComment.status).toBe("open");
        expect(createdComment.workspaceId).toBe("crm-ui");
        expect(createdComment.anchor.kind).toBe("element");
        expect(createdComment.attachments).toHaveLength(1);
        expect(createdComment.messages).toHaveLength(1);
        const firstAttachment = createdComment.attachments[0];
        if (!firstAttachment) {
          throw new Error("Expected saved comment attachment.");
        }
        expect(existsSync(firstAttachment.path)).toBe(true);

        const pointComment = await commentService.create("crm-ui", {
          anchor: { kind: "point", frameId: "home", xPercent: 42.5, yPercent: 18 },
          body: "Adjust header spacing here",
        });
        const regionComment = await commentService.create("crm-ui", {
          anchor: {
            kind: "region",
            frameId: "home",
            xPercent: 10,
            yPercent: 20,
            widthPercent: 30,
            heightPercent: 25,
          },
          body: "Re-align KPI cards in this box",
        });
        const generalComment = await commentService.create("crm-ui", {
          anchor: { kind: "general" },
          body: "Overall contrast looks crisp",
        });
        const canvasPointComment = await commentService.create("crm-ui", {
          anchor: { kind: "point", pageId: "main", canvasX: 720, canvasY: 420 },
          body: "Missing transition state between List and Detail frames",
        });
        const canvasRegionComment = await commentService.create("crm-ui", {
          anchor: {
            kind: "region",
            pageId: "main",
            canvasX: 640,
            canvasY: 380,
            canvasW: 260,
            canvasH: 140,
          },
          body: "Group these empty-state variants closer together",
        });
        expect(pointComment.anchor.kind).toBe("point");
        expect(regionComment.anchor.kind).toBe("region");
        expect(generalComment.anchor.kind).toBe("general");
        expect(canvasPointComment.anchor).toMatchObject({
          kind: "point",
          pageId: "main",
          canvasX: 720,
          canvasY: 420,
        });
        expect(canvasRegionComment.anchor).toMatchObject({
          kind: "region",
          pageId: "main",
          canvasX: 640,
          canvasY: 380,
          canvasW: 260,
          canvasH: 140,
        });

        await commentService.updateStatus("crm-ui", createdComment.id, "in_progress");
        const replied = await commentService.reply("crm-ui", createdComment.id, {
          authorRole: "agent",
          authorName: "Codex",
          body: "Updated border token and verified contrast.",
          nextStatus: "waiting_review",
        });
        expect(replied.status).toBe("waiting_review");
        expect(replied.messages).toHaveLength(2);
        expect(replied.messages[0]?.body).toBe("Use high-contrast accent border for primary CTA");
        expect(replied.messages[1]?.authorRole).toBe("agent");

        // Survives fresh CommentService instantiation via SQLite
        reloadedService = new CommentService({ homeDir, workspaceService });
        const resolved = await reloadedService.resolve("crm-ui", createdComment.id);
        expect(resolved.status).toBe("closed");
        const allListed = await reloadedService.list("crm-ui");
        expect(allListed.find((c) => c.id === createdComment.id)?.status).toBe("closed");
        const activeOnly = await reloadedService.list("crm-ui", { includeClosed: false });
        expect(activeOnly.some((c) => c.id === createdComment.id)).toBe(false);
        expect(activeOnly).toHaveLength(5);

        // Reopen returns the comment to the active lifecycle
        const reopened = await reloadedService.reopen("crm-ui", createdComment.id);
        expect(reopened.status).toBe("open");
        const activeAfterReopen = await reloadedService.list("crm-ui", { includeClosed: false });
        expect(activeAfterReopen.some((c) => c.id === createdComment.id)).toBe(true);
        expect(activeAfterReopen).toHaveLength(6);

        const closedAgain = await reloadedService.resolve("crm-ui", createdComment.id);
        expect(closedAgain.status).toBe("closed");
      } finally {
        reloadedService?.close();
        commentService.close();
      }

      // 3. Local DS + Global Registry collaboration: validate, edit, publish, preview/upgrade, resolve
      const localValidation = await workspaceService.validateLocalDesignSystem(
        "crm-ui",
        "studio-ds",
      );
      expect(localValidation.valid).toBe(true);

      const resolvedLocal = await resolveWorkspaceDesignSystem({
        workspaceDir: workspace.sandboxPath,
        appId: "main",
        homeDir,
      });
      expect(resolvedLocal.localDesignSystems.map((ds) => ds.id)).toContain("studio-ds");
      expect(resolvedLocal.sources).toHaveLength(1);
      expect(resolvedLocal.sources[0]).toMatchObject({
        id: "studio-ds",
        kind: "local",
        label: "Studio Design System",
      });
      expect(
        resolvedLocal.assets.find(
          (asset) => asset.id === "button" && asset.collectionId === "components",
        )?.description,
      ).toContain("Primary interactive trigger");
      expect(resolvedLocal.tokenSources["semantic.accent.primary"]?.sourceLabel).toBe(
        "Studio Design System",
      );

      const updatedButtonTsx = [
        'import { Button as UiButton } from "@ui-sdk/react/button";',
        'import type { ButtonHTMLAttributes, ReactNode } from "react";',
        "",
        "export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {",
        '  variant?: "primary" | "secondary" | "ghost" | "destructive";',
        "  children?: ReactNode;",
        "}",
        "",
        'export function Button({ variant = "primary", children = "Button", ...rest }: ButtonProps) {',
        "  return (",
        "    <UiButton",
        '      data-murasaki-component="button"',
        "      data-variant={variant}",
        '      data-synced="true"',
        "      {...rest}",
        "    >",
        "      {children}",
        "    </UiButton>",
        "  );",
        "}",
        "",
      ].join("\n");
      await writeFile(
        path.join(localDsDir, "code", "react", "Button.tsx"),
        updatedButtonTsx,
        "utf8",
      );
      const buttonAssetPath = path.join(localDsDir, "components", "button.component.json");
      const buttonAsset = JSON.parse(await readFile(buttonAssetPath, "utf8")) as Record<
        string,
        unknown
      >;
      buttonAsset.description = "Synced live updated Button primitive from DesignSystem Workbench";
      await writeFile(buttonAssetPath, JSON.stringify(buttonAsset, null, 2), "utf8");

      const resolvedAfterEdit = await resolveWorkspaceDesignSystem({
        workspaceDir: workspace.sandboxPath,
        appId: "main",
        homeDir,
      });
      expect(
        resolvedAfterEdit.assets.find(
          (asset) => asset.id === "button" && asset.collectionId === "components",
        )?.description,
      ).toBe("Synced live updated Button primitive from DesignSystem Workbench");

      const publishedPatch = await workspaceService.publishLocalDesignSystem(
        "crm-ui",
        "studio-ds",
        "patch",
        { title: "Synced button", notes: "Updated Button source live" },
      );
      expect(publishedPatch.version).toBe("0.1.1");

      const snapshotDir = path.join(homeDir, "registry", "design-systems", "studio-ds", "0.1.1");
      expect(
        await readFile(path.join(snapshotDir, "code", "react", "Button.tsx"), "utf8"),
      ).toContain('data-synced="true"');
      const snapshotAsset = JSON.parse(
        await readFile(path.join(snapshotDir, "components", "button.component.json"), "utf8"),
      ) as { description?: string };
      expect(snapshotAsset.description).toBe(
        "Synced live updated Button primitive from DesignSystem Workbench",
      );
      const snapshotValidation = await validateDesignSystemDir(snapshotDir);
      expect(snapshotValidation.valid).toBe(true);

      const updateStatus = await registry.checkUpdateStatus("studio-ds", "0.1.0");
      expect(updateStatus.hasUpdate).toBe(true);
      expect(updateStatus.latestVersion).toBe("0.1.1");

      const upgradePreview = await workspaceService.previewUpgrade("crm-ui", "studio-ds", "0.1.1");
      expect(upgradePreview.currentVersion).toBe("0.1.0");
      expect(upgradePreview.targetVersion).toBe("0.1.1");
      expect(upgradePreview.diff.assets.changed).toContain("components:button");
      expect(upgradePreview.diff.recommendedBump).toBe("patch");

      const upgraded = await workspaceService.upgradeDesignSystem("crm-ui", "studio-ds", "0.1.1");
      expect(upgraded.fromVersion).toBe("0.1.0");
      expect(upgraded.toVersion).toBe("0.1.1");
      const inspected = await workspaceService.inspect("crm-ui");
      expect(inspected.manifest.designSystems).toEqual([{ id: "studio-ds", version: "0.1.1" }]);

      // A second workspace without local DS resolves the immutable global Registry snapshot
      const consumer = await workspaceService.init({
        id: "consumer-ui",
        name: "Consumer UI",
        designSystems: [{ id: "studio-ds", version: "0.1.1" }],
      });
      await workspaceService.createApp("consumer-ui", {
        id: "main",
        name: "Consumer Web",
        targets: ["web-desktop"],
        designSystems: ["studio-ds"],
      });
      const resolvedConsumer = await resolveWorkspaceDesignSystem({
        workspaceDir: consumer.sandboxPath,
        appId: "main",
        homeDir,
      });
      expect(resolvedConsumer.sources).toHaveLength(1);
      expect(resolvedConsumer.sources[0]).toMatchObject({
        id: "studio-ds",
        kind: "upstream",
        version: "0.1.1",
        label: "Studio Design System",
      });
      expect(
        resolvedConsumer.assets.find(
          (asset) => asset.id === "button" && asset.collectionId === "components",
        )?.description,
      ).toBe("Synced live updated Button primitive from DesignSystem Workbench");
      expect(existsSync(path.join(homeDir, "runtime", "workspace-ds"))).toBe(false);

      // 4. Verify unique selector resolution when clicking repeated data-murasaki-component siblings
      const selectorPage = await browser.newPage({ viewport: { width: 960, height: 480 } });
      await selectorPage.setContent(`
        <html>
          <body style="margin:0;padding:24px;">
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;">
              <div data-murasaki-component="kpi-card" style="padding:16px;border:1px solid #ddd;">
                <span>Active</span><strong>128</strong>
              </div>
              <div data-murasaki-component="kpi-card" style="padding:16px;border:1px solid #ddd;">
                <span>Revenue</span><strong>1480000</strong>
              </div>
              <div data-murasaki-component="kpi-card" style="padding:16px;border:1px solid #ddd;">
                <span>Renewal</span><strong>6</strong>
              </div>
            </div>
          </body>
        </html>
      `);
      const bridgeJs = await (
        await fetch(`${new URL(server.url).origin}/__murasaki/runtime/bridge.js`)
      ).text();
      await selectorPage.addScriptTag({ content: bridgeJs });
      await selectorPage.evaluate(() => {
        const w = window as unknown as {
          __murasakiInspector: {
            setInteractionMode: (mode: string) => void;
            setCommentSelectedSelector: (sel: string | null) => void;
          };
          __lastCommentPayload?: { selector: string; textSnippet?: string };
        };
        window.addEventListener("murasaki:comment-element", (e: Event) => {
          w.__lastCommentPayload = (e as CustomEvent).detail;
        });
        w.__murasakiInspector.setInteractionMode("comment");
      });

      const cards = selectorPage.locator('[data-murasaki-component="kpi-card"]');
      const card2Box = await cards.nth(1).boundingBox();
      if (!card2Box) {
        throw new Error("Expected boundingBox for card 2");
      }

      await cards.nth(1).click();

      const selResult = await selectorPage.evaluate(() => {
        const w = window as unknown as {
          __lastCommentPayload?: { selector: string; textSnippet?: string };
          __murasakiInspector: {
            setCommentSelectedSelector: (sel: string | null) => void;
          };
        };
        const payload = w.__lastCommentPayload;
        if (!payload) return null;
        w.__murasakiInspector.setCommentSelectedSelector(payload.selector);
        const matches = document.querySelectorAll(payload.selector);
        const matchedCard = document.querySelector(payload.selector);
        const allCards = Array.from(
          document.querySelectorAll('[data-murasaki-component="kpi-card"]'),
        );
        const overlay = document.querySelector('[data-murasaki-overlay="comment-selected-item"]');
        const overlayRect = overlay?.getBoundingClientRect();
        return {
          selector: payload.selector,
          textSnippet: payload.textSnippet,
          matchCount: matches.length,
          matchedIndex: allCards.indexOf(matchedCard as Element),
          overlayLeft: overlayRect ? Math.round(overlayRect.left) : -1,
        };
      });

      expect(selResult).not.toBeNull();
      expect(selResult?.matchCount).toBe(1);
      expect(selResult?.matchedIndex).toBe(1);
      expect(selResult?.textSnippet).toContain("Revenue");
      expect(
        Math.abs((selResult?.overlayLeft ?? -999) - Math.round(card2Box.x)),
      ).toBeLessThanOrEqual(2);
    } finally {
      await browser.close();
    }
  }, 30_000);
});
