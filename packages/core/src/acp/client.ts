import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import * as acp from "@agentclientprotocol/sdk";
import { DraftService } from "../draft/service.js";
import { GovernanceError, SandboxBoundaryError } from "../errors.js";
import { writeFileAtomic } from "../infra/atomic-file.js";
import type { CapturedScreenshot } from "../runtime/viewport-capture.js";
import type { DesignComment } from "../workbench/comments-service.js";
import type { SelectedElementAnchor } from "../workbench/source-resolver.js";
import { AgentAdapterRegistry, type AgentAdapterSpec, buildAugmentedChildEnv } from "./adapters.js";
import {
  extractExplicitSlashSkills,
  materializeProviderSkills,
  resolveProviderSkillsDir,
  type SkillMaterializeItem,
} from "./skill-injector.js";

export interface McpLaunchSpec {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AcpContextPayload {
  projectId: string;
  draftId: string;
  route?: string;
  selectedElement?: SelectedElementAnchor | null;
  selectedElements?: SelectedElementAnchor[];
  comments?: DesignComment[];
  screenshots?: CapturedScreenshot[];
  skillHints?: Array<{ id: string; summary?: string }>;
}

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

export interface AcpPermissionRequestView {
  requestId: string;
  sessionId: string;
  draftKey: string;
  toolCallId: string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  options: Array<{
    optionId: string;
    name: string;
    kind: string;
  }>;
  status: "pending" | "resolved" | "cancelled";
  chosenOptionId?: string;
}

export interface AcpChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  timestamp: string;
  stopReason?: string;
  toolCalls?: AcpToolCallRecord[];
}

export interface AcpDraftSessionSnapshot {
  draftKey: string;
  projectId: string;
  draftId: string;
  sessionId: string;
  adapterId: string;
  cwd: string;
  isRunning: boolean;
  queueLength: number;
  configOptions: AcpConfigOptionView[];
  messages: AcpChatMessage[];
  pendingPermissions: AcpPermissionRequestView[];
}

export type AcpSessionEvent =
  | {
      type: "session_state";
      snapshot: AcpDraftSessionSnapshot;
    }
  | {
      type: "chunk";
      draftKey: string;
      messageId: string;
      delta: string;
    }
  | {
      type: "tool_call";
      draftKey: string;
      toolCall: AcpToolCallRecord;
    }
  | {
      type: "permission_requested";
      draftKey: string;
      permission: AcpPermissionRequestView;
    }
  | {
      type: "permission_resolved";
      draftKey: string;
      requestId: string;
      outcome: string;
    }
  | {
      type: "turn_finished";
      draftKey: string;
      stopReason: string;
    };

export interface AcpSessionManagerOptions {
  homeDir?: string;
  draftService?: DraftService;
  adapterRegistry?: AgentAdapterRegistry;
  defaultMcpServer?: McpLaunchSpec;
  resolveSkills?: (skillIds?: string[]) => Promise<SkillMaterializeItem[]>;
}

function makeDraftKey(projectId: string, draftId: string): string {
  return `${projectId}::${draftId}`;
}

function resolveInsideSandbox(sandboxRoot: string, targetPath: string): string {
  const root = path.resolve(sandboxRoot);
  const abs = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(root, targetPath);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new SandboxBoundaryError(
      `ACP filesystem access rejected: "${targetPath}" escapes Draft sandbox "${root}".`,
    );
  }
  const firstSegment = rel.split(path.sep)[0];
  if (firstSegment === ".git" || firstSegment === ".palladio") {
    throw new SandboxBoundaryError(
      `ACP filesystem access rejected: protected "${firstSegment}" metadata cannot be modified directly.`,
    );
  }
  return abs;
}

/**
 * Construct a high-signal contextual prompt combining user intent with selected canvas
 * element anchor, open DesignComments, multi-viewport screenshots, and bundled Skills.
 */
