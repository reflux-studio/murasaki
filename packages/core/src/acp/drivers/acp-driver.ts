import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { GovernanceError, SandboxBoundaryError } from "../../errors.js";
import { writeFileAtomic } from "../../infra/atomic-file.js";
import { isSafeImageFile } from "../../infra/image-utils.js";
import {
  buildAugmentedChildEnv,
  type DiscoveredAgentAdapter,
  type ProviderModelChoice,
  type ProviderProbeSnapshot,
} from "../adapters.js";
import { type AgentSandboxPolicy, resolveInsideAllowedRoots } from "../sandbox-guard.js";
import { classifySubagentToolCall } from "./subagent-classifier.js";
import {
  type AcpConfigOptionChoice,
  type AcpConfigOptionView,
  type AcpToolCallRecord,
  type AgentDriverContext,
  type AgentDriverSession,
  type AgentTurnCallbacks,
  type AgentTurnInput,
  type AgentTurnResult,
  probeBinaryVersion,
} from "./types.js";

function resolveInsideSandbox(
  allowedRoots: string[],
  defaultRoot: string,
  targetPath: string,
): string {
  const checked = resolveInsideAllowedRoots(allowedRoots, defaultRoot, targetPath);
  if (!checked.ok) {
    throw new SandboxBoundaryError(checked.reason);
  }
  return checked.absPath;
}

export function normalizeConfigOptions(
  rawOptions: unknown,
  legacyModels?: unknown,
): AcpConfigOptionView[] {
  const result: AcpConfigOptionView[] = [];
  if (Array.isArray(rawOptions)) {
    for (const entry of rawOptions) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      const name = typeof rec.name === "string" ? rec.name.trim() : id;
      if (!id) continue;
      const category = typeof rec.category === "string" ? rec.category : undefined;
      const description = typeof rec.description === "string" ? rec.description : undefined;
      if (rec.type === "boolean") {
        result.push({
          id,
          name,
          description,
          category,
          type: "boolean",
          currentValue: Boolean(rec.currentValue),
        });
      } else if (rec.type === "select") {
        const choices: AcpConfigOptionChoice[] = [];
        const rawList = Array.isArray(rec.options) ? rec.options : [];
        for (const item of rawList) {
          if (!item || typeof item !== "object") continue;
          const itemRec = item as Record<string, unknown>;
          if (Array.isArray(itemRec.options)) {
            const groupLabel = typeof itemRec.name === "string" ? itemRec.name : undefined;
            for (const nested of itemRec.options) {
              if (!nested || typeof nested !== "object") continue;
              const nRec = nested as Record<string, unknown>;
              if (typeof nRec.value === "string") {
                choices.push({
                  value: nRec.value,
                  name: typeof nRec.name === "string" ? nRec.name : nRec.value,
                  description: typeof nRec.description === "string" ? nRec.description : undefined,
                  group: groupLabel,
                });
              }
            }
          } else if (typeof itemRec.value === "string") {
            choices.push({
              value: itemRec.value,
              name: typeof itemRec.name === "string" ? itemRec.name : itemRec.value,
              description:
                typeof itemRec.description === "string" ? itemRec.description : undefined,
            });
          }
        }
        result.push({
          id,
          name,
          description,
          category,
          type: "select",
          currentValue:
            typeof rec.currentValue === "string" ? rec.currentValue : (choices[0]?.value ?? ""),
          options: choices,
        });
      }
    }
  }

  if (
    !result.some((opt) => opt.category === "model") &&
    legacyModels &&
    typeof legacyModels === "object"
  ) {
    const mRec = legacyModels as Record<string, unknown>;
    const avail = Array.isArray(mRec.availableModels) ? mRec.availableModels : [];
    const choices: AcpConfigOptionChoice[] = [];
    for (const item of avail) {
      if (!item || typeof item !== "object") continue;
      const iRec = item as Record<string, unknown>;
      if (typeof iRec.modelId === "string") {
        choices.push({
          value: iRec.modelId,
          name: typeof iRec.name === "string" ? iRec.name : iRec.modelId,
          description: typeof iRec.description === "string" ? iRec.description : undefined,
        });
      }
    }
    if (choices.length > 0) {
      result.unshift({
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue:
          typeof mRec.currentModelId === "string" ? mRec.currentModelId : (choices[0]?.value ?? ""),
        options: choices,
      });
    }
  }

  return result;
}

