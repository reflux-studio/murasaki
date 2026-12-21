import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type AgentProtocol = "codex-app-server" | "claude-cli" | "pi-rpc" | "acp";

export interface AgentProviderOverride {
  enabled?: boolean;
  binaryPath?: string;
  extraArgs?: string[];
  env?: Record<string, string>;
  defaultModel?: string;
  defaultEffort?: string;
  hiddenModels?: string[];
}

export interface ProviderEffortChoice {
  value: string;
  name: string;
  description?: string;
}

export interface ProviderModelChoice {
  value: string;
  name: string;
  description?: string;
  group?: string;
  efforts?: ProviderEffortChoice[];
  defaultEffort?: string;
  inputModalities?: string[];
  isDefault?: boolean;
}

export interface ProviderProbeSnapshot {
  adapterId: string;
  version?: string;
  authStatus: "ready" | "auth-needed" | "not-installed" | "unknown";
  authDetail?: string;
  models: ProviderModelChoice[];
  defaultModel?: string;
  probedAt: string;
}

export interface AgentAdapterNpxFallback {
  packageName: string;
  triggerCommands: string[];
  args?: string[];
}

export interface AgentAdapterDistribution {
  binary?: {
    commands: string[];
    args?: string[];
  };
  npx?: {
    package: string;
    args?: string[];
  };
}

export interface AgentAdapterLocalAuthHint {
  commands?: string[];
  homeDirs?: string[];
  envVars?: string[];
}

export interface AgentAdapterSpec {
  id: string;
  name: string;
  protocol?: AgentProtocol;
  command: string;
  args: string[];
  candidateCommands?: string[];
  npxFallback?: AgentAdapterNpxFallback;
  distribution?: AgentAdapterDistribution;
  localAuthHint?: AgentAdapterLocalAuthHint;
  description: string;
  env?: Record<string, string>;
  builtin?: boolean;
}

export interface DiscoveredAgentAdapter extends AgentAdapterSpec {
  protocol: AgentProtocol;
  enabled: boolean;
  installed: boolean;
  available: boolean;
  resolvedCommand?: string;
  resolvedArgs?: string[];
  resolutionMode?: "binary" | "npx-bridge" | "unavailable";
  localAuthDetected?: boolean;
  version?: string;
  authStatus: "ready" | "auth-needed" | "not-installed" | "unknown";
  authDetail?: string;
  models: ProviderModelChoice[];
  defaultModel?: string;
  defaultEffort?: string;
  probedAt?: string;
  override?: AgentProviderOverride;
}

