import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import getPort from "get-port";
import { z } from "zod";
import { buildAugmentedChildEnv, resolveExecutableInPath } from "../acp/adapters.js";
import { DraftService } from "../draft/service.js";
import { RuntimeServerError } from "../errors.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import { createPreviewBridgeScript } from "../workbench/source-resolver.js";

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
  viteBinPath?: string;
  startupTimeoutMs?: number;
}

export interface DevServerStatusItem extends ManagedServerRecord {
  alive: boolean;
}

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

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function killProcessGroup(pid: number): Promise<void> {
  if (!isProcessAlive(pid)) {
    return;
  }

  const trySignal = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        // Ignore ESRCH
      }
    }
  };

  trySignal("SIGTERM");
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return;
    }
    await sleep(50);
  }

  trySignal("SIGKILL");
  const killDeadline = Date.now() + 1000;
  while (Date.now() < killDeadline) {
    if (!isProcessAlive(pid)) {
      return;
    }
    await sleep(50);
  }
}

async function waitForHttpReady(
  url: string,
  pid: number,
  logPath: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      const logTail = existsSync(logPath) ? await readFile(logPath, "utf8").catch(() => "") : "";
      throw new RuntimeServerError(`Vite dev server exited prematurely before becoming ready.`, {
        url,
        pid,
        logTail: logTail.slice(-1500),
      });
    }

    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Server not listening yet
    }

    await sleep(100);
  }

  await killProcessGroup(pid);
  throw new RuntimeServerError(`Timed out waiting for Vite dev server at ${url}.`, { url, pid });
}

/**
 * Manages explicit manual Start/Stop Vite dev servers across isolated Project/Draft sandboxes
 * with dynamic free port allocation, process-group tracking, and orphan PID cleanup.
 */
export class DevServerManager {
  readonly homeStore: HomeStore;
  readonly projectService: ProjectService;
  readonly draftService: DraftService;
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(options: DevServerManagerOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.projectService =
      options.projectService ?? new ProjectService({ homeDir: options.homeDir });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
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
    const raw = await readJsonFile(filePath);
    return ServersRegistrySchema.parse(raw);
  }

  private async writeRegistry(registry: ServersRegistry): Promise<void> {
    await writeJsonAtomic(this.homeStore.getRuntimeServersPath(), registry);
  }

