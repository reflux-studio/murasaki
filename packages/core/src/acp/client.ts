import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type * as acp from "@agentclientprotocol/sdk";
import { GovernanceError } from "../errors.js";
import { isEnoentError } from "../infra/fs-errors.js";
import { isSafeImageFile } from "../infra/image-utils.js";
import { MurasakiStateDb, type PersistedAgentThread } from "../infra/state-db.js";
import { resolveMurasakiHome } from "../registry/home-store.js";
import { TimelineService } from "../timeline/service.js";
import { WorkspaceService } from "../workspace/service.js";
import {
  AgentAdapterRegistry,
  type AgentAdapterSpec,
  type AgentProviderOverride,
  buildAugmentedChildEnv,
  type DiscoveredAgentAdapter,
  type ProviderProbeSnapshot,
} from "./adapters.js";
import {
  extractModelsFromConfigOptions,
  GenericAcpDriverSession,
  probeAcpAdapter,
} from "./drivers/acp-driver.js";
import { ClaudeCliDriverSession, probeClaudeAdapter } from "./drivers/claude-cli.js";
import {
  CodexAppServerDriverSession,
  CodexAppServerPool,
  probeCodexAdapter,
} from "./drivers/codex-app-server.js";
import { PiRpcDriverSession, probePiAdapter } from "./drivers/pi-rpc.js";
import {
  type AcpConfigOptionChoice,
  type AcpConfigOptionView,
  type AcpPermissionRequestInput,
  type AcpToolCallRecord,
  type AgentDriverContext,
  type AgentDriverSession,
  buildModelAndEffortConfigOptions,
  type McpLaunchSpec,
} from "./drivers/types.js";
import {
  appendMessagePart,
  buildContextualPrompt,
  buildHandoffPrefix,
  formatTranscriptMessages,
  PROBE_CACHE_TTL_MS,
  parsePersistedMessage,
  resolveMessageParts,
  runWithConcurrency,
} from "./prompt-builder.js";
import { type AgentSandboxPolicy, evaluateToolPermissionGuard } from "./sandbox-guard.js";
import type {
  AcpChatMessage,
  AcpContextPayload,
  AcpElementContextOptions,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessageElementEcho,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPlanStep,
  AcpPlanStepStatus,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpSessionManagerOptions,
  AcpSessionPlan,
  AcpSessionSnapshot,
  AcpThreadSummary,
  ManagedSessionState,
  UserTurnIntent,
} from "./session-types.js";
import {
  materializeProviderSkills,
  resolveProviderSkillsDir,
  type SkillMaterializeItem,
} from "./skill-injector.js";

export type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpElementContextOptions,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessageElementEcho,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPlanStep,
  AcpPlanStepStatus,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpSessionManagerOptions,
  AcpSessionPlan,
  AcpSessionSnapshot,
  AcpThreadSummary,
  AcpToolCallRecord,
  McpLaunchSpec,
  UserTurnIntent,
};
export { appendMessagePart, buildContextualPrompt, resolveMessageParts };

export class AcpSessionManager {
  readonly timelineService: TimelineService;
  readonly workspaceService: WorkspaceService;
  readonly adapterRegistry: AgentAdapterRegistry;
  readonly stateDb: MurasakiStateDb | null;
  readonly codexPool = new CodexAppServerPool();
  private readonly homeDir?: string;
  private defaultMcpServer?: McpLaunchSpec;
  private readonly resolveSkills?: (skillIds?: string[]) => Promise<SkillMaterializeItem[]>;
  private readonly sessionsByThread = new Map<string, ManagedSessionState>();
  private readonly activeThreadByWorkspace = new Map<string, string | null>();
  private readonly listeners = new Set<(event: AcpSessionEvent) => void>();

  constructor(options: AcpSessionManagerOptions = {}) {
    this.homeDir = options.homeDir;
    this.workspaceService =
      options.workspaceService ?? new WorkspaceService({ homeDir: options.homeDir });
    this.timelineService =
      options.timelineService ??
      new TimelineService({ homeDir: options.homeDir, workspaceService: this.workspaceService });
    this.adapterRegistry = options.adapterRegistry ?? new AgentAdapterRegistry();
    this.defaultMcpServer = options.defaultMcpServer;
    this.resolveSkills = options.resolveSkills;
    this.stateDb = options.homeDir ? new MurasakiStateDb(options.homeDir) : null;

    if (this.stateDb && existsSync(this.stateDb.dbPath)) {
      this.hydrateCachedProbesFromDb();
    }
  }

  private getActiveThreadIdForWorkspace(workspaceId: string): string | null {
    if (this.activeThreadByWorkspace.has(workspaceId)) {
      return this.activeThreadByWorkspace.get(workspaceId) ?? null;
    }
    return this.stateDb?.getActiveThreadStrict(workspaceId)?.id ?? null;
  }

  private getActiveSession(workspaceId: string): ManagedSessionState | undefined {
    const activeThreadId = this.getActiveThreadIdForWorkspace(workspaceId);
    if (activeThreadId) {
      const exact = this.sessionsByThread.get(activeThreadId);
      if (exact) return exact;
    }
    const exactFallback = this.sessionsByThread.get(workspaceId);
    if (exactFallback && !this.activeThreadByWorkspace.has(workspaceId)) {
      return exactFallback;
    }
    return undefined;
  }

  private getLiveSessionsForWorkspace(workspaceId: string): ManagedSessionState[] {
    return Array.from(this.sessionsByThread.values()).filter((s) => s.workspaceId === workspaceId);
  }

  private getLiveThreadIdsForWorkspace(workspaceId: string): Set<string> {
    const ids = new Set<string>();
    for (const s of this.sessionsByThread.values()) {
      if (s.workspaceId === workspaceId) ids.add(s.threadId);
    }
    return ids;
  }

  private getEffectivePreference(input: { workspaceId: string; threadId?: string | null }): {
    activeAdapterId?: string;
    activeModel?: string;
    activeEffort?: string;
  } | null {
    const threadId = input.threadId;
    if (threadId && threadId !== input.workspaceId) {
      const thread = this.stateDb?.getThread(threadId);
      if (thread) {
        return {
          activeAdapterId: thread.activeAdapterId,
          activeModel: thread.activeModel,
          activeEffort: thread.activeEffort,
        };
      }
    }
    const meta = this.stateDb?.getSessionMeta(input.workspaceId);
    if (meta) {
      return {
        activeAdapterId: meta.activeAdapterId,
        activeModel: meta.activeModel,
        activeEffort: meta.activeEffort,
      };
    }
    return null;
  }

  private persistPreferences(input: {
    workspaceId: string;
    threadId?: string | null;
    activeAdapterId: string;
    activeModel?: string;
    activeEffort?: string;
  }): void {
    if (!this.stateDb) return;
    if (input.threadId && input.threadId !== input.workspaceId) {
      this.stateDb.touchThread(input.threadId, {
        activeAdapterId: input.activeAdapterId,
        activeModel: input.activeModel,
        activeEffort: input.activeEffort,
      });
    }
    this.stateDb.upsertSessionMeta({
      workspaceId: input.workspaceId,
      activeAdapterId: input.activeAdapterId,
      activeModel: input.activeModel,
      activeEffort: input.activeEffort,
    });
  }

  private cancelPendingPermissions(
    state: ManagedSessionState,
    predicate?: (view: AcpPermissionRequestView) => boolean,
  ): number {
    let removed = 0;
    for (const [reqId, pending] of state.pendingPermissions.entries()) {
      if (predicate && !predicate(pending.view)) continue;
      state.pendingPermissions.delete(reqId);
      pending.cleanup?.();
      pending.view.status = "cancelled";
      pending.resolve({ outcome: { outcome: "cancelled" } });
      this.emit({
        type: "permission_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId: reqId,
        outcome: "cancelled",
      });
      removed += 1;
    }
    if (removed > 0) this.emitState(state);
    return removed;
  }

  private cancelPendingQuestions(state: ManagedSessionState): number {
    let removed = 0;
    for (const [reqId, pending] of state.pendingQuestions.entries()) {
      state.pendingQuestions.delete(reqId);
      pending.cleanup?.();
      pending.view.status = "cancelled";
      pending.resolve({
        answered: false,
        answers: [],
        reason: "Question request cancelled or interrupted.",
      });
      this.emit({
        type: "question_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId: reqId,
        outcome: "cancelled",
      });
      removed += 1;
    }
    if (removed > 0) this.emitState(state);
    return removed;
  }

