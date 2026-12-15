import { flushSync } from "react-dom";
import { create } from "zustand";
import { applyLocalePreference } from "@/i18n/core";
import { createAcpSlice } from "./slices/acp-slice";
import { createCanvasSlice } from "./slices/canvas-slice";
import { createDesignSystemSlice } from "./slices/design-system-slice";
import { createProjectSlice } from "./slices/project-slice";
import {
  applyThemePreference,
  DEFAULT_CLIENT_SETTINGS,
  makeDsBaselineProjectId,
  resolveActiveAcpTarget,
  resolveProjectEditId,
  serverSeqState,
  toErrMessage,
  type WorkbenchState,
} from "./store-types";

export {
  applyThemePreference,
  BASELINE_DRAFT_ID,
  type CanvasTool,
  type CanvasViewport,
  type HomeSection,
  makeDsBaselineProjectId,
  type RightDrawerMode,
  resolveActiveAcpTarget,
  resolveProjectEditId,
  type SelectedCanvasElement,
  type WorkbenchState,
  type WorkbenchTab,
  type WorkspaceMode,
} from "./store-types";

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
  workspaceMode: "home",
  homeSection: "overview",
  sidebarOpen: true,
  rightDrawer: null,
  settingsOpen: false,
  settingsSection: "general",

  designSystems: [],
  trashedDesignSystems: [],
  selectedDsId: null,
  selectedDsVersion: undefined,
  dsVersions: [],
  dsInspection: null,

  projects: [],
  trashedProjects: [],
  selectedProjectId: null,
  projectInspection: null,
  projectResolvedDs: null,

  activeDraftId: null,
  assetVersions: [],

  timeline: null,
  timelineOpen: false,
  timelineBusy: false,
  pageCheckReport: null,

  canvasDoc: null,
  canvasContextKey: null,
  canvasPersisted: false,
  discoveredModules: [],
  activeCanvasPageId: null,
  selectedFrameId: null,
  canvasTool: "hand",

  servers: [],
  presentationFlows: [],
  lastCapture: null,

  viewport: "desktop",
  activeRoute: "/",
  selectionMode: false,
  selectedElement: null,
  selectedElements: [],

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
  referenceDirsByAsset: {},
  pendingAttachmentsByAsset: {},
  skills: [],
  activeSkillIds: ["using-murasaki"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) => {
    set((state) => ({
      activeTab,
      settingsOpen: false,
      workspaceMode: activeTab === "home" ? "home" : state.workspaceMode,
    }));
    if (activeTab === "home") {
      void window.murasaki.project
        .list()
        .then((projects) => set({ projects }))
        .catch(() => undefined);
    }
  },
  setHomeSection: (homeSection) => set({ homeSection }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setRightDrawer: (rightDrawer) => set({ rightDrawer }),
  setSettingsOpen: (settingsOpen, section) =>
    set((state) => ({
      settingsOpen,
      settingsSection: section ?? state.settingsSection,
    })),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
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
    set({ selectionMode, canvasTool: selectionMode ? "inspect" : "hand" }),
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
  setSelectedAdapterId: (selectedAdapterId) => set({ selectedAdapterId, acpError: null }),
  switchAcpAdapter: async (adapterId) => {
    const state = get();
    const target = resolveActiveAcpTarget(state);
    const { acpConnecting, acpSessions } = state;
    if (acpConnecting || (target && acpSessions[target.draftKey]?.isRunning)) {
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
    if (target) {
      const snapshot = await window.murasaki.acp
        .selectPreference({
          projectId: target.projectId,
          draftId: target.draftId,
          adapterId,
          model,
          effort,
        })
        .catch(() => null);
      if (snapshot) {
        set((prev) => ({
          acpSessions: { ...prev.acpSessions, [snapshot.draftKey]: snapshot },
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
    const target = resolveActiveAcpTarget(state);
    if (target) {
      void window.murasaki.acp
        .syncSkills({
          projectId: target.projectId,
          draftId: target.draftId,
          adapterId: state.selectedAdapterId,
          skillIds: nextSkillIds,
        })
        .catch(() => undefined);
    }
  },

  openProjectWorkspace: async (projectId, draftId) => {
    serverSeqState.projectServerSeq += 1;
    const explicitDraftId = draftId !== undefined ? (draftId ?? null) : undefined;
    set({
      workspaceMode: "project",
      activeTab: "canvas",
      settingsOpen: false,
      selectedProjectId: projectId,
      activeDraftId: explicitDraftId ?? null,
      canvasDoc: null,
      canvasContextKey: null,
      projectInspection: null,
      projectResolvedDs: null,
      pageCheckReport: null,
      selectedFrameId: null,
      selectedElement: null,
      selectedElements: [],
      checkedCommentIds: [],
      activeCommentId: null,
      canvasTool: "hand",
      selectionMode: false,
      rightDrawer: null,
      errorMessage: null,
    });

    await get().refreshProjectAndDrafts(projectId);
    const currentState = get();
    if (currentState.selectedProjectId !== projectId) return;
    void get().ensureServerRunning(undefined, { silent: true });
  },

  openDesignSystemWorkspace: async (dsId) => {
    serverSeqState.projectServerSeq += 1;
    set({
      workspaceMode: "design-system",
      activeTab: "design-system",
      settingsOpen: false,
      selectedDsId: dsId,
      selectedDsVersion: undefined,
      activeDraftId: null,
      dsInspection: null,
      rightDrawer: null,
      errorMessage: null,
    });

    await get().refreshDesignSystem(dsId, undefined);
    await get().refreshActiveAcpSession();
    const currentState = get();
    if (currentState.selectedDsId !== dsId) return;
    void get().ensureDesignSystemServerRunning(dsId, undefined);
  },

  createFromHomePrompt: async ({
    kind = "project",
    prompt,
    designSystems: requestedSystems,
    referenceDirs: initialRefDirs,
    attachments: initialAttachments,
  }) => {
    const trimmed = prompt.trim();
    if (!trimmed) return false;
    set({ busy: true, errorMessage: null });
    try {
      const hasSelectedDesignSystem = Boolean(requestedSystems && requestedSystems.length > 0);
      const resolvedKind: "project" | "design-system" = hasSelectedDesignSystem
        ? "project"
        : kind === "design-system"
          ? "design-system"
          : "project";

      // Fast deterministic local slug & initial title so creation is instant (no LLM wait before opening)
      const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? trimmed;
      const initialTitle = firstLine.length > 26 ? `${firstLine.slice(0, 26).trim()}…` : firstLine;
      const prefix = resolvedKind === "design-system" ? "ds" : "p";
      const randomHex = Math.random().toString(16).slice(2, 8);
      const slug = `${prefix}-${randomHex}`;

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

      const polishTitleInBackground = (
        assetKind: "project" | "design-system",
        assetId: string,
        fallbackTitle: string,
      ) => {
        void window.murasaki.utility
          .deriveMeta({ kind: assetKind, prompt: trimmed, hasSelectedDesignSystem })
          .then(async (meta) => {
            const polished = meta.title?.trim();
            if (!polished || polished === fallbackTitle) return;
            if (assetKind === "project") {
              await window.murasaki.project.rename(assetId, polished);
              const nextProjects = await window.murasaki.project.list();
              set({ projects: nextProjects });
              if (get().selectedProjectId === assetId) {
                const inspection = await window.murasaki.project.inspect(assetId).catch(() => null);
                if (inspection) set({ projectInspection: inspection });
              }
            } else {
              await window.murasaki.ds.rename(assetId, polished);
              const nextDs = await window.murasaki.ds.list();
              set({ designSystems: nextDs });
              if (get().selectedDsId === assetId) {
                const inspection = await window.murasaki.ds.inspect(assetId).catch(() => null);
                if (inspection) set({ dsInspection: inspection });
              }
            }
          })
          .catch(() => undefined);
      };

      if (resolvedKind === "design-system") {
        await window.murasaki.ds.init({
          id: slug,
          name: initialTitle,
          description: trimmed.slice(0, 160),
        });
        const designSystems = await window.murasaki.ds.list();
        const dsDraftKey = makeDsBaselineProjectId(slug);
        serverSeqState.projectServerSeq += 1;
        await runSyncTransition(() => {
          set((prev) => ({
            designSystems,
            sidebarOpen: true,
            workspaceMode: "design-system",
            activeTab: "design-system",
            settingsOpen: false,
            selectedDsId: slug,
            selectedDsVersion: undefined,
            activeDraftId: null,
            dsInspection: null,
            rightDrawer: null,
            errorMessage: null,
            ...(initialRefDirs && initialRefDirs.length > 0
              ? {
                  referenceDirsByAsset: {
                    ...prev.referenceDirsByAsset,
                    [dsDraftKey]: initialRefDirs,
                  },
                }
              : {}),
            ...(initialAttachments && initialAttachments.length > 0
              ? {
                  pendingAttachmentsByAsset: {
                    ...prev.pendingAttachmentsByAsset,
                    [dsDraftKey]: initialAttachments,
                  },
                }
              : {}),
          }));
        });
        void (async () => {
          await get().refreshDesignSystem(slug, undefined);
          await get().refreshActiveAcpSession();
          if (get().selectedDsId === slug) {
            void get().ensureDesignSystemServerRunning(slug, undefined);
          }
          void get().sendAcpPrompt(trimmed);
        })();
        polishTitleInBackground("design-system", slug, initialTitle);
        return true;
      }

      const resolvedRefs =
        requestedSystems && requestedSystems.length > 0
          ? requestedSystems.map((item) => ({
              id: item.id,
              ...(item.version ? { version: item.version } : {}),
            }))
          : undefined;

      await window.murasaki.project.init({
        id: slug,
        name: initialTitle,
        description: trimmed.slice(0, 160),
        ...(resolvedRefs ? { designSystems: resolvedRefs } : {}),
      });
      const [projects, designSystems] = await Promise.all([
        window.murasaki.project.list(),
        window.murasaki.ds.list(),
      ]);
      serverSeqState.projectServerSeq += 1;
      await runSyncTransition(() => {
        set((prev) => ({
          projects,
          designSystems,
          sidebarOpen: true,
          workspaceMode: "project",
          activeTab: "canvas",
          settingsOpen: false,
          selectedProjectId: slug,
          activeDraftId: null,
          canvasDoc: null,
          canvasContextKey: null,
          projectInspection: null,
          projectResolvedDs: null,
          pageCheckReport: null,
          selectedFrameId: null,
          selectedElement: null,
          selectedElements: [],
          checkedCommentIds: [],
          activeCommentId: null,
          canvasTool: "hand",
          selectionMode: false,
          rightDrawer: null,
          errorMessage: null,
          ...(initialRefDirs && initialRefDirs.length > 0
            ? {
                referenceDirsByAsset: { ...prev.referenceDirsByAsset, [slug]: initialRefDirs },
              }
            : {}),
          ...(initialAttachments && initialAttachments.length > 0
            ? {
                pendingAttachmentsByAsset: {
                  ...prev.pendingAttachmentsByAsset,
                  [slug]: initialAttachments,
                },
              }
            : {}),
        }));
      });
      void (async () => {
        await get().refreshProjectAndDrafts(slug);
        if (get().selectedProjectId === slug) {
          void get().ensureServerRunning(undefined, { silent: true });
        }
        void get().sendAcpPrompt(trimmed);
      })();
      polishTitleInBackground("project", slug, initialTitle);
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  ensureProjectPreview: async (projectId, force = false) => {
    try {
      const res = await window.murasaki.project.capturePreview(projectId, { force });
      if (res.saved && res.previewDataUrl) {
        const previewDataUrl = res.previewDataUrl;
        set((state) => ({
          projects: state.projects.map((project) =>
            project.id === projectId ? { ...project, previewDataUrl } : project,
          ),
        }));
      }
    } catch {
      // Non-blocking background cover capture
    }
  },

  loadCanvas: async () => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId) {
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
    const nextContextKey = `${selectedProjectId}::${editRefId ?? "main"}`;
    const contextChanged = get().canvasContextKey !== nextContextKey;
    try {
      const [loaded, flowsDoc] = await Promise.all([
        window.murasaki.canvas.load(selectedProjectId, editRefId ?? undefined),
        window.murasaki.canvas
          .loadFlows(selectedProjectId, editRefId ?? undefined)
          .catch(() => ({ schemaVersion: "1" as const, flows: [] })),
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
        designSystems,
        trashedDesignSystems,
        projects,
        trashedProjects,
        servers,
        adapters,
        skills,
        systemInfo,
        settings,
      ] = await Promise.all([
        window.murasaki.ds.list(),
        window.murasaki.ds.listTrashed(),
        window.murasaki.project.list(),
        window.murasaki.project.listTrashed(),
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
        designSystems,
        trashedDesignSystems,
        projects,
        trashedProjects,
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
    const [trashedDesignSystems, trashedProjects] = await Promise.all([
      window.murasaki.ds.listTrashed(),
      window.murasaki.project.listTrashed(),
    ]);
    set({ trashedDesignSystems, trashedProjects });
  },

  refreshDesignSystem: async (dsIdArg, versionArg) => {
    const state = get();
    const dsId = dsIdArg ?? state.selectedDsId;
    if (!dsId) {
      set({ dsInspection: null, dsVersions: [], selectedDsId: null });
      return;
    }
    const isDsWorkspace = state.workspaceMode === "design-system";
    try {
      const [versions, inspection] = await Promise.all([
        window.murasaki.ds.listVersions(dsId),
        window.murasaki.ds.inspect(dsId, versionArg ? { version: versionArg } : undefined),
      ]);
      set({
        selectedDsId: dsId,
        selectedDsVersion: versionArg,
        dsVersions: versions,
        dsInspection: inspection,
        ...(isDsWorkspace ? { activeDraftId: null, assetVersions: versions } : {}),
      });
      if (isDsWorkspace) {
        void get().refreshTimeline();
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectAndDrafts: async (projectIdArg) => {
    const projectId = projectIdArg ?? get().selectedProjectId;
    if (!projectId) {
      set({
        projectInspection: null,
        activeDraftId: null,
        assetVersions: [],
        timeline: null,
      });
      return;
    }
    try {
      const projectInspection = await window.murasaki.project.inspect(projectId);
      set({
        selectedProjectId: projectId,
        projectInspection,
        projectResolvedDs: projectInspection.resolvedDesignSystem,
        activeDraftId: null,
        assetVersions: [],
        selectedElement: null,
        selectedElements: [],
        serverError: null,
        acpError: null,
      });
      void get().refreshTimeline();

      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectResolvedDs: async () => {
    const state = get();
    const { selectedProjectId } = state;
    if (!selectedProjectId) {
      set({ projectResolvedDs: null });
      return;
    }
    const editRefId = resolveProjectEditId(state);
    try {
      const projectResolvedDs = await window.murasaki.project.inspectResolvedDs(
        selectedProjectId,
        editRefId ?? undefined,
      );
      set({ projectResolvedDs });
    } catch {
      // Keep existing resolved DS on transient error
    }
  },

  refreshActiveAcpSession: async () => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    try {
      const [acpSession, threadList] = await Promise.all([
        window.murasaki.acp.loadSession(target.projectId, target.draftId),
        typeof window.murasaki.acp.listThreads === "function"
          ? window.murasaki.acp.listThreads(target.projectId, target.draftId).catch(() => [])
          : Promise.resolve([]),
      ]);
      set((state) => {
        const persistedAdapterEnabled =
          acpSession && state.adapters.some((a) => a.id === acpSession.adapterId && a.enabled);
        const nextAdapterId =
          persistedAdapterEnabled && acpSession ? acpSession.adapterId : state.selectedAdapterId;
        const nextSessions = { ...state.acpSessions };
        if (acpSession) {
          nextSessions[target.draftKey] = acpSession;
        } else {
          delete nextSessions[target.draftKey];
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
          acpThreads: { ...state.acpThreads, [target.draftKey]: threadList },
        };
      });
    } catch {
      // Keep existing session snapshot on transient load error
    }
  },

  refreshDraftScopedAssets: async () => {
    const state = get();
    const { selectedProjectId } = state;
    await Promise.all([
      get().loadCanvas(),
      get().refreshProjectResolvedDs(),
      get().refreshActiveAcpSession(),
    ]);
    if (!selectedProjectId) {
      set({ comments: [], checkedCommentIds: [], activeCommentId: null });
      return;
    }
    try {
      const comments = await window.murasaki.comments.list(selectedProjectId, "main");
      set((prev) => {
        const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
        const prunedChecked = prev.checkedCommentIds.filter((id) => activeIds.has(id));
        const nextActiveComment =
          prev.activeCommentId && comments.some((c) => c.id === prev.activeCommentId)
            ? prev.activeCommentId
            : null;
        return {
          comments,
          checkedCommentIds: prunedChecked,
          activeCommentId: nextActiveComment,
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshServers: async () => {
    const servers = await window.murasaki.runtime.status();
    set({ servers });
  },

  ...createDesignSystemSlice(set, get),
  ...createProjectSlice(set, get),
  ...createCanvasSlice(set, get),
  ...createAcpSlice(set, get),
}));