  /**
   * Sweep persisted runtime records, terminating any orphaned processes left from prior runs.
   */
  async cleanupOrphans(): Promise<{ cleanedPids: number[] }> {
    return this.runSerialized(async () => {
      const registry = await this.readRegistry();
      const cleanedPids: number[] = [];

      for (const record of Object.values(registry.servers)) {
        if (isProcessAlive(record.pid)) {
          await killProcessGroup(record.pid);
          cleanedPids.push(record.pid);
        }
      }

      await this.writeRegistry({ schemaVersion: "1", servers: {} });
      return { cleanedPids };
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

  private async ensureDependenciesReady(
    projectId: string,
    targetDir: string,
    logPath: string,
  ): Promise<void> {
    const targetViteBin = path.join(targetDir, "node_modules", ".bin", "vite");
    if (existsSync(targetViteBin)) {
      return;
    }

    const project = await this.projectService.requireProjectEntry(projectId);
    const projectViteBin = path.join(project.sandboxPath, "node_modules", ".bin", "vite");

    if (!existsSync(projectViteBin)) {
      const pnpmBin = resolveExecutableInPath("pnpm");
      const npmBin = pnpmBin ? undefined : resolveExecutableInPath("npm");
      const installerBin = pnpmBin ?? npmBin;
      if (!installerBin) {
        throw new RuntimeServerError(
          `Vite binary not found at "${targetViteBin}" and neither pnpm nor npm was found on PATH to auto-install project dependencies.`,
          { dir: targetDir, projectDir: project.sandboxPath },
        );
      }

      const installArgs = pnpmBin
        ? ["install", "--ignore-workspace", "--prefer-offline", "--config.lockfile=false"]
        : ["install", "--no-audit", "--no-fund", "--no-package-lock"];

      await new Promise<void>((resolve, reject) => {
        const logFd = openSync(logPath, "a");
        let spawnErr: Error | null = null;
        const child = spawn(installerBin, installArgs, {
          cwd: project.sandboxPath,
          stdio: ["ignore", logFd, logFd],
          env: buildAugmentedChildEnv({ FORCE_COLOR: "0" }, [path.dirname(installerBin)]),
        });
        closeSync(logFd);

        const timeout = setTimeout(() => {
          child.kill("SIGTERM");
          reject(
            new RuntimeServerError(
              `Timed out auto-installing dependencies in "${project.sandboxPath}". See log: ${logPath}`,
              { dir: project.sandboxPath, logPath },
            ),
          );
        }, 120_000);

        child.on("error", (err) => {
          spawnErr = err;
        });

        child.on("exit", (code, signal) => {
          clearTimeout(timeout);
          if (code === 0 && existsSync(projectViteBin)) {
            resolve();
            return;
          }
          void readFile(logPath, "utf8")
            .catch(() => "")
            .then((logText) => {
              const tail = logText.split("\n").slice(-20).join("\n").trim();
              reject(
                new RuntimeServerError(
                  `Failed to auto-install project dependencies in "${project.sandboxPath}" (${spawnErr?.message ?? `exit code ${code ?? "null"}${signal ? `, signal ${signal}` : ""}`}).\n${tail}`,
                  { dir: project.sandboxPath, logPath, code, signal },
                ),
              );
            });
        });
      });
    }

    if (path.resolve(targetDir) !== path.resolve(project.sandboxPath)) {
      const sourceModules = path.join(project.sandboxPath, "node_modules");
      const targetModules = path.join(targetDir, "node_modules");
      const statTarget = await lstat(targetModules).catch(() => null);
      if (statTarget?.isSymbolicLink() && !existsSync(targetModules)) {
        await unlink(targetModules).catch(() => undefined);
      }
      if (!existsSync(targetModules) && existsSync(sourceModules)) {
        await symlink(sourceModules, targetModules, "junction");
      }
    }
  }

  private async writeRuntimeViteConfig(
    safeName: string,
    targetDir: string,
    projectSandboxPath: string,
  ): Promise<string | undefined> {
    const viteNodeEntry = path.join(targetDir, "node_modules", "vite", "dist", "node", "index.js");
    if (!existsSync(viteNodeEntry)) {
      return undefined;
    }

    const nodeModulesPath = path.join(targetDir, "node_modules");
    const realNodeModules = await realpath(nodeModulesPath).catch(() => nodeModulesPath);
    const fsAllow = Array.from(new Set([targetDir, projectSandboxPath, realNodeModules]));

    const configPath = path.join(
      this.homeStore.homeDir,
      "runtime",
      "vite-configs",
      `${safeName}.mjs`,
    );
    const cacheDir = path.join(this.homeStore.homeDir, "runtime", "vite-cache", safeName);
    const bridgeScript = createPreviewBridgeScript();

    const sceneRunnerSource = [
      'import { StrictMode, createElement } from "react";',
      'import { createRoot } from "react-dom/client";',
      'import.meta.glob(["/src/styles/*.css", "/src/index.css", "/src/App.css"], { eager: true });',
      'const sceneModules = import.meta.glob("/src/**/*.scenes.{tsx,jsx,ts,js}", { eager: true });',
      "",
      "function toSceneSlug(filePath) {",
      '  const cleaned = String(filePath).replace(/^\\/+/, "");',
      '  const withoutPrefix = cleaned.startsWith("src/scenes/")',
      '    ? cleaned.slice("src/scenes/".length)',
      '    : cleaned.startsWith("src/")',
      '      ? cleaned.slice("src/".length)',
      "      : cleaned;",
      '  return withoutPrefix.replace(/\\.scenes\\.(?:tsx|jsx|ts|js)$/, "");',
      "}",
      "",
      "const registry = new Map();",
      "for (const [filePath, mod] of Object.entries(sceneModules)) {",
      "  const slug = toSceneSlug(filePath);",
      '  if (!mod || typeof mod !== "object") continue;',
      "  for (const [exportName, value] of Object.entries(mod)) {",
      '    if (typeof value === "function" && /^[A-Z]/.test(exportName)) {',
      '      registry.set(slug + "/" + exportName, value);',
      "    }",
      "  }",
      "}",
      "",
      "const params = new URLSearchParams(window.location.search);",
      'const requested = params.get("scene") || "";',
      "const SceneComponent = registry.get(requested);",
      'const rootEl = document.getElementById("root");',
      "if (rootEl) {",
      "  const root = createRoot(rootEl);",
      "  if (SceneComponent) {",
      "    root.render(createElement(StrictMode, null, createElement(SceneComponent)));",
      "  } else {",
      "    const available = Array.from(registry.keys());",
      "    root.render(",
      "      createElement(",
      '        "main",',
      '        { style: { fontFamily: "system-ui, sans-serif", padding: "32px", color: "#171717" } },',
      '        createElement("h2", { style: { margin: "0 0 8px", fontSize: "16px" } }, "Scene not found: " + (requested || "(empty)")),',
      "        createElement(",
      '          "p",',
      '          { style: { margin: "0 0 12px", fontSize: "13px", color: "#525252" } },',
      "          available.length > 0",
      '            ? "Available scenes: " + available.join(", ")',
      '            : "No *.scenes.tsx exports discovered under src/.",',
      "        ),",
      "      ),",
      "    );",
      "  }",
      "}",
      "",
    ].join("\n");

    const content = [
      'import { existsSync, readFileSync } from "node:fs";',
      'import nodePath from "node:path";',
      `import { loadConfigFromFile, mergeConfig } from ${JSON.stringify(pathToFileURL(viteNodeEntry).href)};`,
      `const targetDir = ${JSON.stringify(targetDir)};`,
      `const fsAllow = ${JSON.stringify(fsAllow)};`,
      `const cacheDir = ${JSON.stringify(cacheDir)};`,
      `const bridgeScript = ${JSON.stringify(bridgeScript)};`,
      `const sceneRunnerSource = ${JSON.stringify(sceneRunnerSource)};`,
      'const SCENE_RUNNER_VIRTUAL_ID = "\\0palladio-scene-runner.js";',
      "",
      "export default async function palladioRuntimeConfig(env) {",
      "  const loaded = await loadConfigFromFile(env, undefined, targetDir);",
      "  const userConfig = loaded?.config ?? {};",
      "  return mergeConfig(userConfig, {",
      "    cacheDir,",
      "    optimizeDeps: {",
      '      include: ["react", "react-dom", "react-dom/client"],',
      "    },",
      "    server: {",
      "      cors: true,",
      "      fs: {",
      "        allow: fsAllow,",
      "      },",
      "    },",
      "    plugins: [",
      "      {",
      '        name: "palladio-preview-bridge",',
      "        resolveId(id) {",
      '          if (id === "/@palladio-scene-runner.js" || id === "virtual:palladio-scene-runner") {',
      "            return SCENE_RUNNER_VIRTUAL_ID;",
      "          }",
      "          return null;",
      "        },",
      "        load(id) {",
      "          if (id === SCENE_RUNNER_VIRTUAL_ID) {",
      "            return sceneRunnerSource;",
      "          }",
      "          return null;",
      "        },",
      "        configureServer(server) {",
      '          server.middlewares.use("/@palladio-bridge.js", (_req, res) => {',
      '            res.setHeader("Content-Type", "application/javascript; charset=utf-8");',
      '            res.setHeader("Cache-Control", "no-store");',
      "            res.end(bridgeScript);",
      "          });",
      "          server.middlewares.use(async (req, res, next) => {",
      '            if (!req.url || !req.url.startsWith("/__palladio/scene")) {',
      "              return next();",
      "            }",
      "            try {",
      '              const indexHtmlPath = nodePath.join(targetDir, "index.html");',
      "              let html = existsSync(indexHtmlPath)",
      '                ? readFileSync(indexHtmlPath, "utf8")',
      '                : "<!doctype html><html><head><meta charset=\\"UTF-8\\" /></head><body><div id=\\"root\\"></div></body></html>";',
      "              if (/<script[^>]+src=[\"']\\/src\\/main\\.(?:tsx|jsx|ts|js)[\"'][^>]*><\\/script>/i.test(html)) {",
      "                html = html.replace(",
      "                  /<script[^>]+src=[\"']\\/src\\/main\\.(?:tsx|jsx|ts|js)[\"'][^>]*><\\/script>/i,",
      '                  \'<script type="module" src="/@palladio-scene-runner.js"></script>\',',
      "                );",
      "              } else {",
      "                html = html.replace(",
      "                  /<\\/body>/i,",
      '                  \'<script type="module" src="/@palladio-scene-runner.js"></script></body>\',',
      "                );",
      "              }",
      "              const transformed = await server.transformIndexHtml(req.url, html);",
      "              res.statusCode = 200;",
      '              res.setHeader("Content-Type", "text/html; charset=utf-8");',
      '              res.setHeader("Cache-Control", "no-store");',
      "              res.end(transformed);",
      "            } catch (err) {",
      "              next(err);",
      "            }",
      "          });",
      "        },",
      "        transformIndexHtml() {",
      "          return [",
      "            {",
      '              tag: "script",',
      '              attrs: { type: "module", src: "/@palladio-bridge.js" },',
      '              injectTo: "head",',
      "            },",
      "          ];",
      "        },",
      "      },",
      "    ],",
      "  });",
      "}",
      "",
    ].join("\n");

    await writeFileAtomic(configPath, content);
    return configPath;
  }

  /**
   * Start and track a Vite dev server for an arbitrary directory (e.g., V1 baseline review worktree).
   */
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
      const registry = await this.readRegistry();

      const existing = registry.servers[key];
      if (existing && isProcessAlive(existing.pid)) {
        return existing;
      }

      const logsDir = path.join(this.homeStore.homeDir, "runtime", "logs");
      await mkdir(logsDir, { recursive: true });
      mkdirSync(logsDir, { recursive: true });
      const safeName = key.replace(/[^a-zA-Z0-9_-]/g, "_");
      const logPath = path.join(logsDir, `${safeName}.log`);

      if (!input.viteBinPath) {
        await this.ensureDependenciesReady(projectId, dir, logPath);
      }

      const viteBin = input.viteBinPath ?? path.join(dir, "node_modules", ".bin", "vite");
      if (!existsSync(viteBin)) {
        throw new RuntimeServerError(
          `Vite binary not found at "${viteBin}". Install project dependencies before starting preview.`,
          { dir, viteBin },
        );
      }

      const project = await this.projectService.requireProjectEntry(projectId);
      const runtimeConfigPath = await this.writeRuntimeViteConfig(
        safeName,
        dir,
        project.sandboxPath,
      );

      const usedPorts = new Set(Object.values(registry.servers).map((s) => s.port));
      let port = await getPort({ host: "127.0.0.1" });
      while (usedPorts.has(port)) {
        port = await getPort({ host: "127.0.0.1" });
      }

      const logFd = openSync(logPath, "a");

      const viteArgs = [
        ...(runtimeConfigPath ? ["--config", runtimeConfigPath] : []),
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
      ];

      const child = spawn(viteBin, viteArgs, {
        cwd: dir,
        detached: true,
        stdio: ["ignore", logFd, logFd],
        env: buildAugmentedChildEnv({ FORCE_COLOR: "0" }),
      });
      closeSync(logFd);

      if (!child.pid) {
        throw new RuntimeServerError(`Failed to spawn Vite process for "${key}".`);
      }

      const url = `http://127.0.0.1:${port}`;
      const record: ManagedServerRecord = {
        key,
        projectId,
        draftId,
        dir,
        port,
        pid: child.pid,
        url,
        logPath,
        startedAt: new Date().toISOString(),
      };

      registry.servers[key] = record;
      await this.writeRegistry(registry);

      try {
        await waitForHttpReady(url, child.pid, logPath, input.startupTimeoutMs ?? 15000);
        child.unref();
        return record;
      } catch (error) {
        delete registry.servers[key];
        await this.writeRegistry(registry).catch(() => undefined);
        throw error;
      }
    });
  }

  async stopByKey(key: string): Promise<{ stopped: boolean }> {
    return this.runSerialized(async () => {
      const registry = await this.readRegistry();
      const record = registry.servers[key];
      if (!record) {
        return { stopped: false };
      }

      await killProcessGroup(record.pid);
      delete registry.servers[key];
      await this.writeRegistry(registry);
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
      const stoppedKeys: string[] = [];

      for (const [key, record] of Object.entries(registry.servers)) {
        await killProcessGroup(record.pid);
        stoppedKeys.push(key);
      }

      await this.writeRegistry({ schemaVersion: "1", servers: {} });
      return { stoppedKeys };
    });
  }

  async status(): Promise<DevServerStatusItem[]> {
    const registry = await this.readRegistry();
    return Object.values(registry.servers)
      .map((record) => ({
        ...record,
        alive: isProcessAlive(record.pid),
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }
}