  updateSessionPlan(
    sessionTargetKey: string,
    input: {
      title?: string;
      steps?: Array<{
        id?: string;
        title: string;
        detail?: string;
        status: AcpPlanStepStatus;
        error?: string;
      }>;
      clear?: boolean;
    },
  ): AcpSessionPlan | null {
    const state =
      this.sessionsByThread.get(sessionTargetKey) ??
      this.getActiveSession(sessionTargetKey) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey).find((s) => s.isRunning) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey)[0];
    if (!state) return null;

    if (input.clear || !input.steps || input.steps.length === 0) {
      state.plan = null;
      this.emitState(state);
      return null;
    }

    const now = Date.now();
    const prevSteps = state.plan?.steps ?? [];
    const prevById = new Map(prevSteps.map((s) => [s.id, s]));
    const prevByTitle = new Map(prevSteps.map((s) => [s.title.trim().toLowerCase(), s]));

    const nextSteps: AcpPlanStep[] = input.steps.map((raw, idx) => {
      const stepId = raw.id?.trim() || `step-${idx + 1}`;
      const prev = prevById.get(stepId) ?? prevByTitle.get(raw.title.trim().toLowerCase());
      const isTerminal =
        raw.status === "done" || raw.status === "failed" || raw.status === "skipped";
      const startedAt =
        prev?.startedAt ?? (raw.status === "in_progress" || isTerminal ? now : undefined);
      const completedAt = isTerminal
        ? prev?.status === raw.status && prev.completedAt !== undefined
          ? prev.completedAt
          : now
        : undefined;
      return {
        id: stepId,
        title: raw.title.trim(),
        ...(raw.detail?.trim() ? { detail: raw.detail.trim() } : {}),
        status: raw.status,
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(completedAt !== undefined ? { completedAt } : {}),
        ...(raw.error?.trim() ? { error: raw.error.trim() } : {}),
      };
    });

    const nextPlan: AcpSessionPlan = {
      ...(input.title?.trim()
        ? { title: input.title.trim() }
        : state.plan?.title
          ? { title: state.plan.title }
          : {}),
      updatedAt: now,
      steps: nextSteps,
    };
    state.plan = nextPlan;
    this.emitState(state);
    return nextPlan;
  }

  async requestUserQuestions(
    sessionTargetKey: string,
    input: {
      title?: string;
      questions: AcpQuestionItem[];
      signal?: AbortSignal;
    },
  ): Promise<{ answered: boolean; answers: AcpQuestionAnswerItem[]; reason?: string }> {
    const state =
      this.sessionsByThread.get(sessionTargetKey) ??
      this.getActiveSession(sessionTargetKey) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey).find((s) => s.isRunning) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey)[0];
    if (!state) {
      return {
        answered: false,
        answers: [],
        reason: "No active Workbench conversation session found for user questions.",
      };
    }
    if (input.signal?.aborted) {
      return { answered: false, answers: [], reason: "Question request cancelled or timed out." };
    }

    this.cancelPendingQuestions(state);
    const requestId = `ask-${randomUUID().slice(0, 8)}`;
    const view: AcpQuestionRequestView = {
      requestId,
      sessionId: state.sessionId,
      workspaceId: state.workspaceId,
      ...(input.title ? { title: input.title } : {}),
      questions: input.questions,
      status: "pending",
    };

    return new Promise<{ answered: boolean; answers: AcpQuestionAnswerItem[]; reason?: string }>(
      (resolve) => {
        const onAbort = () => {
          const current = state.pendingQuestions.get(requestId);
          if (!current) return;
          state.pendingQuestions.delete(requestId);
          current.view.status = "cancelled";
          resolve({
            answered: false,
            answers: [],
            reason: "Question request cancelled or timed out.",
          });
          this.emit({
            type: "question_resolved",
            workspaceId: state.workspaceId,
            threadId: state.threadId,
            requestId,
            outcome: "cancelled",
          });
          this.emitState(state);
        };
        if (input.signal) input.signal.addEventListener("abort", onAbort, { once: true });
        state.pendingQuestions.set(requestId, {
          view,
          resolve,
          cleanup: input.signal
            ? () => input.signal?.removeEventListener("abort", onAbort)
            : undefined,
        });
        this.emit({
          type: "question_requested",
          workspaceId: state.workspaceId,
          threadId: state.threadId,
          question: { ...view },
        });
        this.emitState(state);
      },
    );
  }

  async resolveUserQuestion(
    workspaceId: string,
    requestId: string,
    decision: { answers?: AcpQuestionAnswerItem[]; cancelled?: boolean },
  ): Promise<void> {
    let state: ManagedSessionState | undefined;
    for (const candidate of this.sessionsByThread.values()) {
      if (candidate.pendingQuestions.has(requestId)) {
        state = candidate;
        break;
      }
    }
    state ??= this.getActiveSession(workspaceId);
    if (!state) {
      throw new GovernanceError("ACP_SESSION_NOT_FOUND", `No active session for "${workspaceId}".`);
    }
    const pending = state.pendingQuestions.get(requestId);
    if (!pending) {
      throw new GovernanceError(
        "ACP_QUESTION_NOT_FOUND",
        `Question request "${requestId}" not found or already resolved.`,
      );
    }
    state.pendingQuestions.delete(requestId);
    pending.cleanup?.();
    if (decision.cancelled) {
      pending.view.status = "cancelled";
      pending.resolve({
        answered: false,
        answers: [],
        reason: "User skipped or cancelled the question prompt.",
      });
      this.emit({
        type: "question_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId,
        outcome: "cancelled",
      });
    } else {
      pending.view.status = "answered";
      pending.resolve({ answered: true, answers: decision.answers ?? [] });
      this.emit({
        type: "question_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId,
        outcome: "answered",
      });
    }
    this.emitState(state);
  }

  async requestInlineApproval(
    sessionTargetKey: string,
    input: {
      title: string;
      description?: string;
      kind?: string;
      rawInput?: unknown;
      highImpact?: boolean;
      allowLabel?: string;
      denyLabel?: string;
      signal?: AbortSignal;
    },
  ): Promise<{ approved: boolean; reason?: string }> {
    const state =
      this.sessionsByThread.get(sessionTargetKey) ??
      this.getActiveSession(sessionTargetKey) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey).find((s) => s.isRunning) ??
      this.getLiveSessionsForWorkspace(sessionTargetKey)[0];
    if (!state) {
      return {
        approved: false,
        reason: "No active Workbench conversation session found for inline approval.",
      };
    }
    if (!input.highImpact) {
      return { approved: true };
    }
    if (input.signal?.aborted) {
      return { approved: false, reason: "Approval request cancelled or timed out." };
    }

    const rawRec =
      input.rawInput && typeof input.rawInput === "object"
        ? (input.rawInput as Record<string, unknown>)
        : null;
    const reqKind = input.kind ?? "execute";
    this.cancelPendingPermissions(state, (view) => {
      if (view.kind !== reqKind) return false;
      if (!rawRec) return true;
      const viewRec =
        view.rawInput && typeof view.rawInput === "object"
          ? (view.rawInput as Record<string, unknown>)
          : null;
      return viewRec?.workspaceId === rawRec.workspaceId;
    });

    const requestId = `perm-${randomUUID().slice(0, 8)}`;
    const allowOptionId = "approve";
    const denyOptionId = "deny";
    const view: AcpPermissionRequestView = {
      requestId,
      sessionId: state.sessionId,
      workspaceId: state.workspaceId,
      toolCallId: `inline-${requestId}`,
      title: input.title,
      ...(input.description ? { description: input.description } : {}),
      ...(input.highImpact !== undefined ? { highImpact: input.highImpact } : {}),
      kind: reqKind,
      rawInput: input.rawInput,
      options: [
        { optionId: allowOptionId, name: input.allowLabel ?? "确认", kind: "allow_once" },
        { optionId: denyOptionId, name: input.denyLabel ?? "取消", kind: "reject_once" },
      ],
      status: "pending",
    };

    const response = await new Promise<acp.RequestPermissionResponse>((resolve) => {
      const onAbort = () => {
        const current = state.pendingPermissions.get(requestId);
        if (!current) return;
        state.pendingPermissions.delete(requestId);
        current.view.status = "cancelled";
        resolve({ outcome: { outcome: "cancelled" } });
        this.emit({
          type: "permission_resolved",
          workspaceId: state.workspaceId,
          threadId: state.threadId,
          requestId,
          outcome: "cancelled",
        });
        this.emitState(state);
      };
      if (input.signal) input.signal.addEventListener("abort", onAbort, { once: true });
      state.pendingPermissions.set(requestId, {
        view,
        resolve,
        cleanup: input.signal
          ? () => input.signal?.removeEventListener("abort", onAbort)
          : undefined,
      });
      this.emit({
        type: "permission_requested",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        permission: { ...view },
      });
      this.emitState(state);
    });

    if (response.outcome.outcome === "selected" && response.outcome.optionId === allowOptionId) {
      return { approved: true };
    }
    if (input.signal?.aborted) {
      return { approved: false, reason: "Approval request cancelled or timed out." };
    }
    return { approved: false, reason: "Cancelled by user." };
  }

  private async resolveSessionTarget(
    workspaceId: string,
    adapterId?: string,
  ): Promise<{ cwd: string; sandboxPolicy: AgentSandboxPolicy }> {
    const resolvedHome = resolveMurasakiHome(this.homeDir);
    const workspaceDir = await this.timelineService.resolveWorkspaceDir(workspaceId);
    return {
      cwd: workspaceDir,
      sandboxPolicy: {
        workspaceRoot: workspaceDir,
        allowedReadRoots: [workspaceDir],
        allowedWriteRoots: [workspaceDir],
        murasakiHomeDir: resolvedHome,
        adapterId,
      },
    };
  }

  private hydrateCachedProbesFromDb(): void {
    if (!this.stateDb) return;
    try {
      const rows = this.stateDb.listProviderCache();
      const snapshots: ProviderProbeSnapshot[] = [];
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.snapshotJson) as ProviderProbeSnapshot;
          if (parsed && typeof parsed.adapterId === "string") snapshots.push(parsed);
        } catch {
          // ignore corrupt cache row
        }
      }
      if (snapshots.length > 0) this.adapterRegistry.setCachedProbes(snapshots);
    } catch {
      // ignore unreadable db during construction
    }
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

  private toSnapshot(state: ManagedSessionState): AcpSessionSnapshot {
    return {
      workspaceId: state.workspaceId,
      threadId: state.threadId,
      sessionId: state.sessionId,
      adapterId: state.adapterId,
      cwd: state.cwd,
      connected: state.driver.isAlive(),
      isRunning: state.isRunning,
      queueLength: state.queue.length,
      queuedPrompts: state.queue.map((q) => ({
        id: q.id,
        text: q.userText,
        ...(q.context.intent ? { intent: q.context.intent } : {}),
        createdAt: q.createdAt,
      })),
      activeModel: state.activeModel,
      activeEffort: state.activeEffort,
      configOptions: state.configOptions.map((opt) => ({
        ...opt,
        options: opt.options ? opt.options.map((o) => ({ ...o })) : undefined,
      })),
      messages: state.messages.map((m) => ({
        ...m,
        toolCalls: m.toolCalls ? [...m.toolCalls] : undefined,
        parts: m.parts
          ? m.parts.map((p) =>
              p.type === "tool" ? { ...p, toolCall: { ...p.toolCall } } : { ...p },
            )
          : undefined,
      })),
      pendingPermissions: Array.from(state.pendingPermissions.values()).map((p) => ({
        ...p.view,
      })),
      pendingQuestions: Array.from(state.pendingQuestions.values()).map((q) => ({
        ...q.view,
      })),
      plan: state.plan
        ? {
            ...state.plan,
            steps: state.plan.steps.map((s) => ({ ...s })),
          }
        : null,
      nativeThreadId: state.driver.nativeThreadId ?? null,
    };
  }

  private emitState(state: ManagedSessionState): void {
    this.emit({ type: "session_state", snapshot: this.toSnapshot(state) });
  }

  setDefaultMcpServer(spec: McpLaunchSpec | undefined): void {
    this.defaultMcpServer = spec;
  }

  registerAdapter(spec: AgentAdapterSpec): void {
    this.adapterRegistry.registerAdapter(spec);
  }

  discoverAdapters(): DiscoveredAgentAdapter[] {
    return this.adapterRegistry.discoverAdapters();
  }

  updateProviderOverride(
    adapterId: string,
    patch: Partial<AgentProviderOverride>,
  ): DiscoveredAgentAdapter[] {
    const prev = this.adapterRegistry.getOverrides()[adapterId] ?? {};
    const merged: AgentProviderOverride = { ...prev, ...patch };
    if (patch.binaryPath !== undefined && !patch.binaryPath.trim()) {
      delete merged.binaryPath;
    }
    this.adapterRegistry.setOverride(adapterId, merged);
    if (
      patch.binaryPath !== undefined ||
      patch.extraArgs !== undefined ||
      patch.env !== undefined
    ) {
      this.stateDb?.deleteProviderCache(adapterId);
    }
    return this.adapterRegistry.discoverAdapters();
  }

  async probeAdapters(
    options: { force?: boolean; adapterIds?: string[] } = {},
  ): Promise<DiscoveredAgentAdapter[]> {
    const all = this.adapterRegistry.discoverAdapters();
    const explicitIds = options.adapterIds ? new Set(options.adapterIds) : null;
    const targets = explicitIds
      ? all.filter((a) => explicitIds.has(a.id))
      : all.filter((a) => a.enabled);

    const nowMs = Date.now();
    const toProbe = targets.filter((adapter) => {
      if (options.force) return true;
      if (!adapter.probedAt) return true;
      const age = nowMs - Date.parse(adapter.probedAt);
      if (!Number.isFinite(age) || age > PROBE_CACHE_TTL_MS) return true;
      if (adapter.available && adapter.models.length === 0) return true;
      return false;
    });

    await runWithConcurrency(toProbe, 3, async (adapter) => {
      let snap: ProviderProbeSnapshot;
      try {
        switch (adapter.protocol) {
          case "codex-app-server":
            snap = await probeCodexAdapter(adapter, this.codexPool);
            break;
          case "claude-cli":
            snap = await probeClaudeAdapter(adapter);
            break;
          case "pi-rpc":
            snap = await probePiAdapter(adapter);
            break;
          default:
            snap = await probeAcpAdapter(adapter);
            break;
        }
      } catch {
        snap = {
          adapterId: adapter.id,
          version: adapter.version,
          authStatus: adapter.available ? "unknown" : "not-installed",
          models: adapter.models,
          defaultModel: adapter.defaultModel,
          probedAt: new Date().toISOString(),
        };
      }
      this.adapterRegistry.updateCachedProbe(snap);
      const mergedSnap = this.adapterRegistry.getCachedProbe(adapter.id) ?? snap;
      this.stateDb?.upsertProviderCache(
        adapter.id,
        JSON.stringify(mergedSnap),
        mergedSnap.probedAt,
      );
    });

    return this.adapterRegistry.discoverAdapters();
  }

  getSessionSnapshot(workspaceId: string): AcpSessionSnapshot | null {
    const state = this.getActiveSession(workspaceId);
    return state ? this.toSnapshot(state) : null;
  }

  private getExistingActiveThreadId(workspaceId: string): string | null {
    if (this.activeThreadByWorkspace.has(workspaceId)) {
      return this.activeThreadByWorkspace.get(workspaceId) ?? null;
    }
    if (!this.stateDb) return workspaceId;
    return this.stateDb.getActiveThreadStrict(workspaceId)?.id ?? null;
  }

  private ensureThreadForFirstMessage(input: {
    workspaceId: string;
    firstUserText: string;
    adapterId?: string;
    model?: string;
    effort?: string;
  }): string {
    const workspaceId = input.workspaceId;
    if (!this.stateDb) return workspaceId;
    const existingActive = this.getExistingActiveThreadId(input.workspaceId);
    if (existingActive && existingActive !== workspaceId) return existingActive;

    const assetMeta = this.stateDb.getSessionMeta(workspaceId);
    const adapters = this.adapterRegistry.discoverAdapters();
    const fallbackAdapter =
      adapters.find((a) => a.enabled && a.available)?.id ?? adapters[0]?.id ?? "codex";
    const adapterId = input.adapterId ?? assetMeta?.activeAdapterId ?? fallbackAdapter;
    const adapterSpec = adapters.find((a) => a.id === adapterId);
    const derivedTitle = input.firstUserText.replace(/\s+/g, " ").trim().slice(0, 48) || "新对话";
    const created = this.stateDb.createThread({
      workspaceId,
      title: derivedTitle,
      activeAdapterId: adapterId,
      activeModel:
        input.model ??
        (assetMeta?.activeAdapterId === adapterId ? assetMeta.activeModel : undefined) ??
        adapterSpec?.defaultModel,
      activeEffort:
        input.effort ??
        (assetMeta?.activeAdapterId === adapterId ? assetMeta.activeEffort : undefined) ??
        adapterSpec?.defaultEffort,
    });
    this.activeThreadByWorkspace.set(workspaceId, created.id);
    return created.id;
  }

  private enrichThreadSummaries(
    workspaceId: string,
    rows: PersistedAgentThread[],
  ): AcpThreadSummary[] {
    const activeId = this.getActiveThreadIdForWorkspace(workspaceId);
    return rows.map((th) => {
      const live = this.sessionsByThread.get(th.id);
      return {
        ...th,
        isActive: activeId !== undefined ? th.id === activeId : th.isActive,
        isRunning: Boolean(live?.isRunning),
        pendingPermissionCount: live?.pendingPermissions.size ?? 0,
      };
    });
  }

  async listThreads(workspaceId: string): Promise<AcpThreadSummary[]> {
    if (!this.stateDb) return [];
    const liveIds = this.getLiveThreadIdsForWorkspace(workspaceId);
    this.stateDb.pruneEmptyThreads(workspaceId, liveIds);
    const rows = this.stateDb
      .listThreads(workspaceId)
      .filter((th) => th.messageCount > 0 || liveIds.has(th.id));
    return this.enrichThreadSummaries(workspaceId, rows);
  }

  async createThread(input: {
    workspaceId: string;
    title?: string;
    adapterId?: string;
    model?: string;
    effort?: string;
  }): Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }> {
    const workspaceId = input.workspaceId;
    if (!this.stateDb) return { snapshot: null, threads: [] };
    this.activeThreadByWorkspace.set(workspaceId, null);
    this.stateDb.clearActiveThread(workspaceId);
    this.stateDb.pruneEmptyThreads(workspaceId, this.getLiveThreadIdsForWorkspace(workspaceId));
    if (input.adapterId) {
      this.stateDb.upsertSessionMeta({
        workspaceId,
        activeAdapterId: input.adapterId,
        activeModel: input.model,
        activeEffort: input.effort,
      });
    }
    return { snapshot: null, threads: await this.listThreads(input.workspaceId) };
  }

  async switchThread(input: {
    workspaceId: string;
    threadId: string;
  }): Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }> {
    const workspaceId = input.workspaceId;
    if (!this.stateDb) return { snapshot: null, threads: [] };
    this.activeThreadByWorkspace.set(workspaceId, input.threadId);
    const switched = this.stateDb.setActiveThread(workspaceId, input.threadId);
    if (!switched) {
      throw new GovernanceError(
        "ACP_THREAD_NOT_FOUND",
        `Thread "${input.threadId}" not found for "${input.workspaceId}".`,
      );
    }
    const liveTarget = this.sessionsByThread.get(input.threadId);
    const snapshot = liveTarget
      ? this.toSnapshot(liveTarget)
      : await this.loadPersistedSession(input.workspaceId);
    if (snapshot) this.emit({ type: "session_state", snapshot });
    return { snapshot, threads: await this.listThreads(input.workspaceId) };
  }

  async deleteThread(input: {
    workspaceId: string;
    threadId: string;
  }): Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }> {
    const workspaceId = input.workspaceId;
    if (!this.stateDb) return { snapshot: null, threads: [] };
    const live = this.sessionsByThread.get(input.threadId);
    if (live) {
      if (live.isRunning) {
        await this.cancelTurn(input.workspaceId, input.threadId).catch(() => undefined);
      }
      await this.disposeSession(input.workspaceId, input.threadId);
    }
    const nextActive = this.stateDb.deleteThread(workspaceId, input.threadId);
    this.activeThreadByWorkspace.set(workspaceId, nextActive?.id ?? null);
    const threads = await this.listThreads(input.workspaceId);
    const snapshot = await this.loadPersistedSession(input.workspaceId);
    if (snapshot) this.emit({ type: "session_state", snapshot });
    return { snapshot, threads };
  }

  async loadPersistedSession(workspaceId: string): Promise<AcpSessionSnapshot | null> {
    const live = this.getActiveSession(workspaceId);
    if (live) return this.toSnapshot(live);
    if (
      this.activeThreadByWorkspace.has(workspaceId) &&
      this.activeThreadByWorkspace.get(workspaceId) === null
    ) {
      return null;
    }
    if (!this.stateDb) return null;

    this.stateDb.pruneEmptyThreads(workspaceId, this.getLiveThreadIdsForWorkspace(workspaceId));
    const activeThread = this.stateDb.getActiveThreadStrict(workspaceId);
    if (!activeThread) return null;
    const threadKey = activeThread.id;
    const liveById = this.sessionsByThread.get(threadKey);
    if (liveById) return this.toSnapshot(liveById);

    const pref = this.getEffectivePreference({ workspaceId, threadId: threadKey });
    const messages = this.stateDb.listMessages(threadKey).map(parsePersistedMessage);

    const adapterId = pref?.activeAdapterId ?? "codex";
    const adapters = this.adapterRegistry.discoverAdapters();
    const adapter = adapters.find((a) => a.id === adapterId);
    const preferredModel = pref?.activeModel;
    const preferredEffort = pref?.activeEffort;
    const configOptions = adapter
      ? buildModelAndEffortConfigOptions(adapter.models, preferredModel, preferredEffort)
      : [];

    let cwd = "";
    try {
      const target = await this.resolveSessionTarget(workspaceId, adapterId);
      cwd = target.cwd;
    } catch {
      cwd = "";
    }

    return {
      workspaceId,
      threadId: threadKey,
      sessionId: `persisted-${threadKey}`,
      adapterId,
      cwd,
      connected: false,
      isRunning: false,
      queueLength: 0,
      queuedPrompts: [],
      activeModel: preferredModel ?? adapter?.defaultModel,
      activeEffort: preferredEffort ?? adapter?.defaultEffort,
      configOptions,
      messages,
      pendingPermissions: [],
      pendingQuestions: [],
      nativeThreadId: this.stateDb.getProviderThread(threadKey, adapterId)?.nativeThreadId ?? null,
    };
  }

  async selectAdapterPreference(input: {
    workspaceId: string;
    adapterId: string;
    model?: string;
    effort?: string;
  }): Promise<AcpSessionSnapshot | null> {
    const workspaceId = input.workspaceId;
    const existing = this.getActiveSession(workspaceId);
    const threadId = existing?.threadId ?? this.getExistingActiveThreadId(input.workspaceId);
    const prevMeta = this.getEffectivePreference({ workspaceId, threadId });
    const adapterChanged = (prevMeta?.activeAdapterId ?? existing?.adapterId) !== input.adapterId;

    const adapters = this.adapterRegistry.discoverAdapters();
    const targetAdapter = adapters.find((a) => a.id === input.adapterId);
    const nextModel =
      input.model ?? (adapterChanged ? targetAdapter?.defaultModel : prevMeta?.activeModel);
    const nextEffort =
      input.effort ?? (adapterChanged ? targetAdapter?.defaultEffort : prevMeta?.activeEffort);

    this.persistPreferences({
      workspaceId,
      threadId,
      activeAdapterId: input.adapterId,
      activeModel: nextModel,
      activeEffort: nextEffort,
    });

    if (existing && existing.adapterId === input.adapterId && existing.driver.isAlive()) {
      if (input.model && input.model !== existing.activeModel) {
        await this.setConfigOption({
          workspaceId: input.workspaceId,
          configId: "model",
          value: input.model,
        }).catch(() => undefined);
      }
      if (input.effort && input.effort !== existing.activeEffort) {
        await this.setConfigOption({
          workspaceId: input.workspaceId,
          configId: "reasoning_effort",
          value: input.effort,
        }).catch(() => undefined);
      }
      return this.toSnapshot(existing);
    }

    return threadId ? this.loadPersistedSession(input.workspaceId) : null;
  }

  async syncSkills(input: {
    workspaceId: string;
    adapterId: string;
    skillIds?: string[];
  }): Promise<{ skillsDir: string; count: number }> {
    const target = await this.resolveSessionTarget(input.workspaceId, input.adapterId);
    if (!this.resolveSkills) {
      return { skillsDir: resolveProviderSkillsDir(target.cwd, input.adapterId), count: 0 };
    }
    const skills = await this.resolveSkills(input.skillIds);
    const resolvedHome = resolveMurasakiHome(this.homeDir);
    const codexHomeDir =
      input.adapterId === "codex"
        ? path.join(resolvedHome, "runtime", "codex-home", "shared")
        : undefined;
    const result = await materializeProviderSkills({
      workDir: target.cwd,
      globalSkillsDir: path.join(resolvedHome, "runtime", "skills"),
      adapterId: input.adapterId,
      skills,
      codexHomeDir,
      mcpServer: this.defaultMcpServer,
    });
    return { skillsDir: result.skillsDir, count: result.writtenSkills.length };
  }

  private async openDriver(
    context: AgentDriverContext,
    threadKey: string,
  ): Promise<AgentDriverSession> {
    switch (context.adapter.protocol) {
      case "codex-app-server":
        return CodexAppServerDriverSession.create(context, this.codexPool);
      case "claude-cli":
        return new ClaudeCliDriverSession(context);
      case "pi-rpc":
        return PiRpcDriverSession.create(context);
      default: {
        const acpSession = await GenericAcpDriverSession.create(context, (nextOptions) => {
          const live =
            this.sessionsByThread.get(threadKey) ??
            Array.from(this.sessionsByThread.values()).find((s) => s.driver === acpSession);
          if (live && live.adapterId === context.adapter.id) {
            live.configOptions = nextOptions;
            this.emitState(live);
          }
        });
        acpSession.setOnUnexpectedExit(() => {
          const live =
            this.sessionsByThread.get(threadKey) ??
            Array.from(this.sessionsByThread.values()).find((s) => s.driver === acpSession);
          if (live && live.driver === acpSession) {
            for (const [reqId, pending] of live.pendingPermissions.entries()) {
              pending.view.status = "cancelled";
              pending.resolve({ outcome: { outcome: "cancelled" } });
              live.pendingPermissions.delete(reqId);
            }
            live.isRunning = false;
            this.sessionsByThread.delete(live.threadId);
            this.emitState(live);
          }
        });
        return acpSession;
      }
    }
  }

  async ensureSession(input: {
    workspaceId: string;
    adapterId: string;
    threadId?: string;
    model?: string;
    effort?: string;
    skillIds?: string[];
    mcpServer?: McpLaunchSpec;
  }): Promise<AcpSessionSnapshot> {
    const workspaceId = input.workspaceId;
    const resolvedThreadId =
      input.threadId ?? this.getExistingActiveThreadId(input.workspaceId) ?? workspaceId;
    const existing = this.sessionsByThread.get(resolvedThreadId);

    const target = await this.resolveSessionTarget(input.workspaceId, input.adapterId);

    let skillEnv: Record<string, string> = {};
    if (this.resolveSkills) {
      const skills = await this.resolveSkills(input.skillIds);
      const resolvedHome = resolveMurasakiHome(this.homeDir);
      const codexHomeDir =
        input.adapterId === "codex"
          ? path.join(resolvedHome, "runtime", "codex-home", "shared")
          : undefined;
      const mat = await materializeProviderSkills({
        workDir: target.cwd,
        globalSkillsDir: path.join(resolvedHome, "runtime", "skills"),
        adapterId: input.adapterId,
        skills,
        codexHomeDir,
        mcpServer: input.mcpServer ?? this.defaultMcpServer,
      });
      skillEnv = mat.extraEnv;
    }

    if (existing && existing.adapterId === input.adapterId && existing.driver.isAlive()) {
      if (input.model && input.model !== existing.activeModel) {
        await this.setConfigOption({
          workspaceId: input.workspaceId,
          configId: "model",
          value: input.model,
        }).catch(() => undefined);
      }
      if (input.effort && input.effort !== existing.activeEffort) {
        await this.setConfigOption({
          workspaceId: input.workspaceId,
          configId: "reasoning_effort",
          value: input.effort,
        }).catch(() => undefined);
      }
      return this.toSnapshot(existing);
    }

    const threadId = resolvedThreadId;
    const hasPersistedThread = Boolean(
      this.stateDb &&
        threadId !== workspaceId &&
        this.stateDb.listThreads(workspaceId).some((t) => t.id === threadId),
    );
    const persistedMessages =
      existing?.messages.map((m) => ({
        ...m,
        toolCalls: m.toolCalls ? [...m.toolCalls] : undefined,
        parts: m.parts
          ? m.parts.map((p) =>
              p.type === "tool" ? { ...p, toolCall: { ...p.toolCall } } : { ...p },
            )
          : undefined,
      })) ?? (this.stateDb ? this.stateDb.listMessages(threadId).map(parsePersistedMessage) : []);

    if (existing) await this.disposeSession(input.workspaceId, existing.threadId);

    const adapter = this.adapterRegistry.resolveAdapter(input.adapterId);
    if (!adapter.available) {
      throw new GovernanceError(
        "ACP_ADAPTER_UNAVAILABLE",
        `Agent "${adapter.name}" is not installed on PATH. Install "${adapter.command}" or configure its binary path in Workbench Settings.`,
        { adapterId: adapter.id, command: adapter.command },
      );
    }

    const executable = adapter.resolvedCommand ?? adapter.command;
    const env = buildAugmentedChildEnv({ ...adapter.env, ...skillEnv }, [path.dirname(executable)]);
    const persistedMeta = this.getEffectivePreference({ workspaceId, threadId });
    const priorThread = this.stateDb?.getProviderThread(threadId, adapter.id);
    const preferredModel =
      input.model ??
      (persistedMeta?.activeAdapterId === adapter.id ? persistedMeta.activeModel : undefined) ??
      adapter.defaultModel;
    const preferredEffort =
      input.effort ??
      (persistedMeta?.activeAdapterId === adapter.id ? persistedMeta.activeEffort : undefined) ??
      adapter.defaultEffort;

    const driver = await this.openDriver(
      {
        adapter,
        cwd: target.cwd,
        env,
        mcpServer: input.mcpServer ?? this.defaultMcpServer,
        priorNativeThreadId: priorThread?.nativeThreadId,
        model: preferredModel,
        effort: preferredEffort,
        sandboxPolicy: target.sandboxPolicy,
      },
      threadId,
    );

    const resumedFromPriorThread = Boolean(
      priorThread?.nativeThreadId &&
        driver.nativeThreadId &&
        priorThread.nativeThreadId === driver.nativeThreadId,
    );

    const sessionId = driver.nativeThreadId ?? `session-${randomUUID().slice(0, 8)}`;

    if (adapter.protocol === "acp" && driver.configOptions.length > 0) {
      const extracted = extractModelsFromConfigOptions(driver.configOptions);
      if (extracted.models.length > 0) {
        const snap: ProviderProbeSnapshot = {
          adapterId: adapter.id,
          version: adapter.version,
          authStatus: "ready",
          models: extracted.models,
          defaultModel: extracted.defaultModel,
          probedAt: new Date().toISOString(),
        };
        this.adapterRegistry.updateCachedProbe(snap);
        this.stateDb?.upsertProviderCache(adapter.id, JSON.stringify(snap), snap.probedAt);
      }
    }

    const modelOpt = driver.configOptions.find((o) => o.category === "model" || o.id === "model");
    const thoughtOpt = driver.configOptions.find(
      (o) => o.category === "thought_level" || o.id === "reasoning_effort" || o.id === "thinking",
    );
    const activeModel =
      typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue : preferredModel;
    const activeEffort =
      typeof thoughtOpt?.currentValue === "string" ? thoughtOpt.currentValue : preferredEffort;

    this.persistPreferences({
      workspaceId,
      threadId: hasPersistedThread ? threadId : null,
      activeAdapterId: adapter.id,
      activeModel,
      activeEffort,
    });

    if (driver.nativeThreadId) {
      const latestSeq = persistedMessages[persistedMessages.length - 1]?.seq ?? 0;
      const syncedSeq = resumedFromPriorThread
        ? (priorThread?.lastSyncedSeq ?? latestSeq)
        : latestSeq;
      this.stateDb?.upsertProviderThread({
        threadId,
        adapterId: adapter.id,
        nativeThreadId: driver.nativeThreadId,
        lastSyncedSeq: persistedMessages.length === 0 ? 0 : syncedSeq,
        cwd: target.cwd,
      });
    }

    const managed: ManagedSessionState = {
      workspaceId,
      threadId,
      sandboxPolicy: target.sandboxPolicy,
      sessionId,
      adapterId: adapter.id,
      adapterName: adapter.name,
      cwd: target.cwd,
      driver,
      resumedFromPriorThread,
      priorSyncedSeq: resumedFromPriorThread ? (priorThread?.lastSyncedSeq ?? 0) : 0,
      activeModel,
      activeEffort,
      configOptions: driver.configOptions,
      messages: persistedMessages,
      activeAssistantMessageId: null,
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      plan: null,
      queue: [],
      isRunning: false,
    };

    this.sessionsByThread.set(threadId, managed);
    if (!this.activeThreadByWorkspace.has(workspaceId) && threadId !== workspaceId) {
      this.activeThreadByWorkspace.set(workspaceId, threadId);
    }
    this.emitState(managed);
    return this.toSnapshot(managed);
  }

  async setConfigOption(input: {
    workspaceId: string;
    configId: string;
    value: string | boolean;
  }): Promise<AcpSessionSnapshot> {
    const workspaceId = input.workspaceId;
    const state = this.getActiveSession(workspaceId);
    if (!state) {
      throw new GovernanceError(
        "ACP_SESSION_NOT_FOUND",
        `No active session for "${input.workspaceId}".`,
      );
    }

    const updated = await state.driver.setConfigOption(input.configId, input.value);
    state.configOptions = updated;
    if (input.configId === "model") {
      state.activeModel = String(input.value);
    } else if (input.configId === "reasoning_effort" || input.configId === "thinking") {
      state.activeEffort = String(input.value);
    }

    this.persistPreferences({
      workspaceId,
      threadId: state.threadId,
      activeAdapterId: state.adapterId,
      activeModel: state.activeModel,
      activeEffort: state.activeEffort,
    });

    this.emitState(state);
    return this.toSnapshot(state);
  }

  async resolvePermission(
    workspaceId: string,
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ): Promise<void> {
    let state: ManagedSessionState | undefined;
    for (const candidate of this.sessionsByThread.values()) {
      if (candidate.pendingPermissions.has(requestId)) {
        state = candidate;
        break;
      }
    }
    state ??= this.getActiveSession(workspaceId);
    if (!state) {
      throw new GovernanceError("ACP_SESSION_NOT_FOUND", `No active session for "${workspaceId}".`);
    }
    const pending = state.pendingPermissions.get(requestId);
    if (!pending) {
      throw new GovernanceError(
        "ACP_PERMISSION_NOT_FOUND",
        `Permission request "${requestId}" not found or already resolved.`,
      );
    }
    state.pendingPermissions.delete(requestId);
    pending.cleanup?.();
    if (decision.cancelled || !decision.optionId) {
      pending.view.status = "cancelled";
      pending.resolve({ outcome: { outcome: "cancelled" } });
      this.emit({
        type: "permission_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId,
        outcome: "cancelled",
      });
    } else {
      pending.view.status = "resolved";
      pending.view.chosenOptionId = decision.optionId;
      pending.resolve({ outcome: { outcome: "selected", optionId: decision.optionId } });
      this.emit({
        type: "permission_resolved",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        requestId,
        outcome: decision.optionId,
      });
    }
    this.emitState(state);
  }

  async sendPrompt(
    userText: string,
    context: AcpContextPayload,
  ): Promise<{ queued: boolean; queueId?: string; stopReason?: string; message?: AcpChatMessage }> {
    const workspaceId = context.workspaceId;
    let state = context.threadId
      ? this.sessionsByThread.get(context.threadId)
      : this.getActiveSession(workspaceId);
    const activeThreadId = context.threadId ?? this.getActiveThreadIdForWorkspace(workspaceId);
    const desiredAdapterId =
      context.adapterId ??
      state?.adapterId ??
      this.getEffectivePreference({
        workspaceId,
        threadId: state?.threadId ?? activeThreadId,
      })?.activeAdapterId;

    const existingThreadId =
      state?.threadId && state.threadId !== workspaceId
        ? state.threadId
        : this.ensureThreadForFirstMessage({
            workspaceId: context.workspaceId,
            firstUserText: userText,
            adapterId: desiredAdapterId,
            model: context.model,
            effort: context.effort,
          });
    if (state && state.threadId !== existingThreadId) {
      const oldThreadId = state.threadId;
      this.sessionsByThread.delete(oldThreadId);
      state.threadId = existingThreadId;
      this.sessionsByThread.set(existingThreadId, state);
      this.activeThreadByWorkspace.set(workspaceId, existingThreadId);
      this.persistPreferences({
        workspaceId,
        threadId: existingThreadId,
        activeAdapterId: state.adapterId,
        activeModel: state.activeModel,
        activeEffort: state.activeEffort,
      });
      if (state.driver.nativeThreadId) {
        this.stateDb?.upsertProviderThread({
          threadId: existingThreadId,
          adapterId: state.adapterId,
          nativeThreadId: state.driver.nativeThreadId,
          lastSyncedSeq: 0,
          cwd: state.cwd,
        });
      }
    }

    if (state?.isRunning) {
      const queueId = `q-${randomUUID().slice(0, 8)}`;
      state.queue.push({
        id: queueId,
        userText,
        context: { ...context },
        createdAt: new Date().toISOString(),
      });
      this.emitState(state);
      return { queued: true, queueId };
    }

    if (!state?.driver.isAlive() || (desiredAdapterId && state.adapterId !== desiredAdapterId)) {
      if (!desiredAdapterId) {
        throw new GovernanceError(
          "ACP_SESSION_NOT_FOUND",
          `Start/connect an Agent session for "${context.workspaceId}" before sending prompts.`,
        );
      }
      await this.ensureSession({
        workspaceId: context.workspaceId,
        adapterId: desiredAdapterId,
        threadId: existingThreadId,
        model: context.model,
        effort: context.effort,
        skillIds: context.skillIds,
      });
      state = this.sessionsByThread.get(existingThreadId);
    }

    if (!state) {
      throw new GovernanceError(
        "ACP_SESSION_NOT_FOUND",
        `No active session for "${context.workspaceId}".`,
      );
    }

    const effectiveContext: AcpContextPayload = { ...context };

    if (state.isRunning) {
      const queueId = `q-${randomUUID().slice(0, 8)}`;
      state.queue.push({
        id: queueId,
        userText,
        context: effectiveContext,
        createdAt: new Date().toISOString(),
      });
      this.emitState(state);
      return { queued: true, queueId };
    }

    return this.executePromptTurn(state, userText, effectiveContext);
  }

  removeQueuedPrompt(workspaceId: string, queueId: string): AcpSessionSnapshot | null {
    const state = this.getActiveSession(workspaceId);
    if (!state) return null;
    state.queue = state.queue.filter((q) => q.id !== queueId);
    this.emitState(state);
    return this.toSnapshot(state);
  }

  async promoteQueuedPrompt(
    workspaceId: string,
    queueId: string,
  ): Promise<AcpSessionSnapshot | null> {
    const state = this.getActiveSession(workspaceId);
    if (!state) return null;
    const idx = state.queue.findIndex((q) => q.id === queueId);
    if (idx > 0) {
      const [item] = state.queue.splice(idx, 1);
      if (item) {
        state.queue.unshift(item);
        this.emitState(state);
      }
    }
    if (state.isRunning) {
      await this.cancelTurn(workspaceId, state.threadId).catch(() => undefined);
    }
    return this.toSnapshot(state);
  }

  private allocateSeq(state: ManagedSessionState): number {
    if (this.stateDb) return this.stateDb.getNextMessageSeq(state.threadId);
    const maxExisting = state.messages.reduce((max, m) => Math.max(max, m.seq ?? 0), 0);
    return maxExisting + 1;
  }

  private async executePromptTurn(
    state: ManagedSessionState,
    userText: string,
    context: AcpContextPayload,
  ): Promise<{ queued: false; stopReason: string; message?: AcpChatMessage }> {
    state.isRunning = true;
    state.activeAssistantMessageId = null;

    if (context.model && context.model !== state.activeModel) {
      await state.driver
        .setConfigOption("model", context.model)
        .then((opts) => {
          state.configOptions = opts;
          state.activeModel = context.model;
        })
        .catch(() => undefined);
    }
    if (context.effort && context.effort !== state.activeEffort) {
      await state.driver
        .setConfigOption("reasoning_effort", context.effort)
        .then((opts) => {
          state.configOptions = opts;
          state.activeEffort = context.effort;
        })
        .catch(() => undefined);
    }

    let handoffPrefix = "";
    const conversablePrior = state.messages.filter(
      (m) => m.role === "user" || m.role === "assistant",
    );
    if (conversablePrior.length > 0) {
      const priorThread = this.stateDb?.getProviderThread(state.threadId, state.adapterId);
      const syncedSeq = state.resumedFromPriorThread ? (priorThread?.lastSyncedSeq ?? 0) : 0;
      const unsynced = conversablePrior.filter((m) => (m.seq ?? 0) > syncedSeq);

      const lastSpeakerAdapter = [...conversablePrior]
        .reverse()
        .find((m) => m.role === "assistant")?.adapterId;
      const actuallySwitchedHarness = Boolean(
        lastSpeakerAdapter && lastSpeakerAdapter !== state.adapterId,
      );
      const needsContextReplay =
        unsynced.length > 0 && (actuallySwitchedHarness || !state.resumedFromPriorThread);

      if (needsContextReplay) {
        const isDelta = Boolean(
          actuallySwitchedHarness && state.resumedFromPriorThread && syncedSeq > 0,
        );
        const handoffFilePath = this.stateDb
          ? await this.stateDb.writeHandoffFile(
              state.workspaceId,
              formatTranscriptMessages(conversablePrior),
            )
          : undefined;
        handoffPrefix = buildHandoffPrefix({
          targetAdapterName: state.adapterName,
          messages: unsynced,
          handoffFilePath,
          isDelta,
          sameHarnessReplay: !actuallySwitchedHarness,
        });

        if (actuallySwitchedHarness) {
          const noticeText = isDelta
            ? `Switched to ${state.adapterName} · resumed native thread + delta summary`
            : `Switched to ${state.adapterName} · attached prior conversation summary`;
          const markerMeta: AcpMarkerMeta = { adapterName: state.adapterName };
          const noticeMsg: AcpChatMessage = {
            id: `sys-${randomUUID().slice(0, 8)}`,
            seq: this.allocateSeq(state),
            role: "system",
            adapterId: state.adapterId,
            text: noticeText,
            markerKind: "harness_switched",
            markerMeta,
            handoffNotice: noticeText,
            timestamp: new Date().toISOString(),
          };
          state.messages.push(noticeMsg);
          this.stateDb?.insertMessage({
            id: noticeMsg.id,
            threadId: state.threadId,
            seq: noticeMsg.seq ?? 0,
            role: "system",
            adapterId: state.adapterId,
            text: noticeMsg.text,
            markerKind: "harness_switched",
            markerMetaJson: JSON.stringify(markerMeta),
            timestamp: noticeMsg.timestamp,
          });
        }
      }
    }

    const userSeq = this.allocateSeq(state);
    const echoElements: AcpMessageElementEcho[] = (
      context.selectedElements && context.selectedElements.length > 0
        ? context.selectedElements
        : context.selectedElement
          ? [context.selectedElement]
          : []
    ).map((el) => ({
      selector: el.selector,
      tagName: el.tagName,
      ...(el.componentName ? { componentName: el.componentName } : {}),
      ...(el.sourceFile ? { sourceFile: el.sourceFile } : {}),
      ...(el.sourceLine ? { sourceLine: el.sourceLine } : {}),
      ...(el.bounds ? { bounds: el.bounds } : {}),
      ...(el.cropImagePath ? { cropImagePath: el.cropImagePath } : {}),
    }));
    const echoAttachments =
      context.attachments && context.attachments.length > 0 ? [...context.attachments] : undefined;
    const userMetaPayload: Record<string, unknown> = {};
    if (echoAttachments) userMetaPayload.attachments = echoAttachments;
    if (echoElements.length > 0) userMetaPayload.elements = echoElements;
    if (context.intent && context.intent.type !== "chat") userMetaPayload.intent = context.intent;
    const userMetaJson =
      Object.keys(userMetaPayload).length > 0 ? JSON.stringify(userMetaPayload) : undefined;

    const userMessage: AcpChatMessage = {
      id: `usr-${randomUUID().slice(0, 8)}`,
      seq: userSeq,
      role: "user",
      adapterId: state.adapterId,
      model: state.activeModel,
      text: userText.trim(),
      ...(echoAttachments ? { attachments: echoAttachments } : {}),
      ...(echoElements.length > 0 ? { elements: echoElements } : {}),
      ...(context.intent && context.intent.type !== "chat" ? { intent: context.intent } : {}),
      timestamp: new Date().toISOString(),
    };
    state.messages.push(userMessage);
    this.stateDb?.insertMessage({
      id: userMessage.id,
      threadId: state.threadId,
      seq: userSeq,
      role: "user",
      adapterId: state.adapterId,
      model: state.activeModel,
      text: userMessage.text,
      ...(userMetaJson ? { markerMetaJson: userMetaJson } : {}),
      timestamp: userMessage.timestamp,
    });
    this.stateDb?.updateThreadTitleIfDefault(state.threadId, userMessage.text);
    this.persistPreferences({
      workspaceId: state.workspaceId,
      threadId: state.threadId,
      activeAdapterId: state.adapterId,
      activeModel: state.activeModel,
      activeEffort: state.activeEffort,
    });
    this.emitState(state);

    const ensureAssistantMessage = (): AcpChatMessage => {
      let assistantMsg = state.activeAssistantMessageId
        ? state.messages.find((m) => m.id === state.activeAssistantMessageId)
        : undefined;
      if (!assistantMsg) {
        const assistantSeq = this.allocateSeq(state);
        assistantMsg = {
          id: `msg-${randomUUID().slice(0, 8)}`,
          seq: assistantSeq,
          role: "assistant",
          adapterId: state.adapterId,
          model: state.activeModel,
          text: "",
          timestamp: new Date().toISOString(),
          toolCalls: [],
          parts: [],
        };
        state.messages.push(assistantMsg);
        state.activeAssistantMessageId = assistantMsg.id;
        this.stateDb?.insertMessage({
          id: assistantMsg.id,
          threadId: state.threadId,
          seq: assistantSeq,
          role: "assistant",
          adapterId: state.adapterId,
          model: state.activeModel,
          text: "",
          toolCallsJson: "[]",
          partsJson: "[]",
          timestamp: assistantMsg.timestamp,
        });
        this.emitState(state);
      }
      return assistantMsg;
    };

    try {
      let enrichedContext = context;
      if (context.hasDesignSystem === undefined) {
        const activeBranchDir = state.cwd;
        const manifest = await this.workspaceService.readManifest(activeBranchDir);
        let hasLocalDesignSystem = false;
        const localDsRoot = path.join(activeBranchDir, "design-systems");
        try {
          const entries = await readdir(localDsRoot, { withFileTypes: true });
          hasLocalDesignSystem = entries.some(
            (entry) =>
              entry.isDirectory() &&
              !entry.name.startsWith(".") &&
              existsSync(path.join(localDsRoot, entry.name, "ds.json")),
          );
        } catch (error) {
          if (!isEnoentError(error)) {
            throw error;
          }
        }
        const hasDs = (manifest.designSystems?.length ?? 0) > 0 || hasLocalDesignSystem;
        enrichedContext = { ...context, hasDesignSystem: hasDs };
      }

      const promptBody = handoffPrefix ? `${handoffPrefix}${userText}` : userText;
      const built = buildContextualPrompt(promptBody, enrichedContext);

      const candidateImages: string[] = [];
      for (const att of context.attachments ?? []) {
        if (att.kind === "image" && att.path) candidateImages.push(att.path);
      }
      for (const shot of context.screenshots ?? []) {
        if (shot.filePath) candidateImages.push(shot.filePath);
      }
      const multiElements =
        context.selectedElements && context.selectedElements.length > 0
          ? context.selectedElements
          : context.selectedElement
            ? [context.selectedElement]
            : [];
      if (context.elementContextOptions?.includeScreenshot !== false) {
        for (const el of multiElements) {
          if (el.cropImagePath) candidateImages.push(el.cropImagePath);
        }
      }
      for (const cmt of context.comments ?? []) {
        for (const att of cmt.attachments ?? []) {
          if (att.path) candidateImages.push(att.path);
        }
        for (const msg of cmt.messages ?? []) {
          for (const att of msg.attachments ?? []) {
            if (att.path) candidateImages.push(att.path);
          }
        }
      }

      const imagePaths: string[] = [];
      const seenImages = new Set<string>();
      for (const candidate of candidateImages) {
        if (seenImages.has(candidate)) continue;
        seenImages.add(candidate);
        const check = await isSafeImageFile(candidate);
        if (check.ok) imagePaths.push(candidate);
      }

      const turnCallbacks = {
        onNativeThreadId: (nativeThreadId: string) => {
          state.sessionId = nativeThreadId;
          state.resumedFromPriorThread = true;
          if (this.stateDb) {
            const latestSeq = state.messages[state.messages.length - 1]?.seq ?? userSeq;
            this.stateDb.upsertProviderThread({
              threadId: state.threadId,
              adapterId: state.adapterId,
              nativeThreadId,
              lastSyncedSeq: latestSeq,
              cwd: state.cwd,
            });
          }
        },
        onConfigOptions: (nextOptions: AcpConfigOptionView[]) => {
          state.configOptions = nextOptions;
          this.emitState(state);
        },
        onThoughtDelta: (delta: string) => {
          const assistantMsg = ensureAssistantMessage();
          assistantMsg.thoughtText = (assistantMsg.thoughtText ?? "") + delta;
          assistantMsg.parts = appendMessagePart(assistantMsg.parts, { type: "thinking", delta });
          this.emit({
            type: "thought_chunk",
            workspaceId: state.workspaceId,
            threadId: state.threadId,
            messageId: assistantMsg.id,
            delta,
          });
        },
        onDelta: (delta: string) => {
          const assistantMsg = ensureAssistantMessage();
          assistantMsg.text += delta;
          assistantMsg.parts = appendMessagePart(assistantMsg.parts, { type: "text", delta });
          this.emit({
            type: "chunk",
            workspaceId: state.workspaceId,
            threadId: state.threadId,
            messageId: assistantMsg.id,
            delta,
          });
        },
        onToolCall: (record: AcpToolCallRecord) => {
          const assistantMsg = ensureAssistantMessage();
          assistantMsg.toolCalls = assistantMsg.toolCalls ?? [];
          const idx = assistantMsg.toolCalls.findIndex((t) => t.toolCallId === record.toolCallId);
          const prev = idx >= 0 ? assistantMsg.toolCalls[idx] : undefined;
          const resolvedTitle =
            record.title && record.title !== record.toolCallId
              ? record.title
              : prev?.title && prev.title !== record.toolCallId
                ? prev.title
                : record.kind || record.toolCallId;
          const merged: AcpToolCallRecord = {
            toolCallId: record.toolCallId,
            title: resolvedTitle,
            kind: record.kind ?? prev?.kind,
            status: record.status ?? prev?.status ?? "completed",
            rawInput: record.rawInput ?? prev?.rawInput,
            rawOutput: record.rawOutput ?? prev?.rawOutput,
          };
          if (idx >= 0) {
            assistantMsg.toolCalls[idx] = merged;
          } else {
            assistantMsg.toolCalls.push(merged);
          }
          assistantMsg.parts = appendMessagePart(assistantMsg.parts, {
            type: "tool",
            toolCall: merged,
          });
          this.emit({
            type: "tool_call",
            workspaceId: state.workspaceId,
            threadId: state.threadId,
            messageId: assistantMsg.id,
            toolCall: merged,
          });
          this.stateDb?.updateMessage(assistantMsg.id, {
            toolCallsJson: JSON.stringify(assistantMsg.toolCalls ?? []),
            partsJson: JSON.stringify(assistantMsg.parts ?? []),
          });
        },
        onPermissionRequest: (req: AcpPermissionRequestInput) => {
          const guard = evaluateToolPermissionGuard(req, state.sandboxPolicy, state.cwd);
          if (guard.action === "deny") {
            const rejectOption = req.options.find(
              (o) => o.kind === "reject_once" || o.kind === "reject_always",
            );
            return Promise.resolve<acp.RequestPermissionResponse>(
              rejectOption
                ? { outcome: { outcome: "selected", optionId: rejectOption.optionId } }
                : { outcome: { outcome: "cancelled" } },
            );
          }
          if (guard.action === "allow") {
            const allowOption =
              req.options.find((o) => o.kind === "allow_once") ??
              req.options.find((o) => o.kind === "allow_always");
            if (allowOption) {
              return Promise.resolve<acp.RequestPermissionResponse>({
                outcome: { outcome: "selected", optionId: allowOption.optionId },
              });
            }
          }

          const requestId = `perm-${randomUUID().slice(0, 8)}`;
          const view: AcpPermissionRequestView = {
            requestId,
            sessionId: state.sessionId,
            workspaceId: state.workspaceId,
            toolCallId: req.toolCallId,
            title: req.title,
            description: guard.action === "prompt" ? guard.reason : undefined,
            highImpact: guard.action === "prompt" ? guard.highImpact : undefined,
            kind: req.kind,
            rawInput: req.rawInput,
            options: req.options,
            status: "pending",
          };
          return new Promise<acp.RequestPermissionResponse>((resolve) => {
            state.pendingPermissions.set(requestId, { view, resolve });
            this.emit({
              type: "permission_requested",
              workspaceId: state.workspaceId,
              threadId: state.threadId,
              permission: { ...view },
            });
            this.emitState(state);
          });
        },
      };

      const attachmentsRoot = path.join(resolveMurasakiHome(this.homeDir), "state", "attachments");
      const nextReadRoots = Array.from(
        new Set(
          [
            state.cwd,
            ...(context.referenceDirs ?? []),
            ...(context.attachments?.length ? [attachmentsRoot] : []),
          ].filter(Boolean),
        ),
      );
      state.sandboxPolicy.allowedReadRoots = nextReadRoots;
      state.driver.setSandboxPolicy?.(state.sandboxPolicy);

      const result = await state.driver.sendTurn(
        {
          userText: userText.trim(),
          renderedText: built.text,
          blocks: built.blocks,
          imagePaths,
          model: state.activeModel,
          effort: state.activeEffort,
        },
        turnCallbacks,
      );

      const assistantMsg = state.activeAssistantMessageId
        ? state.messages.find((m) => m.id === state.activeAssistantMessageId)
        : undefined;
      if (assistantMsg) {
        assistantMsg.stopReason = result.stopReason;
        this.stateDb?.updateMessage(assistantMsg.id, {
          text: assistantMsg.text,
          thoughtText: assistantMsg.thoughtText,
          stopReason: assistantMsg.stopReason,
          toolCallsJson: JSON.stringify(assistantMsg.toolCalls ?? []),
          partsJson: JSON.stringify(assistantMsg.parts ?? []),
          adapterId: state.adapterId,
          model: state.activeModel,
        });
      }

      const finalThreadId = result.nativeThreadId ?? state.driver.nativeThreadId ?? state.sessionId;
      state.sessionId = finalThreadId;
      state.resumedFromPriorThread = true;
      const latestSeq = state.messages[state.messages.length - 1]?.seq ?? userSeq;
      state.priorSyncedSeq = latestSeq;
      this.stateDb?.upsertProviderThread({
        threadId: state.threadId,
        adapterId: state.adapterId,
        nativeThreadId: finalThreadId,
        lastSyncedSeq: latestSeq,
        cwd: state.cwd,
      });
      this.persistPreferences({
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        activeAdapterId: state.adapterId,
        activeModel: state.activeModel,
        activeEffort: state.activeEffort,
      });

      this.cancelPendingPermissions(state);
      this.cancelPendingQuestions(state);
      state.isRunning = false;
      state.activeAssistantMessageId = null;
      this.emit({
        type: "turn_finished",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        stopReason: result.stopReason,
      });
      this.emitState(state);
      this.drainNextQueuedPrompt(state);

      return {
        queued: false,
        stopReason: result.stopReason,
        message: assistantMsg ? { ...assistantMsg } : undefined,
      };
    } catch (error) {
      const errText = error instanceof Error ? error.message : String(error);
      const assistantMsg = ensureAssistantMessage();
      assistantMsg.stopReason = "error";
      assistantMsg.text = assistantMsg.text.trim()
        ? `${assistantMsg.text}\n\n[Error] ${errText}`
        : errText;
      this.stateDb?.updateMessage(assistantMsg.id, {
        text: assistantMsg.text,
        thoughtText: assistantMsg.thoughtText,
        stopReason: "error",
        toolCallsJson: JSON.stringify(assistantMsg.toolCalls ?? []),
        partsJson: JSON.stringify(assistantMsg.parts ?? []),
        adapterId: state.adapterId,
        model: state.activeModel,
      });
      this.cancelPendingPermissions(state);
      this.cancelPendingQuestions(state);
      state.isRunning = false;
      state.activeAssistantMessageId = null;
      this.emit({
        type: "turn_finished",
        workspaceId: state.workspaceId,
        threadId: state.threadId,
        stopReason: "error",
      });
      this.emitState(state);
      this.drainNextQueuedPrompt(state);
      throw error;
    }
  }

  private drainNextQueuedPrompt(state: ManagedSessionState): void {
    const next = state.queue.shift();
    if (!next) return;
    this.emitState(state);
    void this.executePromptTurn(state, next.userText, next.context).catch(() => undefined);
  }

  async cancelTurn(workspaceId: string, threadId?: string): Promise<{ cancelled: boolean }> {
    const state = threadId
      ? this.sessionsByThread.get(threadId)
      : this.getActiveSession(workspaceId);
    if (!state) return { cancelled: false };

    this.cancelPendingPermissions(state);
    this.cancelPendingQuestions(state);

    await state.driver.cancelTurn();
    this.emitState(state);
    return { cancelled: true };
  }

  async rollbackToMessage(input: {
    workspaceId: string;
    messageId: string;
  }): Promise<{ snapshot: AcpSessionSnapshot | null; restoredText: string }> {
    const workspaceId = input.workspaceId;
    const live = this.getActiveSession(workspaceId);
    if (live?.isRunning) {
      throw new GovernanceError(
        "ACP_SESSION_BUSY",
        "Stop the active Agent turn before rolling back messages.",
      );
    }

    const threadId =
      live?.threadId ?? this.getExistingActiveThreadId(input.workspaceId) ?? workspaceId;
    const currentMessages =
      live?.messages ??
      (this.stateDb ? this.stateDb.listMessages(threadId).map(parsePersistedMessage) : []);
    const target = currentMessages.find((m) => m.id === input.messageId);
    if (!target) {
      throw new GovernanceError(
        "ACP_MESSAGE_NOT_FOUND",
        `Message "${input.messageId}" not found in session "${workspaceId}".`,
      );
    }

    const targetSeq = target.seq ?? 0;
    const restoredText = target.role === "user" ? target.text : "";

    await this.disposeSession(input.workspaceId, threadId);
    this.stateDb?.deleteProviderThreadsForThread(threadId);
    this.stateDb?.deleteMessagesFromSeq(threadId, targetSeq);

    const persisted = await this.loadPersistedSession(input.workspaceId);
    const meta = this.getEffectivePreference({ workspaceId, threadId });
    const snapshot: AcpSessionSnapshot = persisted ?? {
      workspaceId,
      threadId,
      sessionId: `persisted-${threadId}`,
      adapterId: meta?.activeAdapterId ?? target.adapterId ?? "codex",
      cwd: "",
      connected: false,
      isRunning: false,
      queueLength: 0,
      queuedPrompts: [],
      activeModel: meta?.activeModel,
      activeEffort: meta?.activeEffort,
      configOptions: [],
      messages: [],
      pendingPermissions: [],
      pendingQuestions: [],
    };
    this.emit({ type: "session_state", snapshot });
    return { snapshot, restoredText };
  }

  async disposeSession(workspaceId: string, threadId?: string): Promise<void> {
    const targets = threadId
      ? [this.sessionsByThread.get(threadId)].filter((s): s is ManagedSessionState => Boolean(s))
      : this.getLiveSessionsForWorkspace(workspaceId);

    for (const state of targets) {
      this.sessionsByThread.delete(state.threadId);
      for (const pending of state.pendingPermissions.values()) {
        pending.cleanup?.();
        pending.view.status = "cancelled";
        pending.resolve({ outcome: { outcome: "cancelled" } });
      }
      state.pendingPermissions.clear();
      this.cancelPendingQuestions(state);
      for (const queued of state.queue.splice(0)) {
        void queued;
      }
      await state.driver.dispose().catch(() => undefined);
    }
  }

  async disposeWorkspaceSessions(workspaceId: string): Promise<void> {
    const entries = Array.from(this.sessionsByThread.values()).filter(
      (state) => state.workspaceId === workspaceId,
    );
    for (const state of entries) {
      await this.disposeSession(state.workspaceId, state.threadId).catch(() => undefined);
    }
  }

  async disposeAll(): Promise<void> {
    const entries = Array.from(this.sessionsByThread.values());
    for (const state of entries) {
      await this.disposeSession(state.workspaceId, state.threadId).catch(() => undefined);
    }
    await this.codexPool.disposeAll().catch(() => undefined);
    this.stateDb?.close();
  }
}
