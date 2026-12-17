import { existsSync, type FSWatcher, statSync, watch } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { compile as compileTailwind } from "@tailwindcss/node";
import * as esbuild from "esbuild";
import getPort from "get-port";
import { z } from "zod";
import {
  type ResolvedWorkspaceDesignSystem,
  resolveCodeReactFile,
  resolveWorkspaceDesignSystem,
} from "../design-system/resolver.js";
import { DesignSystemService } from "../design-system/service.js";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import { RuntimeServerError } from "../errors.js";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import { CanvasDocumentSchema } from "../schemas/canvas.js";
import type { RenderMode } from "../schemas/render-target.js";
import {
  ensureMurasakiEsmRuntime,
  getMurasakiCorePackageDir,
  type MurasakiEsmRuntimeBundle,
} from "./runtime-bundle.js";

const ManagedServerSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(["project", "design-system", "directory"]).default("project"),
  projectId: z.string().min(1),
  draftId: z.string().min(1).nullable(),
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
  designSystemService?: DesignSystemService;
  projectService?: ProjectService;
}

export interface StartPreviewServerInput {
  projectId: string;
  draftId?: string;
}

export interface StartDesignSystemServerInput {
  designSystemId: string;
  draftId?: string;
}

export interface PreviewServerStatusItem extends ManagedServerRecord {
  alive: boolean;
}

interface TransformCacheEntry {
  mtimeMs: number;
  size: number;
  code: string;
}

interface ActiveSandbox {
  record: ManagedServerRecord;
  basePrefix: string;
  watcher: FSWatcher | null;
  sseClients: Set<ServerResponse>;
  transformCache: Map<string, TransformCacheEntry>;
  cachedStylesCssByApp: Map<string, string>;
  cachedResolvedDsByApp: Map<string, ResolvedWorkspaceDesignSystem>;
  changeVersion: number;
  lastChangeKind: "code" | "css";
  debounceTimer: ReturnType<typeof setTimeout> | null;
  pendingCssOnly: boolean;
  pendingFiles: Set<string>;
  closed: boolean;
}

const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", ".vite", ".murasaki"]);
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

function makeProjectServerKey(projectId: string, draftId?: string): string {
  return draftId ? `${projectId}::${draftId}` : projectId;
}

function makeDesignSystemServerKey(designSystemId: string, draftId?: string): string {
  return draftId ? `ds::${designSystemId}::${draftId}` : `ds::${designSystemId}`;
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
): Promise<string[]> {
  if (!existsSync(currentDir)) return [];
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(rootDir, full, pattern)));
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
    });
  }
  return sharedTailwindCompilerPromise;
}

