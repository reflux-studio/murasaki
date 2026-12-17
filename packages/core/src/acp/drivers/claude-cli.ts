import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GovernanceError } from "../../errors.js";
import { inferImageMimeType } from "../../infra/image-utils.js";
import {
  buildAugmentedChildEnv,
  CLAUDE_CURATED_MODELS,
  type DiscoveredAgentAdapter,
  detectCredentialOrEnvAuth,
  type ProviderProbeSnapshot,
} from "../adapters.js";
import type { AgentSandboxPolicy } from "../sandbox-guard.js";
import { classifySubagentToolCall } from "./subagent-classifier.js";
import {
  type AcpConfigOptionView,
  type AgentDriverContext,
  type AgentDriverSession,
  type AgentTurnCallbacks,
  type AgentTurnInput,
  type AgentTurnResult,
  buildModelAndEffortConfigOptions,
  createJsonLineParser,
  probeBinaryVersion,
} from "./types.js";

/**
 * Probe locally installed `claude` CLI for version and auth status without launching a full turn.
 */
export async function probeClaudeAdapter(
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
  const env = buildAugmentedChildEnv(adapter.env, [path.dirname(adapter.resolvedCommand)]);
  const version = await probeBinaryVersion(adapter.resolvedCommand, env);
  const hasAuth = detectCredentialOrEnvAuth(adapter.localAuthHint, adapter.env);
  return {
    adapterId: adapter.id,
    version,
    authStatus: hasAuth ? "ready" : "auth-needed",
    models: CLAUDE_CURATED_MODELS.map((m) => ({
      ...m,
      efforts: m.efforts ? m.efforts.map((e) => ({ ...e })) : undefined,
      inputModalities: m.inputModalities ? [...m.inputModalities] : undefined,
    })),
    defaultModel: CLAUDE_CURATED_MODELS.find((m) => m.isDefault)?.value ?? "claude-sonnet-4-6",
    probedAt,
  };
}

/**
 * Native Claude Code CLI driver using headless `claude -p --output-format stream-json --verbose`
 * with `--resume <sessionId>` continuity across turns.
 */
export class ClaudeCliDriverSession implements AgentDriverSession {
  readonly protocol = "claude-cli" as const;
  readonly adapterId: string;
  readonly cwd: string;
  nativeThreadId: string | null;
  configOptions: AcpConfigOptionView[];

  private readonly executable: string;
  private readonly baseArgs: string[];
  private readonly env: NodeJS.ProcessEnv;
  private sandboxPolicy?: AgentSandboxPolicy;
  private readonly mcpConfigPath?: string;
  private selectedModel?: string;
  private selectedEffort?: string;
  private activeChild: ChildProcessWithoutNullStreams | null = null;
  private cancelledCurrentTurn = false;
  private alive = true;

  constructor(context: AgentDriverContext) {
    this.adapterId = context.adapter.id;
    this.cwd = context.cwd;
    this.executable = context.adapter.resolvedCommand ?? context.adapter.command;
    this.baseArgs = context.adapter.resolvedArgs ?? [];
    this.env = context.env;
    this.sandboxPolicy = context.sandboxPolicy;
    if (context.mcpServer) {
      const cfgPath = path.join(
        os.tmpdir(),
        `murasaki-claude-mcp-${randomUUID().slice(0, 8)}.json`,
      );
      const serverEntry =
        context.mcpServer.transport === "http"
          ? {
              type: "http",
              url: context.mcpServer.url,
              ...(context.mcpServer.bearerToken
                ? { headers: { Authorization: `Bearer ${context.mcpServer.bearerToken}` } }
                : {}),
            }
          : {
              type: "stdio",
              command: context.mcpServer.command,
              args: context.mcpServer.args,
              ...(context.mcpServer.env ? { env: context.mcpServer.env } : {}),
            };
      try {
        writeFileSync(
          cfgPath,
          JSON.stringify({ mcpServers: { [context.mcpServer.name]: serverEntry } }, null, 2),
          "utf8",
        );
        this.mcpConfigPath = cfgPath;
      } catch {
        // Non-fatal if tmpdir is unwritable
      }
    }
    this.nativeThreadId = context.priorNativeThreadId ?? null;
    this.selectedModel = context.model ?? context.adapter.defaultModel;
    this.selectedEffort = context.effort ?? context.adapter.defaultEffort;
    const models =
      context.adapter.models.length > 0 ? context.adapter.models : CLAUDE_CURATED_MODELS;
    this.configOptions = buildModelAndEffortConfigOptions(
      models,
      this.selectedModel,
      this.selectedEffort,
    );
  }

