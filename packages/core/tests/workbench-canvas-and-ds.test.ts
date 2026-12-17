import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  CommentService,
  createInspectorOverlayScript,
  DesignSystemEditorService,
  DesignSystemService,
  PreviewRuntimeManager,
  ProjectService,
  parseReactDebugStack,
  resolveChromiumExecutablePath,
  resolveElementToWorkspaceSource,
  resolveSourceMapPosition,
} from "../src/index.js";

const REPO_NODE_MODULES = path.resolve(import.meta.dirname, "../../../node_modules");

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

describe("Seam 2: Workbench Canvas Selection, Comments & Live DS Propagation", () => {
  it("resolves clicked React DOM elements via source-map/_debugStack, persists project-scoped comments with image attachments, and propagates DS edits", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "studio-ds", name: "Studio Design System" });
    await dsService.release("studio-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "crm-ui",
      name: "CRM UI",
      designSystemId: "studio-ds",
    });

    await writeFile(
      path.join(proj.sandboxPath, "apps", "main", "src", "pages", "HomePage.tsx"),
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

    await symlink(REPO_NODE_MODULES, path.join(proj.sandboxPath, "node_modules"));

    const devManager = new PreviewRuntimeManager({
      homeDir,
      designSystemService: dsService,
      projectService,
    });
    managersToCleanup.push(devManager);
    const server = await devManager.start({ projectId: "crm-ui" });

    // 1. Headless Chromium selection + React stack/source-map mapping + live variation HMR verification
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
      await page.goto(server.url, { waitUntil: "networkidle" });
      await page.evaluate(createInspectorOverlayScript({ selectionEnabled: true }));

      // Click rendered DS Button inside live Vite app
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
        proj.sandboxPath,
        selectedFromBrowser,
      );
      expect(resolvedAnchor.productComponentId).toBe("button");
      expect(resolvedAnchor.sourceFile).toBeTruthy();

      // Verify explicit source-map-js + _debugStack resolution on Vite TSX frames
      const parsedFrames = parseReactDebugStack(
        `Error: stack\n    at Button (http://127.0.0.1:${server.port}/apps/main/src/pages/HomePage.tsx?t=99:14:9)`,
      );
      expect(parsedFrames).toHaveLength(1);
      const mappedPos = resolveSourceMapPosition(
        {
          version: 3,
          sources: ["/apps/main/src/pages/HomePage.tsx"],
          names: ["Button"],
          mappings: ";;;;;;;;;;;;;QAAQ",
        },
        14,
        9,
        proj.sandboxPath,
      );
      expect(mappedPos?.file).toBe("apps/main/src/pages/HomePage.tsx");

      // 2. Test SQLite 4-Anchor CommentService isolation, reply thread, 4-state transitions & image persistence
      const commentService = new CommentService({ homeDir, projectService });
      const createdComment = await commentService.create("crm-ui", "main", {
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
      expect(createdComment.anchor.kind).toBe("element");
      expect(createdComment.attachments).toHaveLength(1);
      expect(createdComment.messages).toHaveLength(1);
      const firstAttachment = createdComment.attachments[0];
      if (!firstAttachment) {
        throw new Error("Expected saved comment attachment.");
      }
      expect(existsSync(firstAttachment.path)).toBe(true);

      const pointComment = await commentService.create("crm-ui", "main", {
        anchor: { kind: "point", frameId: "home", xPercent: 42.5, yPercent: 18 },
        body: "Adjust header spacing here",
      });
      const regionComment = await commentService.create("crm-ui", "main", {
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
      const generalComment = await commentService.create("crm-ui", "main", {
        anchor: { kind: "general" },
        body: "Overall contrast looks crisp",
      });
      const canvasPointComment = await commentService.create("crm-ui", "main", {
        anchor: { kind: "point", pageId: "main", canvasX: 720, canvasY: 420 },
        body: "Missing transition state between List and Detail frames",
      });
      const canvasRegionComment = await commentService.create("crm-ui", "main", {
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

      await commentService.updateStatus("crm-ui", "main", createdComment.id, "in_progress");
      const replied = await commentService.reply("crm-ui", "main", createdComment.id, {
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
      const reloadedService = new CommentService({ homeDir, projectService });
      await reloadedService.resolve("crm-ui", "main", createdComment.id);
      const allListed = await reloadedService.list("crm-ui", "main");
      expect(allListed.find((c) => c.id === createdComment.id)?.status).toBe("closed");
      const activeOnly = await reloadedService.list("crm-ui", "main", { includeClosed: false });
      expect(activeOnly.some((c) => c.id === createdComment.id)).toBe(false);
      expect(activeOnly).toHaveLength(5);

      // 3. Test Living DesignSystem component edit & live propagation to Project preview
      const dsEditor = new DesignSystemEditorService({
        homeDir,
        designSystemService: dsService,
        projectService,
      });
      const currentDs = (await dsService.inspect("studio-ds")).snapshot;
      const buttonComp = currentDs.components.find((c) => c.id === "button");
      if (!buttonComp) {
        throw new Error("Expected starter button component in studio-ds.");
      }
      const updatedButtonTsx = [
        'import type { ButtonHTMLAttributes, ReactNode } from "react";',
        "",
        "export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {",
        '  variant?: "primary" | "secondary" | "ghost" | "destructive";',
        '  size?: "sm" | "md" | "lg";',
        "  children: ReactNode;",
        "}",
        "",
        'export function Button({ variant = "primary", children, ...rest }: ButtonProps) {',
        '  return <button type="button" data-murasaki-component="button" data-variant={variant} data-synced="true" {...rest}>{children}</button>;',
        "}",
        "",
      ].join("\n");

      const syncRes = await dsEditor.saveComponentAndSync({
        designSystemId: "studio-ds",
        component: {
          ...buttonComp,
          description: "Synced live updated Button primitive from DesignSystem Workbench",
        },
        tsxSource: updatedButtonTsx,
        syncToProjects: true,
      });

      expect(syncRes.syncedProjects).toHaveLength(1);
      expect(syncRes.syncedProjects[0]?.projectId).toBe("crm-ui");
      expect(
        await readFile(path.join(proj.sandboxPath, "src", "components", "Button.tsx"), "utf8"),
      ).toContain('data-synced="true"');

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
      await selectorPage.evaluate(createInspectorOverlayScript({ selectionEnabled: false }));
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
  });
});