export function extractModelsFromConfigOptions(configOptions: AcpConfigOptionView[]): {
  models: ProviderModelChoice[];
  defaultModel?: string;
} {
  const modelOpt = configOptions.find((o) => o.category === "model" || o.id === "model");
  const thoughtOpt = configOptions.find(
    (o) => o.category === "thought_level" || o.id === "reasoning_effort" || o.id === "thinking",
  );
  if (!modelOpt?.options?.length) {
    return { models: [] };
  }
  const efforts = thoughtOpt?.options?.map((e) => ({
    value: e.value,
    name: e.name,
    description: e.description,
  }));
  const defaultEffort =
    typeof thoughtOpt?.currentValue === "string" ? thoughtOpt.currentValue : undefined;
  const defaultModel =
    typeof modelOpt.currentValue === "string" ? modelOpt.currentValue : modelOpt.options[0]?.value;
  return {
    models: modelOpt.options.map((choice) => ({
      value: choice.value,
      name: choice.name,
      description: choice.description,
      group: choice.group,
      efforts: efforts?.length ? efforts : undefined,
      defaultEffort,
      isDefault: choice.value === defaultModel,
    })),
    defaultModel,
  };
}

/**
 * Probe ACP binaries (`opencode`, `agy`, `dsh`, `gemini`, custom) via `--version` plus a bounded
 * `initialize` + `session/new` handshake to discover models and reasoning efforts.
 */
export async function probeAcpAdapter(
  adapter: DiscoveredAgentAdapter,
): Promise<ProviderProbeSnapshot> {
  const probedAt = new Date().toISOString();
  if (!adapter.available || !adapter.resolvedCommand) {
    return {
      adapterId: adapter.id,
      authStatus: "not-installed",
      models: [],
      probedAt,
    };
  }
  const executable = adapter.resolvedCommand;
  const spawnArgs = adapter.resolvedArgs ?? adapter.args;
  const env = buildAugmentedChildEnv(adapter.env, [path.dirname(executable)]);
  let version =
    adapter.resolutionMode === "binary" ? await probeBinaryVersion(executable, env) : undefined;

  let models = adapter.models;
  let defaultModel = adapter.defaultModel;
  let authStatus: ProviderProbeSnapshot["authStatus"] =
    adapter.localAuthDetected || adapter.resolutionMode === "binary" ? "ready" : "auth-needed";

  const child = spawn(executable, spawnArgs, {
    cwd: os.tmpdir(),
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });

  const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
      promise.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });

  let connection: ReturnType<ReturnType<typeof acp.client>["connect"]> | null = null;
  try {
    const output = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const streamInput = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const stream = acp.ndJsonStream(output, streamInput);
    const clientApp = acp
      .client({ name: "murasaki-probe" })
      .onRequest(acp.methods.client.session.requestPermission, async () => ({
        outcome: { outcome: "cancelled" },
      }))
      .onNotification(acp.methods.client.session.update, async () => {});

    connection = clientApp.connect(stream);

    const initRes = (await withTimeout(
      connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: {
          name: "murasaki-probe",
          title: "Murasaki Probe",
          version: "0.1.0",
        },
        clientCapabilities: {},
      }),
      10_000,
      "initialize",
    )) as { agentInfo?: { version?: string } } | undefined;

    if (!version && initRes?.agentInfo?.version) {
      version = initRes.agentInfo.version;
    }

    const sessionRes = await withTimeout(
      connection.agent.request(acp.methods.agent.session.new, {
        cwd: os.tmpdir(),
        mcpServers: [],
      }),
      12_000,
      "session/new",
    );

    authStatus = "ready";
    const configOptions = normalizeConfigOptions(
      sessionRes.configOptions,
      (sessionRes as Record<string, unknown>).models,
    );
    const extracted = extractModelsFromConfigOptions(configOptions);
    if (extracted.models.length > 0) {
      models = extracted.models;
      defaultModel = extracted.defaultModel;
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (
      msg.includes("auth") ||
      msg.includes("login") ||
      msg.includes("unauthorized") ||
      msg.includes("401")
    ) {
      authStatus = "auth-needed";
    }
  } finally {
    try {
      connection?.close();
    } catch {
      // ignore close errors
    }
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && !child.killed) {
          child.kill("SIGKILL");
        }
      }, 400);
      killTimer.unref();
    }
  }

  return {
    adapterId: adapter.id,
    version,
    authStatus,
    models,
    defaultModel,
    probedAt,
  };
}