const DEFAULT_ADAPTERS: AgentAdapterSpec[] = [
  {
    id: "codex",
    name: "Codex",
    protocol: "codex-app-server",
    command: "codex",
    candidateCommands: ["codex"],
    args: ["app-server"],
    distribution: {
      binary: { commands: ["codex"], args: ["app-server"] },
    },
    localAuthHint: {
      commands: ["codex"],
      homeDirs: [".codex/auth.json"],
      envVars: ["OPENAI_API_KEY"],
    },
    description: "Connect directly to local OpenAI Codex via native `codex app-server` JSON-RPC.",
    builtin: true,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    protocol: "claude-cli",
    command: "claude",
    candidateCommands: ["claude"],
    args: [],
    distribution: {
      binary: { commands: ["claude"], args: [] },
    },
    localAuthHint: {
      commands: ["claude"],
      homeDirs: [".claude/.credentials.json", ".claude.json"],
      envVars: ["ANTHROPIC_API_KEY"],
    },
    description: "Connect directly to local Anthropic Claude Code CLI.",
    builtin: true,
  },
  {
    id: "pi",
    name: "Pi",
    protocol: "pi-rpc",
    command: "pi",
    candidateCommands: ["pi"],
    args: ["--mode", "rpc"],
    distribution: {
      binary: { commands: ["pi"], args: ["--mode", "rpc"] },
    },
    localAuthHint: {
      commands: ["pi"],
    },
    description: "Connect directly to local Pi coding agent via JSONL RPC mode.",
    builtin: true,
  },
  {
    id: "opencode",
    name: "OpenCode",
    protocol: "acp",
    command: "opencode",
    candidateCommands: ["opencode"],
    args: ["acp"],
    distribution: {
      binary: { commands: ["opencode"], args: ["acp"] },
    },
    localAuthHint: {
      commands: ["opencode"],
    },
    description: "Connect to locally installed OpenCode ACP server over stdio.",
    builtin: true,
  },
  {
    id: "antigravity",
    name: "Antigravity",
    protocol: "acp",
    command: "agy",
    candidateCommands: ["agy"],
    args: ["acp", "--process-per-session"],
    distribution: {
      binary: { commands: ["agy"], args: ["acp", "--process-per-session"] },
    },
    localAuthHint: {
      commands: ["agy"],
    },
    description: "Connect to local Antigravity CLI (`agy acp`) over stdio.",
    builtin: true,
  },
  {
    id: "deepseek-harness",
    name: "DeepSeek Harness",
    protocol: "acp",
    command: "dsh",
    candidateCommands: ["dsh", "deepseek-harness"],
    args: ["--profile", "acp"],
    distribution: {
      binary: { commands: ["dsh", "deepseek-harness"], args: ["--profile", "acp"] },
    },
    localAuthHint: {
      commands: ["dsh", "deepseek-harness"],
    },
    description: "Connect to local DeepSeek Harness ACP server (`dsh --profile acp`) over stdio.",
    builtin: true,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    protocol: "acp",
    command: "gemini",
    candidateCommands: ["gemini"],
    args: ["--experimental-acp"],
    distribution: {
      binary: { commands: ["gemini"], args: ["--experimental-acp"] },
    },
    localAuthHint: {
      commands: ["gemini"],
      homeDirs: [".gemini/oauth_creds.json"],
      envVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    },
    description: "Connect to Gemini CLI ACP server over stdio.",
    builtin: true,
  },
  {
    id: "minimax-code",
    name: "MiniMax Code",
    protocol: "acp",
    command: "mcode",
    candidateCommands: ["mcode", "minimax-code"],
    args: ["acp"],
    distribution: {
      binary: { commands: ["mcode", "minimax-code"], args: ["acp"] },
    },
    localAuthHint: {
      commands: ["mcode", "minimax-code"],
      homeDirs: [".minimax", ".minimax-code"],
      envVars: ["MINIMAX_API_KEY"],
    },
    description: "Connect to local MiniMax Code ACP server (`mcode acp`) over stdio.",
    builtin: true,
  },
];

export const CLAUDE_CURATED_MODELS: ProviderModelChoice[] = [
  {
    value: "claude-opus-4-6",
    name: "Claude Opus 4.6",
    description: "Most capable reasoning & complex architecture",
    efforts: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
    ],
    defaultEffort: "high",
    inputModalities: ["text", "image"],
    isDefault: false,
  },
  {
    value: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    description: "Balanced intelligence and speed for UI engineering",
    efforts: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
      { value: "max", name: "Max" },
    ],
    defaultEffort: "medium",
    inputModalities: ["text", "image"],
    isDefault: true,
  },
  {
    value: "claude-haiku-4-5",
    name: "Claude Haiku 4.5",
    description: "Fastest turnaround for lightweight edits",
    efforts: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
    defaultEffort: "low",
    inputModalities: ["text", "image"],
    isDefault: false,
  },
];

let cachedLoginShellPath: string[] | null = null;

/**
 * Resolve the user's login-shell PATH once per process so GUI Electron launches
 * inherit nvm/fnm/homebrew/bun/cargo directories just like an interactive terminal.
 */
