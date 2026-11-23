import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { RuntimeServerError } from "../errors.js";

export interface ViewportSpec {
  name: string;
  width: number;
  height: number;
}

export const DEFAULT_VIEWPORTS: ViewportSpec[] = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "narrow", width: 390, height: 844 },
];

export interface CaptureRouteInput {
  baseUrl: string;
  route?: string;
  outputDir: string;
  viewports?: ViewportSpec[];
  executablePath?: string;
  settleMs?: number;
}

export interface CapturedScreenshot {
  viewport: string;
  width: number;
  height: number;
  filePath: string;
}

export interface CaptureRouteResult {
  url: string;
  screenshots: CapturedScreenshot[];
  consoleErrors: string[];
  pageErrors: string[];
}

const KNOWN_CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function resolveChromiumExecutablePath(explicit?: string): string | undefined {
  const candidates = [
    explicit,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    ...KNOWN_CHROME_PATHS,
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Capture desktop and narrow-viewport screenshots plus browser console/runtime errors
 * for a running sandbox preview URL via Headless Chromium.
 */
export async function capturePreviewRoute(input: CaptureRouteInput): Promise<CaptureRouteResult> {
  const route = input.route?.startsWith("/") ? input.route : `/${input.route ?? ""}`;
  const targetUrl = `${input.baseUrl.replace(/\/+$/, "")}${route}`;
  const viewports = input.viewports ?? DEFAULT_VIEWPORTS;
  const executablePath = resolveChromiumExecutablePath(input.executablePath);

  await mkdir(input.outputDir, { recursive: true });

  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.setViewportSize({
      width: viewports[0]?.width ?? 1440,
      height: viewports[0]?.height ?? 900,
    });
    await page.goto(targetUrl, { waitUntil: "load", timeout: 15000 });
    await page.waitForSelector("#root > *", { timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(input.settleMs ?? 200);

    const screenshots: CapturedScreenshot[] = [];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(100);
      const filePath = path.join(input.outputDir, `${vp.name}.png`);
      await page.screenshot({ path: filePath, fullPage: true });
      screenshots.push({
        viewport: vp.name,
        width: vp.width,
        height: vp.height,
        filePath,
      });
    }

    return {
      url: targetUrl,
      screenshots,
      consoleErrors,
      pageErrors,
    };
  } catch (error) {
    throw new RuntimeServerError(
      `Failed to capture preview route "${targetUrl}": ${error instanceof Error ? error.message : String(error)}`,
      { url: targetUrl, executablePath },
    );
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
