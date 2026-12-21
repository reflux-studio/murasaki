import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, realpath } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { compile as compileTailwind } from "@tailwindcss/node";
import * as esbuild from "esbuild";
import getPort from "get-port";
import postcss from "postcss";
import { z } from "zod";
import {
  type ResolvedWorkspaceDesignSystem,
  resolveCodeReactFile,
  resolveWorkspaceDesignSystem,
} from "../design-system/resolver.js";
import { exportDtcgTokens, resolveDtcgTokens } from "../design-system/token-exporter.js";
import { validateDesignSystemDir } from "../design-system/validator.js";
import {
  DesignSystemValidationError,
  InvalidDesignSystemIdError,
  RuntimeServerError,
  type ValidationIssue,
} from "../errors.js";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import { HomeStore } from "../registry/home-store.js";
import { CanvasDocumentSchema } from "../schemas/canvas.js";
import { DesignSystemIdSchema, type DesignSystemSnapshot } from "../schemas/design-system.js";
import type { RenderMode } from "../schemas/render-target.js";
import { WorkspaceService } from "../workspace/service.js";
import { findDefaultAppEntry, getDeclaredWorkspaceAppIds } from "./default-app-entry.js";
import { injectJsxSourceLocations } from "./jsx-source-injection.js";
import {
  ensureMurasakiEsmRuntime,
  getMurasakiCorePackageDir,
  type MurasakiEsmRuntimeBundle,
} from "./runtime-bundle.js";

const ManagedServerSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(["workspace", "directory"]).default("workspace"),
  workspaceId: z.string().min(1),
  designSystemId: z.string().min(1).optional(),
  dir: z.string().min(1),
  port: z.number().int().positive(),
  pid: z.number().int().positive(),
  url: z.string().min(1),
  startedAt: z.string().min(1),
});

export type ManagedServerRecord = z.infer<typeof ManagedServerSchema>;

const ServersRegistrySchema = z.object({
  schemaVersion: z.literal("1"),
  servers: z.record(z.string(), ManagedServerSchema),
});

type ServersRegistry = z.infer<typeof ServersRegistrySchema>;

export interface PreviewRuntimeManagerOptions {
  homeDir?: string;
  workspaceService?: WorkspaceService;
}

export interface StartPreviewServerInput {
  workspaceId: string;
}

export interface PreviewServerStatusItem extends ManagedServerRecord {
  alive: boolean;
}

export type DsLanguageSection = "overview" | "colors" | "typography" | "spacing" | "motion";
export type DsLanguageLocale = "zh-CN" | "en";

const DS_LANGUAGE_SECTIONS: DsLanguageSection[] = [
  "overview",
  "colors",
  "typography",
  "spacing",
  "motion",
];

export interface DsFlatTokenItem {
  path: string;
  tier: "primitive" | "semantic" | "component" | "other";
  type: string;
  rawValue: string;
  resolvedValue: string;
}

export interface DsSnapshotPayload {
  snapshot: DesignSystemSnapshot;
  flatTokens: DsFlatTokenItem[];
  tokenSources: Record<
    string,
    {
      sourceId: string;
      sourceLabel: string;
      sourceKind: "local" | "upstream";
    }
  >;
}

export type DefaultWorkspaceEntry =
  | {
      kind: "file";
      file: string;
      exportName?: string;
      props?: Record<string, unknown>;
      appId?: string;
    }
  | {
      kind: "ds-language";
      dsId: string;
      section: DsLanguageSection;
      locale: DsLanguageLocale;
      sourceKind: "local" | "upstream";
    }
  | { kind: "empty" };

interface TransformCacheEntry {
  mtimeMs: number;
  size: number;
  code: string;
}

interface ActiveSandbox {
  record: ManagedServerRecord;
  basePrefix: string;
  transformCache: Map<string, TransformCacheEntry>;
  cachedStylesCssByApp: Map<string, string>;
  cachedResolvedDsByApp: Map<string, ResolvedWorkspaceDesignSystem>;
  cacheGeneration: number;
  closed: boolean;
}

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".murasaki"]);
const STYLE_SCAN_IGNORED_DIRS = new Set([...IGNORED_DIRS, "vendor", "reference"]);
const RESOLVE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];
const SOURCE_CODE_RE = /\.(?:tsx|jsx|ts|js)$/;
const CSS_FILE_RE = /\.css$/;

const STATIC_CONTENT_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function makeWorkspaceServerKey(workspaceId: string): string {
  return workspaceId;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(rootDir), path.resolve(candidatePath));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return false;
  }
  const firstSegment = rel.split(path.sep)[0];
  return firstSegment !== ".git" && firstSegment !== ".murasaki";
}

