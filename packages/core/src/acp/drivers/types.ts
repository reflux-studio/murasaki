import { execFile } from "node:child_process";
import type * as acp from "@agentclientprotocol/sdk";
import type { AgentProtocol, DiscoveredAgentAdapter, ProviderModelChoice } from "../adapters.js";
import type { AgentPermissionMode, AgentSandboxPolicy } from "../sandbox-guard.js";

export type McpLaunchSpec =
  | {
      transport?: "stdio";
      name: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
    }
  | {
      transport: "http";
      name: string;
      url: string;
      bearerToken?: string;
    };

export interface AcpConfigOptionChoice {
  value: string;
  name: string;
  description?: string;
  group?: string;
}

export interface AcpConfigOptionView {
  id: string;
  name: string;
  description?: string;
  category?: string;
  type: "select" | "boolean";
  currentValue: string | boolean;
  options?: AcpConfigOptionChoice[];
}

export interface AcpToolCallRecord {
  toolCallId: string;
  title: string;
  kind?: string;
  status: string;
  rawInput?: unknown;
  rawOutput?: unknown;
}

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface AcpPermissionRequestInput {
  toolCallId: string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  options: AcpPermissionOption[];
}

export interface AgentTurnInput {
  userText: string;
  renderedText: string;
  blocks: acp.ContentBlock[];
  imagePaths: string[];
  model?: string;
  effort?: string;
}

export interface AgentTurnCallbacks {
  onDelta: (delta: string) => void;
  onThoughtDelta?: (delta: string) => void;
  onToolCall: (record: AcpToolCallRecord) => void;
  onPermissionRequest: (
    request: AcpPermissionRequestInput,
  ) => Promise<acp.RequestPermissionResponse>;
  onConfigOptions: (options: AcpConfigOptionView[]) => void;
  onNativeThreadId: (nativeThreadId: string) => void;
}

export interface AgentTurnResult {
  stopReason: string;
  nativeThreadId?: string;
}

export interface AgentDriverSession {
  readonly protocol: AgentProtocol;
  readonly adapterId: string;
  readonly cwd: string;
  nativeThreadId: string | null;
  configOptions: AcpConfigOptionView[];
  isAlive(): boolean;
  sendTurn(input: AgentTurnInput, callbacks: AgentTurnCallbacks): Promise<AgentTurnResult>;
  setConfigOption(configId: string, value: string | boolean): Promise<AcpConfigOptionView[]>;
  setPermissionMode?(mode: AgentPermissionMode): void;
  setSandboxPolicy?(policy: AgentSandboxPolicy): void;
  cancelTurn(): Promise<void>;
  dispose(): Promise<void>;
}

export interface AgentDriverContext {
  adapter: DiscoveredAgentAdapter;
  cwd: string;
  env: NodeJS.ProcessEnv;
  mcpServer?: McpLaunchSpec;
  priorNativeThreadId?: string | null;
  model?: string;
  effort?: string;
  sandboxPolicy?: AgentSandboxPolicy;
}

/**
 * Strict LF-delimited JSON line reader (never splits on U+2028/U+2029 like Node readline).
 */
export function createJsonLineParser(
  onLine: (line: string) => void,
): (chunk: Buffer | string) => void {
  let buffer = "";
  return (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      let line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        onLine(trimmed);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  };
}

/**
 * Build AcpConfigOptionView entries from a provider's discovered model catalog.
 */
export function buildModelAndEffortConfigOptions(
  models: ProviderModelChoice[],
  selectedModel?: string,
  selectedEffort?: string,
): AcpConfigOptionView[] {
  const options: AcpConfigOptionView[] = [];
  if (models.length === 0) {
    return options;
  }

  const activeModel =
    models.find((m) => m.value === selectedModel) ?? models.find((m) => m.isDefault) ?? models[0];
  if (!activeModel) {
    return options;
  }

  options.push({
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: activeModel.value,
    options: models.map((m) => ({
      value: m.value,
      name: m.name,
      description: m.description,
      group: m.group,
    })),
  });

  const efforts = activeModel.efforts ?? [];
  if (efforts.length > 0) {
    const activeEffort =
      efforts.find((e) => e.value === selectedEffort) ??
      efforts.find((e) => e.value === activeModel.defaultEffort) ??
      efforts[0];
    if (activeEffort) {
      options.push({
        id: "reasoning_effort",
        name: "Reasoning",
        category: "thought_level",
        type: "select",
        currentValue: activeEffort.value,
        options: efforts.map((e) => ({
          value: e.value,
          name: e.name,
          description: e.description,
        })),
      });
    }
  }

  return options;
}

/**
 * Run `<executable> --version` cleanly with a short timeout and extract semver-like version text.
 */
export function probeBinaryVersion(
  executable: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = 3500,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(executable, ["--version"], { env, timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        resolve(undefined);
        return;
      }
      const combined = `${stdout ?? ""}\n${stderr ?? ""}`;
      const match = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(combined);
      resolve(match?.[1] ?? (combined.trim().split(/\r?\n/)[0]?.slice(0, 48) || undefined));
    });
  });
}
