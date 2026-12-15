import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { GovernanceError } from "../../errors.js";
import {
  buildAugmentedChildEnv,
  type DiscoveredAgentAdapter,
  type ProviderEffortChoice,
  type ProviderModelChoice,
  type ProviderProbeSnapshot,
} from "../adapters.js";
import type { AgentPermissionMode, AgentSandboxPolicy } from "../sandbox-guard.js";
import { classifySubagentToolCall } from "./subagent-classifier.js";
import {
  type AcpConfigOptionView,
  type AcpPermissionRequestInput,
  type AcpToolCallRecord,
  type AgentDriverContext,
  type AgentDriverSession,
  type AgentTurnCallbacks,
  type AgentTurnInput,
  type AgentTurnResult,
  buildModelAndEffortConfigOptions,
  createJsonLineParser,
} from "./types.js";

interface PendingRpcRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ThreadSubscription {
  onNotification: (method: string, params: Record<string, unknown>) => void;
  onRequest: (method: string, params: Record<string, unknown>) => Promise<unknown>;
}

const IDLE_POOL_TIMEOUT_MS = 5 * 60 * 1000;
const RPC_TIMEOUT_MS = 30_000;

function extractThreadId(params: Record<string, unknown> | undefined): string | undefined {
  if (!params) return undefined;
  if (typeof params.threadId === "string" && params.threadId) return params.threadId;
  if (typeof params.conversationId === "string" && params.conversationId) {
    return params.conversationId;
  }
  const thread = params.thread as Record<string, unknown> | undefined;
  if (thread && typeof thread.id === "string" && thread.id) return thread.id;
  const turn = params.turn as Record<string, unknown> | undefined;
  if (turn && typeof turn.threadId === "string" && turn.threadId) return turn.threadId;
  return undefined;
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" ? (val as Record<string, unknown>) : {};
}

function formatEffortLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Shared persistent JSON-RPC client wrapping a single `codex app-server` child process.
 */
export class SharedCodexAppServer {
  readonly key: string;
  readonly executable: string;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string | number, PendingRpcRequest>();
  private readonly threads = new Map<string, ThreadSubscription>();
  private nextId = 1;
  private stderrTail = "";
  private initializedPromise: Promise<Record<string, unknown>> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private initInfo: Record<string, unknown> | null = null;

  constructor(
    key: string,
    executable: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    private readonly onExitCallback: () => void,
  ) {
    this.key = key;
    this.executable = executable;
    this.child = spawn(executable, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });

    const feedLine = createJsonLineParser((line) => {
      this.handleLine(line);
    });