  isAlive(): boolean {
    return this.alive;
  }

  setSandboxPolicy(policy: AgentSandboxPolicy): void {
    this.sandboxPolicy = policy;
  }

  async sendTurn(input: AgentTurnInput, callbacks: AgentTurnCallbacks): Promise<AgentTurnResult> {
    if (!this.alive) {
      throw new GovernanceError("ACP_SESSION_NOT_FOUND", "Claude CLI session has been disposed.");
    }
    if (input.model) {
      this.selectedModel = input.model;
    }
    if (input.effort) {
      this.selectedEffort = input.effort;
    }

    // Dual-track multimodal input: use native stream-json image blocks when valid images are attached
    const nativeImageBlocks: Array<{
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    }> = [];
    const fallbackImagePaths: string[] = [];
    const MAX_NATIVE_IMAGE_BYTES = 5 * 1024 * 1024;
    for (const imgPath of input.imagePaths) {
      try {
        if (existsSync(imgPath)) {
          const info = statSync(imgPath);
          if (info.isFile() && info.size > 0 && info.size <= MAX_NATIVE_IMAGE_BYTES) {
            const mediaType = inferImageMimeType(imgPath) ?? "image/png";
            const data = readFileSync(imgPath).toString("base64");
            nativeImageBlocks.push({
              type: "image",
              source: { type: "base64", media_type: mediaType, data },
            });
            continue;
          }
        }
      } catch {
        // Fall back to path reference below
      }
      fallbackImagePaths.push(imgPath);
    }
    const useStreamJsonInput = nativeImageBlocks.length > 0;

    const args = [
      ...this.baseArgs,
      "-p",
      ...(useStreamJsonInput ? ["--input-format", "stream-json"] : []),
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
    ];
    if (this.nativeThreadId) {
      args.push("--resume", this.nativeThreadId);
    }
    if (this.selectedModel) {
      args.push("--model", this.selectedModel);
    }
    if (this.mcpConfigPath) {
      args.push("--mcp-config", this.mcpConfigPath);
    }
    if (this.sandboxPolicy?.isBaseline || this.sandboxPolicy?.permissionMode === "ask") {
      args.push("--permission-mode", "plan");
      args.push("--disallowedTools", "Edit,Write,MultiEdit,NotebookEdit,Bash");
    }
    const extraReadDirs = (this.sandboxPolicy?.allowedReadRoots ?? []).filter(
      (dir) => dir && dir !== this.cwd && existsSync(dir),
    );
    for (const dir of extraReadDirs) {
      args.push("--add-dir", dir);
    }

    this.cancelledCurrentTurn = false;
    const child = spawn(this.executable, args, {
      cwd: this.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: this.env,
    });
    this.activeChild = child;

    let stderrTail = "";
    let sawStreamingDelta = false;
    let resolvedSessionId: string | undefined = this.nativeThreadId ?? undefined;

    return new Promise<AgentTurnResult>((resolve, reject) => {
      const feedLine = createJsonLineParser((line) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line) as Record<string, unknown>;
        } catch {
          return;
        }

        if (typeof msg.session_id === "string" && msg.session_id) {
          resolvedSessionId = msg.session_id;
          this.nativeThreadId = msg.session_id;
          callbacks.onNativeThreadId(msg.session_id);
        }

        const type = typeof msg.type === "string" ? msg.type : "";
        if (type === "stream_event") {
          const ev = msg.event as Record<string, unknown> | undefined;
          if (ev?.type === "content_block_delta") {
            const delta = ev.delta as Record<string, unknown> | undefined;
            if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text) {
              sawStreamingDelta = true;
              callbacks.onDelta(delta.text);
            } else if (
              delta?.type === "thinking_delta" &&
              typeof delta.thinking === "string" &&
              delta.thinking
            ) {
              callbacks.onThoughtDelta?.(delta.thinking);
            }
          }
          return;
        }

        if (type === "assistant") {
          const message = msg.message as Record<string, unknown> | undefined;
          const content = Array.isArray(message?.content) ? message.content : [];
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            const b = block as Record<string, unknown>;
            if (
              b.type === "thinking" &&
              typeof b.thinking === "string" &&
              b.thinking &&
              !sawStreamingDelta
            ) {
              callbacks.onThoughtDelta?.(b.thinking);
            } else if (b.type === "text" && typeof b.text === "string" && !sawStreamingDelta) {
              callbacks.onDelta(b.text);
            } else if (b.type === "tool_use") {
              const rawName = typeof b.name === "string" ? b.name : "tool";
              const sub = classifySubagentToolCall(rawName, b.input);
              callbacks.onToolCall({
                toolCallId: typeof b.id === "string" ? b.id : `tool-${randomUUID().slice(0, 8)}`,
                title: sub.isSubagent ? (sub.roleTitle ?? rawName) : rawName,
                kind: sub.isSubagent ? "subagent" : "tool",
                status: "in_progress",
                rawInput: b.input,
              });
            }
          }
          return;
        }