export function buildContextualPrompt(
  userText: string,
  context: AcpContextPayload,
): {
  text: string;
  blocks: acp.ContentBlock[];
} {
  const sections: string[] = [
    userText.trim(),
    "",
    "--- Palladio Workbench Context ---",
    `Project: ${context.projectId}`,
    `Draft: ${context.draftId}`,
    `Route: ${context.route ?? "/"}`,
    "MCP Policy: Only inspect/edit within this Draft via Palladio MCP primitives (`palladio_inspect`, `palladio_edit_draft`, `palladio_run_audit`, `palladio_propose_governance`). Never alter .git or auto-promote DDRs.",
  ];

  const multiElements =
    context.selectedElements && context.selectedElements.length > 0
      ? context.selectedElements
      : context.selectedElement
        ? [context.selectedElement]
        : [];
  if (multiElements.length === 1 && multiElements[0]) {
    const el = multiElements[0];
    const loc = el.sourceFile
      ? `${el.sourceFile}${el.sourceLine ? `:${el.sourceLine}` : ""}`
      : "unresolved";
    sections.push(
      `Selected Element: <${el.tagName}> component="${el.componentName ?? "unknown"}" selector="${el.selector}" source="${loc}"`,
    );
    if (el.textSnippet) {
      sections.push(`Selected Element Text: "${el.textSnippet}"`);
    }
  } else if (multiElements.length > 1) {
    sections.push(`Selected Elements (${multiElements.length}):`);
    for (const el of multiElements) {
      const loc = el.sourceFile
        ? `${el.sourceFile}${el.sourceLine ? `:${el.sourceLine}` : ""}`
        : "unresolved";
      sections.push(
        `- <${el.tagName}> component="${el.componentName ?? "unknown"}" selector="${el.selector}" source="${loc}"${el.textSnippet ? ` text="${el.textSnippet}"` : ""}`,
      );
    }
  }

  const openComments = (context.comments ?? []).filter((c) => c.status === "open");
  if (openComments.length > 0) {
    sections.push("Open Element Comments:");
    for (const comment of openComments) {
      sections.push(
        `- [${comment.id}] (${comment.anchor.selector}${comment.anchor.sourceFile ? ` @ ${comment.anchor.sourceFile}:${comment.anchor.sourceLine ?? 1}` : ""}): ${comment.body}`,
      );
    }
  }

  if (context.skillHints && context.skillHints.length > 0) {
    const validIds = context.skillHints.map((s) => s.id);
    const explicitlySelected = extractExplicitSlashSkills(userText, validIds);
    if (explicitlySelected.length > 0) {
      sections.push("Explicitly selected skills (MUST read and follow their SKILL.md):");
      for (const skillId of explicitlySelected) {
        sections.push(`- ${skillId}`);
      }
    }
    sections.push("Materialized Palladio Skills (available in workspace native skills directory):");
    for (const skill of context.skillHints) {
      sections.push(`- ${skill.id}${skill.summary ? `: ${skill.summary}` : ""}`);
    }
  }

  if (context.screenshots && context.screenshots.length > 0) {
    sections.push("Attached Viewport Screenshots:");
    for (const shot of context.screenshots) {
      sections.push(`- ${shot.viewport} (${shot.width}x${shot.height}): ${shot.filePath}`);
    }
  }

  const fullText = sections.join("\n");
  const blocks: acp.ContentBlock[] = [{ type: "text", text: fullText }];
  for (const shot of context.screenshots ?? []) {
    blocks.push({
      type: "resource_link",
      name: `screenshot-${shot.viewport}.png`,
      uri: pathToFileURL(shot.filePath).href,
      mimeType: "image/png",
    });
  }

  return { text: fullText, blocks };
}

interface PendingPermissionInternal {
  view: AcpPermissionRequestView;
  resolve: (response: acp.RequestPermissionResponse) => void;
}

interface QueuedPrompt {
  userText: string;
  context: AcpContextPayload;
  resolve: (result: { queued: boolean; stopReason?: string; message?: AcpChatMessage }) => void;
  reject: (err: unknown) => void;
}

interface ManagedSessionState {
  draftKey: string;
  projectId: string;
  draftId: string;
  sessionId: string;
  adapterId: string;
  cwd: string;
  child: ChildProcessWithoutNullStreams;
  connection: acp.ClientConnection;
  waitForPendingUpdates: () => Promise<void>;
  configOptions: AcpConfigOptionView[];
  messages: AcpChatMessage[];
  activeAssistantMessageId: string | null;
  pendingPermissions: Map<string, PendingPermissionInternal>;
  queue: QueuedPrompt[];
  isRunning: boolean;
}

