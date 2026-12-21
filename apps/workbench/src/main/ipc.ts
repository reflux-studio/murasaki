import { existsSync } from "node:fs";
import path from "node:path";
import {
  AcpSessionManager,
  AgentAdapterRegistry,
  CanvasService,
  CommentService,
  DesignSystemRegistryService,
  LivePreviewDiagnostics,
  PageCheckService,
  PreviewRuntimeManager,
  readJsonFile,
  resolveMurasakiHome,
  TimelineService,
  WorkspaceService,
  writeJsonAtomic,
} from "@murasaki/core";
import {
  type McpAskUserQuestionInput,
  type McpAskUserQuestionResult,
  type McpInlineApprovalRequest,
  type McpUpdatePlanInput,
  type McpUpdatePlanResult,
  type MurasakiLoopbackMcpServer,
  startMurasakiLoopbackMcpServer,
} from "@murasaki/mcp";
import type { BrowserWindow } from "electron";
import type {
  CommentsChangedEvent,
  TimelineChangedEvent,
  WorkbenchSettings,
} from "../shared/ipc-types.js";
import { registerAcpIpcHandlers } from "./ipc/acp-handlers.js";
import {
  DEFAULT_SETTINGS,
  type IpcHandlerContext,
  mergeSettings,
  readSettingsSync,
  resolveBundledSkillItems,
  resolveMcpServerBin,
} from "./ipc/context.js";
import { registerRegistryIpcHandlers } from "./ipc/ds-handlers.js";
import { registerSystemIpcHandlers } from "./ipc/system-handlers.js";
import { registerWorkspaceIpcHandlers } from "./ipc/workspace-handlers.js";
import { captureWorkspacePreview } from "./preview-capture.js";
import { WorkspaceWatcher } from "./workspace-watcher.js";

export interface WorkbenchCoreRuntime {
  homeDir: string;
  previewManager: PreviewRuntimeManager;
  timelineService: TimelineService;
  acpSessionManager: AcpSessionManager;
  ensureLoopbackMcp: () => Promise<MurasakiLoopbackMcpServer>;
  cleanup: () => Promise<void>;
}

interface ApprovalInputLike {
  workspaceId?: string;
  title: string;
  summary: string;
  highImpact: boolean;
  kind?: string;
  signal?: AbortSignal;
}

interface AskUserInputLike {
  workspaceId?: string;
  title?: string;
  questions: McpAskUserQuestionInput["questions"];
  signal?: AbortSignal;
}

interface UpdatePlanInputLike {
  workspaceId?: string;
  title?: string;
  steps?: McpUpdatePlanInput["steps"];
  clear?: boolean;
}

interface TimelineChangedLike {
  action: "committed" | "restored";
  workspaceId?: string;
  sha?: string;
  title?: string;
}

interface CommentsChangedLike {
  workspaceId?: string;
  commentId?: string;
}

/**
 * Bind all Workbench Electron IPC channels directly to @murasaki/core and @murasaki/skills,
 * delegating each domain to focused handler modules under `main/ipc/`.
 */
