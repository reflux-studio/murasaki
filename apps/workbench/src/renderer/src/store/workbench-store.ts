import { flushSync } from "react-dom";
import { create } from "zustand";
import { applyLocalePreference, tCurrent } from "../i18n/core";
import { createAcpSlice } from "./slices/acp-slice";
import { createCanvasSlice } from "./slices/canvas-slice";
import { createWorkspaceSlice } from "./slices/workspace-slice";
import {
  applyThemePreference,
  DEFAULT_CLIENT_SETTINGS,
  resolveActiveWorkspaceId,
  serverSeqState,
  toErrMessage,
  type WorkbenchState,
} from "./store-types";
import { allocateWorkspaceId, deriveInitialWorkspaceName } from "./workspace-naming";

export { buildAgentActionPayload } from "./agent-actions";
export {
  type AgentActionIntent,
  applyThemePreference,
  type CanvasChoiceIntent,
  type CanvasChoiceItem,
  type CanvasTool,
  type CanvasViewport,
  DEFAULT_CLIENT_SETTINGS,
  type HomeSection,
  type PresentationMode,
  type RightDrawerMode,
  resolveActiveWorkspaceId,
  type SelectedCanvasElement,
  type WorkbenchState,
  type WorkbenchTab,
  type WorkspaceSettingsSection,
} from "./store-types";
export { allocateWorkspaceId, deriveInitialWorkspaceName } from "./workspace-naming";

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  initialized: false,
  busy: false,
  serverBusy: false,
  serverError: null,
  acpConnecting: false,
  connectingAdapterId: null,
  acpError: null,
  auditBusy: false,
  errorMessage: null,
  statusBanner: null,
  activeTab: "home",
  homeSection: "overview",
  sidebarOpen: true,
  rightDrawer: null,
  settingsOpen: false,
  settingsSection: "general",
  workspaceSettingsOpen: false,
  workspaceSettingsSection: "general",
  presentationMode: "off",

  registryDesignSystems: [],
  workspaces: [],
  trashedWorkspaces: [],
  activeWorkspaceId: null,
  workspaceInspection: null,
  workspaceResolvedDs: null,

  timeline: null,
  timelineBusy: false,
  pageCheckReport: null,

  canvasDoc: null,
  canvasContextKey: null,
  canvasPersisted: false,
  discoveredModules: [],
  activeCanvasPageId: null,
  selectedFrameId: null,
  canvasTool: "interact",

  servers: [],
  presentationFlows: [],
  lastCapture: null,

  viewport: "desktop",
  activeRoute: "/",
  selectionMode: false,
  selectedElement: null,
  selectedElements: [],
  elementContextOptions: {
    includeScreenshot: true,
    includeStyles: true,
    includeDom: true,
  },

  comments: [],
  checkedCommentIds: [],
  activeCommentId: null,

  adapters: [],
  probingAdapters: false,
  selectedAdapterId: "codex",
  selectedModelByAdapter: {},
  selectedEffortByAdapter: {},
  acpSessions: {},
  acpThreads: {},
  referenceDirsByWorkspace: {},
  pendingAttachmentsByWorkspace: {},
  skills: [],
  activeSkillIds: ["using-murasaki"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) => {
    set((state) => ({
      activeTab,
      settingsOpen: false,
      workspaceSettingsOpen: false,
      presentationMode: activeTab === "home" ? "off" : state.presentationMode,
    }));
    if (activeTab === "home") {
      void window.murasaki.workspace
        .list()
        .then((workspaces) => set({ workspaces }))
        .catch((error) => set({ errorMessage: toErrMessage(error) }));
    }
  },
  setHomeSection: (homeSection) => set({ homeSection }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setRightDrawer: (rightDrawer) => set({ rightDrawer }),
  setSettingsOpen: (settingsOpen, section) =>
    set((state) => ({
      settingsOpen,
      settingsSection: section ?? state.settingsSection,
      ...(settingsOpen ? { workspaceSettingsOpen: false } : {}),
    })),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setWorkspaceSettingsOpen: (workspaceSettingsOpen, section) =>
    set((state) => ({
      workspaceSettingsOpen,
      workspaceSettingsSection: section ?? state.workspaceSettingsSection,
      ...(workspaceSettingsOpen ? { settingsOpen: false } : {}),
    })),
  setWorkspaceSettingsSection: (workspaceSettingsSection) => set({ workspaceSettingsSection }),
  setPresentationMode: (presentationMode) => set({ presentationMode }),
  setCanvasTool: (canvasTool) =>
    set({
      canvasTool,
      selectionMode: canvasTool === "inspect",
    }),
  setActiveCanvasPageId: (activeCanvasPageId) =>
    set({
      activeCanvasPageId,
      selectedFrameId: null,
      selectedElement: null,
      selectedElements: [],
      activeCommentId: null,
    }),
  setSelectedFrameId: (selectedFrameId) => set({ selectedFrameId }),
  setViewport: (viewport) => set({ viewport }),
  setActiveRoute: (activeRoute) => set({ activeRoute }),
  setSelectionMode: (selectionMode) =>
    set({ selectionMode, canvasTool: selectionMode ? "inspect" : "interact" }),
  setSelectedElement: (anchor) =>
    set({
      selectedElement: anchor,
      selectedElements: anchor ? [anchor] : [],
    }),
  toggleOrSelectElement: (anchor, append = false) =>
    set((state) => {
      if (!append) {
        return { selectedElement: anchor, selectedElements: [anchor] };
      }
      const existsIdx = state.selectedElements.findIndex(
        (item) => item.selector === anchor.selector && item.frameId === anchor.frameId,
      );
      const nextList =
        existsIdx >= 0
          ? state.selectedElements.filter((_, idx) => idx !== existsIdx)
          : [...state.selectedElements, anchor];
      return {
        selectedElements: nextList,
        selectedElement: nextList[nextList.length - 1] ?? null,
      };
    }),
  removeSelectedElement: (selector, frameId) =>
    set((state) => {
      const nextList = state.selectedElements.filter(
        (item) =>
          !(item.selector === selector && (frameId === undefined || item.frameId === frameId)),
      );
      return {
        selectedElements: nextList,
        selectedElement: nextList[nextList.length - 1] ?? null,
      };
    }),
  clearSelectedElements: () => set({ selectedElement: null, selectedElements: [] }),
  setElementContextOptions: (patch) =>
    set((state) => ({
      elementContextOptions: { ...state.elementContextOptions, ...patch },
    })),
  setSelectedAdapterId: (selectedAdapterId) => set({ selectedAdapterId, acpError: null }),
  switchAcpAdapter: async (adapterId) => {
    const state = get();
    const workspaceId = resolveActiveWorkspaceId(state);
    const { acpConnecting, acpSessions } = state;
    if (acpConnecting || (workspaceId && acpSessions[workspaceId]?.isRunning)) {
      return;
    }
    const adapter = state.adapters.find((a) => a.id === adapterId);
    const model = state.selectedModelByAdapter[adapterId] ?? adapter?.defaultModel;
    const effort = state.selectedEffortByAdapter[adapterId] ?? adapter?.defaultEffort;
    set((prev) => ({
      selectedAdapterId: adapterId,
      acpError: null,
      selectedModelByAdapter: model
        ? { ...prev.selectedModelByAdapter, [adapterId]: model }
        : prev.selectedModelByAdapter,
      selectedEffortByAdapter: effort
        ? { ...prev.selectedEffortByAdapter, [adapterId]: effort }
        : prev.selectedEffortByAdapter,
    }));
    if (workspaceId) {
      const snapshot = await window.murasaki.acp
        .selectPreference({
          workspaceId,
          adapterId,
          model,
          effort,
        })
        .catch((error) => {
          set({ errorMessage: toErrMessage(error) });
          return null;
        });
      if (snapshot) {
        set((prev) => ({
          acpSessions: { ...prev.acpSessions, [snapshot.workspaceId || workspaceId]: snapshot },
        }));
      }
    }
  },
  toggleSkill: (skillId) => {
    const nextSkillIds = get().activeSkillIds.includes(skillId)
      ? get().activeSkillIds.filter((s) => s !== skillId)
      : [...get().activeSkillIds, skillId];
    set({ activeSkillIds: nextSkillIds });
    const state = get();
    const workspaceId = resolveActiveWorkspaceId(state);
    if (workspaceId) {
      void window.murasaki.acp
        .syncSkills({
          workspaceId,
          adapterId: state.selectedAdapterId,
          skillIds: nextSkillIds,
        })
        .catch((error) => set({ errorMessage: toErrMessage(error) }));
    }
  },

  openWorkspace: async (workspaceId) => {
    serverSeqState.workspaceServerSeq += 1;
    set({
      activeTab: "canvas",
      settingsOpen: false,
      workspaceSettingsOpen: false,
      presentationMode: "off",
      activeWorkspaceId: workspaceId,
      canvasDoc: null,
      canvasContextKey: null,
      workspaceInspection: null,
      workspaceResolvedDs: null,
      pageCheckReport: null,
      selectedFrameId: null,
      selectedElement: null,
      selectedElements: [],
      checkedCommentIds: [],
      activeCommentId: null,
      canvasTool: "interact",
      selectionMode: false,
      rightDrawer: null,
      errorMessage: null,
    });

    await get().refreshWorkspaceAndDrafts(workspaceId);
    const currentState = get();
    if (currentState.activeWorkspaceId !== workspaceId) return;
    void get().ensureServerRunning({ silent: true });
  },

  createFromHomePrompt: async ({
    prompt,
    designSystems: requestedSystems,
    referenceDirs: initialRefDirs,
    attachments: initialAttachments,
    template,
  }) => {
    const trimmed = prompt.trim();
    if (!trimmed) return false;
    set({ busy: true, errorMessage: null });
    try {
      const [activeList, trashedList] = await Promise.all([
        window.murasaki.workspace.list(),
        window.murasaki.workspace.listTrashed(),
      ]);
      const existingIds = new Set([
        ...activeList.map((item) => item.id),
        ...trashedList.map((item) => item.id),
      ]);
      const slug = allocateWorkspaceId(existingIds);
      const initialTitle = deriveInitialWorkspaceName(trimmed);
      const resolvedRefs =
        requestedSystems && requestedSystems.length > 0
          ? requestedSystems.map((item) => ({
              id: item.id,
              ...(item.version ? { version: item.version } : {}),
            }))
          : undefined;

      await window.murasaki.workspace.init({
        id: slug,
        name: initialTitle,
        description: trimmed.slice(0, 160),
        ...(template ? { template } : {}),
        ...(resolvedRefs ? { designSystems: resolvedRefs } : {}),
      });
      const [workspaces, trashedWorkspaces] = await Promise.all([
        window.murasaki.workspace.list(),
        window.murasaki.workspace.listTrashed(),
      ]);
      serverSeqState.workspaceServerSeq += 1;

      const runSyncTransition = async (applyState: () => void): Promise<void> => {
        const doc = typeof document !== "undefined" ? document : null;
        const startVT = doc
          ? (
              doc as unknown as {
                startViewTransition?: (cb: () => void) => {
                  updateCallbackDone?: Promise<void>;
                  finished: Promise<void>;
                };
              }
            ).startViewTransition
          : undefined;
        if (typeof startVT === "function") {
          const transition = startVT.call(doc, () => {
            flushSync(applyState);
          });
          if (transition?.updateCallbackDone) {
            await transition.updateCallbackDone.catch(() => undefined);
          }
        } else {
          applyState();
        }
      };

      await runSyncTransition(() => {
        set((prev) => ({
          workspaces,
          trashedWorkspaces,
          sidebarOpen: true,
          activeTab: "canvas",
          settingsOpen: false,
          workspaceSettingsOpen: false,
          presentationMode: "off",
          activeWorkspaceId: slug,
          canvasDoc: null,
          canvasContextKey: null,
          workspaceInspection: null,
          workspaceResolvedDs: null,
          pageCheckReport: null,
          selectedFrameId: null,
          selectedElement: null,
          selectedElements: [],
          checkedCommentIds: [],
          activeCommentId: null,
          canvasTool: "interact",
          selectionMode: false,
          rightDrawer: null,
          errorMessage: null,
          ...(initialRefDirs && initialRefDirs.length > 0
            ? {
                referenceDirsByWorkspace: {
                  ...prev.referenceDirsByWorkspace,
                  [slug]: initialRefDirs,
                },
              }
            : {}),
          ...(initialAttachments && initialAttachments.length > 0
            ? {
                pendingAttachmentsByWorkspace: {
                  ...prev.pendingAttachmentsByWorkspace,
                  [slug]: initialAttachments,
                },
              }
            : {}),
        }));
      });
      void (async () => {
        await get().refreshWorkspaceAndDrafts(slug);
        if (get().activeWorkspaceId === slug) {
          void get().ensureServerRunning({ silent: true });
        }
        void get().sendAcpPrompt(trimmed);
      })();
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  ensureWorkspacePreview: async (workspaceId, force = false) => {
    try {
      const res = await window.murasaki.workspace.capturePreview(workspaceId, { force });
      if (res.saved && res.previewDataUrl) {
        const previewDataUrl = res.previewDataUrl;
        set((state) => ({
          workspaces: state.workspaces.map((workspace) =>
            workspace.id === workspaceId ? { ...workspace, previewDataUrl } : workspace,
          ),
        }));
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  loadCanvas: async () => {
    const state = get();
    const workspaceId = resolveActiveWorkspaceId(state);
    if (!workspaceId) {
      set({
        canvasDoc: null,
        canvasContextKey: null,
        canvasPersisted: false,
        discoveredModules: [],
        activeCanvasPageId: null,
        selectedFrameId: null,
      });
      return;
    }
    const nextContextKey = workspaceId;
    const contextChanged = get().canvasContextKey !== nextContextKey;
    try {
      const [loaded, flowsDoc] = await Promise.all([
        window.murasaki.canvas.load(workspaceId),
        window.murasaki.canvas.loadFlows(workspaceId),
      ]);
      const prevPage = get().activeCanvasPageId;
      const validPage =
        !contextChanged && prevPage && loaded.canvas.pages.some((p) => p.id === prevPage)
          ? prevPage
          : (loaded.canvas.activePage ?? loaded.canvas.pages[0]?.id ?? null);
      set({
        canvasDoc: loaded.canvas,
        canvasContextKey: nextContextKey,
        canvasPersisted: loaded.persisted,
        discoveredModules: loaded.discoveredModules,
        presentationFlows: flowsDoc.flows,
        activeCanvasPageId: validPage,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  bootstrapAll: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const wasInitialized = get().initialized;
      const [
        registryDesignSystems,
        workspaces,
        trashedWorkspaces,
        servers,
        adapters,
        skills,
        systemInfo,
        settings,
      ] = await Promise.all([
        window.murasaki.registry.list(),
        window.murasaki.workspace.list(),
        window.murasaki.workspace.listTrashed(),
        window.murasaki.runtime.status(),
        window.murasaki.acp.discoverAdapters(),
        window.murasaki.skills.list(),
        window.murasaki.system.getInfo(),
        window.murasaki.system.getSettings(),
      ]);

      applyLocalePreference(settings.locale);
      applyThemePreference(settings.theme);

      const preferredAdapter = adapters.find(
        (a) => a.id === settings.defaultAdapterId && a.enabled && a.available,
      );
      const bestReadyAdapter =
        preferredAdapter ??
        adapters.find((a) => a.enabled && a.available) ??
        adapters.find((a) => a.enabled) ??
        adapters.find((a) => a.available) ??
        adapters.find((a) => a.id === settings.defaultAdapterId) ??
        adapters[0];
      const firstAvailable = bestReadyAdapter?.id ?? "codex";

      const initialModels: Record<string, string> = {};
      const initialEfforts: Record<string, string> = {};
      for (const adapter of adapters) {
        if (adapter.defaultModel) {
          initialModels[adapter.id] = adapter.defaultModel;
        }
        if (adapter.defaultEffort) {
          initialEfforts[adapter.id] = adapter.defaultEffort;
        }
      }

      set({
        initialized: true,
        registryDesignSystems,
        workspaces,
        trashedWorkspaces,
        servers,
        adapters,
        selectedAdapterId: wasInitialized ? get().selectedAdapterId : firstAvailable,
        selectedModelByAdapter: wasInitialized ? get().selectedModelByAdapter : initialModels,
        selectedEffortByAdapter: wasInitialized ? get().selectedEffortByAdapter : initialEfforts,
        skills,
        systemInfo,
        settings,
        viewport: wasInitialized ? get().viewport : settings.defaultViewport,
        activeSkillIds: wasInitialized ? get().activeSkillIds : settings.defaultSkillIds,
      });

      if (!wasInitialized) {
        void get().probeAdapters();
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  refreshTrash: async () => {
    try {
      const [trashedWorkspaces, workspaces] = await Promise.all([
        window.murasaki.workspace.listTrashed(),
        window.murasaki.workspace.list(),
      ]);
      set({ trashedWorkspaces, workspaces });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshRegistryDesignSystems: async () => {
    try {
      const registryDesignSystems = await window.murasaki.registry.list();
      set({ registryDesignSystems });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshWorkspaceAndDrafts: async (workspaceIdArg) => {
    const workspaceId = workspaceIdArg ?? resolveActiveWorkspaceId(get());
    if (!workspaceId) {
      set({
        workspaceInspection: null,
        workspaceResolvedDs: null,
        timeline: null,
        canvasDoc: null,
        comments: [],
      });
      return;
    }
    try {
      const [workspaceInspection, workspaceResolvedDs] = await Promise.all([
        window.murasaki.workspace.inspect(workspaceId),
        window.murasaki.workspace.inspectResolvedDs(workspaceId),
      ]);
      set({
        activeWorkspaceId: workspaceId,
        workspaceInspection,
        workspaceResolvedDs,
        serverError: null,
        acpError: null,
      });
      void get().refreshTimeline();
      await Promise.all([
        get().loadCanvas(),
        get().refreshActiveAcpSession(),
        get().refreshComments(workspaceId),
      ]);
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshWorkspaceResolvedDs: async () => {
    const workspaceId = resolveActiveWorkspaceId(get());
    if (!workspaceId) {
      set({ workspaceResolvedDs: null });
      return;
    }
    try {
      const workspaceResolvedDs = await window.murasaki.workspace.inspectResolvedDs(workspaceId);
      set({ workspaceResolvedDs });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshActiveAcpSession: async () => {
    const workspaceId = resolveActiveWorkspaceId(get());
    if (!workspaceId) return;
    try {
      const [acpSession, threadList] = await Promise.all([
        window.murasaki.acp.loadSession(workspaceId),
        window.murasaki.acp.listThreads(workspaceId).catch(() => []),
      ]);
      set((state) => {
        const persistedAdapterEnabled =
          acpSession && state.adapters.some((a) => a.id === acpSession.adapterId && a.enabled);
        const nextAdapterId =
          persistedAdapterEnabled && acpSession ? acpSession.adapterId : state.selectedAdapterId;
        const nextSessions = { ...state.acpSessions };
        if (acpSession) {
          nextSessions[acpSession.workspaceId || workspaceId] = acpSession;
        } else {
          delete nextSessions[workspaceId];
        }
        return {
          selectedAdapterId: nextAdapterId,
          ...(acpSession?.activeModel
            ? {
                selectedModelByAdapter: {
                  ...state.selectedModelByAdapter,
                  [acpSession.adapterId]: acpSession.activeModel,
                },
              }
            : {}),
          ...(acpSession?.activeEffort
            ? {
                selectedEffortByAdapter: {
                  ...state.selectedEffortByAdapter,
                  [acpSession.adapterId]: acpSession.activeEffort,
                },
              }
            : {}),
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [workspaceId]: threadList },
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshWorkspaceScopedAssets: async () => {
    const workspaceId = resolveActiveWorkspaceId(get());
    await Promise.all([
      get().loadCanvas(),
      get().refreshWorkspaceResolvedDs(),
      get().refreshActiveAcpSession(),
    ]);
    if (!workspaceId) {
      set({ comments: [], checkedCommentIds: [], activeCommentId: null });
      return;
    }
    await get().refreshComments(workspaceId);
  },

  refreshServers: async () => {
    try {
      const servers = await window.murasaki.runtime.status();
      set({ servers });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  ...createWorkspaceSlice(set, get),
  ...createCanvasSlice(set, get),
  ...createAcpSlice(set, get),
}));

export function showWorkspaceStatus(workspaceName: string): void {
  useWorkbenchStore.setState({
    statusBanner: tCurrent("store.workspaceCreated", { name: workspaceName }),
  });
}