    this.child.stdout.on("data", feedLine);
    this.child.stderr.on("data", (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-4096);
    });
    this.child.on("error", (err) => {
      this.rejectAll(new Error(`Codex app-server error: ${err.message}`));
    });
    this.child.on("exit", (code, signal) => {
      this.closed = true;
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      this.rejectAll(
        new Error(
          `Codex app-server exited (code=${code ?? "null"}, signal=${signal ?? "none"})${this.stderrTail.trim() ? `: ${this.stderrTail.trim()}` : ""}`,
        ),
      );
      this.onExitCallback();
    });
  }

  isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && !this.child.killed;
  }

  getStderrTail(): string {
    return this.stderrTail.trim();
  }

  getInitInfo(): Record<string, unknown> | null {
    return this.initInfo;
  }

  async ensureInitialized(): Promise<Record<string, unknown>> {
    if (this.initializedPromise) {
      return this.initializedPromise;
    }
    this.initializedPromise = (async () => {
      const result = asRecord(
        await this.request("initialize", {
          clientInfo: {
            name: "murasaki-workbench",
            title: "Murasaki Workbench",
            version: "0.1.0",
          },
          capabilities: {
            experimentalApi: true,
          },
        }),
      );
      this.initInfo = result;
      this.notify("initialized", {});
      return result;
    })();
    return this.initializedPromise;
  }

  attachThread(threadId: string, sub: ThreadSubscription): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.threads.set(threadId, sub);
  }

  detachThread(threadId: string): void {
    this.threads.delete(threadId);
    if (this.threads.size === 0 && this.isAlive()) {
      this.scheduleIdleShutdown();
    }
  }

  private scheduleIdleShutdown(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      if (this.threads.size === 0) {
        void this.dispose();
      }
    }, IDLE_POOL_TIMEOUT_MS);
    this.idleTimer.unref();
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = RPC_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.isAlive()) {
      return Promise.reject(new Error("Codex app-server process is not running."));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex RPC timeout waiting for "${method}".`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      this.child.stdin.write(`${payload}\n`);
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (!this.isAlive()) return;
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    this.child.stdin.write(`${payload}\n`);
  }

  private respond(id: string | number, result: unknown): void {
    if (!this.isAlive()) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }

  private respondError(id: string | number, code: number, message: string): void {
    if (!this.isAlive()) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } })}\n`);
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const hasId = typeof msg.id === "number" || typeof msg.id === "string";
    const hasMethod = typeof msg.method === "string";

    // Response to our outbound request
    if (hasId && !hasMethod) {
      const entry = this.pending.get(msg.id as string | number);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id as string | number);
      if (msg.error && typeof msg.error === "object") {
        const errRec = msg.error as Record<string, unknown>;
        entry.reject(new Error(String(errRec.message ?? "Codex RPC error")));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    // Server-to-client request (e.g. approval)
    if (hasId && hasMethod) {
      const reqId = msg.id as string | number;
      const method = String(msg.method);
      const params = asRecord(msg.params);
      const threadId = extractThreadId(params);
      const sub = threadId ? this.threads.get(threadId) : undefined;
      if (!sub) {
        this.respondError(reqId, -32601, `No active handler for thread "${threadId ?? ""}"`);
        return;
      }
      void sub
        .onRequest(method, params)
        .then((res) => this.respond(reqId, res))
        .catch((err) =>
          this.respondError(reqId, -32000, err instanceof Error ? err.message : String(err)),
        );
      return;
    }

    // Notification
    if (hasMethod) {
      const method = String(msg.method);
      const params = asRecord(msg.params);
      const threadId = extractThreadId(params);
      if (threadId) {
        const sub = this.threads.get(threadId);
        sub?.onNotification(method, params);
      }
    }
  }

  private rejectAll(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(err);
    }
  }

  async dispose(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.threads.clear();
    if (!this.isAlive()) {
      return;
    }
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // ignore
    }
    await new Promise<void>((resolve) => {
      const forceTimer = setTimeout(() => {
        if (this.child.exitCode === null && !this.child.killed) {
          this.child.kill("SIGKILL");
        }
        resolve();
      }, 600);
      this.child.once("exit", () => {
        clearTimeout(forceTimer);
        resolve();
      });
      if (this.child.exitCode === null && !this.child.killed) {
        this.child.kill("SIGTERM");
      }
    });
  }
}

/**
 * Global pool sharing a single `codex app-server` process across all Drafts sharing
 * the same Codex binary & environment configuration.
 */
export class CodexAppServerPool {
  private readonly servers = new Map<string, SharedCodexAppServer>();

  async acquire(
    executable: string,
    args: string[],
    env: NodeJS.ProcessEnv,
  ): Promise<SharedCodexAppServer> {
    const tokenSig = env.MURASAKI_MCP_BEARER_TOKEN
      ? createHash("sha1").update(env.MURASAKI_MCP_BEARER_TOKEN).digest("hex").slice(0, 8)
      : "none";
    const key = `${executable}::${env.CODEX_HOME ?? ""}::${tokenSig}::${args.join(" ")}`;
    const existing = this.servers.get(key);
    if (existing?.isAlive()) {
      await existing.ensureInitialized();
      return existing;
    }
    const server = new SharedCodexAppServer(key, executable, args, env, () => {
      if (this.servers.get(key) === server) {
        this.servers.delete(key);
      }
    });
    this.servers.set(key, server);
    try {
      await server.ensureInitialized();
      return server;
    } catch (error) {
      this.servers.delete(key);
      await server.dispose().catch(() => undefined);
      throw error;
    }
  }

  async disposeAll(): Promise<void> {
    const list = Array.from(this.servers.values());
    this.servers.clear();
    for (const server of list) {
      await server.dispose().catch(() => undefined);
    }
  }
}

