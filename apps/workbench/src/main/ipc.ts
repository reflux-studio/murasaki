import { existsSync } from "node:fs";
import path from "node:path";
import {
  AcpSessionManager,
  AgentAdapterRegistry,
  CanvasService,
  CommentService,
  DesignSystemEditorService,
  DesignSystemRegistryService,
  DesignSystemService,
  LivePreviewDiagnostics,
  PageCheckService,
  PreviewRuntimeManager,
  ProjectService,
  readJsonFile,
  resolveMurasakiHome,
  TimelineService,
  writeJsonAtomic,
} from "@murasaki/core";
import {
  type McpAskUserQuestionInput,
  type McpAskUserQuestionResult,
  type McpInlineApprovalRequest,
  type McpTimelineChangedEvent,
  type McpUpdatePlanInput,
  type McpUpdatePlanResult,
  type MurasakiLoopbackMcpServer,
  startMurasakiLoopbackMcpServer,
} from "@murasaki/mcp";
import type { BrowserWindow } from "electron";
import type { CommentsChangedEvent, WorkbenchSettings } from "../shared/ipc-types.js";
import { registerAcpIpcHandlers } from "./ipc/acp-handlers.js";
import {
  DEFAULT_SETTINGS,
  type IpcHandlerContext,
  mergeSettings,
  readSettingsSync,
  resolveBundledSkillItems,
  resolveMcpServerBin,
} from "./ipc/context.js";
import { registerDesignSystemIpcHandlers } from "./ipc/ds-handlers.js";
import { registerProjectIpcHandlers } from "./ipc/project-handlers.js";
import { registerSystemIpcHandlers } from "./ipc/system-handlers.js";
import { captureProjectPreview } from "./preview-capture.js";
import { WorkspaceWatcher } from "./workspace-watcher.js";

export interface WorkbenchCoreRuntime {
  homeDir: string;
  previewManager: PreviewRuntimeManager;
  timelineService: TimelineService;
  acpSessionManager: AcpSessionManager;
  ensureLoopbackMcp: () => Promise<MurasakiLoopbackMcpServer>;
  cleanup: () => Promise<void>;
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
  const designSystemService = new DesignSystemService({ homeDir });
  const dsRegistryService = new DesignSystemRegistryService({ homeDir });
  const projectService = new ProjectService({ homeDir, designSystemService });
  const timelineService = new TimelineService({ homeDir, projectService, designSystemService });
  const dsEditorService = new DesignSystemEditorService({
    homeDir,
    designSystemService,
    projectService,
  });
  const previewManager = new PreviewRuntimeManager({
    homeDir,
    designSystemService,
    projectService,
  });
  const pageCheckService = new PageCheckService({
    homeDir,
    projectService,
    previewManager,
  });
  const canvasService = new CanvasService({
    homeDir,
    projectService,
  });
  const commentService = new CommentService({ homeDir, projectService });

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
    designSystemService,
    projectService,
    defaultPermissionMode: initialSettings.defaultPermissionMode,
    adapterRegistry,
    resolveSkills: resolveBundledSkillItems,
  });

  const emitCommentsChanged = (event: CommentsChangedEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:comments-changed", event);
    }
  };

  const emitTimelineChanged = (event: McpTimelineChangedEvent) => {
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
  });

  const requestInlineApproval = async (
    input: McpInlineApprovalRequest,
  ): Promise<{ approved: boolean; reason?: string }> => {
    const draftKey = acpSessionManager.findActiveDraftKeyForAsset(
      input.assetKind,
      input.assetId,
      undefined,
      input.sessionKey,
    );
    if (!draftKey) {
      return {
        approved: false,
        reason: "No active Workbench conversation session found for inline approval.",
      };
    }
    return acpSessionManager.requestInlineApproval(draftKey, {
      title: input.title,
      description: input.summary,
      kind: input.kind,
      highImpact: input.highImpact,
      signal: input.signal,
      rawInput: {
        assetKind: input.assetKind,
        assetId: input.assetId,
      },
    });
  };

  const requestUserQuestions = async (
    input: McpAskUserQuestionInput,
  ): Promise<McpAskUserQuestionResult> => {
    const draftKey = acpSessionManager.findActiveDraftKeyForAsset(
      input.assetKind,
      input.assetId,
      undefined,
      input.sessionKey,
    );
    if (!draftKey) {
      return {
        answered: false,
        answers: [],
        reason: "No active Workbench conversation session found for user questions.",
      };
    }
    return acpSessionManager.requestUserQuestions(draftKey, {
      title: input.title,
      questions: input.questions,
      signal: input.signal,
    });
  };

  const onUpdatePlan = (input: McpUpdatePlanInput): McpUpdatePlanResult => {
    const draftKey = acpSessionManager.findActiveDraftKeyForAsset(
      input.assetKind,
      input.assetId,
      undefined,
    );
    if (!draftKey) {
      return { ok: false, stepCount: 0 };
    }
    const plan = acpSessionManager.updateSessionPlan(draftKey, {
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
        onCommentsChanged: emitCommentsChanged,
        requestInlineApproval,
        requestUserQuestions,
        onUpdatePlan,
        onTimelineChanged: (event) => {
          if (event.assetKind === "project") {
            void captureProjectPreview({
              projectId: event.assetId,
              projectService,
              previewManager,
              force: true,
            }).catch(() => undefined);
          }
          emitTimelineChanged(event);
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
    if (patch.defaultPermissionMode) {
      acpSessionManager.setDefaultPermissionMode(next.defaultPermissionMode);
    }
    await writeJsonAtomic(settingsPath, next);
    return next;
  };

  const cleanupProjectRuntime = async (projectId: string): Promise<void> => {
    await previewManager.stopAllForProject(projectId).catch(() => undefined);
    await acpSessionManager.disposeProjectSessions(projectId).catch(() => undefined);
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
    designSystemService,
    dsRegistryService,
    projectService,
    timelineService,
    dsEditorService,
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
    cleanupProjectRuntime,
    emitCommentsChanged,
    emitTimelineChanged,
  };

  registerDesignSystemIpcHandlers(ctx);
  registerProjectIpcHandlers(ctx);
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
    },
  };
}
