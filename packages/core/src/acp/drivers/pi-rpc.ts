import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { GovernanceError } from "../../errors.js";
import {
  buildAugmentedChildEnv,
  type DiscoveredAgentAdapter,
  type ProviderProbeSnapshot,
} from "../adapters.js";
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
 * Probe locally installed `pi` CLI for version and readiness.
 */
export async function probePiAdapter(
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
  return {
    adapterId: adapter.id,
    version,
    authStatus: "ready",
    models: adapter.models,
    defaultModel: adapter.defaultModel,
    probedAt,
  };
}

/**
 * Native Pi RPC driver (`pi --mode rpc`) using strict LF-delimited JSONL framing
 * (never Node `readline`, so U+2028 / U+2029 inside JSON strings are preserved safely).
 */
export class PiRpcDriverSession implements AgentDriverSession {
  readonly protocol = "pi-rpc" as const;
  readonly adapterId: string;
  readonly cwd: string;
  nativeThreadId: string | null;
  configOptions: AcpConfigOptionView[];

  private readonly child: ChildProcessWithoutNullStreams;
  private stderrTail = "";
  private alive = true;
  private nextReqId = 1;
  private activeTurnCallbacks: AgentTurnCallbacks | null = null;
  private activeTurnWaiter: {
    resolve: (res: AgentTurnResult) => void;
    reject: (err: Error) => void;
  } | null = null;
  private cancelledCurrentTurn = false;
  private selectedModel?: string;