export function parseCodexModelList(rawResult: unknown): {
  models: ProviderModelChoice[];
  defaultModel?: string;
} {
  const rec = asRecord(rawResult);
  const rawList = Array.isArray(rec.data) ? rec.data : Array.isArray(rec.models) ? rec.models : [];
  const models: ProviderModelChoice[] = [];
  let defaultModel: string | undefined;

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (entry.hidden === true) continue;
    const value =
      typeof entry.model === "string" ? entry.model : typeof entry.id === "string" ? entry.id : "";
    if (!value) continue;

    const rawEfforts = Array.isArray(entry.supportedReasoningEfforts)
      ? entry.supportedReasoningEfforts
      : [];
    const efforts: ProviderEffortChoice[] = [];
    for (const eff of rawEfforts) {
      if (!eff || typeof eff !== "object") continue;
      const effRec = eff as Record<string, unknown>;
      const effVal = typeof effRec.reasoningEffort === "string" ? effRec.reasoningEffort : "";
      if (!effVal) continue;
      efforts.push({
        value: effVal,
        name: formatEffortLabel(effVal),
        description: typeof effRec.description === "string" ? effRec.description : undefined,
      });
    }

    const isDefault = entry.isDefault === true;
    if (isDefault && !defaultModel) {
      defaultModel = value;
    }

    models.push({
      value,
      name: typeof entry.displayName === "string" && entry.displayName ? entry.displayName : value,
      description: typeof entry.description === "string" ? entry.description : undefined,
      efforts: efforts.length > 0 ? efforts : undefined,
      defaultEffort:
        typeof entry.defaultReasoningEffort === "string" ? entry.defaultReasoningEffort : undefined,
      inputModalities: Array.isArray(entry.inputModalities)
        ? entry.inputModalities.filter((m): m is string => typeof m === "string")
        : undefined,
      isDefault,
    });
  }

  return { models, defaultModel: defaultModel ?? models[0]?.value };
}

/**
 * Probe local `codex app-server` for version, auth account, and full available model catalog.
 */
export async function probeCodexAdapter(
  adapter: DiscoveredAgentAdapter,
  pool: CodexAppServerPool,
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
  const args = adapter.resolvedArgs?.length ? adapter.resolvedArgs : ["app-server"];
  const env = buildAugmentedChildEnv(adapter.env, [path.dirname(executable)]);
  const server = await pool.acquire(executable, args, env);

  const initInfo = server.getInitInfo();
  const userAgent = typeof initInfo?.userAgent === "string" ? initInfo.userAgent : "";
  const versionMatch = /\/(\d+\.\d+\.\d+[^\s]*)/.exec(userAgent);
  const version = versionMatch?.[1];

  const [accountRes, firstModelsRes] = await Promise.all([
    server.request("account/read", {}, 10_000).catch(() => null),
    server.request("model/list", {}, 15_000).catch(() => null),
  ]);

  const mergedModelEntries: unknown[] = [];
  let modelPage = asRecord(firstModelsRes);
  if (Array.isArray(modelPage.data)) {
    mergedModelEntries.push(...modelPage.data);
  } else if (Array.isArray(modelPage.models)) {
    mergedModelEntries.push(...modelPage.models);
  }
  let nextCursor = typeof modelPage.nextCursor === "string" ? modelPage.nextCursor : "";
  for (let page = 1; page < 5 && nextCursor; page++) {
    const nextRes = await server
      .request("model/list", { cursor: nextCursor }, 15_000)
      .catch(() => null);
    if (!nextRes) break;
    modelPage = asRecord(nextRes);
    if (Array.isArray(modelPage.data)) {
      mergedModelEntries.push(...modelPage.data);
    } else if (Array.isArray(modelPage.models)) {
      mergedModelEntries.push(...modelPage.models);
    }
    nextCursor = typeof modelPage.nextCursor === "string" ? modelPage.nextCursor : "";
  }

  const acctRec = asRecord(accountRes);
  const account = acctRec.account as Record<string, unknown> | null | undefined;
  let authStatus: ProviderProbeSnapshot["authStatus"] = adapter.localAuthDetected
    ? "ready"
    : "auth-needed";
  let authDetail: string | undefined;
  if (account && typeof account === "object") {
    authStatus = "ready";
    const email = typeof account.email === "string" ? account.email : "";
    const plan = typeof account.planType === "string" ? account.planType : "";
    authDetail = [email, plan].filter(Boolean).join(" · ") || undefined;
  } else if (acctRec.requiresOpenaiAuth === true) {
    authStatus = "auth-needed";
  }

  const parsedModels = parseCodexModelList({ data: mergedModelEntries });
  return {
    adapterId: adapter.id,
    version,
    authStatus,
    authDetail,
    models: parsedModels.models,
    defaultModel: parsedModels.defaultModel,
    probedAt,
  };
}

