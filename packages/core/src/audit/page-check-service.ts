import { existsSync } from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { chromium } from "playwright-core";
import { resolveWorkspaceDesignSystem } from "../design-system/resolver.js";
import { listChangedWorkingFiles } from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import type { PreviewRuntimeManager } from "../runtime/preview-server.js";
import {
  DEFAULT_VIEWPORTS,
  resolveChromiumExecutablePath,
  type ViewportSpec,
} from "../runtime/viewport-capture.js";
import {
  analyzeCssSource,
  analyzeTsxSource,
  collectWorkspaceSourceFiles,
  type StaticDiagnosticItem,
} from "./slop-rules.js";

export interface BrokenImageFinding {
  viewport: string;
  src: string;
  alt: string;
  selector: string;
}

export interface HorizontalOverflowFinding {
  viewport: string;
  viewportWidth: number;
  scrollWidth: number;
  offendingSelectors: string[];
}

export interface LowContrastFinding {
  viewport: string;
  selector: string;
  textPreview: string;
  color: string;
  backgroundColor: string;
  ratio: number;
  requiredRatio: number;
}

export interface PageCheckFloor {
  typecheckErrors: StaticDiagnosticItem[];
  syntaxErrors: StaticDiagnosticItem[];
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: Array<{ url: string; status: number | null; reason: string }>;
  brokenImages: BrokenImageFinding[];
  horizontalOverflows: HorizontalOverflowFinding[];
  lowContrastTexts: LowContrastFinding[];
}

export interface PageCheckReflex {
  rawStyleHardcodes: StaticDiagnosticItem[];
  rawHtmlControls: StaticDiagnosticItem[];
  slopSignals: StaticDiagnosticItem[];
}

export interface PageCheckDelta {
  reusedComponents: string[];
  reusedPatterns: string[];
  unregisteredComponents: string[];
  changedPages: string[];
}

export interface PageCheckReport {
  projectId: string;
  route: string;
  viewports: ViewportSpec[];
  floor: PageCheckFloor;
  reflex: PageCheckReflex;
  delta: PageCheckDelta;
  runtimeUnavailableReason?: string;
}

export interface PageCheckServiceOptions {
  homeDir?: string;
  projectService?: ProjectService;
  previewManager?: PreviewRuntimeManager;
  chromiumExecutablePath?: string;
}

export interface CheckPageInput {
  projectId: string;
  route?: string;
  frameId?: string;
  viewports?: ViewportSpec[];
  runTypecheck?: boolean;
  skipRuntime?: boolean;
}

async function runOptionalTypecheck(targetDir: string): Promise<StaticDiagnosticItem[]> {
  const tscBin = path.join(targetDir, "node_modules", ".bin", "tsc");
  const tsconfig = path.join(targetDir, "tsconfig.json");
  if (!existsSync(tscBin) || !existsSync(tsconfig)) {
    return [];
  }
  const res = await execa(tscBin, ["--noEmit"], { cwd: targetDir, reject: false });
  if (res.exitCode === 0) return [];
  return [
    {
      file: "tsconfig.json",
      line: 1,
      element: "tsc --noEmit",
      rule: "typecheck",
      message: (res.stdout || res.stderr || "TypeScript typecheck failed").trim(),
    },
  ];
}