export function getLoginShellPathDirs(): string[] {
  if (cachedLoginShellPath !== null) {
    return cachedLoginShellPath;
  }
  if (process.platform === "win32" || process.env.VITEST) {
    cachedLoginShellPath = [];
    return cachedLoginShellPath;
  }
  const shell = process.env.SHELL || "/bin/zsh";
  try {
    const out = execFileSync(shell, ["-lc", 'printf %s "$PATH"'], {
      timeout: 2500,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    cachedLoginShellPath = out
      .split(path.delimiter)
      .map((entry) => entry.trim())
      .filter(Boolean);
  } catch {
    cachedLoginShellPath = [];
  }
  return cachedLoginShellPath;
}

/**
 * Common user binary directories (nvm, Homebrew, ~/.local/bin, pnpm, bun) so GUI Electron
 * processes find user-installed Node, package managers, and local Coding Agents.
 */
export function getDefaultExtraBinDirs(): string[] {
  const dirs: string[] = [];
  const home = os.homedir();

  if (!process.execPath.includes(`.app${path.sep}`)) {
    dirs.push(path.dirname(process.execPath));
  }

  const nvmRoot = path.join(home, ".nvm", "versions", "node");
  if (existsSync(nvmRoot)) {
    try {
      const versions = readdirSync(nvmRoot).sort((a, b) =>
        b.localeCompare(a, undefined, { numeric: true }),
      );
      for (const ver of versions) {
        dirs.push(path.join(nvmRoot, ver, "bin"));
      }
    } catch {
      // Ignore unreadable nvm directory
    }
  }

  dirs.push(
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".minimax-code", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".pnpm"),
    path.join(home, "Library", "pnpm"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...getLoginShellPathDirs(),
  );

  return dirs;
}

/**
 * Construct child-process environment with augmented PATH, clean HTTP proxy handling
 * (omits socks* ALL_PROXY when an HTTP/HTTPS proxy is set), and strips ELECTRON_RUN_AS_NODE
 * so spawned CLIs never inherit Electron's Node mode.
 */
export function buildAugmentedChildEnv(
  extraEnv: Record<string, string> = {},
  prependedBinDirs: string[] = [],
): NodeJS.ProcessEnv {
  const mergedPathEntries = [
    ...prependedBinDirs,
    ...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean),
    ...getDefaultExtraBinDirs(),
  ];
  const uniquePath = Array.from(new Set(mergedPathEntries)).join(path.delimiter);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv,
    PATH: uniquePath,
  };
  delete env.ELECTRON_RUN_AS_NODE;

  const hasHttpProxy = Boolean(
    env.http_proxy || env.HTTP_PROXY || env.https_proxy || env.HTTPS_PROXY,
  );
  if (hasHttpProxy) {
    if (env.all_proxy?.toLowerCase().startsWith("socks")) {
      delete env.all_proxy;
    }
    if (env.ALL_PROXY?.toLowerCase().startsWith("socks")) {
      delete env.ALL_PROXY;
    }
  }

  return env;
}