        if (type === "user") {
          const message = msg.message as Record<string, unknown> | undefined;
          const content = Array.isArray(message?.content) ? message.content : [];
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            const b = block as Record<string, unknown>;
            if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
              callbacks.onToolCall({
                toolCallId: b.tool_use_id,
                title: b.tool_use_id,
                status: b.is_error === true ? "failed" : "completed",
                rawOutput: b.content,
              });
            }
          }
          return;
        }

        if (type === "result") {
          if (typeof msg.result === "string" && msg.result && !sawStreamingDelta) {
            callbacks.onDelta(msg.result);
          }
        }
      });

      child.stdout.on("data", feedLine);
      child.stderr.on("data", (chunk: Buffer | string) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-4096);
      });
      child.on("error", (err) => {
        this.activeChild = null;
        reject(
          new GovernanceError(
            "ACP_CONNECT_FAILED",
            `Failed to launch Claude Code CLI "${this.executable}": ${err.message}`,
          ),
        );
      });
      child.on("exit", (code, signal) => {
        this.activeChild = null;
        if (this.cancelledCurrentTurn) {
          resolve({ stopReason: "cancelled", nativeThreadId: resolvedSessionId });
          return;
        }
        if (code === 0) {
          resolve({ stopReason: "end_turn", nativeThreadId: resolvedSessionId });
          return;
        }
        reject(
          new GovernanceError(
            "ACP_CONNECT_FAILED",
            `Claude Code CLI exited with code=${code ?? "null"} signal=${signal ?? "none"}${
              stderrTail.trim() ? `: ${stderrTail.trim()}` : ""
            }`,
          ),
        );
      });

      if (useStreamJsonInput) {
        const fallbackHeader =
          fallbackImagePaths.length > 0
            ? `[Additional Reference Images — inspect via Read tool]\n${fallbackImagePaths.map((p) => `- ${p}`).join("\n")}\n\n`
            : "";
        const envelope = {
          type: "user",
          message: {
            role: "user",
            content: [
              ...nativeImageBlocks,
              { type: "text", text: `${fallbackHeader}${input.renderedText}` },
            ],
          },
        };
        child.stdin.end(`${JSON.stringify(envelope)}\n`);
      } else {
        const imageHeader =
          fallbackImagePaths.length > 0
            ? `[Attached Reference Images — inspect first via Read tool]\n${fallbackImagePaths.map((p) => `- ${p}`).join("\n")}\n\n`
            : "";
        child.stdin.end(`${imageHeader}${input.renderedText}\n`);
      }
    });
  }

  async setConfigOption(configId: string, value: string | boolean): Promise<AcpConfigOptionView[]> {
    const strVal = String(value);
    if (configId === "model") {
      this.selectedModel = strVal;
    } else if (configId === "reasoning_effort") {
      this.selectedEffort = strVal;
    }
    this.configOptions = this.configOptions.map((opt) =>
      opt.id === configId ? { ...opt, currentValue: strVal } : opt,
    );
    return this.configOptions;
  }

  async cancelTurn(): Promise<void> {
    if (!this.activeChild || this.activeChild.exitCode !== null) {
      return;
    }
    this.cancelledCurrentTurn = true;
    const child = this.activeChild;
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (child.exitCode === null && !child.killed) {
          child.kill("SIGKILL");
        }
        resolve();
      }, 600);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async dispose(): Promise<void> {
    this.alive = false;
    await this.cancelTurn();
    if (this.mcpConfigPath) {
      await rm(this.mcpConfigPath, { force: true }).catch(() => undefined);
    }
  }
}
