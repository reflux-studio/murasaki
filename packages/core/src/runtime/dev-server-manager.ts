import { existsSync, type FSWatcher, watch } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import getPort from "get-port";
import { z } from "zod";
import { DraftService } from "../draft/service.js";
import { RuntimeServerError } from "../errors.js";
import { readJsonFile, writeJsonAtomic } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import { createPreviewBridgeScript } from "../workbench/source-resolver.js";
import {
  type CompileDiagnostic,
  sceneIdToFileSlug,
  type WorkspaceBuildManifest,
  WorkspaceCompiler,
} from "./workspace-compiler.js";

const ManagedServerSchema = z.object({
  key: z.string().min(1),
  projectId: z.string().min(1),
  draftId: z.string().min(1).nullable(),
  dir: z.string().min(1),
  port: z.number().int().positive(),
  pid: z.number().int().positive(),
  url: z.string().min(1),
  logPath: z.string().min(1),
  startedAt: z.string().min(1),
});

export type ManagedServerRecord = z.infer<typeof ManagedServerSchema>;

const ServersRegistrySchema = z.object({
  schemaVersion: z.literal("1"),
  servers: z.record(z.string(), ManagedServerSchema),
});

type ServersRegistry = z.infer<typeof ServersRegistrySchema>;

export interface DevServerManagerOptions {
  homeDir?: string;
  projectService?: ProjectService;
  draftService?: DraftService;
}

export interface StartDevServerInput {
  projectId: string;
  draftId?: string;
  /** @deprecated Legacy Vite option ignored under ADR-0005 in-process compiler */
  viteBinPath?: string;
  startupTimeoutMs?: number;
}

export interface DevServerStatusItem extends ManagedServerRecord {
  alive: boolean;
  buildStatus?: WorkspaceBuildManifest | null;
}

export interface BuildRuntimeEvent {
  key: string;
  projectId: string;
  draftId: string | null;
  status: "compiling" | "ready" | "error";
  buildId: number;
  durationMs: number;
  errors: CompileDiagnostic[];
  manifest?: WorkspaceBuildManifest;
}

