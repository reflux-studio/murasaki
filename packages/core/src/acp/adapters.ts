import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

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
  available: boolean;
  resolvedCommand?: string;
  resolvedArgs?: string[];
  resolutionMode?: "binary" | "npx-bridge" | "unavailable";
  localAuthDetected?: boolean;
}

const DEFAULT_ADAPTERS: AgentAdapterSpec[] = [
  {
    id: "claude-code",
    name: "Claude Code (ACP)",
    command: "claude-agent-acp",
    candidateCommands: ["claude-agent-acp"],
    args: [],
    distribution: {
      binary: { commands: ["claude-agent-acp"] },
      npx: { package: "@agentclientprotocol/claude-agent-acp" },
    },
    localAuthHint: {
      commands: ["claude"],
      homeDirs: [".claude/.credentials.json"],
      envVars: ["ANTHROPIC_API_KEY"],
    },
    description:
      "Connect to Claude Code via official ACP adapter (@agentclientprotocol/claude-agent-acp).",
    builtin: true,
  },
  {
    id: "codex",
    name: "Codex CLI (ACP)",
    command: "codex-acp",
    candidateCommands: ["codex-acp"],
    args: [],
    distribution: {
      binary: { commands: ["codex-acp"] },
      npx: { package: "@agentclientprotocol/codex-acp" },
    },
    localAuthHint: {
      commands: ["codex"],
      homeDirs: [".codex/auth.json"],
      envVars: ["OPENAI_API_KEY"],
    },
    description:
      "Connect to OpenAI Codex via official ACP adapter (@agentclientprotocol/codex-acp).",
    builtin: true,
  },
  {
    id: "opencode",
    name: "OpenCode (ACP)",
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
    id: "gemini",
    name: "Gemini CLI (ACP)",
    command: "gemini",
    candidateCommands: ["gemini"],
    args: ["--experimental-acp"],
    distribution: {
      binary: { commands: ["gemini"], args: ["--experimental-acp"] },
      npx: { package: "@google/gemini-cli", args: ["--experimental-acp"] },
    },
    localAuthHint: {
      commands: ["gemini"],
      homeDirs: [".gemini/oauth_creds.json"],
      envVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    },
    description: "Connect to Gemini CLI ACP server over stdio.",
    builtin: true,
  },
];

/**
 * Common user binary directories (nvm, Homebrew, ~/.local/bin, pnpm) so GUI Electron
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
    path.join(home, ".pnpm"),
    path.join(home, "Library", "pnpm"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  );

  return dirs;
}

/**
 * Construct child-process environment with augmented PATH and clean HTTP proxy handling
 * (omits socks* ALL_PROXY when an HTTP/HTTPS proxy is set so Node/npm/npx never fail on socks5).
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

function detectLocalAuth(
  hint: AgentAdapterLocalAuthHint | undefined,
  extraBinDirs: string[],
): boolean {
  if (!hint) {
    return false;
  }
  if (hint.commands?.some((cmd) => resolveExecutableInPath(cmd, extraBinDirs) !== undefined)) {
    return true;
  }
  const home = os.homedir();
  if (hint.homeDirs?.some((dir) => existsSync(path.join(home, dir)))) {
    return true;
  }
  if (hint.envVars?.some((key) => Boolean(process.env[key]?.trim()))) {
    return true;
  }
  return false;
}

/**
 * Lightweight local Agent Adapter registry aligning with agentclientprotocol/registry
 * distribution (native binary / npx) without bundling any proprietary LLM or remote proxy.
 */
export class AgentAdapterRegistry {
  private readonly customAdapters = new Map<string, AgentAdapterSpec>();
  private readonly extraBinDirs: string[];

  constructor(
    options: { extraBinDirs?: string[]; initialCustomAdapters?: AgentAdapterSpec[] } = {},
  ) {
    this.extraBinDirs = options.extraBinDirs ?? [];
    for (const adapter of options.initialCustomAdapters ?? []) {
      this.customAdapters.set(adapter.id, adapter);
    }
  }

  registerAdapter(spec: AgentAdapterSpec): void {
    this.customAdapters.set(spec.id, { ...spec, builtin: false });
  }

  removeCustomAdapter(id: string): boolean {
    return this.customAdapters.delete(id);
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
      const localAuthDetected = detectLocalAuth(spec.localAuthHint, this.extraBinDirs);
      const candidates = spec.distribution?.binary?.commands.length
        ? spec.distribution.binary.commands
        : spec.candidateCommands?.length
          ? spec.candidateCommands
          : [spec.command];
      const binaryArgs = spec.distribution?.binary?.args ?? spec.args;

      let resolvedCommand: string | undefined;
      for (const candidate of candidates) {
        resolvedCommand = resolveExecutableInPath(candidate, this.extraBinDirs);
        if (resolvedCommand) {
          break;
        }
      }

      if (resolvedCommand) {
        discovered.push({
          ...spec,
          available: true,
          resolvedCommand,
          resolvedArgs: [...binaryArgs],
          resolutionMode: "binary",
          localAuthDetected,
        });
        continue;
      }

      if (spec.distribution?.npx) {
        const npxPath = resolveExecutableInPath("npx", this.extraBinDirs);
        if (npxPath) {
          discovered.push({
            ...spec,
            available: true,
            resolvedCommand: npxPath,
            resolvedArgs: [
              "-y",
              spec.distribution.npx.package,
              ...(spec.distribution.npx.args ?? []),
            ],
            resolutionMode: "npx-bridge",
            localAuthDetected,
          });
          continue;
        }
      }

      if (spec.npxFallback) {
        const hasTrigger = spec.npxFallback.triggerCommands.some(
          (cmd) => resolveExecutableInPath(cmd, this.extraBinDirs) !== undefined,
        );
        const npxPath = resolveExecutableInPath("npx", this.extraBinDirs);
        if (hasTrigger && npxPath) {
          discovered.push({
            ...spec,
            available: true,
            resolvedCommand: npxPath,
            resolvedArgs: [
              "-y",
              spec.npxFallback.packageName,
              ...(spec.npxFallback.args ?? []),
              ...spec.args,
            ],
            resolutionMode: "npx-bridge",
            localAuthDetected,
          });
          continue;
        }
      }

      discovered.push({
        ...spec,
        available: false,
        resolvedCommand: undefined,
        resolvedArgs: [...spec.args],
        resolutionMode: "unavailable",
        localAuthDetected,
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