/**
 * Standard JSON-RPC 2.0 stdio ACP driver using `@agentclientprotocol/sdk`.
 * Powers OpenCode, Antigravity (`agy`), DeepSeek Harness (`dsh`), Gemini CLI, and custom ACP agents.
 */
export class GenericAcpDriverSession implements AgentDriverSession {
  readonly protocol = "acp" as const;
  readonly adapterId: string;
  readonly cwd: string;
  nativeThreadId: string | null;
  configOptions: AcpConfigOptionView[];

  private readonly child: ChildProcessWithoutNullStreams;
  private readonly connection: acp.ClientConnection;
  private readonly waitForPendingUpdates: () => Promise<void>;
  private readonly supportsImageBlocks: boolean;
  private sandboxPolicy?: AgentSandboxPolicy;
  private activeCallbacks: AgentTurnCallbacks | null = null;
  private onUnexpectedExit?: () => void;

  private constructor(params: {
    adapterId: string;
    cwd: string;
    sessionId: string;
    child: ChildProcessWithoutNullStreams;
    connection: acp.ClientConnection;
    waitForPendingUpdates: () => Promise<void>;
    supportsImageBlocks: boolean;
    configOptions: AcpConfigOptionView[];
    sandboxPolicy?: AgentSandboxPolicy;
    onBindCallbacks: (getter: () => AgentTurnCallbacks | null) => void;
    onBindSandboxPolicy: (getter: () => AgentSandboxPolicy | undefined) => void;
    onBindExit: (fn: () => void) => void;
  }) {
    this.adapterId = params.adapterId;
    this.cwd = params.cwd;
    this.nativeThreadId = params.sessionId;
    this.child = params.child;
    this.connection = params.connection;
    this.waitForPendingUpdates = params.waitForPendingUpdates;
    this.supportsImageBlocks = params.supportsImageBlocks;
    this.sandboxPolicy = params.sandboxPolicy;
    this.configOptions = params.configOptions;
    params.onBindCallbacks(() => this.activeCallbacks);
    params.onBindSandboxPolicy(() => this.sandboxPolicy);
    params.onBindExit(() => {
      this.onUnexpectedExit?.();
    });
  }

  setSandboxPolicy(policy: AgentSandboxPolicy): void {
    this.sandboxPolicy = policy;
  }

  setOnUnexpectedExit(fn: () => void): void {
    this.onUnexpectedExit = fn;
  }