function normalizeConfigOptions(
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

  // Fallback for agents that report legacy `models.availableModels` without `configOptions`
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

/**
 * Manages 1:1 Draft-isolated ACP (JSON-RPC 2.0 over stdio) sessions against
 * local Coding Agents using the official @agentclientprotocol/sdk.
 */
export class AcpSessionManager {
  readonly draftService: DraftService;
  readonly adapterRegistry: AgentAdapterRegistry;
  private readonly homeDir?: string;
  private readonly defaultMcpServer?: McpLaunchSpec;
  private readonly resolveSkills?: (skillIds?: string[]) => Promise<SkillMaterializeItem[]>;
  private readonly sessions = new Map<string, ManagedSessionState>();
  private readonly listeners = new Set<(event: AcpSessionEvent) => void>();

  constructor(options: AcpSessionManagerOptions = {}) {
    this.homeDir = options.homeDir;
    this.draftService = options.draftService ?? new DraftService({ homeDir: options.homeDir });
    this.adapterRegistry = options.adapterRegistry ?? new AgentAdapterRegistry();
    this.defaultMcpServer = options.defaultMcpServer;
    this.resolveSkills = options.resolveSkills;
  }

  onEvent(listener: (event: AcpSessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: AcpSessionEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private toSnapshot(state: ManagedSessionState): AcpDraftSessionSnapshot {
    return {
      draftKey: state.draftKey,
      projectId: state.projectId,
      draftId: state.draftId,
      sessionId: state.sessionId,
      adapterId: state.adapterId,
      cwd: state.cwd,
      isRunning: state.isRunning,
      queueLength: state.queue.length,
      configOptions: state.configOptions.map((opt) => ({
        ...opt,
        options: opt.options ? opt.options.map((o) => ({ ...o })) : undefined,
      })),
      messages: state.messages.map((m) => ({
        ...m,
        toolCalls: m.toolCalls ? [...m.toolCalls] : undefined,
      })),
      pendingPermissions: Array.from(state.pendingPermissions.values()).map((p) => ({
        ...p.view,
      })),
    };
  }

  private emitState(state: ManagedSessionState): void {
    this.emit({ type: "session_state", snapshot: this.toSnapshot(state) });
  }

  registerAdapter(spec: AgentAdapterSpec): void {
    this.adapterRegistry.registerAdapter(spec);
  }

  discoverAdapters() {
    return this.adapterRegistry.discoverAdapters();
  }

  getSessionSnapshot(projectId: string, draftId: string): AcpDraftSessionSnapshot | null {
    const state = this.sessions.get(makeDraftKey(projectId, draftId));
    return state ? this.toSnapshot(state) : null;
  }

  async syncSkills(input: {
    projectId: string;
    draftId: string;
    adapterId: string;
    skillIds?: string[];
  }): Promise<{ skillsDir: string; count: number }> {
    const draft = await this.draftService.requireActiveDraft(input.projectId, input.draftId);
    if (!this.resolveSkills) {
      return { skillsDir: resolveProviderSkillsDir(draft.worktreePath, input.adapterId), count: 0 };
    }
    const skills = await this.resolveSkills(input.skillIds);
    const codexHomeDir =
      input.adapterId === "codex" && this.homeDir
        ? path.join(this.homeDir, "runtime", "codex-home", `${input.projectId}--${input.draftId}`)
        : undefined;
    const result = await materializeProviderSkills({
      workDir: draft.worktreePath,
      adapterId: input.adapterId,
      skills,
      codexHomeDir,
    });
    return { skillsDir: result.skillsDir, count: result.writtenSkills.length };
  }

  /**
   * Ensure a 1:1 ACP session exists for (projectId, draftId) bound to its isolated Draft worktree.
   */
  async ensureSession(input: {
    projectId: string;
    draftId: string;
    adapterId: string;
    skillIds?: string[];
    mcpServer?: McpLaunchSpec;
  }): Promise<AcpDraftSessionSnapshot> {
    const draft = await this.draftService.requireActiveDraft(input.projectId, input.draftId);
    const draftKey = makeDraftKey(input.projectId, input.draftId);
    const existing = this.sessions.get(draftKey);

    let skillEnv: Record<string, string> = {};
    if (this.resolveSkills) {
      const skills = await this.resolveSkills(input.skillIds);
      const codexHomeDir =
        input.adapterId === "codex" && this.homeDir
          ? path.join(this.homeDir, "runtime", "codex-home", `${input.projectId}--${input.draftId}`)
          : undefined;
      const mat = await materializeProviderSkills({
        workDir: draft.worktreePath,
        adapterId: input.adapterId,
        skills,
        codexHomeDir,
      });
      skillEnv = mat.extraEnv;
    }

    if (
      existing &&
      existing.adapterId === input.adapterId &&
      existing.child.exitCode === null &&
      !existing.child.killed
    ) {
      return this.toSnapshot(existing);
    }

    const preservedMessages = existing
      ? existing.messages.map((m) => ({
          ...m,
          toolCalls: m.toolCalls ? [...m.toolCalls] : undefined,
        }))
      : [];

    if (existing) {
      await this.disposeSession(input.projectId, input.draftId);
    }

    const adapter = this.adapterRegistry.resolveAdapter(input.adapterId);
    if (!adapter.available) {
      throw new GovernanceError(
        "ACP_ADAPTER_UNAVAILABLE",
        `ACP adapter "${adapter.name}" is not available on PATH. Install "${adapter.command}" or register a custom ACP binary in Workbench Settings.`,
        { adapterId: adapter.id, command: adapter.command },
      );
    }

    const executable = adapter.resolvedCommand ?? adapter.command;
    const spawnArgs = adapter.resolvedArgs ?? adapter.args;

    const child = spawn(executable, spawnArgs, {
      cwd: draft.worktreePath,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildAugmentedChildEnv({ ...adapter.env, ...skillEnv }, [path.dirname(executable)]),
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

    // State placeholder assigned immediately so request/notification handlers close over live object
    let managed: ManagedSessionState | null = null;

    const clientApp = acp
      .client({ name: "palladio-workbench" })
      .onRequest(acp.methods.client.session.requestPermission, async (ctx) => {
        if (!managed) {
          return { outcome: { outcome: "cancelled" } };
        }
        const requestId = `perm-${randomUUID().slice(0, 8)}`;
        const view: AcpPermissionRequestView = {
          requestId,
          sessionId: ctx.params.sessionId,
          draftKey: managed.draftKey,
          toolCallId: ctx.params.toolCall.toolCallId,
          title: ctx.params.toolCall.title ?? ctx.params.toolCall.toolCallId,
          kind: ctx.params.toolCall.kind ?? undefined,
          rawInput: ctx.params.toolCall.rawInput,
          options: ctx.params.options.map((opt) => ({
            optionId: opt.optionId,
            name: opt.name,
            kind: opt.kind,
          })),
          status: "pending",
        };

        return new Promise<acp.RequestPermissionResponse>((resolve) => {
          if (!managed) {
            resolve({ outcome: { outcome: "cancelled" } });
            return;
          }
          managed.pendingPermissions.set(requestId, { view, resolve });
          this.emit({
            type: "permission_requested",
            draftKey: managed.draftKey,
            permission: { ...view },
          });
          this.emitState(managed);
        });
      })
      .onRequest(acp.methods.client.fs.readTextFile, async (ctx) => {
        const absPath = resolveInsideSandbox(draft.worktreePath, ctx.params.path);
        const content = await readFile(absPath, "utf8");
        return { content };
      })
      .onRequest(acp.methods.client.fs.writeTextFile, async (ctx) => {
        const absPath = resolveInsideSandbox(draft.worktreePath, ctx.params.path);
        await mkdir(path.dirname(absPath), { recursive: true });
        await writeFileAtomic(absPath, ctx.params.content);
        return {};
      })
      .onNotification(acp.methods.client.session.update, async (ctx) => {
        try {
          if (managed) {
            this.handleSessionUpdate(managed, ctx.params);
          }
        } finally {
          pendingUpdates = Math.max(0, pendingUpdates - 1);
          notifyWaiters();
        }
      });

    const connection = clientApp.connect(trackedStream);

    child.on("exit", (code, signal) => {
      procState.exitInfo = { code, signal };
      if (managed) {
        for (const [reqId, pending] of managed.pendingPermissions.entries()) {
          pending.view.status = "cancelled";
          pending.resolve({ outcome: { outcome: "cancelled" } });
          managed.pendingPermissions.delete(reqId);
        }
        managed.isRunning = false;
        if (this.sessions.get(draftKey) === managed) {
          this.sessions.delete(draftKey);
        }
        this.emitState(managed);
      }
    });

    let sessionRes: acp.NewSessionResponse;
    try {
      const initResponse = await connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientInfo: {
          name: "palladio-workbench",
          title: "Palladio Workbench",
          version: "0.1.0",
        },
        clientCapabilities: {
          fs: {
            readTextFile: true,
            writeTextFile: true,
          },
        },
      });
      void initResponse;

      const mcpSpec = input.mcpServer ?? this.defaultMcpServer;
      const mcpServers: acp.McpServer[] = mcpSpec
        ? [
            {
              name: mcpSpec.name,
              command: mcpSpec.command,
              args: mcpSpec.args,
              env: Object.entries(mcpSpec.env ?? {}).map(([name, value]) => ({ name, value })),
            },
          ]
        : [];

      sessionRes = await connection.agent.request(acp.methods.agent.session.new, {
        cwd: draft.worktreePath,
        mcpServers,
      });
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

    managed = {
      draftKey,
      projectId: input.projectId,
      draftId: input.draftId,
      sessionId: sessionRes.sessionId,
      adapterId: input.adapterId,
      cwd: draft.worktreePath,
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
      configOptions: normalizeConfigOptions(
        sessionRes.configOptions,
        (sessionRes as Record<string, unknown>).models,
      ),
      messages: preservedMessages,
      activeAssistantMessageId: null,
      pendingPermissions: new Map(),
      queue: [],
      isRunning: false,
    };

    this.sessions.set(draftKey, managed);
    this.emitState(managed);
    return this.toSnapshot(managed);
  }

  private handleSessionUpdate(
    state: ManagedSessionState,
    notification: acp.SessionNotification,
  ): void {
    const update = notification.update;

    if (update.sessionUpdate === "config_option_update") {
      const nextOptions = normalizeConfigOptions((update as Record<string, unknown>).configOptions);
      if (nextOptions.length > 0) {
        state.configOptions = nextOptions;
        this.emitState(state);
      }
      return;
    }

    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      let assistantMsg = state.activeAssistantMessageId
        ? state.messages.find((m) => m.id === state.activeAssistantMessageId)
        : undefined;

      if (!assistantMsg) {
        assistantMsg = {
          id: `msg-${randomUUID().slice(0, 8)}`,
          role: "assistant",
          text: "",
          timestamp: new Date().toISOString(),
          toolCalls: [],
        };
        state.messages.push(assistantMsg);
        state.activeAssistantMessageId = assistantMsg.id;
      }

      assistantMsg.text += update.content.text;
      this.emit({
        type: "chunk",
        draftKey: state.draftKey,
        messageId: assistantMsg.id,
        delta: update.content.text,
      });
      this.emitState(state);
      return;
    }

    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      let assistantMsg = state.activeAssistantMessageId
        ? state.messages.find((m) => m.id === state.activeAssistantMessageId)
        : undefined;
      if (!assistantMsg) {
        assistantMsg = {
          id: `msg-${randomUUID().slice(0, 8)}`,
          role: "assistant",
          text: "",
          timestamp: new Date().toISOString(),
          toolCalls: [],
        };
        state.messages.push(assistantMsg);
        state.activeAssistantMessageId = assistantMsg.id;
      }
      assistantMsg.toolCalls = assistantMsg.toolCalls ?? [];

      const existingIdx = assistantMsg.toolCalls.findIndex(
        (t) => t.toolCallId === update.toolCallId,
      );
      if (update.sessionUpdate === "tool_call") {
        const record: AcpToolCallRecord = {
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind,
          status: update.status ?? "pending",
          rawInput: update.rawInput,
        };
        if (existingIdx >= 0) {
          assistantMsg.toolCalls[existingIdx] = record;
        } else {
          assistantMsg.toolCalls.push(record);
        }
        this.emit({ type: "tool_call", draftKey: state.draftKey, toolCall: record });
      } else {
        const prev = existingIdx >= 0 ? assistantMsg.toolCalls[existingIdx] : undefined;
        const nextRecord: AcpToolCallRecord = {
          toolCallId: update.toolCallId,
          title: update.title ?? prev?.title ?? update.toolCallId,
          kind: update.kind ?? prev?.kind,
          status: update.status ?? prev?.status ?? "completed",
          rawInput: update.rawInput ?? prev?.rawInput,
          rawOutput: update.rawOutput ?? prev?.rawOutput,
        };
        if (existingIdx >= 0) {
          assistantMsg.toolCalls[existingIdx] = nextRecord;
        } else {
          assistantMsg.toolCalls.push(nextRecord);
        }
        this.emit({ type: "tool_call", draftKey: state.draftKey, toolCall: nextRecord });
      }
      this.emitState(state);
    }
  }

  /**
   * Update an ACP session configuration option live (model, thought_level / reasoning effort, mode, speed).
   */
  async setConfigOption(input: {
    projectId: string;
    draftId: string;
    configId: string;
    value: string | boolean;
  }): Promise<AcpDraftSessionSnapshot> {
    const draftKey = makeDraftKey(input.projectId, input.draftId);
    const state = this.sessions.get(draftKey);
    if (!state) {
      throw new GovernanceError(
        "ACP_SESSION_NOT_FOUND",
        `No active ACP session for Draft "${input.draftId}".`,
      );
    }

    const reqPayload =
      typeof input.value === "boolean"
        ? {
            sessionId: state.sessionId,
            configId: input.configId,
            type: "boolean" as const,
            value: input.value,
          }
        : {
            sessionId: state.sessionId,
            configId: input.configId,
            value: input.value,
          };

    const res = await state.connection.agent.request(
      acp.methods.agent.session.setConfigOption,
      reqPayload as acp.SetSessionConfigOptionRequest,
    );
    const updated = normalizeConfigOptions((res as Record<string, unknown>)?.configOptions);
    if (updated.length > 0) {
      state.configOptions = updated;
    } else {
      state.configOptions = state.configOptions.map((opt) =>
        opt.id === input.configId ? { ...opt, currentValue: input.value } : opt,
      );
    }
    this.emitState(state);
    return this.toSnapshot(state);
  }

  /**
   * Resolve a pending ACP tool permission request as Allow ("selected") or Deny/Cancel.
   */
  async resolvePermission(
    projectId: string,
    draftId: string,
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ): Promise<void> {
    const draftKey = makeDraftKey(projectId, draftId);
    const state = this.sessions.get(draftKey);
    if (!state) {
      throw new GovernanceError(
        "ACP_SESSION_NOT_FOUND",
        `No active ACP session for "${draftKey}".`,
      );
    }

    const pending = state.pendingPermissions.get(requestId);
    if (!pending) {
      throw new GovernanceError(
        "ACP_PERMISSION_NOT_FOUND",
        `Permission request "${requestId}" not found or already resolved.`,
      );
    }

    state.pendingPermissions.delete(requestId);
    if (decision.cancelled || !decision.optionId) {
      pending.view.status = "cancelled";
      pending.resolve({ outcome: { outcome: "cancelled" } });
      this.emit({
        type: "permission_resolved",
        draftKey,
        requestId,
        outcome: "cancelled",
      });
    } else {
      pending.view.status = "resolved";
      pending.view.chosenOptionId = decision.optionId;
      pending.resolve({
        outcome: {
          outcome: "selected",
          optionId: decision.optionId,
        },
      });
      this.emit({
        type: "permission_resolved",
        draftKey,
        requestId,
        outcome: decision.optionId,
      });
    }
    this.emitState(state);
  }

  /**
   * Send a user message with attached Workbench context; queues cleanly if a turn is already active.
   */
  async sendPrompt(
    userText: string,
    context: AcpContextPayload,
  ): Promise<{ queued: boolean; stopReason?: string; message?: AcpChatMessage }> {
    const draftKey = makeDraftKey(context.projectId, context.draftId);
    const state = this.sessions.get(draftKey);
    if (!state) {
      throw new GovernanceError(
        "ACP_SESSION_NOT_FOUND",
        `Start/connect an ACP session for Draft "${context.draftId}" before sending prompts.`,
      );
    }

    if (state.isRunning) {
      return new Promise((resolve, reject) => {
        state.queue.push({ userText, context, resolve, reject });
        this.emitState(state);
      });
    }

    return this.executePromptTurn(state, userText, context);
  }

  private async executePromptTurn(
    state: ManagedSessionState,
    userText: string,
    context: AcpContextPayload,
  ): Promise<{ queued: false; stopReason: string; message?: AcpChatMessage }> {
    state.isRunning = true;
    state.activeAssistantMessageId = null;

    const userMessage: AcpChatMessage = {
      id: `usr-${randomUUID().slice(0, 8)}`,
      role: "user",
      text: userText.trim(),
      timestamp: new Date().toISOString(),
    };
    state.messages.push(userMessage);
    this.emitState(state);

    try {
      const built = buildContextualPrompt(userText, context);
      const response = await state.connection.agent.request(acp.methods.agent.session.prompt, {
        sessionId: state.sessionId,
        prompt: built.blocks,
      });
      await state.waitForPendingUpdates();

      const assistantMsg = state.activeAssistantMessageId
        ? state.messages.find((m) => m.id === state.activeAssistantMessageId)
        : undefined;
      if (assistantMsg) {
        assistantMsg.stopReason = response.stopReason;
      }

      state.isRunning = false;
      state.activeAssistantMessageId = null;
      this.emit({
        type: "turn_finished",
        draftKey: state.draftKey,
        stopReason: response.stopReason,
      });
      this.emitState(state);

      this.drainNextQueuedPrompt(state);

      return {
        queued: false,
        stopReason: response.stopReason,
        message: assistantMsg ? { ...assistantMsg } : undefined,
      };
    } catch (error) {
      state.isRunning = false;
      state.activeAssistantMessageId = null;
      this.emitState(state);
      this.drainNextQueuedPrompt(state);
      throw error;
    }
  }

  private drainNextQueuedPrompt(state: ManagedSessionState): void {
    const next = state.queue.shift();
    if (!next) {
      return;
    }
    this.emitState(state);
    void this.executePromptTurn(state, next.userText, next.context).then(next.resolve, next.reject);
  }

  /**
   * Interrupt the currently executing turn via ACP session/cancel and cancel pending permissions.
   */
  async cancelTurn(projectId: string, draftId: string): Promise<{ cancelled: boolean }> {
    const draftKey = makeDraftKey(projectId, draftId);
    const state = this.sessions.get(draftKey);
    if (!state) {
      return { cancelled: false };
    }

    for (const [reqId, pending] of state.pendingPermissions.entries()) {
      pending.view.status = "cancelled";
      pending.resolve({ outcome: { outcome: "cancelled" } });
      state.pendingPermissions.delete(reqId);
      this.emit({ type: "permission_resolved", draftKey, requestId: reqId, outcome: "cancelled" });
    }

    await state.connection.agent.notify(acp.methods.agent.session.cancel, {
      sessionId: state.sessionId,
    });
    this.emitState(state);
    return { cancelled: true };
  }

  async disposeSession(projectId: string, draftId: string): Promise<void> {
    const draftKey = makeDraftKey(projectId, draftId);
    const state = this.sessions.get(draftKey);
    if (!state) {
      return;
    }
    this.sessions.delete(draftKey);

    for (const pending of state.pendingPermissions.values()) {
      pending.view.status = "cancelled";
      pending.resolve({ outcome: { outcome: "cancelled" } });
    }
    state.pendingPermissions.clear();

    for (const queued of state.queue.splice(0)) {
      queued.reject(new Error(`ACP session "${draftKey}" was disposed.`));
    }

    state.connection.close();
    if (!state.child.killed) {
      state.child.kill("SIGTERM");
    }
  }

  async disposeAll(): Promise<void> {
    const entries = Array.from(this.sessions.values());
    for (const state of entries) {
      await this.disposeSession(state.projectId, state.draftId).catch(() => undefined);
    }
  }
}