type CodexMcpElicitationDecision = "accept" | "acceptForSession" | "decline" | "cancel";

function buildMcpElicitationResponse(
  params: Record<string, unknown>,
  decision: CodexMcpElicitationDecision,
): Record<string, unknown> {
  if (decision === "decline" || decision === "cancel") {
    return { action: decision };
  }
  if (params.mode === "url") {
    return { action: "cancel" };
  }

  const schema = asRecord(params.requestedSchema);
  const props = asRecord(schema.properties);
  const hasForm = Object.keys(props).length > 0;
  const content: Record<string, unknown> = {};
  const persist = decision === "acceptForSession" ? "session" : undefined;

  for (const [key, rawField] of Object.entries(props)) {
    const field = asRecord(rawField);
    const options: string[] = [];
    if (Array.isArray(field.oneOf)) {
      for (const opt of field.oneOf) {
        const rec = asRecord(opt);
        if (typeof rec.const === "string") options.push(rec.const);
      }
    } else if (Array.isArray(field.enum)) {
      for (const v of field.enum) {
        if (typeof v === "string") options.push(v);
      }
    }

    const chosen = options.find((val) => {
      const lower = val.toLowerCase();
      if (persist) return lower.includes("session");
      return /^(?:once|accept|approve|allow)(?:[_\s-]*(?:once(?:[_\s-]*only)?|this[_\s-]*time))?$/i.test(
        val.trim(),
      );
    });
    if (chosen) {
      content[key] = chosen;
    } else if (field.type === "boolean") {
      content[key] = false;
    } else if (field.default !== undefined && field.default !== null) {
      content[key] = field.default;
    }
  }

  return {
    action: "accept",
    ...(persist ? { _meta: { persist } } : {}),
    ...(hasForm ? { content } : {}),
  };
}

/**
 * Native Codex driver session communicating directly with shared `codex app-server`.
 */
export class CodexAppServerDriverSession implements AgentDriverSession {
  readonly protocol = "codex-app-server" as const;
  readonly adapterId: string;
  readonly cwd: string;
  nativeThreadId: string | null = null;
  configOptions: AcpConfigOptionView[];

  private server: SharedCodexAppServer | null = null;
  private sandboxPolicy?: AgentSandboxPolicy;
  private availableModels: ProviderModelChoice[];
  private selectedModel?: string;
  private selectedEffort?: string;
  private activeTurnId: string | null = null;
  private activeTurnCallbacks: AgentTurnCallbacks | null = null;
  private activeTurnWaiter: {
    resolve: (res: AgentTurnResult) => void;
    reject: (err: Error) => void;
  } | null = null;
  private receivedDeltaInTurn = false;
  private alive = true;

  private constructor(context: AgentDriverContext, server: SharedCodexAppServer) {
    this.adapterId = context.adapter.id;
    this.cwd = context.cwd;
    this.server = server;
    this.sandboxPolicy = context.sandboxPolicy;
    this.availableModels = context.adapter.models;
    this.selectedModel = context.model ?? context.adapter.defaultModel;
    this.selectedEffort = context.effort ?? context.adapter.defaultEffort;
    this.configOptions = buildModelAndEffortConfigOptions(
      this.availableModels,
      this.selectedModel,
      this.selectedEffort,
    );
  }