function normalizeRoute(route?: string, frameId?: string): string {
  if (frameId?.trim()) {
    return `/__murasaki__/frame/${encodeURIComponent(frameId.trim())}`;
  }
  const trimmed = (route ?? "/").trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Deterministic page health sensor combining static AST/CSS/slop analysis with
 * headless Chromium multi-viewport rendering inspection (overflow, broken images,
 * WCAG contrast, console/page errors). Reports objective facts without hard blocking.
 */
export class PageCheckService {
  readonly projectService: ProjectService;
  readonly previewManager?: PreviewRuntimeManager;
  private readonly explicitChromiumPath?: string;

  constructor(options: PageCheckServiceOptions = {}) {
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.previewManager = options.previewManager;
    this.explicitChromiumPath = options.chromiumExecutablePath;
  }

  async checkPage(input: CheckPageInput): Promise<PageCheckReport> {
    const entry = await this.projectService.requireProjectEntry(input.projectId);
    const targetDir = entry.sandboxPath;
    const viewports = input.viewports ?? DEFAULT_VIEWPORTS;
    const route = normalizeRoute(input.route, input.frameId);

    const resolvedDs = await resolveWorkspaceDesignSystem({
      workspaceDir: targetDir,
      homeDir: this.projectService.homeStore.homeDir,
      designSystemService: this.projectService.designSystemService,
    });
    const dsSnapshot = resolvedDs.snapshot;

    const [targetAppsFiles, targetPackagesFiles, targetLocalDsFiles] = await Promise.all([
      collectWorkspaceSourceFiles(targetDir, "apps"),
      collectWorkspaceSourceFiles(targetDir, "packages"),
      collectWorkspaceSourceFiles(targetDir, "design-systems"),
    ]);
    const targetFiles = [...targetAppsFiles, ...targetPackagesFiles, ...targetLocalDsFiles];

    const typecheckErrors = input.runTypecheck ? await runOptionalTypecheck(targetDir) : [];
    const syntaxErrors: StaticDiagnosticItem[] = [];
    const rawStyleHardcodes: StaticDiagnosticItem[] = [];
    const rawHtmlControls: StaticDiagnosticItem[] = [];
    const slopSignals: StaticDiagnosticItem[] = [];
    const reusedComponents = new Set<string>();
    const reusedPatterns = new Set<string>();
    const unregisteredComponents = new Set<string>();

    for (const file of targetFiles) {
      if (file.relPath.endsWith(".css")) {
        if (
          !file.relPath.endsWith("/styles/tokens.css") &&
          file.relPath !== "src/styles/tokens.css"
        ) {
          const cssRes = analyzeCssSource(file.relPath, file.content);
          syntaxErrors.push(...cssRes.syntaxErrors);
          rawStyleHardcodes.push(...cssRes.rawStyleHardcodes);
        }
        continue;
      }

      const tsxRes = analyzeTsxSource(file.relPath, file.content, dsSnapshot);
      syntaxErrors.push(...tsxRes.syntaxErrors);
      rawStyleHardcodes.push(...tsxRes.rawStyleHardcodes);
      rawHtmlControls.push(...tsxRes.rawHtmlControls);
      slopSignals.push(...tsxRes.slopSignals);
      for (const c of tsxRes.reusedComponents) reusedComponents.add(c);
      for (const p of tsxRes.reusedPatterns) reusedPatterns.add(p);
      for (const u of tsxRes.unregisteredComponents) unregisteredComponents.add(u);
    }

    const changedFiles = await listChangedWorkingFiles(targetDir);
    const changedPages = changedFiles.filter((f) => /^apps\/[^/]+\/src\/pages\//.test(f));

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: Array<{ url: string; status: number | null; reason: string }> = [];
    const brokenImages: BrokenImageFinding[] = [];
    const horizontalOverflows: HorizontalOverflowFinding[] = [];
    const lowContrastTexts: LowContrastFinding[] = [];
    let runtimeUnavailableReason: string | undefined;

    if (!input.skipRuntime && this.previewManager) {
      const executablePath = resolveChromiumExecutablePath(this.explicitChromiumPath);
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      try {
        const server = await this.previewManager.start({ projectId: input.projectId });
        const targetUrl = `${server.url.replace(/\/+$/, "")}${route === "/" ? "" : route}`;
        browser = await chromium.launch({
          headless: true,
          ...(executablePath ? { executablePath } : {}),
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        });

        for (const vp of viewports) {
          const context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
          });
          const page = await context.newPage();

          page.on("console", (msg) => {
            if (msg.type() === "error") consoleErrors.push(`[${vp.name}] ${msg.text()}`);
          });
          page.on("pageerror", (err) => {
            pageErrors.push(`[${vp.name}] ${err instanceof Error ? err.message : String(err)}`);
          });
          page.on("requestfailed", (req) => {
            failedRequests.push({
              url: req.url(),
              status: null,
              reason: req.failure()?.errorText ?? "request failed",
            });
          });
          page.on("response", (res) => {
            if (res.status() >= 400) {
              failedRequests.push({
                url: res.url(),
                status: res.status(),
                reason: `HTTP ${res.status()}`,
              });
            }
          });

          await page
            .goto(targetUrl, { waitUntil: "networkidle", timeout: 15_000 })
            .catch(async () => {
              await page.goto(targetUrl, { waitUntil: "load", timeout: 15_000 });
            });
          await page.waitForTimeout(200);

          const domChecks = await page.evaluate(() => {
            const describeEl = (el: Element): string => {
              const tag = el.tagName.toLowerCase();
              const id = el.id ? `#${el.id}` : "";
              const cls =
                typeof el.className === "string" && el.className.trim()
                  ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}`
                  : "";
              return `${tag}${id}${cls}`;
            };

            const brokenImgs: Array<{ src: string; alt: string; selector: string }> = [];
            for (const img of Array.from(document.querySelectorAll("img"))) {
              if (!img.complete || img.naturalWidth === 0) {
                brokenImgs.push({
                  src: img.getAttribute("src") ?? "",
                  alt: img.getAttribute("alt") ?? "",
                  selector: describeEl(img),
                });
              }
            }

            const docEl = document.documentElement;
            const scrollWidth = Math.max(docEl.scrollWidth, document.body?.scrollWidth ?? 0);
            const clientWidth = docEl.clientWidth;
            const offendingSelectors: string[] = [];
            if (scrollWidth > clientWidth + 1) {
              for (const el of Array.from(document.querySelectorAll("body *"))) {
                const rect = el.getBoundingClientRect();
                if (rect.width > 0 && rect.right > clientWidth + 2) {
                  offendingSelectors.push(describeEl(el));
                  if (offendingSelectors.length >= 8) break;
                }
              }
            }

            const parseRgba = (raw: string): [number, number, number, number] | null => {
              const m =
                /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i.exec(
                  raw,
                );
              if (!m) return null;
              return [
                Number(m[1]),
                Number(m[2]),
                Number(m[3]),
                m[4] !== undefined ? Number(m[4]) : 1,
              ];
            };

            const luminance = (r: number, g: number, b: number): number => {
              const toLin = (c: number) => {
                const s = c / 255;
                return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
              };
              return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
            };

            const resolveEffectiveBg = (el: Element): [number, number, number] => {
              let cur: Element | null = el;
              while (cur) {
                const bg = parseRgba(getComputedStyle(cur).backgroundColor);
                if (bg && bg[3] > 0.1) {
                  return [bg[0], bg[1], bg[2]];
                }
                cur = cur.parentElement;
              }
              return [255, 255, 255];
            };

            const lowContrast: Array<{
              selector: string;
              textPreview: string;
              color: string;
              backgroundColor: string;
              ratio: number;
              requiredRatio: number;
            }> = [];

            const textEls = document.querySelectorAll(
              "p, span, a, button, h1, h2, h3, h4, h5, h6, label, li, td, th",
            );
            for (const el of Array.from(textEls)) {
              if (lowContrast.length >= 12) break;
              const hasDirectText = Array.from(el.childNodes).some(
                (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim().length > 0,
              );
              if (!hasDirectText) continue;
              const style = getComputedStyle(el);
              if (
                style.display === "none" ||
                style.visibility === "hidden" ||
                Number(style.opacity) < 0.05
              ) {
                continue;
              }
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;

              const fg = parseRgba(style.color);
              if (!fg || fg[3] < 0.1) continue;
              const bg = resolveEffectiveBg(el);
              const l1 = luminance(fg[0], fg[1], fg[2]);
              const l2 = luminance(bg[0], bg[1], bg[2]);
              const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
              const fontSize = Number.parseFloat(style.fontSize) || 14;
              const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;
              const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
              const requiredRatio = isLarge ? 3.0 : 4.5;
              if (ratio < requiredRatio) {
                lowContrast.push({
                  selector: describeEl(el),
                  textPreview: (el.textContent ?? "").trim().slice(0, 48),
                  color: style.color,
                  backgroundColor: `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`,
                  ratio: Math.round(ratio * 100) / 100,
                  requiredRatio,
                });
              }
            }

            return {
              brokenImgs,
              overflow:
                scrollWidth > clientWidth + 1
                  ? { viewportWidth: clientWidth, scrollWidth, offendingSelectors }
                  : null,
              lowContrast,
            };
          });

          for (const img of domChecks.brokenImgs) {
            brokenImages.push({ viewport: vp.name, ...img });
          }
          if (domChecks.overflow) {
            horizontalOverflows.push({ viewport: vp.name, ...domChecks.overflow });
          }
          for (const lc of domChecks.lowContrast) {
            lowContrastTexts.push({ viewport: vp.name, ...lc });
          }

          await context.close();
        }
      } catch (error) {
        runtimeUnavailableReason = error instanceof Error ? error.message : String(error);
      } finally {
        await browser?.close().catch(() => undefined);
      }
    }

    return {
      projectId: input.projectId,
      route,
      viewports,
      floor: {
        typecheckErrors,
        syntaxErrors,
        consoleErrors,
        pageErrors,
        failedRequests,
        brokenImages,
        horizontalOverflows,
        lowContrastTexts,
      },
      reflex: {
        rawStyleHardcodes,
        rawHtmlControls,
        slopSignals,
      },
      delta: {
        reusedComponents: [...reusedComponents].sort(),
        reusedPatterns: [...reusedPatterns].sort(),
        unregisteredComponents: [...unregisteredComponents].sort(),
        changedPages,
      },
      ...(runtimeUnavailableReason ? { runtimeUnavailableReason } : {}),
    };
  }
}