export function registerWorkbenchIpc(
  getWindow: () => BrowserWindow | null,
  explicitHomeDir?: string,
): WorkbenchCoreRuntime {
  const homeDir = resolveMurasakiHome(explicitHomeDir);
  const dsRegistryService = new DesignSystemRegistryService({ homeDir });
  const workspaceService = new WorkspaceService({ homeDir, registryService: dsRegistryService });
  const timelineService = new TimelineService({ homeDir, workspaceService });
  const previewManager = new PreviewRuntimeManager({ homeDir, workspaceService });
  const pageCheckService = new PageCheckService({
    homeDir,
    workspaceService,
    previewManager,
  });
  const canvasService = new CanvasService({ homeDir, workspaceService });
  const commentService = new CommentService({ homeDir, workspaceService });

  const settingsPath = path.join(homeDir, "state", "workbench-settings.json");
  const initialSettings = readSettingsSync(settingsPath);
  const adapterRegistry = new AgentAdapterRegistry({
    initialCustomAdapters: initialSettings.customAdapters,
    initialOverrides: initialSettings.providerOverrides,
  });

  const mcpBin = resolveMcpServerBin();
  const diagnostics = new LivePreviewDiagnostics({ previewManager, homeDir });
  const acpSessionManager = new AcpSessionManager({
    homeDir,
    timelineService,
    workspaceService,
    adapterRegistry,
    resolveSkills: resolveBundledSkillItems,
  });

  const emitCommentsChanged = (event: CommentsChangedEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:comments-changed", event);
    }
  };

  const emitTimelineChanged = (event: TimelineChangedEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:timeline-changed", event);
    }
  };

  const workspaceWatcher = new WorkspaceWatcher((event) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:workspace:delta", event);
    }
  }, previewManager);

  const requestInlineApproval = async (
    input: ApprovalInputLike,
  ): Promise<{ approved: boolean; reason?: string }> => {
    const workspaceId = input.workspaceId;
    if (!workspaceId) {
      return {
        approved: false,
        reason: "No active Workbench conversation session found for inline approval.",
      };
    }
    return acpSessionManager.requestInlineApproval(workspaceId, {
      title: input.title,
      description: input.summary,
      kind: input.kind ?? "commit",
      highImpact: input.highImpact,
      signal: input.signal,
      rawInput: { workspaceId },
    });
  };

  const requestUserQuestions = async (
    input: AskUserInputLike,
  ): Promise<McpAskUserQuestionResult> => {
    const workspaceId = input.workspaceId;
    if (!workspaceId) {
      return {
        answered: false,
        answers: [],
        reason: "No active Workbench conversation session found for user questions.",
      };
    }
    return acpSessionManager.requestUserQuestions(workspaceId, {
      title: input.title,
      questions: input.questions,
      signal: input.signal,
    });
  };

  const onUpdatePlan = (input: UpdatePlanInputLike): McpUpdatePlanResult => {
    const workspaceId = input.workspaceId;
    if (!workspaceId) {
      return { ok: false, stepCount: 0 };
    }
    const plan = acpSessionManager.updateSessionPlan(workspaceId, {
      title: input.title,
      steps: input.steps,
      clear: input.clear,
    });
    return {
      ok: true,
      stepCount: plan?.steps.length ?? 0,
      cleared: !plan,
    };
  };

  let loopbackMcp: MurasakiLoopbackMcpServer | null = null;
  let loopbackMcpStartPromise: Promise<MurasakiLoopbackMcpServer> | null = null;
  const ensureLoopbackMcp = async (): Promise<MurasakiLoopbackMcpServer> => {
    if (loopbackMcp) return loopbackMcp;
    if (!loopbackMcpStartPromise) {
      loopbackMcpStartPromise = startMurasakiLoopbackMcpServer({
        homeDir,
        timelineService,
        pageCheckService,
        previewManager,
        commentService,
        diagnostics,
        onCommentsChanged: (event: CommentsChangedLike) => {
          if (event.workspaceId) {
            emitCommentsChanged({
              workspaceId: event.workspaceId,
              ...(event.commentId ? { commentId: event.commentId } : {}),
            });
          }
        },
        requestInlineApproval: (input: McpInlineApprovalRequest) =>
          requestInlineApproval(input as unknown as ApprovalInputLike),
        requestUserQuestions: (input: McpAskUserQuestionInput) =>
          requestUserQuestions(input as unknown as AskUserInputLike),
        onUpdatePlan: (input: McpUpdatePlanInput) =>
          onUpdatePlan(input as unknown as UpdatePlanInputLike),
        onTimelineChanged: (event) => {
          const changed = event as unknown as TimelineChangedLike;
          if (changed.action === "committed" && changed.workspaceId) {
            void captureWorkspacePreview({
              workspaceId: changed.workspaceId,
              workspaceService,
              previewManager,
              force: true,
            }).catch(() => undefined);
          }
          if (changed.workspaceId) {
            emitTimelineChanged({
              action: changed.action,
              workspaceId: changed.workspaceId,
              ...(changed.sha ? { sha: changed.sha } : {}),
              ...(changed.title ? { title: changed.title } : {}),
            });
          }
        },
      }).then((server) => {
        loopbackMcp = server;
        acpSessionManager.setDefaultMcpServer({
          name: "murasaki",
          transport: "http",
          url: server.url,
          bearerToken: server.bearerToken,
        });
        return server;
      });
    }
    return loopbackMcpStartPromise;
  };
  void ensureLoopbackMcp().catch(() => undefined);

  const loadSettings = async (): Promise<WorkbenchSettings> => {
    let resolved: WorkbenchSettings;
    if (!existsSync(settingsPath)) {
      resolved = {
        ...DEFAULT_SETTINGS,
        defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds],
        providerOverrides: {},
      };
    } else {
      const parsed = await readJsonFile<Partial<WorkbenchSettings>>(settingsPath);
      resolved = mergeSettings(parsed);
    }
    const discovered = acpSessionManager.discoverAdapters();
    const currentDefault = discovered.find((a) => a.id === resolved.defaultAdapterId);
    if (!currentDefault?.enabled || !currentDefault.available) {
      const firstReady =
        discovered.find((a) => a.enabled && a.available) ?? discovered.find((a) => a.enabled);
      if (firstReady) {
        resolved = { ...resolved, defaultAdapterId: firstReady.id };
      }
    }
    return resolved;
  };

  const saveSettings = async (patch: Partial<WorkbenchSettings>): Promise<WorkbenchSettings> => {
    const current = await loadSettings();
    const next = mergeSettings({ ...current, ...patch });
    if (patch.customAdapters) {
      for (const existing of current.customAdapters) {
        acpSessionManager.adapterRegistry.removeCustomAdapter(existing.id);
      }
      for (const adapter of next.customAdapters) {
        acpSessionManager.adapterRegistry.registerAdapter(adapter);
      }
    }
    if (patch.providerOverrides) {
      acpSessionManager.adapterRegistry.setOverrides(next.providerOverrides);
    }
    await writeJsonAtomic(settingsPath, next);
    return next;
  };

  const cleanupWorkspaceRuntime = async (workspaceId: string): Promise<void> => {
    await previewManager.stopAllForWorkspace(workspaceId).catch(() => undefined);
    await acpSessionManager.disposeWorkspaceSessions(workspaceId).catch(() => undefined);
  };

  acpSessionManager.onEvent((event) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:acp-event", event);
    }
  });

  const ctx: IpcHandlerContext = {
    homeDir,
    mcpBin,
    getWindow,
    workspaceService,
    dsRegistryService,
    timelineService,
    workspaceWatcher,
    previewManager,
    pageCheckService,
    canvasService,
    commentService,
    acpSessionManager,
    getLoopbackMcp: () => loopbackMcp,
    ensureLoopbackMcp,
    loadSettings,
    saveSettings,
    cleanupWorkspaceRuntime,
    emitCommentsChanged,
    emitTimelineChanged,
  };

  registerRegistryIpcHandlers(ctx);
  registerWorkspaceIpcHandlers(ctx);
  registerAcpIpcHandlers(ctx);
  registerSystemIpcHandlers(ctx);

  return {
    homeDir,
    previewManager,
    timelineService,
    acpSessionManager,
    ensureLoopbackMcp,
    cleanup: async () => {
      workspaceWatcher.stopAll();
      await diagnostics.dispose().catch(() => undefined);
      await loopbackMcp?.close().catch(() => undefined);
      loopbackMcp = null;
      await previewManager.stopAll().catch(() => undefined);
      await acpSessionManager.disposeAll().catch(() => undefined);
      commentService.close();
    },
  };
}
