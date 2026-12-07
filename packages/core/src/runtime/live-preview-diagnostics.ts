import { type Browser, chromium, type Page } from "playwright-core";
import { GovernanceError } from "../errors.js";
import { MAX_ATTACHMENT_IMAGE_BYTES, persistAttachmentImage } from "../infra/image-utils.js";
import type { PreviewRuntimeManager } from "./preview-server.js";
import { resolveChromiumExecutablePath } from "./viewport-capture.js";

const DEFAULT_IDLE_TIMEOUT_MS = 120_000;

const DENOISED_STYLE_KEYS = [
  "display",
  "position",
  "flexDirection",
  "alignItems",
  "justifyContent",
  "gap",
  "padding",
  "margin",
  "width",
  "height",
  "color",
  "backgroundColor",
  "border",
  "borderRadius",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "boxShadow",
] as const;

export interface LivePreviewDiagnosticsOptions {
  previewManager: PreviewRuntimeManager;
  homeDir: string;
  idleTimeoutMs?: number;
}

export interface PreviewConsoleResult {
  url: string;
  route: string;
  title: string;
  consoleErrors: string[];
  consoleWarnings: string[];
  pageErrors: string[];
  failedRequests: Array<{ url: string; status: number | null; method: string; reason: string }>;
  ok: boolean;
}

export interface PreviewScreenshotInput {
  projectId: string;
  draftId?: string;
  route?: string;
  selector?: string;
  paddingPx?: number;
  fullPage?: boolean;
  viewport?: { width: number; height: number };
}

export interface PreviewScreenshotResult {
  path: string;
  mimeType: string;
  bytes: number;
  route: string;
  selector?: string;
  width: number;
  height: number;
}

export interface PreviewInspectElementResult {
  route: string;
  selector: string;
  tagName: string;
  role?: string;
  accessibleName?: string;
  textPreview?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  computedStyles: Record<string, string>;
  domSnippet: string;
  sourceHint?: string;
}

export interface PreviewInteractInput {
  projectId: string;
  draftId?: string;
  route?: string;
  action: "click" | "fill" | "select" | "hover" | "wait";
  selector?: string;
  value?: string;
  waitMs?: number;
}

export interface PreviewInteractResult {
  route: string;
  action: PreviewInteractInput["action"];
  url: string;
  title: string;
  consoleErrors: string[];
  pageErrors: string[];
  ok: boolean;
}