  static async create(
    context: AgentDriverContext,
    onConfigOptionsChanged?: (options: AcpConfigOptionView[]) => void,
  ): Promise<GenericAcpDriverSession> {
    const adapter = context.adapter;
    const executable = adapter.resolvedCommand ?? adapter.command;
    const spawnArgs = adapter.resolvedArgs ?? adapter.args;

    const child = spawn(executable, spawnArgs, {
      cwd: context.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: context.env,
    });

    const procState: {
      stderr: string;
      spawnError: Error | null;
      exitInfo: { code: number | null; signal: NodeJS.Signals | null } | null;
    } = {
      stderr: "",
      spawnError: null,
      exitInfo: null,
    };

    child.stderr.on("data", (chunk: Buffer | string) => {
      procState.stderr = (procState.stderr + chunk.toString()).slice(-4096);
    });
    child.on("error", (err) => {
      procState.spawnError = err;
    });

    const output = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const streamInput = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const stream = acp.ndJsonStream(output, streamInput);

    let pendingUpdates = 0;
    const updateWaiters: Array<() => void> = [];
    const notifyWaiters = () => {
      if (pendingUpdates <= 0) {
        pendingUpdates = 0;
        for (const w of updateWaiters.splice(0)) {
          w();
        }
      }
    };

    const countedReadable = stream.readable.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          if (
            typeof chunk === "object" &&
            chunk !== null &&
            "method" in chunk &&
            chunk.method === acp.methods.client.session.update
          ) {
            pendingUpdates += 1;
          }
          controller.enqueue(chunk);
        },
      }),
    );
    const trackedStream: acp.Stream = {
      writable: stream.writable,
      readable: countedReadable,
    };

    let getCallbacks: () => AgentTurnCallbacks | null = () => null;
    let getSandboxPolicy: () => AgentSandboxPolicy | undefined = () => context.sandboxPolicy;
    let notifyExit: (() => void) | null = null;
    let driverRef: GenericAcpDriverSession | null = null;

    const clientApp = acp
      .client({ name: "murasaki-workbench" })
      .onRequest(acp.methods.client.session.requestPermission, async (ctx) => {
        const callbacks = getCallbacks();
        if (!callbacks) {
          return { outcome: { outcome: "cancelled" } };
        }
        return callbacks.onPermissionRequest({
          toolCallId: ctx.params.toolCall.toolCallId,
          title: ctx.params.toolCall.title ?? ctx.params.toolCall.toolCallId,
          kind: ctx.params.toolCall.kind ?? undefined,
          rawInput: ctx.params.toolCall.rawInput,
          options: ctx.params.options.map((opt) => ({
            optionId: opt.optionId,
            name: opt.name,
            kind: opt.kind,
          })),
        });
      })
      .onRequest(acp.methods.client.fs.readTextFile, async (ctx) => {
        const policy = getSandboxPolicy();
        const readRoots =
          policy?.allowedReadRoots && policy.allowedReadRoots.length > 0
            ? policy.allowedReadRoots
            : policy?.workspaceRoot
              ? [policy.workspaceRoot]
              : [context.cwd];
        const absPath = resolveInsideSandbox(readRoots, context.cwd, ctx.params.path);
        const content = await readFile(absPath, "utf8");
        return { content };
      })
      .onRequest(acp.methods.client.fs.writeTextFile, async (ctx) => {
        const policy = getSandboxPolicy();
        if (policy?.isBaseline || policy?.permissionMode === "ask") {
          throw new SandboxBoundaryError(
            "Current session is read-only. Open a Draft and allow edits before modifying files.",
          );
        }
        const writeRoots =
          policy && policy.allowedWriteRoots.length > 0 ? policy.allowedWriteRoots : [context.cwd];
        const absPath = resolveInsideSandbox(writeRoots, context.cwd, ctx.params.path);
        if (policy?.permissionMode === "supervised") {
          const callbacks = getCallbacks();
          if (!callbacks) {
            throw new SandboxBoundaryError(
              "Cannot write file without an active session confirmation handler.",
            );
          }
          const permRes = await callbacks.onPermissionRequest({
            toolCallId: `fs-write-${randomUUID().slice(0, 8)}`,
            title: `Write ${ctx.params.path}`,
            kind: "edit",
            rawInput: { path: ctx.params.path },
            options: [
              { optionId: "allow_once", name: "Allow", kind: "allow_once" },
              { optionId: "reject_once", name: "Deny", kind: "reject_once" },
            ],
          });
          if (
            permRes.outcome.outcome !== "selected" ||
            !permRes.outcome.optionId.startsWith("allow")
          ) {
            throw new SandboxBoundaryError(`Write to "${ctx.params.path}" was denied by user.`);
          }
        }
        await mkdir(path.dirname(absPath), { recursive: true });
        await writeFileAtomic(absPath, ctx.params.content);
        return {};
      })
      .onNotification(acp.methods.client.session.update, async (ctx) => {
        try {
          const update = ctx.params.update;
          if (update.sessionUpdate === "config_option_update") {
            const nextOptions = normalizeConfigOptions(
              (update as Record<string, unknown>).configOptions,
            );
            if (nextOptions.length > 0 && driverRef) {
              driverRef.configOptions = nextOptions;
              getCallbacks()?.onConfigOptions(nextOptions);
              onConfigOptionsChanged?.(nextOptions);
            }
            return;
          }

          const callbacks = getCallbacks();
          if (!callbacks) return;

          if (update.sessionUpdate === "agent_thought_chunk" && update.content.type === "text") {
            callbacks.onThoughtDelta?.(update.content.text);
            return;
          }

          if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
            callbacks.onDelta(update.content.text);
            return;
          }

          if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
            const rawTitle = update.title?.trim() ? update.title : "";
            const sub = classifySubagentToolCall(rawTitle || update.kind || "", update.rawInput);
            const record: AcpToolCallRecord = {
              toolCallId: update.toolCallId,
              title: sub.isSubagent ? (sub.roleTitle ?? rawTitle) : rawTitle,
              kind: sub.isSubagent ? "subagent" : (update.kind ?? undefined),
              status:
                update.status ?? (update.sessionUpdate === "tool_call" ? "pending" : "completed"),
              rawInput: update.rawInput,
              rawOutput: update.rawOutput,
            };
            callbacks.onToolCall(record);
          }
        } finally {
          pendingUpdates = Math.max(0, pendingUpdates - 1);
          notifyWaiters();
        }
      });

    const connection = clientApp.connect(trackedStream);

    child.on("exit", (code, signal) => {
      procState.exitInfo = { code, signal };
      notifyExit?.();
    });

    let sessionId = "";
    let configOptions: AcpConfigOptionView[] = [];
    let supportsImageBlocks = false;
    const withInitTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
        promise.then(
          (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          (e) => {
            clearTimeout(timer);
            reject(e);
          },
        );
      });
    try {
      const initRes = (await connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: {
          name: "murasaki-workbench",
          title: "Murasaki Workbench",
          version: "0.1.0",
        },
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: true,
          },
        },
      })) as acp.InitializeResponse | undefined;

      supportsImageBlocks = Boolean(initRes?.agentCapabilities?.promptCapabilities?.image);
      const supportsHttpMcp = Boolean(initRes?.agentCapabilities?.mcpCapabilities?.http);
      const supportsResume = Boolean(
        (initRes?.agentCapabilities as { sessionCapabilities?: { resume?: unknown } } | undefined)
          ?.sessionCapabilities?.resume,
      );
      const supportsLoad = Boolean(initRes?.agentCapabilities?.loadSession);

      const mcpServers: acp.McpServer[] = [];
      if (context.mcpServer) {
        if (context.mcpServer.transport === "http") {
          if (supportsHttpMcp) {
            mcpServers.push({
              type: "http",
              name: context.mcpServer.name,
              url: context.mcpServer.url,
              headers: context.mcpServer.bearerToken
                ? [{ name: "Authorization", value: `Bearer ${context.mcpServer.bearerToken}` }]
                : [],
            });
          }
        } else {
          mcpServers.push({
            name: context.mcpServer.name,
            command: context.mcpServer.command,
            args: context.mcpServer.args,
            env: Object.entries(context.mcpServer.env ?? {}).map(([name, value]) => ({
              name,
              value,
            })),
          });
        }
      }

      let restoredSession = false;
      if (context.priorNativeThreadId && (supportsResume || supportsLoad)) {
        const method = supportsResume
          ? acp.methods.agent.session.resume
          : acp.methods.agent.session.load;
        try {
          const resumedRes = (await withInitTimeout(
            connection.agent.request(method, {
              sessionId: context.priorNativeThreadId,
              cwd: context.cwd,
              mcpServers,
            } as never),
            12_000,
            method,
          )) as { sessionId?: string; configOptions?: unknown; models?: unknown } | undefined;
          sessionId =
            typeof resumedRes?.sessionId === "string" && resumedRes.sessionId
              ? resumedRes.sessionId
              : context.priorNativeThreadId;
          configOptions = normalizeConfigOptions(resumedRes?.configOptions, resumedRes?.models);
          restoredSession = true;
        } catch {
          // Fall back cleanly to session/new if resume/load is rejected or times out
          restoredSession = false;
        }
      }

      if (!restoredSession) {
        const sessionRes = await connection.agent.request(acp.methods.agent.session.new, {
          cwd: context.cwd,
          mcpServers,
        });
        sessionId = sessionRes.sessionId;
        configOptions = normalizeConfigOptions(
          sessionRes.configOptions,
          (sessionRes as Record<string, unknown>).models,
        );
      }
    } catch (error) {
      if (!child.killed) {
        child.kill();
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      const errMsg =
        procState.spawnError?.message ?? (error instanceof Error ? error.message : String(error));
      const exitSummary = procState.exitInfo
        ? ` (exit code=${procState.exitInfo.code ?? "null"}, signal=${procState.exitInfo.signal ?? "none"})`
        : "";
      const stderrSummary = procState.stderr.trim() ? `\nStderr: ${procState.stderr.trim()}` : "";
      throw new GovernanceError(
        "ACP_CONNECT_FAILED",
        `Failed to connect ACP adapter "${adapter.name}" via "${executable} ${spawnArgs.join(" ")}"${exitSummary}: ${errMsg}${stderrSummary}`,
        {
          adapterId: adapter.id,
          executable,
          spawnArgs,
          exitInfo: procState.exitInfo,
          stderr: procState.stderr.trim(),
        },
      );
    }

    const session = new GenericAcpDriverSession({
      adapterId: adapter.id,
      cwd: context.cwd,
      sessionId,
      child,
      connection,
      waitForPendingUpdates: () =>
        pendingUpdates <= 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 200);
              updateWaiters.push(() => {
                clearTimeout(timer);
                resolve();
              });
            }),
      configOptions,
      supportsImageBlocks,
      sandboxPolicy: context.sandboxPolicy,
      onBindCallbacks: (getter) => {
        getCallbacks = getter;
      },
      onBindSandboxPolicy: (getter) => {
        getSandboxPolicy = getter;
      },
      onBindExit: (fn) => {
        notifyExit = fn;
      },
    });
    driverRef = session;

    if (context.model) {
      const modelOpt = configOptions.find((o) => o.category === "model" || o.id === "model");
      if (modelOpt && String(modelOpt.currentValue) !== context.model) {
        await session.setConfigOption(modelOpt.id, context.model).catch(() => undefined);
      }
    }
    if (context.effort) {
      const thoughtOpt = configOptions.find(
        (o) => o.category === "thought_level" || o.id === "reasoning_effort" || o.id === "thinking",
      );
      if (thoughtOpt && String(thoughtOpt.currentValue) !== context.effort) {
        await session.setConfigOption(thoughtOpt.id, context.effort).catch(() => undefined);
      }
    }

    return session;
  }

  isAlive(): boolean {
    return this.child.exitCode === null && !this.child.killed;
  }

  async sendTurn(input: AgentTurnInput, callbacks: AgentTurnCallbacks): Promise<AgentTurnResult> {
    if (!this.nativeThreadId) {
      throw new GovernanceError("ACP_SESSION_NOT_FOUND", "ACP session is not initialized.");
    }
    callbacks.onNativeThreadId(this.nativeThreadId);
    this.activeCallbacks = callbacks;

    const promptBlocks: acp.ContentBlock[] = [...input.blocks];
    if (input.imagePaths.length > 0) {
      const fallbackPaths: string[] = [];
      let attachedImages = 0;
      for (const imgPath of input.imagePaths) {
        const checked = await isSafeImageFile(imgPath);
        if (!checked.ok) {
          fallbackPaths.push(`${imgPath} (skipped: unavailable or >3.5MB)`);
          continue;
        }
        if (this.supportsImageBlocks && attachedImages < 4) {
          const b64 = (await readFile(imgPath)).toString("base64");
          promptBlocks.push({
            type: "image",
            mimeType: checked.mimeType,
            data: b64,
          });
          attachedImages += 1;
        } else {
          fallbackPaths.push(imgPath);
        }
      }
      if (fallbackPaths.length > 0) {
        promptBlocks.push({
          type: "text",
          text: `[Reference images available on disk]:\n${fallbackPaths.map((p) => `- ${p}`).join("\n")}`,
        });
      }
    }

    try {
      const response = await this.connection.agent.request(acp.methods.agent.session.prompt, {
        sessionId: this.nativeThreadId,
        prompt: promptBlocks,
      });
      await this.waitForPendingUpdates();
      return {
        stopReason: response.stopReason,
        nativeThreadId: this.nativeThreadId,
      };
    } finally {
      this.activeCallbacks = null;
    }
  }

  async setConfigOption(configId: string, value: string | boolean): Promise<AcpConfigOptionView[]> {
    if (!this.nativeThreadId) {
      return this.configOptions;
    }

    let actualConfigId = configId;
    if (!this.configOptions.some((o) => o.id === configId)) {
      if (
        configId === "reasoning_effort" ||
        configId === "thinking" ||
        configId === "thought_level"
      ) {
        const thoughtOpt = this.configOptions.find(
          (o) =>
            o.category === "thought_level" ||
            o.id === "reasoning_effort" ||
            o.id === "thought_level" ||
            o.id === "thinking",
        );
        if (thoughtOpt) {
          actualConfigId = thoughtOpt.id;
        }
      } else if (configId === "model") {
        const modelOpt = this.configOptions.find((o) => o.category === "model" || o.id === "model");
        if (modelOpt) {
          actualConfigId = modelOpt.id;
        }
      }
    }

    const reqPayload =
      typeof value === "boolean"
        ? {
            sessionId: this.nativeThreadId,
            configId: actualConfigId,
            type: "boolean" as const,
            value,
          }
        : {
            sessionId: this.nativeThreadId,
            configId: actualConfigId,
            value,
          };

    const res = await this.connection.agent.request(
      acp.methods.agent.session.setConfigOption,
      reqPayload as acp.SetSessionConfigOptionRequest,
    );
    const updated = normalizeConfigOptions((res as Record<string, unknown>)?.configOptions);
    if (updated.length > 0) {
      this.configOptions = updated;
    } else {
      this.configOptions = this.configOptions.map((opt) =>
        opt.id === actualConfigId ? { ...opt, currentValue: value } : opt,
      );
    }
    return this.configOptions;
  }

  async cancelTurn(): Promise<void> {
    if (!this.nativeThreadId || !this.isAlive()) return;
    await this.connection.agent.notify(acp.methods.agent.session.cancel, {
      sessionId: this.nativeThreadId,
    });
  }

  async dispose(): Promise<void> {
    this.activeCallbacks = null;
    this.connection.close();
    if (!this.child.killed && this.child.exitCode === null) {
      this.child.kill("SIGTERM");
    }
  }
}