async function buildWorkspaceStylesCss(
  rootDir: string,
  runtime: MurasakiEsmRuntimeBundle,
  resolvedDs: ResolvedWorkspaceDesignSystem | null,
): Promise<string> {
  const scanPairs: Array<{ base: string; dir: string }> = [
    { base: rootDir, dir: path.join(rootDir, "apps") },
    { base: rootDir, dir: path.join(rootDir, "packages") },
    { base: rootDir, dir: path.join(rootDir, "code") },
    { base: rootDir, dir: path.join(rootDir, "design-systems") },
  ];

  // Also scan upstream DesignSystem store React components so Tailwind classes used inside
  // referenced DS packages are always generated into the workspace stylesheet.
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
      collectFiles(pair.base, pair.dir, SOURCE_CODE_RE),
      collectFiles(pair.base, pair.dir, CSS_FILE_RE),
    ]);
    for (const rel of foundCode) codeAbsFiles.push(path.join(pair.base, rel));
    if (pair.base === rootDir) {
      for (const rel of foundCss) workspaceCssAbsFiles.push(path.join(pair.base, rel));
    } else {
      for (const rel of foundCss) upstreamCssAbsFiles.push(path.join(pair.base, rel));
    }
  }

  const readCssList = (absPaths: string[]) =>
    Promise.all(
      absPaths.map(async (abs) => {
        const raw = await readFile(abs, "utf8").catch(() => "");
        return raw.replace(/@import\s+["']tailwindcss["'];?\s*/g, "").trim();
      }),
    );

  const [sourceTexts, upstreamCssParts, workspaceCssParts] = await Promise.all([
    Promise.all(codeAbsFiles.map((abs) => readFile(abs, "utf8").catch(() => ""))),
    readCssList(upstreamCssAbsFiles),
    readCssList(workspaceCssAbsFiles),
  ]);

  // Synthesize merged CSS variables from either the resolved multi-DS tokens (for projects,
  // filtered strictly by appId) or standalone DesignSystem tokens/tokens.dtcg.json
  let mergedTokensCss = "";
  if (resolvedDs) {
    if (Object.keys(resolvedDs.snapshot.tokens).length > 0) {
      try {
        mergedTokensCss = exportDtcgTokens(resolvedDs.snapshot.tokens as never, "css");
      } catch {
        mergedTokensCss = "";
      }
    }
  } else {
    const dsTokensPath = path.join(rootDir, "tokens", "tokens.dtcg.json");
    if (existsSync(dsTokensPath)) {
      try {
        const parsedTokens = await readJsonFile<Record<string, unknown>>(dsTokensPath);
        mergedTokensCss = exportDtcgTokens(parsedTokens as never, "css");
      } catch {
        mergedTokensCss = "";
      }
    }
  }

  let compiledTw = "";
  try {
    const compiler = await getSharedTailwindCompiler();
    compiledTw = compiler.build(extractTailwindCandidates(sourceTexts));
  } catch {
    compiledTw = "";
  }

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

function renderStageHtml(input: {
  runtime: MurasakiEsmRuntimeBundle;
  basePrefix: string;
  resolvedDs: ResolvedWorkspaceDesignSystem | null;
  file: string;
  moduleUrl?: string;
  exportName?: string;
  appId?: string;
  mode: RenderMode;
  props?: Record<string, unknown>;
  label?: string;
  title?: string;
  serverVersion: number;
}): string {
  const importMap = buildSandboxImportMap(input.runtime, input.basePrefix, input.resolvedDs);
  const mountConfig = {
    file: input.file,
    ...(input.moduleUrl ? { moduleUrl: input.moduleUrl } : {}),
    ...(input.exportName ? { exportName: input.exportName } : {}),
    mode: input.mode,
    ...(input.props ? { props: input.props } : {}),
    ...(input.label ? { label: input.label } : {}),
    basePrefix: input.basePrefix,
    serverVersion: input.serverVersion,
  };
  const stylesQuery = input.appId ? `?appId=${encodeURIComponent(input.appId)}` : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" href="data:," />
    <title>${escapeHtmlAttr(input.title ?? input.file)}</title>
    <link rel="stylesheet" href="${escapeHtmlAttr(input.basePrefix)}/__murasaki/styles.css${escapeHtmlAttr(stylesQuery)}" />
    <script type="importmap">${JSON.stringify(importMap)}</script>
  </head>
  <body>
    <div id="root"></div>
    <script src="/__murasaki/runtime/bridge.js"></script>
    <script type="module">
      import { mount } from "@murasaki/runtime";
      mount(${JSON.stringify(mountConfig)});
    </script>
  </body>
</html>
`;
}

async function resolveDefaultWorkspaceEntry(rootDir: string): Promise<{
  file: string;
  exportName?: string;
  props?: Record<string, unknown>;
  appId?: string;
} | null> {
  const canvasPath = path.join(rootDir, "canvas.json");
  if (existsSync(canvasPath)) {
    try {
      const parsed = CanvasDocumentSchema.parse(await readJsonFile(canvasPath));
      const activePageId = parsed.activePage ?? parsed.pages[0]?.id;
      const activePage = parsed.pages.find((p) => p.id === activePageId);
      const firstFrame =
        Object.values(parsed.frames).find((f) => f.page === activePageId) ??
        Object.values(parsed.frames)[0];
      if (firstFrame) {
        return {
          file: firstFrame.file,
          exportName: firstFrame.export,
          props: firstFrame.props,
          appId: firstFrame.appId ?? activePage?.appId,
        };
      }
    } catch {
      // Fall through to conventional entry files
    }
  }

  for (const candidate of [
    "apps/main/src/App.tsx",
    "apps/main/src/App.jsx",
    "apps/main/src/pages/HomePage.tsx",
  ]) {
    if (existsSync(path.join(rootDir, candidate))) {
      return { file: candidate, appId: "main" };
    }
  }
  return null;
}

/**
 * Single Global Native ESM Preview Server Manager (ADR-0005).
 *
 * Hosts ONE shared HTTP server per process on an internal loopback port and multiplexes
 * every Project, Draft worktree, DesignSystem, and Review baseline under `/s/<sandboxKey>/*`,
 * sharing `/__murasaki/runtime/*` across all tabs and resolving `@ds/*` / `@ds/<id>/*` directly
 * from local `design-system/` layers and `~/.murasaki/store/ds/<id>@<version>/` read-only snapshots.
 */
export class PreviewRuntimeManager {
  readonly homeStore: HomeStore;
  readonly designSystemService: DesignSystemService;
  readonly projectService: ProjectService;
  private opQueue: Promise<unknown> = Promise.resolve();
  private sharedServer: Server | null = null;
  private sharedPort: number | null = null;
  private sharedRuntime: MurasakiEsmRuntimeBundle | null = null;
  private readonly sandboxes = new Map<string, ActiveSandbox>();
  private readonly storeTransformCache = new Map<string, TransformCacheEntry>();

  constructor(options: PreviewRuntimeManagerOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.projectService =
      options.projectService ??
      new ProjectService({
        homeDir: options.homeDir,
        designSystemService: this.designSystemService,
      });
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

  private broadcastFileChange(sandbox: ActiveSandbox, kind: "code" | "css", files: string[]): void {
    sandbox.changeVersion += 1;
    sandbox.lastChangeKind = kind;
    const primaryFile = files[files.length - 1];
    const payload = `event: change\ndata: ${JSON.stringify({
      kind,
      file: primaryFile,
      files,
      version: sandbox.changeVersion,
      ts: Date.now(),
    })}\n\n`;
    for (const res of sandbox.sseClients) {
      try {
        res.write(payload);
      } catch {
        sandbox.sseClients.delete(res);
      }
    }
  }

  private async getResolvedDsForSandbox(
    sandbox: ActiveSandbox,
    appId?: string,
  ): Promise<ResolvedWorkspaceDesignSystem | null> {
    if (sandbox.record.kind === "design-system") {
      return null;
    }
    const cacheKey = appId ?? "__all__";
    const cached = sandbox.cachedResolvedDsByApp.get(cacheKey);
    if (cached) {
      return cached;
    }
    try {
      const resolved = await resolveWorkspaceDesignSystem({
        workspaceDir: sandbox.record.dir,
        homeDir: this.homeStore.homeDir,
        designSystemService: this.designSystemService,
        ...(appId ? { appId } : {}),
      });
      sandbox.cachedResolvedDsByApp.set(cacheKey, resolved);
      return resolved;
    } catch {
      return null;
    }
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

      try {
        const transformed = await esbuild.transform(source, {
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
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const basePrefix = sandbox.basePrefix;

    // 1. SSE file change stream
    if (subpath === "/__murasaki/events") {
      const since = Number(reqUrl.searchParams.get("since") ?? "0");
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      if (Number.isFinite(since) && sandbox.changeVersion > since) {
        res.write(
          `event: change\ndata: ${JSON.stringify({ kind: sandbox.lastChangeKind, version: sandbox.changeVersion, ts: Date.now() })}\n\n`,
        );
      }
      sandbox.sseClients.add(res);
      req.on("close", () => {
        sandbox.sseClients.delete(res);
      });
      return;
    }

    // 2. Shared workspace stylesheet (Tailwind v4 + @ui-sdk/core/web.css + app-scoped merged DTCG tokens)
    if (subpath === "/__murasaki/styles.css") {
      const appId = reqUrl.searchParams.get("appId")?.trim() || undefined;
      const cssKey = appId ?? "__all__";
      let css = sandbox.cachedStylesCssByApp.get(cssKey);
      if (css === undefined) {
        const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appId);
        css = await buildWorkspaceStylesCss(sandbox.record.dir, runtime, resolvedDs);
        sandbox.cachedStylesCssByApp.set(cssKey, css);
      }
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(css);
      return;
    }

    // 2b. Direct app-scoped DTCG tokens CSS (`/__murasaki/tokens.css?appId=<appId>`)
    if (subpath === "/__murasaki/tokens.css") {
      const appId = reqUrl.searchParams.get("appId")?.trim() || undefined;
      const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appId);
      let tokensCss = "";
      if (resolvedDs && Object.keys(resolvedDs.snapshot.tokens).length > 0) {
        try {
          tokensCss = exportDtcgTokens(resolvedDs.snapshot.tokens as never, "css");
        } catch {
          tokensCss = "";
        }
      }
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(tokensCss);
      return;
    }

    // 3. Unified HTML render shell (`/__murasaki/render?file=...&export=...&mode=...&props=...&source=...&appId=...`)
    if (subpath === "/__murasaki/render") {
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
          // Ignore malformed query JSON
        }
      }

      const resolvedDs = await this.getResolvedDsForSandbox(sandbox, appIdParam);

      // Compute explicit moduleUrl when rendering a component from a specific DS layer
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
          serverVersion: sandbox.changeVersion,
        }),
      );
      return;
    }

    // 4. Namespaced DesignSystem modules (`/__murasaki/ds/<dsId>/<relPath>`, local `design-systems/<dsId>` and bound upstreams)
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

      const resolvedDs = await this.getResolvedDsForSandbox(sandbox);
      const localDs = resolvedDs?.localDesignSystems.find((l) => l.id === dsId);
      let targetRootDir: string;
      let targetCache = this.storeTransformCache;
      let targetCacheKeyPrefix = dsId;

      if (localDs) {
        targetRootDir = localDs.rootDir;
        targetCache = sandbox.transformCache;
        targetCacheKeyPrefix = `${sandbox.record.key}::local:${localDs.id}`;
      } else {
        const upstream = resolvedDs?.upstreams.find((u) => u.id === dsId);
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

      // Support `@ds/<source>/button` (case-insensitive / kebab -> PascalCase inside code/react/)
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
      const defaultEntry = await resolveDefaultWorkspaceEntry(sandbox.record.dir);
      if (!defaultEntry) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("No renderable default entry found in workspace.");
        return;
      }
      const resolvedDs = await this.getResolvedDsForSandbox(sandbox, defaultEntry.appId);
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
          serverVersion: sandbox.changeVersion,
        }),
      );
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
    if (sandbox.debounceTimer) {
      clearTimeout(sandbox.debounceTimer);
      sandbox.debounceTimer = null;
    }
    if (sandbox.watcher) {
      try {
        sandbox.watcher.close();
      } catch {
        // Ignore
      }
      sandbox.watcher = null;
    }
    for (const res of sandbox.sseClients) {
      try {
        res.end();
      } catch {
        // Ignore
      }
    }
    sandbox.sseClients.clear();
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
    const entry = await this.projectService.requireProjectEntry(input.projectId);
    const key = makeProjectServerKey(input.projectId);
    return this.startDirectory({
      key,
      kind: "project",
      projectId: input.projectId,
      draftId: null,
      dir: entry.sandboxPath,
    });
  }

  async startDesignSystem(input: StartDesignSystemServerInput): Promise<ManagedServerRecord> {
    const entry = await this.designSystemService.requireDesignSystemEntry(input.designSystemId);
    const key = makeDesignSystemServerKey(input.designSystemId);
    return this.startDirectory({
      key,
      kind: "design-system",
      projectId: key,
      draftId: null,
      designSystemId: input.designSystemId,
      dir: entry.sandboxPath,
    });
  }

  async startDirectory(input: {
    key: string;
    kind?: "project" | "design-system" | "directory";
    projectId: string;
    draftId: string | null;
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
        projectId: input.projectId,
        draftId: input.draftId,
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
        watcher: null,
        sseClients: new Set(),
        transformCache: new Map(),
        cachedStylesCssByApp: new Map(),
        cachedResolvedDsByApp: new Map(),
        changeVersion: 0,
        lastChangeKind: "code",
        debounceTimer: null,
        pendingCssOnly: true,
        pendingFiles: new Set<string>(),
        closed: false,
      };

      const scheduleReload = (cacheKeyToClear: string, rel: string, invalidateDs: boolean) => {
        sandbox.transformCache.delete(cacheKeyToClear);
        if (rel.startsWith("design-systems/")) {
          const rest = rel.slice("design-systems/".length);
          const slash = rest.indexOf("/");
          if (slash > 0) {
            const dsId = rest.slice(0, slash);
            const innerRel = rest.slice(slash + 1);
            sandbox.transformCache.delete(`${record.key}::local:${dsId}:${innerRel}`);
          }
        }
        sandbox.cachedStylesCssByApp.clear();
        if (invalidateDs) {
          sandbox.cachedResolvedDsByApp.clear();
        }
        sandbox.pendingFiles.add(rel);
        const isCssOrToken = rel.endsWith(".css") || rel.endsWith("tokens.dtcg.json");
        if (!isCssOrToken) {
          sandbox.pendingCssOnly = false;
        }
        if (sandbox.debounceTimer) {
          clearTimeout(sandbox.debounceTimer);
        }
        sandbox.debounceTimer = setTimeout(() => {
          sandbox.debounceTimer = null;
          const kind = sandbox.pendingCssOnly ? "css" : "code";
          const files = Array.from(sandbox.pendingFiles);
          sandbox.pendingFiles.clear();
          sandbox.pendingCssOnly = true;
          if (!sandbox.closed) {
            this.broadcastFileChange(sandbox, kind, files);
          }
        }, 350);
      };

      try {
        sandbox.watcher = watch(input.dir, { recursive: true }, (_eventType, filename) => {
          if (!filename) return;
          const rel = filename.replace(/\\/g, "/");
          const firstSeg = rel.split("/")[0];
          if (firstSeg && IGNORED_DIRS.has(firstSeg)) return;
          scheduleReload(
            `${record.key}:${rel}`,
            rel,
            rel === "workspace.json" || rel.startsWith("design-systems/"),
          );
        });
        sandbox.watcher.on("error", () => {
          sandbox.watcher?.close();
          sandbox.watcher = null;
        });
      } catch {
        sandbox.watcher = null;
      }

      this.sandboxes.set(input.key, sandbox);

      const registry = await this.readRegistry();
      registry.servers[input.key] = record;
      await this.writeRegistry(registry);

      return record;
    });
  }

  async stop(input: { projectId: string; draftId?: string }): Promise<{ stopped: boolean }> {
    return this.stopByKey(makeProjectServerKey(input.projectId, input.draftId));
  }

  async stopDesignSystem(designSystemId: string, draftId?: string): Promise<{ stopped: boolean }> {
    return this.stopByKey(makeDesignSystemServerKey(designSystemId, draftId));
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

  async stopAllForProject(projectId: string): Promise<{ stoppedCount: number }> {
    return this.runSerialized(async () => {
      let stoppedCount = 0;
      for (const [key, sandbox] of this.sandboxes.entries()) {
        if (sandbox.record.kind !== "design-system" && sandbox.record.projectId === projectId) {
          this.closeSandbox(sandbox);
          this.sandboxes.delete(key);
          stoppedCount += 1;
        }
      }

      const registry = await this.readRegistry();
      let registryChanged = false;
      for (const [key, record] of Object.entries(registry.servers)) {
        if (record.kind !== "design-system" && record.projectId === projectId) {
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