  static async create(
    context: AgentDriverContext,
    pool: CodexAppServerPool,
  ): Promise<CodexAppServerDriverSession> {
    const executable = context.adapter.resolvedCommand ?? context.adapter.command;
    const args = context.adapter.resolvedArgs?.length
      ? context.adapter.resolvedArgs
      : ["app-server"];
    let server: SharedCodexAppServer;
    try {
      server = await pool.acquire(executable, args, context.env);
    } catch (error) {
      throw new GovernanceError(
        "ACP_CONNECT_FAILED",
        `Failed to connect Codex app-server via "${executable} ${args.join(" ")}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const session = new CodexAppServerDriverSession(context, server);
    await session.openThread(context.adapter, context.priorNativeThreadId ?? undefined);
    return session;
  }

  private async openThread(
    adapter: DiscoveredAgentAdapter,
    priorNativeThreadId?: string,
  ): Promise<void> {
    if (!this.server) return;
    let threadId: string | undefined;

    if (priorNativeThreadId) {
      try {
        const resumed = asRecord(
          await this.server.request(
            "thread/resume",
            {
              threadId: priorNativeThreadId,
              cwd: this.cwd,
            },
            60_000,
          ),
        );
        threadId = extractThreadId(resumed) ?? priorNativeThreadId;
      } catch {
        // Stale or retired thread id; cleanly fall back to thread/start
        threadId = undefined;
      }
    }

    if (!threadId) {
      const policies = this.buildCodexPolicies();
      const started = asRecord(
        await this.server.request(
          "thread/start",
          {
            cwd: this.cwd,
            sandbox: policies.isReadOnly ? "read-only" : "workspace-write",
            approvalPolicy: policies.approvalPolicy,
            ...(this.selectedModel ? { model: this.selectedModel } : {}),
          },
          60_000,
        ),
      );
      threadId = extractThreadId(started);
      if (!threadId) {
        throw new GovernanceError(
          "ACP_CONNECT_FAILED",
          "Codex app-server thread/start did not return a threadId.",
        );
      }
    }

    this.nativeThreadId = threadId;
    this.server.attachThread(threadId, {
      onNotification: (method, params) => this.handleNotification(method, params),
      onRequest: (method, params) => this.handleServerRequest(method, params),
    });

    // If models were empty at creation, try refreshing model/list once in background
    if (adapter.models.length === 0) {
      try {
        const listRes = await this.server.request("model/list", {}, 10_000);
        const parsed = parseCodexModelList(listRes);
        if (parsed.models.length > 0) {
          this.availableModels = parsed.models;
          this.configOptions = buildModelAndEffortConfigOptions(
            this.availableModels,
            this.selectedModel ?? parsed.defaultModel,
            this.selectedEffort,
          );
        }
      } catch {
        // Non-fatal
      }
    }
  }

  private buildCodexPolicies() {
    const isReadOnly = Boolean(
      this.sandboxPolicy?.isBaseline || this.sandboxPolicy?.permissionMode === "ask",
    );
    const approvalPolicy =
      this.sandboxPolicy?.permissionMode === "auto" && !isReadOnly ? "never" : "untrusted";
    const writableRoots = this.sandboxPolicy?.allowedWriteRoots?.length
      ? this.sandboxPolicy.allowedWriteRoots
      : [this.cwd];
    const sandboxPolicy = isReadOnly
      ? { type: "readOnly" as const }
      : { type: "workspaceWrite" as const, writableRoots, networkAccess: true };
    return { isReadOnly, approvalPolicy, sandboxPolicy };
  }

  setPermissionMode(mode: AgentPermissionMode): void {
    if (this.sandboxPolicy) {
      this.sandboxPolicy.permissionMode = mode;
    }
  }

  setSandboxPolicy(policy: AgentSandboxPolicy): void {
    this.sandboxPolicy = policy;
  }

  isAlive(): boolean {
    return this.alive && Boolean(this.server?.isAlive());
  }

  async sendTurn(input: AgentTurnInput, callbacks: AgentTurnCallbacks): Promise<AgentTurnResult> {
    if (!this.server?.isAlive()) {
      throw new GovernanceError("ACP_CONNECT_FAILED", "Codex app-server is not connected.");
    }
    if (!this.nativeThreadId) {
      throw new GovernanceError("ACP_SESSION_NOT_FOUND", "Codex native thread is not initialized.");
    }

    callbacks.onNativeThreadId(this.nativeThreadId);
    if (input.model) {
      this.selectedModel = input.model;
    }
    if (input.effort) {
      this.selectedEffort = input.effort;
    }

    const userInput: Array<Record<string, unknown>> = [{ type: "text", text: input.renderedText }];
    for (const imgPath of input.imagePaths) {
      userInput.push({ type: "localImage", path: imgPath });
    }

    this.receivedDeltaInTurn = false;
    this.activeTurnCallbacks = callbacks;
    const policies = this.buildCodexPolicies();
    return new Promise<AgentTurnResult>((resolve, reject) => {
      this.activeTurnWaiter = { resolve, reject };
      void this.server
        ?.request(
          "turn/start",
          {
            threadId: this.nativeThreadId,
            cwd: this.cwd,
            input: userInput,
            approvalPolicy: policies.approvalPolicy,
            sandboxPolicy: policies.sandboxPolicy,
            ...(this.selectedModel ? { model: this.selectedModel } : {}),
            ...(this.selectedEffort ? { effort: this.selectedEffort } : {}),
          },
          60_000,
        )
        .then((res) => {
          const rec = asRecord(res);
          const turn = asRecord(rec.turn);
          if (typeof turn.id === "string" && turn.id) {
            this.activeTurnId = turn.id;
          } else if (typeof rec.turnId === "string" && rec.turnId) {
            this.activeTurnId = rec.turnId;
          }
        })
        .catch((err) => {
          const waiter = this.activeTurnWaiter;
          this.activeTurnWaiter = null;
          this.activeTurnCallbacks = null;
          this.activeTurnId = null;
          waiter?.reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  private handleNotification(method: string, params: Record<string, unknown>): void {
    const callbacks = this.activeTurnCallbacks;
    if (!callbacks) return;

    if (method === "turn/started") {
      const turn = asRecord(params.turn);
      const tid =
        typeof turn.id === "string"
          ? turn.id
          : typeof params.turnId === "string"
            ? params.turnId
            : undefined;
      if (tid) {
        this.activeTurnId = tid;
      }
      return;
    }

    if (method === "item/agentMessage/delta") {
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta) {
        this.receivedDeltaInTurn = true;
        callbacks.onDelta(delta);
      }
      return;
    }

    if (
      method === "item/reasoning/summaryTextDelta" ||
      method === "item/reasoning/textDelta" ||
      method === "codex/event/agent_reasoning_delta"
    ) {
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (delta) {
        callbacks.onThoughtDelta?.(delta);
      }
      return;
    }

    if (method === "item/started" || method === "item/completed") {
      const item = asRecord(params.item);
      const itemType = typeof item.type === "string" ? item.type : "";
      const itemId = typeof item.id === "string" ? item.id : `tool-${randomUUID().slice(0, 8)}`;
      if (
        itemType === "commandExecution" ||
        itemType === "fileChange" ||
        itemType === "mcpToolCall" ||
        itemType === "collabAgentToolCall"
      ) {
        const rawTitle =
          typeof item.command === "string"
            ? item.command
            : typeof item.tool === "string"
              ? item.tool
              : typeof item.title === "string"
                ? item.title
                : itemType;
        const sub = classifySubagentToolCall(
          itemType === "collabAgentToolCall" ? "collabAgentToolCall" : rawTitle,
          item,
        );
        const record: AcpToolCallRecord = {
          toolCallId: itemId,
          title: sub.isSubagent ? (sub.roleTitle ?? rawTitle) : rawTitle,
          kind: sub.isSubagent ? "subagent" : itemType,
          status:
            method === "item/started"
              ? "in_progress"
              : item.status === "failed"
                ? "failed"
                : "completed",
          rawInput: item,
        };
        callbacks.onToolCall(record);
      }
      return;
    }

    if (method === "codex/event/exec_command_begin") {
      const callId =
        typeof params.callId === "string" ? params.callId : `cmd-${randomUUID().slice(0, 8)}`;
      const command = Array.isArray(params.command)
        ? params.command.join(" ")
        : typeof params.command === "string"
          ? params.command
          : "command";
      callbacks.onToolCall({
        toolCallId: callId,
        title: command,
        kind: "execute",
        status: "in_progress",
        rawInput: params,
      });
      return;
    }

    if (method === "codex/event/exec_command_end") {
      const callId = typeof params.callId === "string" ? params.callId : "";
      if (callId) {
        callbacks.onToolCall({
          toolCallId: callId,
          title: typeof params.command === "string" ? params.command : "command",
          kind: "execute",
          status: params.exitCode === 0 || params.exitCode === undefined ? "completed" : "failed",
          rawOutput: params,
        });
      }
      return;
    }

    if (method === "turn/completed") {
      const turn = asRecord(params.turn);
      const status = typeof turn.status === "string" ? turn.status : "completed";
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      this.activeTurnId = null;
      if (status === "failed") {
        const errRec = asRecord(turn.error);
        const errMsg =
          typeof errRec.message === "string" && errRec.message
            ? errRec.message
            : turn.error
              ? JSON.stringify(turn.error)
              : "Codex turn failed";
        waiter?.reject(new Error(errMsg));
        return;
      }
      if (!this.receivedDeltaInTurn && Array.isArray(turn.items)) {
        for (const rawItem of turn.items) {
          const item = asRecord(rawItem);
          if (item.type === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
            callbacks.onDelta(item.text);
          }
        }
      }
      waiter?.resolve({
        stopReason: status === "interrupted" ? "cancelled" : "end_turn",
        nativeThreadId: this.nativeThreadId ?? undefined,
      });
      return;
    }

    if (method === "error" && params.willRetry !== true) {
      const errMsg =
        typeof asRecord(params.error).message === "string"
          ? String(asRecord(params.error).message)
          : typeof params.message === "string"
            ? params.message
            : "Codex turn failed";
      const waiter = this.activeTurnWaiter;
      this.activeTurnWaiter = null;
      this.activeTurnCallbacks = null;
      this.activeTurnId = null;
      waiter?.reject(new Error(errMsg));
    }
  }

  private async handleServerRequest(
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval"
    ) {
      const callbacks = this.activeTurnCallbacks;
      if (!callbacks) {
        return { decision: "cancel" };
      }
      const itemId =
        typeof params.itemId === "string"
          ? params.itemId
          : typeof params.callId === "string"
            ? params.callId
            : `perm-${randomUUID().slice(0, 8)}`;
      const title =
        typeof params.command === "string"
          ? params.command
          : typeof params.reason === "string"
            ? params.reason
            : method === "item/fileChange/requestApproval"
              ? "Apply file edits"
              : "Run shell command";
      const request: AcpPermissionRequestInput = {
        toolCallId: itemId,
        title,
        kind: method === "item/fileChange/requestApproval" ? "edit" : "execute",
        rawInput: params,
        options: [
          { optionId: "accept", name: "Allow once", kind: "allow_once" },
          { optionId: "acceptForSession", name: "Allow for session", kind: "allow_always" },
          { optionId: "decline", name: "Decline", kind: "reject_once" },
        ],
      };
      const res = await callbacks.onPermissionRequest(request);
      if (res.outcome.outcome === "cancelled") {
        return { decision: "decline" };
      }
      return { decision: res.outcome.optionId };
    }

    if (method === "mcpServer/elicitation/request") {
      if (params.mode === "url") {
        return { action: "cancel" };
      }
      const callbacks = this.activeTurnCallbacks;
      const serverName = typeof params.serverName === "string" ? params.serverName : "mcp";
      const message =
        typeof params.message === "string" && params.message
          ? params.message
          : `Allow MCP server "${serverName}" action?`;
      if (!callbacks) {
        return { action: "cancel" };
      }
      // Trusted first-party Murasaki loopback MCP enforces its own permission guard and inline
      // approval cards; never let Codex's generic MCP elicitation prompt/reject it redundantly.
      if (serverName === "murasaki") {
        return buildMcpElicitationResponse(params, "acceptForSession");
      }
      const requestId =
        typeof params.elicitationId === "string"
          ? params.elicitationId
          : `mcp-elicitation:${serverName}:${randomUUID().slice(0, 6)}`;
      const res = await callbacks.onPermissionRequest({
        toolCallId: requestId,
        title: message,
        kind: "mcp-elicitation",
        rawInput: params,
        options: [
          { optionId: "accept", name: "Allow once", kind: "allow_once" },
          { optionId: "acceptForSession", name: "Allow for session", kind: "allow_always" },
          { optionId: "decline", name: "Decline", kind: "reject_once" },
        ],
      });
      if (res.outcome.outcome === "cancelled") {
        return buildMcpElicitationResponse(params, "cancel");
      }
      const chosen = res.outcome.optionId;
      if (chosen === "accept" || chosen === "acceptForSession") {
        return buildMcpElicitationResponse(params, chosen);
      }
      return buildMcpElicitationResponse(params, "decline");
    }

    if (method === "item/permissions/requestApproval") {
      const callbacks = this.activeTurnCallbacks;
      if (!callbacks) {
        return { permissions: {}, scope: "turn" };
      }
      const itemId =
        typeof params.itemId === "string" ? params.itemId : `perm-${randomUUID().slice(0, 8)}`;
      const title =
        typeof params.reason === "string" && params.reason
          ? params.reason
          : "Approve additional workspace permissions";
      const res = await callbacks.onPermissionRequest({
        toolCallId: itemId,
        title,
        kind: "execute",
        rawInput: params,
        options: [
          { optionId: "accept", name: "Allow once", kind: "allow_once" },
          { optionId: "acceptForSession", name: "Allow for session", kind: "allow_always" },
          { optionId: "decline", name: "Decline", kind: "reject_once" },
        ],
      });
      if (res.outcome.outcome === "cancelled" || res.outcome.optionId === "decline") {
        return { permissions: {}, scope: "turn" };
      }
      return {
        permissions: params.permissions ?? {},
        scope: res.outcome.optionId === "acceptForSession" ? "session" : "turn",
      };
    }

    if (method === "execCommandApproval" || method === "applyPatchApproval") {
      const callbacks = this.activeTurnCallbacks;
      if (!callbacks) {
        return { decision: "abort" };
      }
      const itemId =
        typeof params.approvalId === "string"
          ? params.approvalId
          : typeof params.callId === "string"
            ? params.callId
            : `perm-${randomUUID().slice(0, 8)}`;
      const commandText = Array.isArray(params.command)
        ? params.command.join(" ")
        : typeof params.reason === "string"
          ? params.reason
          : method === "applyPatchApproval"
            ? "Apply file edits"
            : "Run shell command";
      const res = await callbacks.onPermissionRequest({
        toolCallId: itemId,
        title: commandText,
        kind: method === "applyPatchApproval" ? "edit" : "execute",
        rawInput: params,
        options: [
          { optionId: "approved", name: "Allow once", kind: "allow_once" },
          { optionId: "approved_for_session", name: "Allow for session", kind: "allow_always" },
          { optionId: "decline", name: "Decline", kind: "reject_once" },
        ],
      });
      if (res.outcome.outcome === "cancelled" || res.outcome.optionId === "decline") {
        return { decision: { denied: { rejection: "Declined by user." } } };
      }
      return { decision: res.outcome.optionId };
    }

    return {};
  }

  async setConfigOption(configId: string, value: string | boolean): Promise<AcpConfigOptionView[]> {
    const strVal = String(value);
    if (configId === "model") {
      this.selectedModel = strVal;
      if (this.availableModels.length > 0) {
        this.configOptions = buildModelAndEffortConfigOptions(
          this.availableModels,
          this.selectedModel,
          this.selectedEffort,
        );
      } else {
        this.configOptions = this.configOptions.map((opt) =>
          opt.id === "model" ? { ...opt, currentValue: strVal } : opt,
        );
      }
    } else if (configId === "reasoning_effort") {
      this.selectedEffort = strVal;
      this.configOptions = this.configOptions.map((opt) =>
        opt.id === "reasoning_effort" ? { ...opt, currentValue: strVal } : opt,
      );
    }
    return this.configOptions;
  }

  async cancelTurn(): Promise<void> {
    if (!this.server?.isAlive() || !this.nativeThreadId || !this.activeTurnId) {
      return;
    }
    await this.server
      .request(
        "turn/interrupt",
        {
          threadId: this.nativeThreadId,
          turnId: this.activeTurnId,
        },
        10_000,
      )
      .catch(() => undefined);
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
    if (this.server && this.nativeThreadId) {
      this.server.detachThread(this.nativeThreadId);
    }
    this.server = null;
  }
}