interface ActiveInProcessServer {
  record: ManagedServerRecord;
  compiler: WorkspaceCompiler;
  httpServer: Server;
  watcher: FSWatcher | null;
  sseClients: Set<ServerResponse>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  compileQueue: Promise<WorkspaceBuildManifest | null>;
  closed: boolean;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function makeServerKey(projectId: string, draftId?: string): string {
  return draftId ? `${projectId}::${draftId}` : projectId;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function renderMissingHtml(title: string, detail: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
    <script src="/runtime.js"></script>
    <style>
      body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #faf9f7; color: #1a1917; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
      .card { max-width: 520px; background: #fff; border: 1px solid #e5e2dc; border-radius: 12px; padding: 20px; font-size: 13px; line-height: 1.5; }
      .title { font-weight: 600; margin-bottom: 6px; }
      code { font-family: ui-monospace, monospace; background: #f3f1ed; padding: 1px 5px; border-radius: 4px; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="title">${title}</div>
      <div>${detail}</div>
    </div>
  </body>
</html>`;
}

/**
 * In-process Palladio Preview Runtime Manager (ADR-0005).
 * Compiles zero-node_modules TSX + @ui-sdk workspaces into pure static HTML/JS/CSS artifacts
 * under `<workspace>/.palladio/dist/` and serves them via a lightweight local HTTP + SSE server
 * with exact structured compile diagnostics and zero external Vite child processes.
 */
export class DevServerManager {
  readonly homeStore: HomeStore;
  readonly projectService: ProjectService;
  readonly draftService: DraftService;
  private opQueue: Promise<unknown> = Promise.resolve();
  private readonly activeServers = new Map<string, ActiveInProcessServer>();
  private readonly buildListeners = new Set<(event: BuildRuntimeEvent) => void>();

  constructor(options: DevServerManagerOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
  }

  onBuildEvent(listener: (event: BuildRuntimeEvent) => void): () => void {
    this.buildListeners.add(listener);
    return () => {
      this.buildListeners.delete(listener);
    };
  }

  private emitBuildEvent(event: BuildRuntimeEvent): void {
    for (const listener of this.buildListeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener exceptions
      }
    }
  }

  private broadcastSse(active: ActiveInProcessServer, event: BuildRuntimeEvent): void {
    const payload = `event: build\ndata: ${JSON.stringify({
      status: event.status,
      buildId: event.buildId,
      durationMs: event.durationMs,
      errors: event.errors,
    })}\n\n`;
    for (const res of active.sseClients) {
      try {
        res.write(payload);
      } catch {
        active.sseClients.delete(res);
      }
    }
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
      const raw = await readJsonFile(filePath);
      return ServersRegistrySchema.parse(raw);
    } catch {
      return { schemaVersion: "1", servers: {} };
    }
  }

  private async writeRegistry(registry: ServersRegistry): Promise<void> {
    await writeJsonAtomic(this.homeStore.getRuntimeServersPath(), registry);
  }

  private async appendLog(logPath: string, line: string): Promise<void> {
    try {
      await mkdir(path.dirname(logPath), { recursive: true });
      await appendFile(logPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
    } catch {
      // Non-fatal log write failure
    }
  }

  /**
   * Sweep persisted runtime records from prior runs (stopping any in-process servers owned here
   * and clearing stale registry entries without terminating the current process).
   */
  async cleanupOrphans(): Promise<{ cleanedPids: number[] }> {
    return this.runSerialized(async () => {
      const registry = await this.readRegistry();
      const cleanedPids: number[] = [];

      for (const [key, active] of this.activeServers.entries()) {
        await this.closeActiveServer(active);
        this.activeServers.delete(key);
      }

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

  private triggerCompile(active: ActiveInProcessServer): Promise<WorkspaceBuildManifest> {
    const run = async (): Promise<WorkspaceBuildManifest> => {
      if (active.closed) {
        return (
          active.compiler.getLastManifest() ?? {
            schemaVersion: "1",
            status: "ready",
            buildId: 0,
            builtAt: new Date().toISOString(),
            durationMs: 0,
            distDir: active.compiler.distDir,
            errors: [],
            scenes: [],
            components: [],
            patterns: [],
            appEntry: null,
          }
        );
      }

      const prevId = active.compiler.getLastManifest()?.buildId ?? 0;
      const compilingEvent: BuildRuntimeEvent = {
        key: active.record.key,
        projectId: active.record.projectId,
        draftId: active.record.draftId,
        status: "compiling",
        buildId: prevId + 1,
        durationMs: 0,
        errors: [],
      };
      this.emitBuildEvent(compilingEvent);
      this.broadcastSse(active, compilingEvent);

      const manifest = await active.compiler.compile();
      if (active.closed) {
        return manifest;
      }

      const doneEvent: BuildRuntimeEvent = {
        key: active.record.key,
        projectId: active.record.projectId,
        draftId: active.record.draftId,
        status: manifest.status,
        buildId: manifest.buildId,
        durationMs: manifest.durationMs,
        errors: manifest.errors,
        manifest,
      };
      this.emitBuildEvent(doneEvent);
      this.broadcastSse(active, doneEvent);

      if (manifest.status === "error") {
        const first = manifest.errors[0];
        await this.appendLog(
          active.record.logPath,
          `Build #${manifest.buildId} ERROR (${manifest.durationMs}ms): ${first?.file ?? ""}:${first?.line ?? ""} ${first?.text ?? "unknown error"}`,
        );
      } else {
        await this.appendLog(
          active.record.logPath,
          `Build #${manifest.buildId} READY (${manifest.durationMs}ms) — ${manifest.scenes.length} scenes, ${manifest.components.length} components, ${manifest.patterns.length} patterns`,
        );
      }
      return manifest;
    };

    const next = active.compileQueue.then(run, run);
    active.compileQueue = next.catch(() => null);
    return next;
  }

  private scheduleRebuild(active: ActiveInProcessServer): void {
    if (active.closed) return;
    if (active.debounceTimer) {
      clearTimeout(active.debounceTimer);
    }
    active.debounceTimer = setTimeout(() => {
      active.debounceTimer = null;
      if (!active.closed) {
        void this.triggerCompile(active).catch(() => undefined);
      }
    }, 80);
  }