function isExecutable(filePath: string): boolean {
  try {
    if (!existsSync(filePath)) {
      return false;
    }
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveExecutableInPath(
  command: string,
  extraBinDirs: string[] = [],
): string | undefined {
  if (!command.trim()) {
    return undefined;
  }
  if (path.isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    return isExecutable(command) ? path.resolve(command) : undefined;
  }

  const pathEnv = process.env.PATH ?? "";
  const searchDirs = Array.from(
    new Set([
      ...extraBinDirs,
      ...pathEnv.split(path.delimiter).filter(Boolean),
      ...getDefaultExtraBinDirs(),
    ]),
  );
  const extensions =
    process.platform === "win32" ? [".exe", ".cmd", ".bat", ".mjs", ".js", ""] : [""];

  for (const dir of searchDirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, `${command}${ext}`);
      if (isExecutable(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

export function detectLocalAuth(
  hint: AgentAdapterLocalAuthHint | undefined,
  extraBinDirs: string[],
  extraEnv: Record<string, string> = {},
): boolean {
  if (!hint) {
    return false;
  }
  const home = os.homedir();
  if (hint.homeDirs?.some((dir) => existsSync(path.join(home, dir)))) {
    return true;
  }
  if (hint.envVars?.some((key) => Boolean((extraEnv[key] ?? process.env[key])?.trim()))) {
    return true;
  }
  if (hint.commands?.some((cmd) => resolveExecutableInPath(cmd, extraBinDirs) !== undefined)) {
    return true;
  }
  return false;
}

export function detectCredentialOrEnvAuth(
  hint: AgentAdapterLocalAuthHint | undefined,
  extraEnv: Record<string, string> = {},
): boolean {
  if (!hint) {
    return false;
  }
  const home = os.homedir();
  if (hint.homeDirs?.some((dir) => existsSync(path.join(home, dir)))) {
    return true;
  }
  if (hint.envVars?.some((key) => Boolean((extraEnv[key] ?? process.env[key])?.trim()))) {
    return true;
  }
  return false;
}

function getFallbackModels(adapterId: string): ProviderModelChoice[] {
  if (adapterId === "claude-code") {
    return CLAUDE_CURATED_MODELS.map((m) => ({
      ...m,
      efforts: m.efforts ? m.efforts.map((e) => ({ ...e })) : undefined,
      inputModalities: m.inputModalities ? [...m.inputModalities] : undefined,
    }));
  }
  return [];
}

/**
 * Local Agent Adapter registry managing built-in mainstream harnesses, custom ACP
 * registrations, per-provider user overrides, and cached probe metadata.
 */
export class AgentAdapterRegistry {
  private readonly customAdapters = new Map<string, AgentAdapterSpec>();
  private readonly overrides = new Map<string, AgentProviderOverride>();
  private readonly cachedProbes = new Map<string, ProviderProbeSnapshot>();
  private readonly extraBinDirs: string[];

  constructor(
    options: {
      extraBinDirs?: string[];
      initialCustomAdapters?: AgentAdapterSpec[];
      initialOverrides?: Record<string, AgentProviderOverride>;
      initialCachedProbes?: ProviderProbeSnapshot[];
    } = {},
  ) {
    this.extraBinDirs = options.extraBinDirs ?? [];
    for (const adapter of options.initialCustomAdapters ?? []) {
      this.customAdapters.set(adapter.id, adapter);
    }
    for (const [id, ov] of Object.entries(options.initialOverrides ?? {})) {
      this.overrides.set(id, ov);
    }
    for (const probe of options.initialCachedProbes ?? []) {
      this.cachedProbes.set(probe.adapterId, probe);
    }
  }

  registerAdapter(spec: AgentAdapterSpec): void {
    this.customAdapters.set(spec.id, { ...spec, builtin: false, protocol: spec.protocol ?? "acp" });
  }

  removeCustomAdapter(id: string): boolean {
    return this.customAdapters.delete(id);
  }

  setOverrides(overrides: Record<string, AgentProviderOverride>): void {
    this.overrides.clear();
    for (const [id, ov] of Object.entries(overrides)) {
      this.overrides.set(id, ov);
    }
  }

  setOverride(id: string, override: AgentProviderOverride | undefined): void {
    if (!override) {
      this.overrides.delete(id);
      return;
    }
    this.overrides.set(id, override);
  }

  getOverrides(): Record<string, AgentProviderOverride> {
    const out: Record<string, AgentProviderOverride> = {};
    for (const [id, ov] of this.overrides.entries()) {
      out[id] = { ...ov };
    }
    return out;
  }

  setCachedProbes(probes: ProviderProbeSnapshot[]): void {
    this.cachedProbes.clear();
    for (const probe of probes) {
      this.cachedProbes.set(probe.adapterId, probe);
    }
  }

  updateCachedProbe(probe: ProviderProbeSnapshot): void {
    const existing = this.cachedProbes.get(probe.adapterId);
    // Preserve non-empty cached models if a transient probe failed to return models
    const mergedModels = probe.models.length > 0 ? probe.models : (existing?.models ?? []);
    this.cachedProbes.set(probe.adapterId, {
      ...probe,
      models: mergedModels,
      defaultModel: probe.defaultModel ?? existing?.defaultModel,
    });
  }

  getCachedProbe(adapterId: string): ProviderProbeSnapshot | undefined {
    return this.cachedProbes.get(adapterId);
  }

  discoverAdapters(): DiscoveredAgentAdapter[] {
    const combined = new Map<string, AgentAdapterSpec>();
    for (const spec of DEFAULT_ADAPTERS) {
      combined.set(spec.id, spec);
    }
    for (const [id, spec] of this.customAdapters.entries()) {
      combined.set(id, spec);
    }

    const discovered: DiscoveredAgentAdapter[] = [];
    for (const spec of combined.values()) {
      const protocol: AgentProtocol = spec.protocol ?? "acp";
      const override = this.overrides.get(spec.id);
      const mergedEnv =
        spec.env || override?.env ? { ...(spec.env ?? {}), ...(override?.env ?? {}) } : undefined;
      const localAuthDetected = detectLocalAuth(spec.localAuthHint, this.extraBinDirs, mergedEnv);
      const cached = this.cachedProbes.get(spec.id);
      const extraArgs = override?.extraArgs ?? [];

      const candidates = spec.distribution?.binary?.commands.length
        ? spec.distribution.binary.commands
        : spec.candidateCommands?.length
          ? spec.candidateCommands
          : [spec.command];
      const binaryArgs = spec.distribution?.binary?.args ?? spec.args;

      let resolvedCommand: string | undefined;
      if (override?.binaryPath?.trim()) {
        resolvedCommand = resolveExecutableInPath(override.binaryPath.trim(), this.extraBinDirs);
      }
      if (!resolvedCommand) {
        for (const candidate of candidates) {
          resolvedCommand = resolveExecutableInPath(candidate, this.extraBinDirs);
          if (resolvedCommand) {
            break;
          }
        }
      }

      let available = false;
      let resolutionMode: DiscoveredAgentAdapter["resolutionMode"] = "unavailable";
      let resolvedArgs: string[] = [...binaryArgs, ...extraArgs];

      if (resolvedCommand) {
        available = true;
        resolutionMode = "binary";
      } else if (spec.distribution?.npx) {
        const npxPath = resolveExecutableInPath("npx", this.extraBinDirs);
        if (npxPath) {
          available = true;
          resolvedCommand = npxPath;
          resolvedArgs = [
            "-y",
            spec.distribution.npx.package,
            ...(spec.distribution.npx.args ?? []),
            ...extraArgs,
          ];
          resolutionMode = "npx-bridge";
        }
      } else if (spec.npxFallback) {
        const hasTrigger = spec.npxFallback.triggerCommands.some(
          (cmd) => resolveExecutableInPath(cmd, this.extraBinDirs) !== undefined,
        );
        const npxPath = resolveExecutableInPath("npx", this.extraBinDirs);
        if (hasTrigger && npxPath) {
          available = true;
          resolvedCommand = npxPath;
          resolvedArgs = [
            "-y",
            spec.npxFallback.packageName,
            ...(spec.npxFallback.args ?? []),
            ...spec.args,
            ...extraArgs,
          ];
          resolutionMode = "npx-bridge";
        }
      }

      const installed = available;
      // Built-in harnesses default to enabled only when actually installed locally;
      // custom adapters default to enabled so user registrations are immediately active.
      const enabled =
        typeof override?.enabled === "boolean"
          ? override.enabled
          : spec.builtin === false
            ? true
            : available;

      const rawModels =
        cached && cached.models.length > 0
          ? cached.models
          : available
            ? getFallbackModels(spec.id)
            : [];
      const hidden = new Set(override?.hiddenModels ?? []);
      const models = rawModels.filter((m) => !hidden.has(m.value));

      let authStatus: DiscoveredAgentAdapter["authStatus"] = !available
        ? "not-installed"
        : cached
          ? cached.authStatus
          : protocol === "claude-cli" || protocol === "codex-app-server" || spec.id === "gemini"
            ? detectCredentialOrEnvAuth(spec.localAuthHint, mergedEnv)
              ? "ready"
              : "auth-needed"
            : "ready";

      if (!available) {
        authStatus = "not-installed";
      }

      discovered.push({
        ...spec,
        protocol,
        env: mergedEnv,
        enabled,
        installed,
        available,
        resolvedCommand,
        resolvedArgs,
        resolutionMode,
        localAuthDetected,
        version: cached?.version,
        authStatus,
        authDetail: cached?.authDetail,
        models,
        defaultModel:
          override?.defaultModel ??
          cached?.defaultModel ??
          models.find((m) => m.isDefault)?.value ??
          models[0]?.value,
        defaultEffort:
          override?.defaultEffort ??
          models.find(
            (m) =>
              m.value ===
              (override?.defaultModel ??
                cached?.defaultModel ??
                models.find((item) => item.isDefault)?.value ??
                models[0]?.value),
          )?.defaultEffort,
        probedAt: cached?.probedAt,
        override,
      });
    }

    return discovered;
  }

  resolveAdapter(adapterId: string): DiscoveredAgentAdapter {
    const adapter = this.discoverAdapters().find((item) => item.id === adapterId);
    if (!adapter) {
      throw new Error(`Unknown ACP adapter "${adapterId}".`);
    }
    return adapter;
  }
}