function resolveModuleFile(
  rootDir: string,
  relPath: string,
): { absPath: string; canonicalRel: string; redirect: boolean } | null {
  const cleanRel = relPath.replace(/^\/+/, "");
  if (!cleanRel) return null;

  const exactAbs = path.resolve(rootDir, cleanRel);
  if (!isPathInsideRoot(rootDir, exactAbs)) return null;

  if (existsSync(exactAbs)) {
    const stat = statSync(exactAbs);
    if (stat.isFile()) {
      return {
        absPath: exactAbs,
        canonicalRel: path.relative(rootDir, exactAbs).replace(/\\/g, "/"),
        redirect: false,
      };
    }
    if (stat.isDirectory()) {
      for (const ext of RESOLVE_EXTENSIONS) {
        const indexAbs = path.join(exactAbs, `index${ext}`);
        if (existsSync(indexAbs) && statSync(indexAbs).isFile()) {
          return {
            absPath: indexAbs,
            canonicalRel: path.relative(rootDir, indexAbs).replace(/\\/g, "/"),
            redirect: true,
          };
        }
      }
    }
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${exactAbs}${ext}`;
    if (existsSync(withExt) && statSync(withExt).isFile()) {
      return {
        absPath: withExt,
        canonicalRel: path.relative(rootDir, withExt).replace(/\\/g, "/"),
        redirect: false,
      };
    }
  }

  if (cleanRel.endsWith(".js") || cleanRel.endsWith(".jsx")) {
    const stem = cleanRel.replace(/\.jsx?$/, "");
    for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
      const candidate = path.resolve(rootDir, `${stem}${ext}`);
      if (
        isPathInsideRoot(rootDir, candidate) &&
        existsSync(candidate) &&
        statSync(candidate).isFile()
      ) {
        return {
          absPath: candidate,
          canonicalRel: path.relative(rootDir, candidate).replace(/\\/g, "/"),
          redirect: false,
        };
      }
    }
  }

  return null;
}

async function collectFiles(
  rootDir: string,
  currentDir: string,
  pattern: RegExp,
  ignoredDirs: Set<string> = IGNORED_DIRS,
): Promise<string[]> {
  if (!existsSync(currentDir)) return [];
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (ignoredDirs.has(entry.name)) continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(rootDir, full, pattern, ignoredDirs)));
    } else if (entry.isFile() && pattern.test(entry.name)) {
      results.push(path.relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
  return results.sort();
}

function extractTailwindCandidates(sourceTexts: string[]): string[] {
  const candidates = new Set<string>();
  const tokenRe = /[A-Za-z0-9_:@[\]()/.#%-]+/g;
  for (const text of sourceTexts) {
    for (const match of text.matchAll(tokenRe)) {
      const tok = match[0];
      if (tok && tok.length >= 2 && tok.length <= 96) {
        candidates.add(tok);
      }
    }
  }
  return Array.from(candidates);
}

let sharedTailwindCompilerPromise: Promise<Awaited<ReturnType<typeof compileTailwind>>> | null =
  null;

function getSharedTailwindCompiler() {
  if (!sharedTailwindCompilerPromise) {
    const corePkgDir = getMurasakiCorePackageDir();
    sharedTailwindCompilerPromise = compileTailwind('@import "tailwindcss";', {
      base: corePkgDir,
      onDependency: () => undefined,
    }).catch((error) => {
      sharedTailwindCompilerPromise = null;
      throw error;
    });
  }
  return sharedTailwindCompilerPromise;
}

function stringifyTokenValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function tokenTier(pathName: string): DsFlatTokenItem["tier"] {
  if (pathName.startsWith("primitive.")) return "primitive";
  if (pathName.startsWith("semantic.")) return "semantic";
  if (pathName.startsWith("component.")) return "component";
  return "other";
}

function buildDsSnapshotPayload(
  dsId: string,
  sourceLabel: string,
  sourceKind: "local" | "upstream",
  snapshot: DesignSystemSnapshot,
): DsSnapshotPayload {
  const resolvedEntries = resolveDtcgTokens(snapshot.tokens);
  const flatTokens: DsFlatTokenItem[] = resolvedEntries.map((entry) => ({
    path: entry.path,
    tier: tokenTier(entry.path),
    type: entry.type,
    rawValue: stringifyTokenValue(entry.rawValue),
    resolvedValue: stringifyTokenValue(entry.value),
  }));
  const tokenSources: DsSnapshotPayload["tokenSources"] = {};
  for (const token of flatTokens) {
    tokenSources[token.path] = {
      sourceId: dsId,
      sourceLabel,
      sourceKind,
    };
  }
  return { snapshot, flatTokens, tokenSources };
}

function validationIssueFilePath(
  rootDir: string | undefined,
  issue: ValidationIssue,
): string | undefined {
  if (!rootDir) return undefined;
  const layer = issue.layer;
  if (layer === "manifest") return path.join(rootDir, "ds.json");
  if (layer === "tokens") {
    const dtcg = path.join(rootDir, "tokens", "tokens.dtcg.json");
    return existsSync(dtcg) ? dtcg : path.join(rootDir, "tokens.json");
  }
  if (layer === "foundation") {
    return issue.path.endsWith(".md")
      ? path.join(rootDir, issue.path)
      : path.join(rootDir, "foundation", "foundation.json");
  }
  if (layer === "perceptual") return path.join(rootDir, "foundation", "perceptual.json");
  if (layer === "ddr") return path.join(rootDir, "ddr", "index.json");
  if (layer === "glossary") return path.join(rootDir, "shared-language", "glossary.json");
  if (layer === "experiments") return path.join(rootDir, "shared-language", "experiments.json");
  const cleanPath = issue.path.split("#")[0] ?? issue.path;
  if (cleanPath && /\.[a-z0-9]+$/i.test(cleanPath)) {
    return path.join(rootDir, cleanPath);
  }
  return undefined;
}

function describeError(error: unknown, workspaceDir?: string): string {
  if (error instanceof DesignSystemValidationError) {
    const rootDir = error.rootDir ?? workspaceDir;
    const lines = [error.message];
    if (rootDir) lines.push(`DesignSystem directory: ${rootDir}`);
    for (const issue of error.issues) {
      const file = validationIssueFilePath(rootDir, issue);
      const location =
        file && issue.path && file !== issue.path
          ? `${file} (${issue.path})`
          : (file ?? issue.path);
      lines.push(`  - ${location}: ${issue.message}`);
    }
    return lines.join("\n");
  }
  if (error instanceof Error) {
    if (
      error.cause instanceof Error &&
      error.cause.message &&
      !error.message.includes(error.cause.message)
    ) {
      return `${error.message}\nCaused by: ${error.cause.message}`;
    }
    return error.message;
  }
  return String(error);
}

function formatPreviewError(
  error: unknown,
  context: string,
  extra: { workspaceDir?: string; dsId?: string; appId?: string } = {},
): string {
  const suffix = [
    extra.appId ? `appId=${extra.appId}` : null,
    extra.dsId ? `dsId=${extra.dsId}` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const header = suffix ? `${context} (${suffix})` : context;
  const lines = [header];
  if (extra.workspaceDir) lines.push(`Workspace: ${extra.workspaceDir}`);
  lines.push(describeError(error, extra.workspaceDir));
  return lines.join("\n");
}

async function readCssParts(absPaths: string[]): Promise<string[]> {
  return Promise.all(
    absPaths.map(async (abs) => {
      const raw = await readFile(abs, "utf8");
      const stripped = raw.replace(/@import\s+["']tailwindcss["'];?\s*/g, "").trim();
      if (!stripped) return "";
      try {
        postcss.parse(stripped, { from: abs });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`CSS/Tailwind compile error in "${abs}": ${message}`, { cause: error });
      }
      return stripped;
    }),
  );
}

async function buildWorkspaceStylesCss(
  rootDir: string,
  runtime: MurasakiEsmRuntimeBundle,
  resolvedDs: ResolvedWorkspaceDesignSystem,
): Promise<string> {
  const scanPairs: Array<{ base: string; dir: string }> = [
    { base: rootDir, dir: path.join(rootDir, "apps") },
    { base: rootDir, dir: path.join(rootDir, "packages") },
    { base: rootDir, dir: path.join(rootDir, "code") },
    { base: rootDir, dir: path.join(rootDir, "design-systems") },
  ];

  if (resolvedDs) {
    for (const up of resolvedDs.upstreams) {
      scanPairs.push({ base: up.rootDir, dir: path.join(up.rootDir, "code") });
    }
  }

  const codeAbsFiles: string[] = [];
  const upstreamCssAbsFiles: string[] = [];
  const workspaceCssAbsFiles: string[] = [];

  for (const pair of scanPairs) {
    if (!existsSync(pair.dir)) continue;
    const [foundCode, foundCss] = await Promise.all([
      collectFiles(pair.base, pair.dir, SOURCE_CODE_RE, STYLE_SCAN_IGNORED_DIRS),
      collectFiles(pair.base, pair.dir, CSS_FILE_RE, STYLE_SCAN_IGNORED_DIRS),
    ]);
    for (const rel of foundCode) codeAbsFiles.push(path.join(pair.base, rel));
    if (pair.base === rootDir) {
      for (const rel of foundCss) workspaceCssAbsFiles.push(path.join(pair.base, rel));
    } else {
      for (const rel of foundCss) upstreamCssAbsFiles.push(path.join(pair.base, rel));
    }
  }

  const [sourceTexts, upstreamCssParts, workspaceCssParts] = await Promise.all([
    Promise.all(codeAbsFiles.map((abs) => readFile(abs, "utf8"))),
    readCssParts(upstreamCssAbsFiles),
    readCssParts(workspaceCssAbsFiles),
  ]);

  let mergedTokensCss = "";
  if (Object.keys(resolvedDs.snapshot.tokens).length > 0) {
    mergedTokensCss = exportDtcgTokens(resolvedDs.snapshot.tokens as never, "css");
  } else {
    const standaloneTokensPath = path.join(rootDir, "tokens", "tokens.dtcg.json");
    if (existsSync(standaloneTokensPath)) {
      let parsedTokens: Record<string, unknown>;
      try {
        parsedTokens = await readJsonFile<Record<string, unknown>>(standaloneTokensPath);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to parse tokens at "${standaloneTokensPath}": ${message}`, {
          cause: error,
        });
      }
      mergedTokensCss = exportDtcgTokens(parsedTokens as never, "css");
    }
  }

  const compiler = await getSharedTailwindCompiler();
  const compiledTw = compiler.build(extractTailwindCandidates(sourceTexts));

  return [
    runtime.uiSdkWebCss,
    compiledTw,
    mergedTokensCss,
    ...upstreamCssParts,
    ...workspaceCssParts,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function buildSandboxImportMap(
  runtime: MurasakiEsmRuntimeBundle,
  basePrefix: string,
  resolvedDs: ResolvedWorkspaceDesignSystem | null,
): { imports: Record<string, string> } {
  const imports: Record<string, string> = {
    ...runtime.importMap.imports,
    "@packages/": `${basePrefix}/__murasaki/module/packages/`,
  };

  if (resolvedDs) {
    for (const local of resolvedDs.localDesignSystems) {
      imports[`@ds/${local.id}/`] =
        `${basePrefix}/__murasaki/ds/${encodeURIComponent(local.id)}/code/react/`;
    }
    for (const up of resolvedDs.upstreams) {
      imports[`@ds/${up.id}/`] =
        `${basePrefix}/__murasaki/ds/${encodeURIComponent(up.id)}/code/react/`;
    }
  }

  return { imports };
}

interface BuiltinBoardRenderInput {
  dsId: string;
  section: DsLanguageSection;
  locale: DsLanguageLocale;
  sourceKind: "local" | "upstream";
  payload: DsSnapshotPayload;
  resolvedDs: ResolvedWorkspaceDesignSystem | null;
}

const STYLE_FAILURE_WATCH_SCRIPT = `<script>
      (function () {
        function showStyleFailure(message) {
          console.error(message);
          if (document.querySelector('[data-murasaki-style-error="true"]')) return;
          var card = document.createElement("div");
          card.setAttribute("data-murasaki-error", "true");
          card.setAttribute("data-murasaki-style-error", "true");
          card.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#faf9f7;font-family:system-ui,-apple-system,sans-serif;";
          var box = document.createElement("div");
          box.style.cssText = "max-width:680px;width:100%;padding:20px;border:1px solid #fecaca;border-radius:12px;background:#fff;color:#991b1b;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;";
          box.textContent = "Preview stylesheet failed to load: " + message;
          card.appendChild(box);
          document.body.appendChild(card);
        }
        window.addEventListener("error", function (event) {
          var target = event.target;
          if (target && target.tagName === "LINK" && target.getAttribute("rel") === "stylesheet") {
            showStyleFailure(target.href || "stylesheet request failed");
          }
        }, true);
      })();
    </script>`;

function renderStageHtml(input: {
  runtime: MurasakiEsmRuntimeBundle;
  basePrefix: string;
  resolvedDs: ResolvedWorkspaceDesignSystem | null;
  file?: string;
  moduleUrl?: string;
  exportName?: string;
  appId?: string;
  stylesQuery?: string;
  mode: RenderMode;
  props?: Record<string, unknown>;
  label?: string;
  title?: string;
  builtin?: BuiltinBoardRenderInput;
}): string {
  const importMap = buildSandboxImportMap(input.runtime, input.basePrefix, input.resolvedDs);
  const stylesQuery =
    input.stylesQuery ?? (input.appId ? `?appId=${encodeURIComponent(input.appId)}` : "");

  if (input.builtin) {
    const builtin = input.builtin;
    const mountDirectOptions = {
      file: `__builtin__/ds-language/${builtin.dsId}/${builtin.section}`,
      mode: "canvas",
      props: {
        dsId: builtin.dsId,
        section: builtin.section,
        locale: builtin.locale,
        basePrefix: input.basePrefix,
        sourceKind: builtin.sourceKind,
        snapshot: builtin.payload.snapshot,
        flatTokens: builtin.payload.flatTokens,
        tokenSources: builtin.payload.tokenSources,
      },
    };
    return `<!doctype html>
<html lang="${escapeHtmlAttr(builtin.locale === "en" ? "en" : "zh-CN")}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${escapeHtmlAttr(input.title ?? `${builtin.payload.snapshot.manifest.name} · ${builtin.section}`)}</title>
    <link rel="stylesheet" href="${escapeHtmlAttr(input.basePrefix)}/__murasaki/styles.css${escapeHtmlAttr(stylesQuery)}" />
    <script type="importmap">${serializeForInlineScript(importMap)}</script>
  </head>
  <body>
    <div id="root"></div>
    <script src="/__murasaki/runtime/bridge.js"></script>
    ${STYLE_FAILURE_WATCH_SCRIPT}
    <script type="module">
      import { mountDirect } from "@murasaki/runtime";
      import { DsLanguageBoard } from "@murasaki/runtime/ds-language-board";
      mountDirect(DsLanguageBoard, ${serializeForInlineScript(mountDirectOptions)});
    </script>
  </body>
</html>
`;
  }

  const mountConfig = {
    file: input.file ?? "",
    ...(input.moduleUrl ? { moduleUrl: input.moduleUrl } : {}),
    ...(input.exportName ? { exportName: input.exportName } : {}),
    mode: input.mode,
    ...(input.props ? { props: input.props } : {}),
    ...(input.label ? { label: input.label } : {}),
    basePrefix: input.basePrefix,
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${escapeHtmlAttr(input.title ?? input.file ?? "Preview")}</title>
    <link rel="stylesheet" href="${escapeHtmlAttr(input.basePrefix)}/__murasaki/styles.css${escapeHtmlAttr(stylesQuery)}" />
    <script type="importmap">${serializeForInlineScript(importMap)}</script>
  </head>
  <body>
    <div id="root"></div>
    <script src="/__murasaki/runtime/bridge.js"></script>
    ${STYLE_FAILURE_WATCH_SCRIPT}
    <script type="module">
      import { mount } from "@murasaki/runtime";
      mount(${serializeForInlineScript(mountConfig)});
    </script>
  </body>
</html>
`;
}

function renderErrorHtml(input: { title?: string; message: string }): string {
  const title = input.title ?? "Preview configuration error";
  const safeMessage = escapeHtmlAttr(input.message);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${escapeHtmlAttr(title)}</title>
    <style>
      * { box-sizing: border-box; }
      html, body { margin: 0; min-height: 100%; background: #faf9f7; color: #1a1917; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .murasaki-error-shell { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
      .murasaki-error-card { width: 100%; max-width: 680px; border: 1px solid #fecaca; border-radius: 12px; background: #ffffff; padding: 20px; box-shadow: 0 4px 16px rgba(0,0,0,0.05); }
      .murasaki-error-title { font-size: 13px; font-weight: 600; color: #b91c1c; margin-bottom: 10px; }
      .murasaki-error-body { margin: 0; padding: 12px; border-radius: 8px; background: #fef2f2; color: #991b1b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; max-height: 420px; overflow: auto; }
    </style>
  </head>
  <body>
    <div id="root">
      <div class="murasaki-error-shell">
        <div class="murasaki-error-card" data-murasaki-error="true">
          <div class="murasaki-error-title">预览配置错误 / Preview Diagnostic</div>
          <pre class="murasaki-error-body">${safeMessage}</pre>
        </div>
      </div>
    </div>
    <script src="/__murasaki/runtime/bridge.js"></script>
    <script>console.error(${serializeForInlineScript(input.message)});</script>
  </body>
</html>
`;
}

function renderEmptyStageHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>Murasaki Workspace</title>
    <style>
      html, body { margin: 0; min-height: 100%; background: #faf9f7; color: #64748b; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      [data-murasaki-empty-stage="true"] { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 32px; text-align: center; }
      .murasaki-empty-title { font-size: 15px; font-weight: 600; color: #1a1917; }
      .murasaki-empty-hint { font-size: 13px; }
    </style>
  </head>
  <body>
    <div id="root">
      <div data-murasaki-empty-stage="true">
        <div class="murasaki-empty-title">空白工作区 / Empty Workspace</div>
        <div class="murasaki-empty-hint">在对话中描述你的界面或设计体系，首轮生成后画布将自动出现。</div>
      </div>
    </div>
  </body>
</html>
`;
}

/**
 * Resolve the default `/` entry for a workspace with a deterministic 4-level fallback:
 * 1. first frame of the active canvas page;
 * 2. dynamically discovered `apps/<app>/src/pages/*.tsx` or `apps/<app>/src/App.tsx`;
 * 3. first available local/bound DesignSystem language overview board;
 * 4. lightweight empty stage page for a completely empty workspace.
 */
export async function resolveDefaultWorkspaceEntry(
  workspaceDir: string,
  homeDir?: string,
): Promise<DefaultWorkspaceEntry> {
  const rootDir = path.resolve(workspaceDir);
  const declaredAppIds = await getDeclaredWorkspaceAppIds(rootDir);
  const canvasPath = path.join(rootDir, "canvas.json");
  if (existsSync(canvasPath)) {
    const parsed = CanvasDocumentSchema.parse(await readJsonFile(canvasPath));
    const activePageId = parsed.activePage ?? parsed.pages[0]?.id;
    const activePage = parsed.pages.find((page) => page.id === activePageId);
    const frames = Object.values(parsed.frames);
    const firstFrame = frames.find((frame) => frame.page === activePageId) ?? frames[0];
    if (firstFrame && existsSync(path.join(rootDir, firstFrame.file))) {
      return {
        kind: "file",
        file: firstFrame.file,
        exportName: firstFrame.export,
        props: firstFrame.props,
        appId: firstFrame.appId ?? activePage?.appId,
      };
    }
  }

  const appEntry = await findDefaultAppEntry(rootDir, declaredAppIds);
  if (appEntry) {
    return { kind: "file", file: appEntry.file, appId: appEntry.appId };
  }

  const resolved = await resolveWorkspaceDesignSystem({ workspaceDir: rootDir, homeDir });
  const firstSource = resolved.sources[0];
  if (firstSource) {
    return {
      kind: "ds-language",
      dsId: firstSource.id,
      section: "overview",
      locale: "zh-CN",
      sourceKind: firstSource.kind,
    };
  }

  return { kind: "empty" };
}

/**
 * Single Global Native ESM Preview Server Manager (ADR-0005).
 *
 * Hosts ONE shared HTTP server per process on an internal loopback port and multiplexes
 * every Workspace under `/s/<sandboxKey>/*`, sharing `/__murasaki/runtime/*` across all tabs
 * and resolving `@ds/*` directly from local `design-systems/<dsId>/` layers and the global
 * read-only SemVer Registry snapshots.
 */
export class PreviewRuntimeManager {
  readonly homeStore: HomeStore;
  readonly workspaceService: WorkspaceService;
  private opQueue: Promise<unknown> = Promise.resolve();
  private sharedServer: Server | null = null;
  private sharedPort: number | null = null;
  private sharedRuntime: MurasakiEsmRuntimeBundle | null = null;
  private readonly sandboxes = new Map<string, ActiveSandbox>();
  private readonly storeTransformCache = new Map<string, TransformCacheEntry>();

  constructor(options: PreviewRuntimeManagerOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.workspaceService =
      options.workspaceService ?? new WorkspaceService({ homeDir: options.homeDir });
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.catch(() => undefined);
    return next;
  }

  private async readRegistry(): Promise<ServersRegistry> {
    const filePath = this.homeStore.getRuntimeServersPath();
    if (!existsSync(filePath)) {
      return { schemaVersion: "1", servers: {} };
    }
    try {
      return ServersRegistrySchema.parse(await readJsonFile(filePath));
    } catch {
      return { schemaVersion: "1", servers: {} };
    }
  }

  private async writeRegistry(registry: ServersRegistry): Promise<void> {
    await writeJsonAtomic(this.homeStore.getRuntimeServersPath(), registry);
  }

  private getRuntimeCacheDir(): string {
    return path.join(this.homeStore.homeDir, "runtime");
  }

  private async ensureSharedServer(): Promise<{
    port: number;
    runtime: MurasakiEsmRuntimeBundle;
  }> {
    if (this.sharedServer && this.sharedPort !== null && this.sharedRuntime) {
      return { port: this.sharedPort, runtime: this.sharedRuntime };
    }

    await mkdir(this.getRuntimeCacheDir(), { recursive: true });
    const runtime = await ensureMurasakiEsmRuntime(this.getRuntimeCacheDir());
    const port = await getPort({ host: "127.0.0.1" });

    const httpServer = createServer((req, res) => {
      void this.handleRootRequest(runtime, port, req, res).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(port, "127.0.0.1", () => {
        httpServer.off("error", reject);
        resolve();
      });
    });

    this.sharedServer = httpServer;
    this.sharedPort = port;
    this.sharedRuntime = runtime;
    return { port, runtime };
  }

  private async closeSharedServer(): Promise<void> {
    const server = this.sharedServer;
    this.sharedServer = null;
    this.sharedPort = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
        server.closeAllConnections?.();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Synchronously invalidate cached module transforms, local DS module transforms, styles CSS
   * and resolved DesignSystem snapshots for a workspace when files change on disk.
   */
  invalidateWorkspacePaths(workspaceId: string, relPaths: string[]): void {
    const targets = Array.from(this.sandboxes.values()).filter(
      (sandbox) => !sandbox.closed && sandbox.record.workspaceId === workspaceId,
    );
    for (const sandbox of targets) {
      const sandboxKey = sandbox.record.key;
      for (const rawPath of relPaths) {
        const rel = rawPath.replace(/\\/g, "/").replace(/^\.?\//, "");
        if (!rel) continue;
        sandbox.transformCache.delete(`${sandboxKey}:${rel}`);
        const localDsMatch = /^design-systems\/([^/]+)\/(.+)$/.exec(rel);
        if (localDsMatch?.[1]) {
          const dsId = localDsMatch[1];
          const prefix = `${sandboxKey}::local:${dsId}:`;
          for (const cacheKey of Array.from(sandbox.transformCache.keys())) {
            if (cacheKey.startsWith(prefix)) {
              sandbox.transformCache.delete(cacheKey);
            }
          }
        }
      }
      sandbox.cachedStylesCssByApp.clear();
      sandbox.cachedResolvedDsByApp.clear();
      sandbox.cacheGeneration += 1;
    }
  }

  private async getResolvedDsForSandbox(
    sandbox: ActiveSandbox,
    appId?: string,
  ): Promise<ResolvedWorkspaceDesignSystem> {
    const cacheKey = appId ?? "__all__";
    const cached = sandbox.cachedResolvedDsByApp.get(cacheKey);
    if (cached) {
      return cached;
    }
    const generation = sandbox.cacheGeneration;
    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir: sandbox.record.dir,
      homeDir: this.homeStore.homeDir,
      ...(appId ? { appId } : {}),
    });
    if (!sandbox.closed && sandbox.cacheGeneration === generation) {
      sandbox.cachedResolvedDsByApp.set(cacheKey, resolved);
    }
    return resolved;
  }

  private async resolveSingleDsLayer(
    sandbox: ActiveSandbox,
    dsId: string,
  ): Promise<{
    snapshot: DesignSystemSnapshot;
    rootDir: string;
    sourceKind: "local" | "upstream";
    sourceLabel: string;
  }> {
    if (!DesignSystemIdSchema.safeParse(dsId).success) {
      throw new InvalidDesignSystemIdError(dsId);
    }
    const workspaceDir = sandbox.record.dir;
    const localRoot = path.join(workspaceDir, "design-systems");
    const localDir = path.join(localRoot, dsId);
    if (!isPathInsideRoot(workspaceDir, localDir) || !isPathInsideRoot(localRoot, localDir)) {
      throw new InvalidDesignSystemIdError(dsId);
    }
    if (existsSync(localRoot) && existsSync(localDir)) {
      const realLocalRoot = await realpath(localRoot);
      const realLocalDir = await realpath(localDir);
      const rel = path.relative(realLocalRoot, realLocalDir);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new InvalidDesignSystemIdError(dsId);
      }
    }
    if (existsSync(path.join(localDir, "ds.json"))) {
      const validation = await validateDesignSystemDir(localDir);
      if (!validation.valid || !validation.snapshot) {
        throw new DesignSystemValidationError(dsId, validation.issues, localDir);
      }
      return {
        snapshot: validation.snapshot,
        rootDir: localDir,
        sourceKind: "local",
        sourceLabel: validation.snapshot.manifest.name,
      };
    }

    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir,
      homeDir: this.homeStore.homeDir,
    });
    const source = resolved.sources.find((item) => item.id === dsId);
    if (!source) {
      throw new Error(
        `DesignSystem "${dsId}" was not found in workspace "${sandbox.record.workspaceId}" (checked local design-systems/${dsId} and bound Registry snapshots).`,
      );
    }
    const validation = await validateDesignSystemDir(source.rootDir);
    if (!validation.valid || !validation.snapshot) {
      throw new DesignSystemValidationError(dsId, validation.issues, source.rootDir);
    }
    return {
      snapshot: validation.snapshot,
      rootDir: source.rootDir,
      sourceKind: source.kind,
      sourceLabel: validation.snapshot.manifest.name,
    };
  }

  private async ensureWorkspaceStylesCss(
    sandbox: ActiveSandbox,
    runtime: MurasakiEsmRuntimeBundle,
    appId?: string,
  ): Promise<string> {
    const cssKey = appId ?? "__all__";
    const cached = sandbox.cachedStylesCssByApp.get(cssKey);
    if (cached !== undefined) return cached;
    const generation = sandbox.cacheGeneration;
    const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appId);
    const css = await buildWorkspaceStylesCss(sandbox.record.dir, runtime, resolvedDs);
    if (!sandbox.closed && sandbox.cacheGeneration === generation) {
      sandbox.cachedStylesCssByApp.set(cssKey, css);
    }
    return css;
  }

  private async ensureDsStylesCss(
    sandbox: ActiveSandbox,
    runtime: MurasakiEsmRuntimeBundle,
    dsId: string,
  ): Promise<string> {
    const cssKey = `ds:${dsId}`;
    const cached = sandbox.cachedStylesCssByApp.get(cssKey);
    if (cached !== undefined) return cached;
    const generation = sandbox.cacheGeneration;
    const layer = await this.resolveSingleDsLayer(sandbox, dsId);
    const tokensCss =
      Object.keys(layer.snapshot.tokens).length > 0
        ? exportDtcgTokens(layer.snapshot.tokens as never, "css")
        : "";
    const cssAbsFiles: string[] = [];
    for (const relDir of ["code/styles", "assets/styles"]) {
      const dir = path.join(layer.rootDir, relDir);
      if (!existsSync(dir)) continue;
      const found = await collectFiles(layer.rootDir, dir, CSS_FILE_RE, STYLE_SCAN_IGNORED_DIRS);
      for (const rel of found) cssAbsFiles.push(path.join(layer.rootDir, rel));
    }
    const cssParts = await readCssParts(cssAbsFiles);
    const css = [runtime.uiSdkWebCss, tokensCss, ...cssParts].filter(Boolean).join("\n\n");
    if (!sandbox.closed && sandbox.cacheGeneration === generation) {
      sandbox.cachedStylesCssByApp.set(cssKey, css);
    }
    return css;
  }

  private async renderBuiltinBoard(
    sandbox: ActiveSandbox,
    runtime: MurasakiEsmRuntimeBundle,
    input: {
      dsId: string;
      section: DsLanguageSection;
      locale: DsLanguageLocale;
    },
  ): Promise<{ status: number; body: string }> {
    const layer = await this.resolveSingleDsLayer(sandbox, input.dsId);
    const payload = buildDsSnapshotPayload(
      input.dsId,
      layer.sourceLabel,
      layer.sourceKind,
      layer.snapshot,
    );
    await this.ensureDsStylesCss(sandbox, runtime, input.dsId);
    const resolvedDs = await this.getResolvedDsForSandbox(sandbox);
    return {
      status: 200,
      body: renderStageHtml({
        runtime,
        basePrefix: sandbox.basePrefix,
        resolvedDs,
        stylesQuery: `?dsId=${encodeURIComponent(input.dsId)}`,
        mode: "canvas",
        title: `${layer.snapshot.manifest.name} · ${input.section}`,
        builtin: {
          dsId: input.dsId,
          section: input.section,
          locale: input.locale,
          sourceKind: layer.sourceKind,
          payload,
          resolvedDs,
        },
      }),
    };
  }

  private async serveTransformedFile(input: {
    rootDir: string;
    relPath: string;
    redirectBasePrefix: string;
    cache: Map<string, TransformCacheEntry>;
    cacheKeyPrefix: string;
    res: ServerResponse;
  }): Promise<void> {
    const { rootDir, relPath, redirectBasePrefix, cache, cacheKeyPrefix, res } = input;
    const resolved = resolveModuleFile(rootDir, relPath);
    if (!resolved) {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(`throw new Error(${JSON.stringify(`Module not found: "${relPath}"`)});\n`);
      return;
    }

    if (resolved.redirect) {
      res.writeHead(302, {
        Location: `${redirectBasePrefix}/${encodeURI(resolved.canonicalRel)}`,
        "Cache-Control": "no-cache",
      });
      res.end();
      return;
    }

    const ext = path.extname(resolved.absPath).toLowerCase();

    if (ext === ".json") {
      const raw = await readFile(resolved.absPath, "utf8");
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(`export default ${raw};\n`);
      return;
    }

    if (ext === ".css") {
      const rawCss = (await readFile(resolved.absPath, "utf8")).replace(
        /@import\s+["']tailwindcss["'];?\s*/g,
        "",
      );
      const cssJs = `const id = ${JSON.stringify(`${cacheKeyPrefix}:${resolved.canonicalRel}`)};
let el = document.querySelector('style[data-murasaki-css="' + id + '"]');
if (!el) {
  el = document.createElement("style");
  el.setAttribute("data-murasaki-css", id);
  document.head.appendChild(el);
}
el.textContent = ${JSON.stringify(rawCss)};
export default ${JSON.stringify(rawCss)};
`;
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(cssJs);
      return;
    }

    if (SOURCE_CODE_RE.test(resolved.absPath)) {
      const stat = statSync(resolved.absPath);
      const cacheKey = `${cacheKeyPrefix}:${resolved.canonicalRel}`;
      const cached = cache.get(cacheKey);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(cached.code);
        return;
      }

      const source = await readFile(resolved.absPath, "utf8");
      const loader: esbuild.Loader =
        ext === ".tsx" ? "tsx" : ext === ".ts" ? "ts" : ext === ".jsx" ? "jsx" : "js";
      const transformedSource = injectJsxSourceLocations(source, resolved.canonicalRel);

      try {
        const transformed = await esbuild.transform(transformedSource, {
          loader,
          jsx: "automatic",
          jsxDev: true,
          jsxImportSource: "react",
          format: "esm",
          target: "es2022",
          sourcemap: "inline",
          sourcefile: `/${resolved.canonicalRel}`,
        });
        cache.set(cacheKey, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          code: transformed.code,
        });
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(transformed.code);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          `throw new SyntaxError(${JSON.stringify(`${resolved.canonicalRel}: ${errMsg}`)});\n`,
        );
      }
      return;
    }

    const contentType = STATIC_CONTENT_TYPES[ext] ?? "application/octet-stream";
    const bytes = await readFile(resolved.absPath);
    res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-cache" });
    res.end(bytes);
  }

  private async handleRootRequest(
    runtime: MurasakiEsmRuntimeBundle,
    port: number,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const rawPathname = reqUrl.pathname;
    const pathname = decodeURIComponent(rawPathname);

    // 1. Global pre-bundled ESM runtime files + bridge (shared across all workspaces)
    if (pathname === "/__murasaki/runtime/bridge.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(runtime.bridgeJs);
      return;
    }

    if (pathname.startsWith("/__murasaki/runtime/")) {
      const relRuntime = pathname.slice("/__murasaki/runtime/".length);
      const code = runtime.files.get(relRuntime);
      if (code === undefined) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Runtime module not found: ${relRuntime}`);
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      res.end(code);
      return;
    }

    // 2. Sandbox-prefixed routes: `/s/<encodedSandboxKey>(/<subpath>)?`
    if (rawPathname.startsWith("/s/")) {
      const rest = rawPathname.slice("/s/".length);
      const slashIdx = rest.indexOf("/");
      const rawKey = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
      const key = decodeURIComponent(rawKey);
      const subpath = slashIdx === -1 ? "/" : decodeURIComponent(rest.slice(slashIdx));

      const sandbox = this.sandboxes.get(key);
      if (!sandbox || sandbox.closed) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Sandbox not active: ${key}`);
        return;
      }

      await this.handleSandboxRequest(sandbox, runtime, reqUrl, subpath, req, res);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`Not found: ${pathname}`);
  }

  private async handleSandboxRequest(
    sandbox: ActiveSandbox,
    runtime: MurasakiEsmRuntimeBundle,
    reqUrl: URL,
    subpath: string,
    _req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const basePrefix = sandbox.basePrefix;

    // 1b. Single DesignSystem snapshot payload for the built-in language board.
    if (subpath === "/__murasaki/ds-snapshot") {
      const dsId = reqUrl.searchParams.get("dsId")?.trim();
      if (!dsId) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Missing required query parameter: dsId");
        return;
      }
      try {
        const layer = await this.resolveSingleDsLayer(sandbox, dsId);
        const payload = buildDsSnapshotPayload(
          dsId,
          layer.sourceLabel,
          layer.sourceKind,
          layer.snapshot,
        );
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(JSON.stringify(payload));
      } catch (error) {
        res.writeHead(error instanceof InvalidDesignSystemIdError ? 400 : 500, {
          "Content-Type": "text/plain; charset=utf-8",
        });
        res.end(
          formatPreviewError(error, "Failed to load DesignSystem snapshot", {
            workspaceDir: sandbox.record.dir,
            dsId,
          }),
        );
      }
      return;
    }

    // 2. Stylesheet: `?dsId=<dsId>` for one DS board, or `?appId=<appId>` workspace Tailwind+tokens.
    if (subpath === "/__murasaki/styles.css") {
      const dsId = reqUrl.searchParams.get("dsId")?.trim() || undefined;
      const appId = reqUrl.searchParams.get("appId")?.trim() || undefined;
      try {
        const css = dsId
          ? await this.ensureDsStylesCss(sandbox, runtime, dsId)
          : await this.ensureWorkspaceStylesCss(sandbox, runtime, appId);
        res.writeHead(200, {
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(css);
      } catch (error) {
        res.writeHead(error instanceof InvalidDesignSystemIdError ? 400 : 500, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          formatPreviewError(error, "Failed to build /__murasaki/styles.css", {
            workspaceDir: sandbox.record.dir,
            ...(dsId ? { dsId } : {}),
            ...(appId ? { appId } : {}),
          }),
        );
      }
      return;
    }

    // 2b. Direct app-scoped DTCG tokens CSS (`/__murasaki/tokens.css?appId=<appId>`)
    if (subpath === "/__murasaki/tokens.css") {
      const appId = reqUrl.searchParams.get("appId")?.trim() || undefined;
      try {
        await this.ensureWorkspaceStylesCss(sandbox, runtime, appId);
        const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appId);
        let tokensCss = "";
        if (Object.keys(resolvedDs.snapshot.tokens).length > 0) {
          tokensCss = exportDtcgTokens(resolvedDs.snapshot.tokens as never, "css");
        }
        res.writeHead(200, {
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(tokensCss);
      } catch (error) {
        res.writeHead(error instanceof InvalidDesignSystemIdError ? 400 : 500, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          formatPreviewError(error, "Failed to build /__murasaki/tokens.css", {
            workspaceDir: sandbox.record.dir,
            ...(appId ? { appId } : {}),
          }),
        );
      }
      return;
    }

    // 3. Unified HTML render shell (`/__murasaki/render?file=...` or `?builtin=ds-language&dsId=...`)
    if (subpath === "/__murasaki/render") {
      const builtinParam = reqUrl.searchParams.get("builtin")?.trim();
      if (builtinParam) {
        if (builtinParam !== "ds-language") {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(`Unknown builtin renderer: ${builtinParam}`);
          return;
        }
        const dsId = reqUrl.searchParams.get("dsId")?.trim();
        if (!dsId) {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Missing required query parameter: dsId");
          return;
        }
        if (!DesignSystemIdSchema.safeParse(dsId).success) {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(new InvalidDesignSystemIdError(dsId).message);
          return;
        }
        const rawSection = reqUrl.searchParams.get("section")?.trim() || "overview";
        if (!DS_LANGUAGE_SECTIONS.includes(rawSection as DsLanguageSection)) {
          res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(`Unknown ds-language section: ${rawSection}`);
          return;
        }
        const section = rawSection as DsLanguageSection;
        const locale: DsLanguageLocale =
          reqUrl.searchParams.get("locale")?.trim() === "en" ? "en" : "zh-CN";
        try {
          const rendered = await this.renderBuiltinBoard(sandbox, runtime, {
            dsId,
            section,
            locale,
          });
          res.writeHead(rendered.status, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(rendered.body);
        } catch (error) {
          if (error instanceof InvalidDesignSystemIdError) {
            res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
            res.end(error.message);
            return;
          }
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(
            renderErrorHtml({
              title: "DesignSystem board diagnostic",
              message: formatPreviewError(error, "Failed to render builtin ds-language board", {
                workspaceDir: sandbox.record.dir,
                dsId,
              }),
            }),
          );
        }
        return;
      }

      const fileParam = reqUrl.searchParams.get("file")?.trim();
      if (!fileParam) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Missing required query parameter: file");
        return;
      }
      const exportName = reqUrl.searchParams.get("export")?.trim() || undefined;
      const sourceParam = reqUrl.searchParams.get("source")?.trim() || undefined;
      const appIdParam = reqUrl.searchParams.get("appId")?.trim() || undefined;
      const rawMode = reqUrl.searchParams.get("mode")?.trim();
      const mode: RenderMode =
        rawMode === "component" || rawMode === "present" || rawMode === "standalone"
          ? rawMode
          : "canvas";
      const label = reqUrl.searchParams.get("label")?.trim() || undefined;
      const title = reqUrl.searchParams.get("title")?.trim() || fileParam;

      let initialProps: Record<string, unknown> | undefined;
      const rawProps = reqUrl.searchParams.get("props");
      if (rawProps) {
        try {
          const parsed = JSON.parse(rawProps);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            initialProps = parsed as Record<string, unknown>;
          }
        } catch {
          // Ignore malformed props JSON query parameter
        }
      }

      try {
        const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appIdParam);
        await this.ensureWorkspaceStylesCss(sandbox, runtime, appIdParam);

        let moduleUrl: string | undefined;
        const cleanFile = fileParam.replace(/^\/+/, "");
        if (sourceParam?.startsWith("local:")) {
          const localDsId = sourceParam.slice("local:".length);
          moduleUrl = cleanFile.startsWith("design-systems/")
            ? `${basePrefix}/__murasaki/module/${encodeURI(cleanFile)}`
            : `${basePrefix}/__murasaki/module/design-systems/${encodeURIComponent(localDsId)}/${encodeURI(cleanFile)}`;
        } else if (sourceParam) {
          moduleUrl = `${basePrefix}/__murasaki/ds/${encodeURIComponent(sourceParam)}/${encodeURI(cleanFile)}`;
        }

        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          renderStageHtml({
            runtime,
            basePrefix,
            resolvedDs,
            file: fileParam,
            moduleUrl,
            exportName,
            appId: appIdParam,
            mode,
            props: initialProps,
            label,
            title,
          }),
        );
      } catch (error) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          renderErrorHtml({
            title: "Preview configuration error",
            message: formatPreviewError(error, "Failed to render preview frame", {
              workspaceDir: sandbox.record.dir,
              ...(appIdParam ? { appId: appIdParam } : {}),
            }),
          }),
        );
      }
      return;
    }

    // 4. Namespaced DesignSystem modules (`/__murasaki/ds/<dsId>/<relPath>`)
    if (subpath.startsWith("/__murasaki/ds/")) {
      const rest = subpath.slice("/__murasaki/ds/".length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Invalid design system module path");
        return;
      }
      const dsId = decodeURIComponent(rest.slice(0, slashIdx));
      const relPath = rest.slice(slashIdx + 1);

      let resolvedDs: ResolvedWorkspaceDesignSystem;
      try {
        resolvedDs = await this.getResolvedDsForSandbox(sandbox);
      } catch (error) {
        res.writeHead(500, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          formatPreviewError(error, "Failed to resolve DesignSystem modules", {
            workspaceDir: sandbox.record.dir,
            dsId,
          }),
        );
        return;
      }
      const localDs = resolvedDs.localDesignSystems.find((local) => local.id === dsId);
      let targetRootDir: string;
      let targetCache = this.storeTransformCache;
      let targetCacheKeyPrefix = dsId;

      if (localDs) {
        targetRootDir = localDs.rootDir;
        targetCache = sandbox.transformCache;
        targetCacheKeyPrefix = `${sandbox.record.key}::local:${localDs.id}`;
      } else {
        const upstream = resolvedDs.upstreams.find((item) => item.id === dsId);
        if (!upstream) {
          res.writeHead(200, {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(
            `throw new Error(${JSON.stringify(`Design system "${dsId}" is not bound to this workspace.`)});\n`,
          );
          return;
        }
        targetRootDir = upstream.rootDir;
        targetCache = this.storeTransformCache;
        targetCacheKeyPrefix = `${upstream.id}@${upstream.version}`;
      }

      if (relPath.startsWith("code/react/")) {
        const sub = relPath.slice("code/react/".length);
        const hit = resolveCodeReactFile(path.join(targetRootDir, "code", "react"), sub);
        if (!hit) {
          res.writeHead(200, {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(
            `throw new Error(${JSON.stringify(`Design system module not found: "@ds/${dsId}/${sub}"`)});\n`,
          );
          return;
        }
        if (`code/react/${hit.relFromCodeReact}` !== relPath) {
          res.writeHead(302, {
            Location: `${basePrefix}/__murasaki/ds/${encodeURIComponent(dsId)}/code/react/${encodeURI(hit.relFromCodeReact)}`,
            "Cache-Control": "no-cache",
          });
          res.end();
          return;
        }
      }

      await this.serveTransformedFile({
        rootDir: targetRootDir,
        relPath,
        redirectBasePrefix: `${basePrefix}/__murasaki/ds/${encodeURIComponent(dsId)}`,
        cache: targetCache,
        cacheKeyPrefix: targetCacheKeyPrefix,
        res,
      });
      return;
    }

    // 6. On-demand single-file ESM module transform (`/__murasaki/module/<relPath>`)
    if (subpath.startsWith("/__murasaki/module/")) {
      const relPath = subpath.slice("/__murasaki/module/".length);
      await this.serveTransformedFile({
        rootDir: sandbox.record.dir,
        relPath,
        redirectBasePrefix: `${basePrefix}/__murasaki/module`,
        cache: sandbox.transformCache,
        cacheKeyPrefix: sandbox.record.key,
        res,
      });
      return;
    }

    // 7. Root default route `/`
    if (subpath === "/" || subpath === "/index.html") {
      try {
        const defaultEntry = await resolveDefaultWorkspaceEntry(
          sandbox.record.dir,
          this.homeStore.homeDir,
        );
        if (defaultEntry.kind === "empty") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(renderEmptyStageHtml());
          return;
        }
        if (defaultEntry.kind === "ds-language") {
          const rendered = await this.renderBuiltinBoard(sandbox, runtime, {
            dsId: defaultEntry.dsId,
            section: defaultEntry.section,
            locale: defaultEntry.locale,
          });
          res.writeHead(rendered.status, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache",
          });
          res.end(rendered.body);
          return;
        }
        const resolvedDs = await this.getResolvedDsForSandbox(sandbox, defaultEntry.appId);
        await this.ensureWorkspaceStylesCss(sandbox, runtime, defaultEntry.appId);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          renderStageHtml({
            runtime,
            basePrefix,
            resolvedDs,
            file: defaultEntry.file,
            exportName: defaultEntry.exportName,
            appId: defaultEntry.appId,
            mode: "canvas",
            props: defaultEntry.props,
          }),
        );
      } catch (error) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        res.end(
          renderErrorHtml({
            title: "Preview configuration error",
            message: formatPreviewError(error, "Failed to resolve default workspace preview", {
              workspaceDir: sandbox.record.dir,
            }),
          }),
        );
      }
      return;
    }

    // 8. Static asset fallback inside workspace root
    const staticCandidate = path.resolve(sandbox.record.dir, subpath.replace(/^\/+/, ""));
    if (
      isPathInsideRoot(sandbox.record.dir, staticCandidate) &&
      existsSync(staticCandidate) &&
      statSync(staticCandidate).isFile()
    ) {
      const ext = path.extname(staticCandidate).toLowerCase();
      res.writeHead(200, {
        "Content-Type": STATIC_CONTENT_TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(await readFile(staticCandidate));
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`Not found: ${subpath}`);
  }

  private closeSandbox(sandbox: ActiveSandbox): void {
    sandbox.closed = true;
  }

  async cleanupOrphans(): Promise<{ cleanedPids: number[] }> {
    return this.runSerialized(async () => {
      const registry = await this.readRegistry();
      const cleanedPids: number[] = [];

      for (const [key, sandbox] of this.sandboxes.entries()) {
        this.closeSandbox(sandbox);
        this.sandboxes.delete(key);
      }
      await this.closeSharedServer();

      for (const record of Object.values(registry.servers)) {
        if (record.pid !== process.pid && isProcessAlive(record.pid)) {
          try {
            process.kill(record.pid, "SIGTERM");
            cleanedPids.push(record.pid);
          } catch {
            // Ignore ESRCH/EPERM
          }
        }
      }

      await this.writeRegistry({ schemaVersion: "1", servers: {} });
      return { cleanedPids };
    });
  }

  async start(input: StartPreviewServerInput): Promise<ManagedServerRecord> {
    const entry = await this.workspaceService.requireWorkspaceEntry(input.workspaceId);
    const key = makeWorkspaceServerKey(input.workspaceId);
    return this.startDirectory({
      key,
      kind: "workspace",
      workspaceId: input.workspaceId,
      dir: entry.sandboxPath,
    });
  }

  async startDirectory(input: {
    key: string;
    kind?: "workspace" | "directory";
    workspaceId: string;
    designSystemId?: string;
    dir: string;
  }): Promise<ManagedServerRecord> {
    return this.runSerialized(async () => {
      const existing = this.sandboxes.get(input.key);
      if (existing && !existing.closed && existing.record.dir === input.dir) {
        return existing.record;
      }
      if (existing) {
        this.closeSandbox(existing);
        this.sandboxes.delete(input.key);
      }

      if (!existsSync(input.dir)) {
        throw new RuntimeServerError(`Preview workspace directory does not exist: "${input.dir}".`);
      }

      const { port } = await this.ensureSharedServer();
      const basePrefix = `/s/${encodeURIComponent(input.key)}`;
      const url = `http://127.0.0.1:${port}${basePrefix}`;

      const record: ManagedServerRecord = {
        key: input.key,
        kind: input.kind ?? "directory",
        workspaceId: input.workspaceId,
        ...(input.designSystemId ? { designSystemId: input.designSystemId } : {}),
        dir: input.dir,
        port,
        pid: process.pid,
        url,
        startedAt: new Date().toISOString(),
      };

      const sandbox: ActiveSandbox = {
        record,
        basePrefix,
        transformCache: new Map(),
        cachedStylesCssByApp: new Map(),
        cachedResolvedDsByApp: new Map(),
        cacheGeneration: 0,
        closed: false,
      };

      this.sandboxes.set(input.key, sandbox);

      const registry = await this.readRegistry();
      registry.servers[input.key] = record;
      await this.writeRegistry(registry);

      return record;
    });
  }

  async stop(input: { workspaceId: string }): Promise<{ stopped: boolean }> {
    return this.stopByKey(makeWorkspaceServerKey(input.workspaceId));
  }

  async stopByKey(key: string): Promise<{ stopped: boolean }> {
    return this.runSerialized(async () => {
      const sandbox = this.sandboxes.get(key);
      let stopped = false;

      if (sandbox) {
        this.closeSandbox(sandbox);
        this.sandboxes.delete(key);
        stopped = true;
      }

      const registry = await this.readRegistry();
      if (registry.servers[key]) {
        delete registry.servers[key];
        await this.writeRegistry(registry);
        stopped = true;
      }

      if (this.sandboxes.size === 0) {
        await this.closeSharedServer();
      }

      return { stopped };
    });
  }

  async stopAllForWorkspace(workspaceId: string): Promise<{ stoppedCount: number }> {
    return this.runSerialized(async () => {
      let stoppedCount = 0;
      for (const [key, sandbox] of this.sandboxes.entries()) {
        if (sandbox.record.workspaceId === workspaceId) {
          this.closeSandbox(sandbox);
          this.sandboxes.delete(key);
          stoppedCount += 1;
        }
      }

      const registry = await this.readRegistry();
      let registryChanged = false;
      for (const [key, record] of Object.entries(registry.servers)) {
        if (record.workspaceId === workspaceId) {
          delete registry.servers[key];
          registryChanged = true;
          stoppedCount += 1;
        }
      }
      if (registryChanged) {
        await this.writeRegistry(registry);
      }

      if (this.sandboxes.size === 0) {
        await this.closeSharedServer();
      }

      return { stoppedCount };
    });
  }

  async stopAll(): Promise<{ stoppedCount: number }> {
    return this.runSerialized(async () => {
      let stoppedCount = 0;
      for (const [key, sandbox] of this.sandboxes.entries()) {
        this.closeSandbox(sandbox);
        this.sandboxes.delete(key);
        stoppedCount += 1;
      }
      await this.closeSharedServer();
      await this.writeRegistry({ schemaVersion: "1", servers: {} });
      return { stoppedCount };
    });
  }

  async status(): Promise<PreviewServerStatusItem[]> {
    const registry = await this.readRegistry();
    const items: PreviewServerStatusItem[] = [];
    const seen = new Set<string>();

    for (const [key, sandbox] of this.sandboxes.entries()) {
      seen.add(key);
      items.push({
        ...sandbox.record,
        alive: !sandbox.closed,
      });
    }

    for (const record of Object.values(registry.servers)) {
      if (seen.has(record.key)) continue;
      items.push({
        ...record,
        alive: record.pid !== process.pid && isProcessAlive(record.pid),
      });
    }

    return items.sort((a, b) => a.key.localeCompare(b.key));
  }
}