  private handleHttpRequest(
    active: ActiveInProcessServer,
    req: IncomingMessage,
    res: ServerResponse,
  ): void {
    const reqUrl = new URL(req.url ?? "/", active.record.url);
    const pathname = decodeURIComponent(reqUrl.pathname);

    // 1. SSE build events stream
    if (pathname === "/__palladio/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      const latest = active.compiler.getLastManifest();
      if (latest) {
        res.write(
          `event: build\ndata: ${JSON.stringify({
            status: latest.status,
            buildId: latest.buildId,
            durationMs: latest.durationMs,
            errors: latest.errors,
          })}\n\n`,
        );
      }
      active.sseClients.add(res);
      req.on("close", () => {
        active.sseClients.delete(res);
      });
      return;
    }

    // 2. Live compile status JSON
    if (pathname === "/__palladio/status.json") {
      const manifest = active.compiler.getLastManifest();
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(manifest ?? { status: "compiling", errors: [] }));
      return;
    }

    // 3. Standalone bridge script (backwards-compatible endpoint)
    if (pathname === "/@palladio-bridge.js" || pathname === "/__palladio/bridge.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(createPreviewBridgeScript());
      return;
    }

    // 4. Semantic scene / component / pattern endpoints -> 302 redirect to canonical static HTML paths
    //    so relative ./entry.js, ../runtime.js, and ../styles.css resolve identically on http:// and file://
    let targetFile: string | null = null;
    if (pathname === "/" || pathname === "/index.html") {
      targetFile = path.join(active.compiler.distDir, "app.html");
    } else if (pathname === "/__palladio/scene") {
      const sceneParam = reqUrl.searchParams.get("scene")?.trim() ?? "";
      const fileSlug = sceneParam ? sceneIdToFileSlug(sceneParam) : "";
      const candidate = fileSlug
        ? path.join(active.compiler.distDir, "scenes", `${fileSlug}.html`)
        : null;
      if (candidate && existsSync(candidate)) {
        res.writeHead(302, {
          Location: `/scenes/${encodeURIComponent(fileSlug)}.html`,
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        renderMissingHtml(
          `Scene "${sceneParam || "(empty)"}" not found`,
          `Export a PascalCase React component in <code>src/scenes/*.scenes.tsx</code> and save to rebuild.`,
        ),
      );
      return;
    } else if (pathname === "/__palladio/component") {
      const compId = reqUrl.searchParams.get("id")?.trim().toLowerCase() ?? "";
      const propsParam = reqUrl.searchParams.get("props");
      const querySuffix = propsParam ? `?props=${encodeURIComponent(propsParam)}` : "";
      const manifest = active.compiler.getLastManifest();
      const matched = manifest?.components.find(
        (c) => c.id.toLowerCase() === compId || c.label.toLowerCase() === compId,
      );
      const resolvedUrl = matched
        ? `${matched.urlPath}${querySuffix}`
        : `/components/${encodeURIComponent(compId)}.html${querySuffix}`;
      const candidate = matched
        ? path.join(active.compiler.distDir, matched.htmlPath)
        : path.join(active.compiler.distDir, "components", `${compId}.html`);
      if (existsSync(candidate)) {
        res.writeHead(302, {
          Location: resolvedUrl,
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        renderMissingHtml(
          `Component preview "${compId}" not built yet`,
          `Add <code>src/components/${compId || "Component"}.tsx</code> to render live variants here.`,
        ),
      );
      return;
    } else if (pathname === "/__palladio/pattern") {
      const patId = reqUrl.searchParams.get("id")?.trim().toLowerCase() ?? "";
      const candidate = path.join(active.compiler.distDir, "patterns", `${patId}.html`);
      if (existsSync(candidate)) {
        res.writeHead(302, {
          Location: `/patterns/${encodeURIComponent(patId)}.html`,
          "Cache-Control": "no-store",
        });
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        renderMissingHtml(
          `Pattern preview "${patId}" not built yet`,
          `Add <code>src/patterns/${patId || "Pattern"}.tsx</code> to render live pattern previews here.`,
        ),
      );
      return;
    } else {
      const safeRel = path.posix.normalize(pathname).replace(/^\/+/, "");
      if (!safeRel.startsWith("..")) {
        const candidate = path.join(active.compiler.distDir, safeRel);
        if (existsSync(candidate)) {
          targetFile = candidate;
        } else {
          // Support workspace static assets (e.g., public/* or src/assets/*)
          const wsCandidate = path.join(active.record.dir, safeRel);
          if (existsSync(wsCandidate)) {
            targetFile = wsCandidate;
          }
        }
      }
    }

    // SPA route fallback to app.html when path has no file extension
    if ((!targetFile || !existsSync(targetFile)) && !path.extname(pathname)) {
      const appFallback = path.join(active.compiler.distDir, "app.html");
      if (existsSync(appFallback)) {
        targetFile = appFallback;
      }
    }

    if (!targetFile || !existsSync(targetFile)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Not found: ${pathname}`);
      return;
    }

    const ext = path.extname(targetFile).toLowerCase();
    const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
    void readFile(targetFile)
      .then((buf) => {
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control":
            ext === ".js" && path.basename(targetFile) === "runtime.js"
              ? "public, max-age=3600"
              : "no-store",
        });
        res.end(buf);
      })
      .catch((err) => {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(err instanceof Error ? err.message : String(err));
      });
  }

  private async closeActiveServer(active: ActiveInProcessServer): Promise<void> {
    active.closed = true;
    if (active.debounceTimer) {
      clearTimeout(active.debounceTimer);
      active.debounceTimer = null;
    }
    try {
      active.watcher?.close();
    } catch {
      // Ignore watcher close error
    }
    // Wait for any in-flight compile to settle so callers can safely delete the workspace directory
    await active.compileQueue.catch(() => undefined);
    for (const res of active.sseClients) {
      try {
        res.end();
      } catch {
        // Ignore
      }
    }
    active.sseClients.clear();
    await new Promise<void>((resolve) => {
      if (!active.httpServer.listening) {
        resolve();
        return;
      }
      active.httpServer.close(() => resolve());
    });
  }

  async start(input: StartDevServerInput): Promise<ManagedServerRecord> {
    const resolved = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const key = makeServerKey(input.projectId, input.draftId);
    return this.startDirectory({
      key,
      projectId: input.projectId,
      draftId: input.draftId ?? null,
      dir: resolved.dir,
      viteBinPath: input.viteBinPath,
      startupTimeoutMs: input.startupTimeoutMs,
    });
  }

  async startDirectory(input: {
    key: string;
    projectId: string;
    draftId: string | null;
    dir: string;
    viteBinPath?: string;
    startupTimeoutMs?: number;
  }): Promise<ManagedServerRecord> {
    return this.runSerialized(async () => {
      const { key, projectId, draftId, dir } = input;
      const existingActive = this.activeServers.get(key);
      if (existingActive) {
        // Ensure latest edits are compiled when startDirectory() is invoked again
        await this.triggerCompile(existingActive);
        return existingActive.record;
      }

      const logsDir = path.join(this.homeStore.homeDir, "runtime", "logs");
      await mkdir(logsDir, { recursive: true });
      const safeName = key.replace(/[^a-zA-Z0-9_-]/g, "_");
      const logPath = path.join(logsDir, `${safeName}.log`);

      const compiler = new WorkspaceCompiler({
        workspaceDir: dir,
        cacheRootDir: path.join(this.homeStore.homeDir, "runtime"),
      });

      const registry = await this.readRegistry();
      const usedPorts = new Set(Object.values(registry.servers).map((s) => s.port));
      let port = await getPort({ host: "127.0.0.1" });
      while (usedPorts.has(port)) {
        port = await getPort({ host: "127.0.0.1" });
      }

      const url = `http://127.0.0.1:${port}`;
      const record: ManagedServerRecord = {
        key,
        projectId,
        draftId,
        dir,
        port,
        pid: process.pid,
        url,
        logPath,
        startedAt: new Date().toISOString(),
      };

      const active: ActiveInProcessServer = {
        record,
        compiler,
        httpServer: createServer(),
        watcher: null,
        sseClients: new Set(),
        debounceTimer: null,
        compileQueue: Promise.resolve(null),
        closed: false,
      };

      active.httpServer.on("request", (req, res) => {
        this.handleHttpRequest(active, req, res);
      });

      // Perform initial in-process compilation before listening
      await this.triggerCompile(active);

      await new Promise<void>((resolve, reject) => {
        active.httpServer.once("error", reject);
        active.httpServer.listen(port, "127.0.0.1", () => {
          active.httpServer.off("error", reject);
          resolve();
        });
      }).catch((err) => {
        throw new RuntimeServerError(
          `Failed to bind preview HTTP server on 127.0.0.1:${port}: ${err instanceof Error ? err.message : String(err)}`,
          { key, port },
        );
      });

      // Watch workspace source changes for sub-100ms incremental rebuilds
      const srcDir = path.join(dir, "src");
      if (existsSync(srcDir)) {
        try {
          active.watcher = watch(srcDir, { recursive: true }, (_eventType, filename) => {
            if (!filename) return;
            const normalized = filename.replace(/\\/g, "/");
            if (
              normalized.includes(".palladio/") ||
              normalized.includes("node_modules/") ||
              normalized.includes(".git/")
            ) {
              return;
            }
            this.scheduleRebuild(active);
          });
        } catch {
          active.watcher = null;
        }
      }

      this.activeServers.set(key, active);
      registry.servers[key] = record;
      await this.writeRegistry(registry);
      return record;
    });
  }

  async rebuild(input: { projectId: string; draftId?: string }): Promise<WorkspaceBuildManifest> {
    const key = makeServerKey(input.projectId, input.draftId);
    const active = this.activeServers.get(key);
    if (active) {
      return this.triggerCompile(active);
    }
    const resolved = await this.draftService.resolveTargetDir(input.projectId, input.draftId);
    const compiler = new WorkspaceCompiler({
      workspaceDir: resolved.dir,
      cacheRootDir: path.join(this.homeStore.homeDir, "runtime"),
    });
    return compiler.compile();
  }

  getBuildStatus(input: { projectId: string; draftId?: string }): WorkspaceBuildManifest | null {
    const key = makeServerKey(input.projectId, input.draftId);
    return this.activeServers.get(key)?.compiler.getLastManifest() ?? null;
  }

  async stopByKey(key: string): Promise<{ stopped: boolean }> {
    return this.runSerialized(async () => {
      const active = this.activeServers.get(key);
      const registry = await this.readRegistry();
      const record = registry.servers[key];

      if (!active && !record) {
        return { stopped: false };
      }

      if (active) {
        await this.closeActiveServer(active);
        this.activeServers.delete(key);
      }

      if (record) {
        delete registry.servers[key];
        await this.writeRegistry(registry);
      }
      return { stopped: true };
    });
  }

  async stop(input: { projectId: string; draftId?: string }): Promise<{ stopped: boolean }> {
    return this.stopByKey(makeServerKey(input.projectId, input.draftId));
  }

  async readLogs(input: {
    key?: string;
    projectId?: string;
    draftId?: string;
    tailLines?: number;
  }): Promise<string> {
    const key =
      input.key ?? (input.projectId ? makeServerKey(input.projectId, input.draftId) : undefined);
    if (!key) {
      return "";
    }
    const registry = await this.readRegistry();
    const safeName = key.replace(/[^a-zA-Z0-9_-]/g, "_");
    const logPath =
      registry.servers[key]?.logPath ??
      path.join(this.homeStore.homeDir, "runtime", "logs", `${safeName}.log`);
    if (!existsSync(logPath)) {
      return "";
    }
    const content = await readFile(logPath, "utf8").catch(() => "");
    const lines = content.split("\n");
    return lines.slice(-(input.tailLines ?? 80)).join("\n");
  }

  async stopAll(): Promise<{ stoppedKeys: string[] }> {
    return this.runSerialized(async () => {
      const registry = await this.readRegistry();
      const keys = new Set([...this.activeServers.keys(), ...Object.keys(registry.servers)]);
      const stoppedKeys: string[] = [];

      for (const key of keys) {
        const active = this.activeServers.get(key);
        if (active) {
          await this.closeActiveServer(active);
          this.activeServers.delete(key);
        }
        stoppedKeys.push(key);
      }

      await this.writeRegistry({ schemaVersion: "1", servers: {} });
      return { stoppedKeys };
    });
  }

  async status(): Promise<DevServerStatusItem[]> {
    const registry = await this.readRegistry();
    const items: DevServerStatusItem[] = [];
    for (const [key, active] of this.activeServers.entries()) {
      items.push({
        ...active.record,
        alive: active.httpServer.listening,
        buildStatus: active.compiler.getLastManifest(),
      });
      delete registry.servers[key];
    }
    for (const record of Object.values(registry.servers)) {
      items.push({
        ...record,
        alive: record.pid !== process.pid && isProcessAlive(record.pid),
        buildStatus: null,
      });
    }
    return items.sort((a, b) => a.key.localeCompare(b.key));
  }
}

export { DevServerManager as PreviewRuntimeManager };