function normalizeRoute(route?: string): string {
  const trimmed = (route ?? "/").trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export class LivePreviewDiagnostics {
  private readonly previewManager: PreviewRuntimeManager;
  private readonly homeDir: string;
  private readonly idleTimeoutMs: number;
  private browser: Browser | null = null;
  private browserLaunching: Promise<Browser> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: LivePreviewDiagnosticsOptions) {
    this.previewManager = options.previewManager;
    this.homeDir = options.homeDir;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  }

  private bumpIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      void this.dispose();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private async ensureBrowser(): Promise<Browser> {
    this.bumpIdleTimer();
    if (this.browser?.isConnected()) {
      return this.browser;
    }
    if (this.browserLaunching) {
      return this.browserLaunching;
    }
    this.browserLaunching = (async () => {
      const executablePath = resolveChromiumExecutablePath();
      const launched = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
      launched.on("disconnected", () => {
        if (this.browser === launched) {
          this.browser = null;
        }
      });
      this.browser = launched;
      return launched;
    })();
    try {
      return await this.browserLaunching;
    } finally {
      this.browserLaunching = null;
    }
  }

  private async withPage<T>(
    input: {
      projectId: string;
      draftId?: string;
      route?: string;
      viewport?: { width: number; height: number };
    },
    fn: (
      page: Page,
      context: {
        route: string;
        targetUrl: string;
        consoleErrors: string[];
        consoleWarnings: string[];
        pageErrors: string[];
        failedRequests: Array<{
          url: string;
          status: number | null;
          method: string;
          reason: string;
        }>;
      },
    ) => Promise<T>,
  ): Promise<T> {
    const server = await this.previewManager.start({
      projectId: input.projectId,
      draftId: input.draftId,
    });
    const route = normalizeRoute(input.route);
    const targetUrl = `${server.url}${route === "/" ? "" : route}`;
    const browser = await this.ensureBrowser();
    const context = await browser.newContext({
      viewport: input.viewport ?? { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: Array<{
      url: string;
      status: number | null;
      method: string;
      reason: string;
    }> = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      } else if (msg.type() === "warning") {
        consoleWarnings.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err instanceof Error ? err.message : String(err));
    });
    page.on("requestfailed", (req) => {
      failedRequests.push({
        url: req.url(),
        status: null,
        method: req.method(),
        reason: req.failure()?.errorText ?? "request failed",
      });
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
        failedRequests.push({
          url: res.url(),
          status: res.status(),
          method: res.request().method(),
          reason: res.statusText() || `HTTP ${res.status()}`,
        });
      }
    });

    try {
      await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 15_000 }).catch(async () => {
        await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      });
      await page.waitForTimeout(350);
      return await fn(page, {
        route,
        targetUrl,
        consoleErrors,
        consoleWarnings,
        pageErrors,
        failedRequests,
      });
    } finally {
      await context.close().catch(() => undefined);
      this.bumpIdleTimer();
    }
  }

  async inspectConsole(input: {
    projectId: string;
    draftId?: string;
    route?: string;
    waitMs?: number;
  }): Promise<PreviewConsoleResult> {
    return this.withPage(input, async (page, ctx) => {
      if (input.waitMs && input.waitMs > 0) {
        await page.waitForTimeout(Math.min(input.waitMs, 5_000));
      }
      const title = await page.title().catch(() => "");
      return {
        url: page.url(),
        route: ctx.route,
        title,
        consoleErrors: ctx.consoleErrors,
        consoleWarnings: ctx.consoleWarnings,
        pageErrors: ctx.pageErrors,
        failedRequests: ctx.failedRequests,
        ok:
          ctx.consoleErrors.length === 0 &&
          ctx.pageErrors.length === 0 &&
          ctx.failedRequests.length === 0,
      };
    });
  }

  async captureScreenshot(input: PreviewScreenshotInput): Promise<PreviewScreenshotResult> {
    return this.withPage(
      {
        projectId: input.projectId,
        draftId: input.draftId,
        route: input.route,
        viewport: input.viewport,
      },
      async (page, ctx) => {
        let clip: { x: number; y: number; width: number; height: number } | undefined;
        if (input.selector) {
          const locator = page.locator(input.selector).first();
          await locator.waitFor({ state: "visible", timeout: 5_000 });
          const box = await locator.boundingBox();
          if (!box) {
            throw new GovernanceError(
              "PREVIEW_ELEMENT_NOT_FOUND",
              `Selector "${input.selector}" has no visible bounding box on "${ctx.route}".`,
            );
          }
          const pad = Math.max(0, Math.min(input.paddingPx ?? 24, 96));
          const vp = page.viewportSize() ?? { width: 1280, height: 800 };
          const x = Math.max(0, Math.floor(box.x - pad));
          const y = Math.max(0, Math.floor(box.y - pad));
          const right = Math.min(vp.width, Math.ceil(box.x + box.width + pad));
          const bottom = Math.min(vp.height, Math.ceil(box.y + box.height + pad));
          clip = {
            x,
            y,
            width: Math.max(1, right - x),
            height: Math.max(1, bottom - y),
          };
        }

        let buffer = await page.screenshot({
          type: "png",
          fullPage: !clip && Boolean(input.fullPage),
          ...(clip ? { clip } : {}),
        });
        let mimeType = "image/png";

        if (buffer.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) {
          for (const quality of [85, 70, 50, 35]) {
            const candidate = await page.screenshot({
              type: "jpeg",
              quality,
              fullPage: !clip && Boolean(input.fullPage),
              ...(clip ? { clip } : {}),
            });
            buffer = candidate;
            mimeType = "image/jpeg";
            if (buffer.byteLength <= MAX_ATTACHMENT_IMAGE_BYTES) {
              break;
            }
          }
        }

        const persisted = await persistAttachmentImage({
          homeDir: this.homeDir,
          projectId: input.projectId,
          draftId: input.draftId ?? "main",
          label: input.selector
            ? `preview-crop-${ctx.route.replace(/[^a-zA-Z0-9_-]/g, "_")}`
            : `preview-${ctx.route.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
          mimeType,
          dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
        });

        const vp = page.viewportSize() ?? { width: 1280, height: 800 };
        return {
          path: persisted.path,
          mimeType: persisted.mimeType,
          bytes: persisted.bytes,
          route: ctx.route,
          ...(input.selector ? { selector: input.selector } : {}),
          width: clip ? clip.width : vp.width,
          height: clip ? clip.height : vp.height,
        };
      },
    );
  }

  async inspectElement(input: {
    projectId: string;
    draftId?: string;
    route?: string;
    selector: string;
  }): Promise<PreviewInspectElementResult> {
    return this.withPage(input, async (page, ctx) => {
      const locator = page.locator(input.selector).first();
      await locator.waitFor({ state: "attached", timeout: 5_000 });
      const info = await locator.evaluate(
        (el, styleKeys) => {
          const htmlEl = el as HTMLElement;
          const rect = htmlEl.getBoundingClientRect();
          const computed = window.getComputedStyle(htmlEl);
          const computedStyles: Record<string, string> = {};
          for (const key of styleKeys) {
            const val = computed[key as keyof CSSStyleDeclaration];
            if (typeof val === "string" && val.trim() && val !== "none" && val !== "normal") {
              computedStyles[key] = val;
            }
          }
          const clone = htmlEl.cloneNode(true) as HTMLElement;
          for (const s of clone.querySelectorAll("script, style")) {
            s.remove();
          }
          const rawHtml = clone.outerHTML || "";
          const domSnippet =
            rawHtml.length > 2000 ? `${rawHtml.slice(0, 1990)}\n<!-- truncated -->` : rawHtml;
          const textPreview = (htmlEl.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200);
          const role =
            htmlEl.getAttribute("role") ||
            (htmlEl.tagName === "BUTTON" ? "button" : htmlEl.tagName === "A" ? "link" : undefined);
          const accessibleName =
            htmlEl.getAttribute("aria-label") ||
            htmlEl.getAttribute("title") ||
            textPreview ||
            undefined;
          const sourceHint = htmlEl.getAttribute("data-murasaki-source") || undefined;

          return {
            tagName: htmlEl.tagName.toLowerCase(),
            role,
            accessibleName,
            textPreview: textPreview || undefined,
            bounds: {
              x: Math.round(rect.x),
              y: Math.round(rect.y),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
            computedStyles,
            domSnippet,
            sourceHint,
          };
        },
        DENOISED_STYLE_KEYS as readonly string[],
      );

      return {
        route: ctx.route,
        selector: input.selector,
        ...info,
      };
    });
  }

  async interact(input: PreviewInteractInput): Promise<PreviewInteractResult> {
    return this.withPage(input, async (page, ctx) => {
      if (input.action !== "wait") {
        if (!input.selector) {
          throw new GovernanceError(
            "INVALID_PREVIEW_INTERACT",
            `Action "${input.action}" requires a selector.`,
          );
        }
        const locator = page.locator(input.selector).first();
        await locator.waitFor({ state: "visible", timeout: 5_000 });
        if (input.action === "click") {
          await locator.click({ timeout: 5_000 });
        } else if (input.action === "hover") {
          await locator.hover({ timeout: 5_000 });
        } else if (input.action === "fill") {
          await locator.fill(input.value ?? "", { timeout: 5_000 });
        } else if (input.action === "select") {
          await locator.selectOption(input.value ?? "", { timeout: 5_000 });
        }
      }

      const waitMs = Math.min(Math.max(input.waitMs ?? 300, 0), 5_000);
      if (waitMs > 0) {
        await page.waitForTimeout(waitMs);
      }

      const title = await page.title().catch(() => "");
      return {
        route: ctx.route,
        action: input.action,
        url: page.url(),
        title,
        consoleErrors: ctx.consoleErrors,
        pageErrors: ctx.pageErrors,
        ok: ctx.consoleErrors.length === 0 && ctx.pageErrors.length === 0,
      };
    });
  }

  async dispose(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const active = this.browser;
    this.browser = null;
    if (active) {
      await active.close().catch(() => undefined);
    }
  }
}