  private constructor(context: AgentDriverContext, child: ChildProcessWithoutNullStreams) {
    this.adapterId = context.adapter.id;
    this.cwd = context.cwd;
    this.child = child;
    this.nativeThreadId = context.priorNativeThreadId ?? `pi-${randomUUID().slice(0, 8)}`;
    this.selectedModel = context.model ?? context.adapter.defaultModel;
    this.configOptions = buildModelAndEffortConfigOptions(
      context.adapter.models,
      this.selectedModel,
      context.effort ?? context.adapter.defaultEffort,
    );

    const feedLine = createJsonLineParser((line) => {
      this.handleLine(line);
    });
    this.child.stdout.on("data", feedLine);
    this.child.stderr.on("data", (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-4096);
    });
    this.child.on("error", (err) => {
      this.alive = false;
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      waiter?.reject(
        new GovernanceError("ACP_CONNECT_FAILED", `Pi RPC process error: ${err.message}`),
      );
    });
    this.child.on("exit", (code, signal) => {
      this.alive = false;
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      if (waiter) {
        if (this.cancelledCurrentTurn) {
          waiter.resolve({
            stopReason: "cancelled",
            nativeThreadId: this.nativeThreadId ?? undefined,
          });
        } else {
          waiter.reject(
            new GovernanceError(
              "ACP_CONNECT_FAILED",
              `Pi RPC exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "none"})${
                this.stderrTail.trim() ? `: ${this.stderrTail.trim()}` : ""
              }`,
            ),
          );
        }
      }
    });
  }

  static async create(context: AgentDriverContext): Promise<PiRpcDriverSession> {
    const executable = context.adapter.resolvedCommand ?? context.adapter.command;
    const args = context.adapter.resolvedArgs?.length
      ? [...context.adapter.resolvedArgs]
      : ["--mode", "rpc"];
    if (context.model && !args.includes("--model")) {
      args.push("--model", context.model);
    }

    const child = spawn(executable, args, {
      cwd: context.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: context.env,
    });

    const session = new PiRpcDriverSession(context, child);
    return session;
  }

  isAlive(): boolean {
    return this.alive && this.child.exitCode === null && !this.child.killed;
  }

  private sendCommand(payload: Record<string, unknown>): string {
    const id = `req-${this.nextReqId++}`;
    this.child.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
    return id;
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof msg.type === "string" ? msg.type : "";
    const callbacks = this.activeTurnCallbacks;

    if (type === "response" && msg.success === false && this.activeTurnWaiter) {
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      waiter.reject(new Error(String(msg.error ?? "Pi RPC command failed")));
      return;
    }

    if (!callbacks) {
      return;
    }

    if (type === "message_update") {
      const event = msg.assistantMessageEvent as Record<string, unknown> | undefined;
      if (event?.type === "text_delta" && typeof event.delta === "string" && event.delta) {
        callbacks.onDelta(event.delta);
        return;
      }
      if (event?.type === "thinking_delta" && typeof event.delta === "string" && event.delta) {
        callbacks.onThoughtDelta?.(event.delta);
        return;
      }
      if (typeof msg.delta === "string" && msg.delta) {
        callbacks.onDelta(msg.delta);
        return;
      }
    }

    if (type === "tool_execution_start") {
      const toolCallId =
        typeof msg.toolCallId === "string" ? msg.toolCallId : `pi-tool-${randomUUID().slice(0, 8)}`;
      callbacks.onToolCall({
        toolCallId,
        title: typeof msg.toolName === "string" ? msg.toolName : "tool",
        kind: "tool",
        status: "in_progress",
        rawInput: msg.args,
      });
      return;
    }

    if (type === "tool_execution_end") {
      const toolCallId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
      if (toolCallId) {
        callbacks.onToolCall({
          toolCallId,
          title: typeof msg.toolName === "string" ? msg.toolName : toolCallId,
          kind: "tool",
          status: msg.isError === true ? "failed" : "completed",
          rawOutput: msg.result,
        });
      }
      return;
    }

    if (type === "agent_end" || type === "turn_end") {
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      waiter?.resolve({
        stopReason: this.cancelledCurrentTurn ? "cancelled" : "end_turn",
        nativeThreadId: this.nativeThreadId ?? undefined,
      });
      return;
    }

    if (type === "error") {
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      waiter?.reject(new Error(String(msg.error ?? msg.message ?? "Pi RPC error")));
    }
  }

  async sendTurn(input: AgentTurnInput, callbacks: AgentTurnCallbacks): Promise<AgentTurnResult> {
    if (!this.isAlive()) {
      throw new GovernanceError("ACP_CONNECT_FAILED", "Pi RPC process is not running.");
    }
    if (this.nativeThreadId) {
      callbacks.onNativeThreadId(this.nativeThreadId);
    }
    if (input.model && input.model !== this.selectedModel) {
      await this.setConfigOption("model", input.model);
    }
    this.cancelledCurrentTurn = false;
    this.activeTurnCallbacks = callbacks;
    return new Promise<AgentTurnResult>((resolve, reject) => {
      this.activeTurnWaiter = { resolve, reject };
      this.sendCommand({
        type: "prompt",
        message: input.renderedText,
      });
    });
  }

  async setConfigOption(configId: string, value: string | boolean): Promise<AcpConfigOptionView[]> {
    const strVal = String(value);
    if (configId === "model") {
      this.selectedModel = strVal;
      if (this.isAlive()) {
        this.sendCommand({ type: "set_model", model: strVal });
      }
    }
    this.configOptions = this.configOptions.map((opt) =>
      opt.id === configId ? { ...opt, currentValue: strVal } : opt,
    );
    return this.configOptions;
  }

  async cancelTurn(): Promise<void> {
    if (!this.isAlive()) return;
    this.cancelledCurrentTurn = true;
    this.sendCommand({ type: "abort" });
  }

  async dispose(): Promise<void> {
    this.alive = false;
    if (this.activeTurnWaiter) {
      this.activeTurnWaiter.resolve({
        stopReason: "cancelled",
        nativeThreadId: this.nativeThreadId ?? undefined,
      });
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
    }
    if (this.child.exitCode === null && !this.child.killed) {
      try {
        this.child.stdin.end();
      } catch {
        // ignore
      }
      this.child.kill("SIGTERM");
    }
  }
}
