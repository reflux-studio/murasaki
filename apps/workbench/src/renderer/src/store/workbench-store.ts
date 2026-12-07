import { create } from "zustand";
import { applyLocalePreference, getInitialLocale, tCurrent } from "@/i18n/core";
import type {
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AcpThreadSummary,
  AgentAdapterSpec,
  AgentProviderOverride,
  AuditReport,
  CanvasDocument,
  CaptureRouteResult,
  CommentAnchor,
  CreateDraftInput,
  DesignComment,
  DesignCommentStatus,
  DesignSystemSummary,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DraftRecord,
  ExceptionRecord,
  Foundation,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  MurasakiSkillEntry,
  MurasakiSkillId,
  PresentationFlow,
  PreviewServerStatusItem,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  PromoteGovernanceInput,
  RecordExceptionInput,
  ReleaseRecord,
  ResolvedWorkspaceDesignSystem,
  ReviewRefOption,
  ReviewSessionInfo,
  SelectedElementAnchor,
  ThemePreference,
  TokenExportFormat,
  VariationSetRecord,
  WorkbenchSettings,
  WorkbenchSystemInfo,
} from "../../../shared/ipc-types.js";

export type WorkbenchTab = "home" | "canvas" | "design-system" | "review";
export type WorkspaceMode = "home" | "project" | "design-system";
export type CanvasViewport = "desktop" | "narrow" | "fit";
export type CanvasTool = "hand" | "inspect" | "comment";
export type RightDrawerMode = null | "comments" | "delta";

export interface SelectedCanvasElement extends SelectedElementAnchor {
  frameId?: string;
}

const initialLocale = getInitialLocale();
applyLocalePreference(initialLocale);

const DEFAULT_CLIENT_SETTINGS: WorkbenchSettings = {
  locale: initialLocale,
  theme: "system",
  defaultViewport: "desktop",
  autoReleaseInitialDs: true,
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
  defaultAdapterId: "codex",
  defaultSkillIds: [
    "ds-extract",
    "ds-author",
    "design-page",
    "design-audit",
    "design-promote",
    "design-handoff",
  ],
  customAdapters: [],
  providerOverrides: {},
};

// Module-level deduplication maps to keep background auto-start & auto-connect idempotent
const inFlightServerStarts = new Map<string, Promise<void>>();
const inFlightAcpConnects = new Map<string, Promise<boolean>>();

export function applyThemePreference(theme: ThemePreference): void {
  if (typeof document === "undefined") return;
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
}

interface WorkbenchState {
  initialized: boolean;
  busy: boolean;
  serverBusy: boolean;
  serverError: string | null;
  acpConnecting: boolean;
  connectingAdapterId: string | null;
  acpError: string | null;
  auditBusy: boolean;
  errorMessage: string | null;
  statusBanner: string | null;
  activeTab: WorkbenchTab;
  workspaceMode: WorkspaceMode;
  sidebarOpen: boolean;
  rightDrawer: RightDrawerMode;
  settingsOpen: boolean;
  settingsSection: "general" | "agents" | "skills" | "runtime";
  commandPaletteOpen: boolean;

  designSystems: DesignSystemSummary[];
  trashedDesignSystems: DesignSystemSummary[];
  selectedDsId: string | null;
  selectedDsVersion: string | undefined;
  dsVersions: ReleaseRecord[];
  dsInspection: InspectDesignSystemResult | null;

  projects: ProjectSummary[];
  trashedProjects: ProjectSummary[];
  selectedProjectId: string | null;
  projectInspection: ProjectInspection | null;
  projectResolvedDs: ResolvedWorkspaceDesignSystem | null;
  exceptionsResult: ListExceptionsResult | null;

  drafts: DraftRecord[];
  activeDraftId: string | null;

  canvasDoc: CanvasDocument | null;
  canvasContextKey: string | null;
  canvasPersisted: boolean;
  discoveredModules: DiscoveredModule[];
  activeCanvasPageId: string | null;
  selectedFrameId: string | null;
  canvasTool: CanvasTool;

  servers: PreviewServerStatusItem[];
  presentationFlows: PresentationFlow[];
  lastCapture: CaptureRouteResult | null;

  viewport: CanvasViewport;
  activeRoute: string;
  selectionMode: boolean;
  selectedElement: SelectedCanvasElement | null;
  selectedElements: SelectedCanvasElement[];

  comments: DesignComment[];
  checkedCommentIds: string[];
  activeCommentId: string | null;
  variations: VariationSetRecord[];
  auditReport: AuditReport | null;
  reviewRefs: ReviewRefOption[];
  reviewSession: ReviewSessionInfo | null;

  adapters: DiscoveredAgentAdapter[];
  probingAdapters: boolean;
  selectedAdapterId: string;
  selectedModelByAdapter: Record<string, string>;
  selectedEffortByAdapter: Record<string, string>;
  acpSessions: Record<string, AcpDraftSessionSnapshot>;
  acpThreads: Record<string, AcpThreadSummary[]>;
  skills: MurasakiSkillEntry[];
  activeSkillIds: MurasakiSkillId[];

  systemInfo: WorkbenchSystemInfo | null;
  settings: WorkbenchSettings;

  clearMessages: () => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setSidebarOpen: (open: boolean) => void;
  setRightDrawer: (mode: RightDrawerMode) => void;
  setSettingsOpen: (open: boolean, section?: "general" | "agents" | "skills" | "runtime") => void;
  setSettingsSection: (section: "general" | "agents" | "skills" | "runtime") => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setCanvasTool: (tool: CanvasTool) => void;
  setActiveCanvasPageId: (pageId: string | null) => void;
  setSelectedFrameId: (frameId: string | null) => void;
  setViewport: (viewport: CanvasViewport) => void;
  setActiveRoute: (route: string) => void;
  setSelectionMode: (enabled: boolean) => void;
  setSelectedElement: (anchor: SelectedCanvasElement | null) => void;
  toggleOrSelectElement: (anchor: SelectedCanvasElement, append?: boolean) => void;
  removeSelectedElement: (selector: string, frameId?: string) => void;
  clearSelectedElements: () => void;
  setSelectedAdapterId: (adapterId: string) => void;
  switchAcpAdapter: (adapterId: string) => Promise<void>;
  toggleSkill: (skillId: MurasakiSkillId) => void;

  openProjectWorkspace: (projectId: string, draftId?: string) => Promise<void>;
  openDesignSystemWorkspace: (dsId: string) => Promise<void>;
  loadCanvas: () => Promise<void>;

  bootstrapAll: () => Promise<void>;
  refreshTrash: () => Promise<void>;
  refreshDesignSystem: (dsId?: string, version?: string) => Promise<void>;
  refreshProjectAndDrafts: (projectId?: string) => Promise<void>;
  refreshProjectResolvedDs: () => Promise<void>;
  refreshDraftScopedAssets: () => Promise<void>;
  refreshServers: () => Promise<void>;

  initDesignSystem: (
    input: InitDesignSystemInput,
    options?: { autoReleaseInitial?: boolean },
  ) => Promise<boolean>;
  releaseDesignSystem: (
    id: string,
    bump: "patch" | "minor" | "major",
    notes: string,
  ) => Promise<boolean>;
  trashDesignSystem: (id: string) => Promise<boolean>;
  restoreDesignSystem: (id: string) => Promise<boolean>;
  deleteDesignSystemPermanently: (id: string) => Promise<boolean>;
  exportTokens: (format: TokenExportFormat) => Promise<string>;
  exportProjectTokens: (format: TokenExportFormat) => Promise<string>;
  saveFoundation: (foundation: Foundation, principlesMarkdown?: string) => Promise<void>;
  saveComponentAndSync: (component: ProductComponent, tsxSource?: string) => Promise<void>;

  initProject: (input: InitProjectInput & { releaseInitialIfNeeded?: boolean }) => Promise<boolean>;
  trashProject: (id: string) => Promise<boolean>;
  restoreProject: (id: string) => Promise<boolean>;
  deleteProjectPermanently: (id: string) => Promise<boolean>;
  emptyTrash: () => Promise<boolean>;
  unbindProjectDesignSystem: (designSystemId: string) => Promise<boolean>;
  rebindProjectDesignSystem: (
    oldDsId: string,
    newDsId: string,
    version?: string,
  ) => Promise<boolean>;
  createDraft: (input: CreateDraftInput) => Promise<boolean>;
  switchDraft: (draftId: string) => Promise<void>;
  discardDraft: (draftId: string) => Promise<void>;

  ensureServerRunning: (draftId?: string, options?: { silent?: boolean }) => Promise<void>;
  ensureDesignSystemServerRunning: (dsId?: string) => Promise<void>;
  captureCurrentRoute: () => Promise<void>;

  resolveSelectedElement: (payload: {
    frameId?: string;
    append?: boolean;
    selector: string;
    tagName?: string;
    componentName?: string;
    productComponentId?: string;
    textSnippet?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    clientBounds?: { x: number; y: number; width: number; height: number };
    dataSource?: string;
    debugStack?: string;
    computedStyles?: Record<string, string>;
    domSnippet?: string;
  }) => Promise<SelectedCanvasElement>;

  refreshComments: (projectId?: string, draftId?: string) => Promise<void>;
  setActiveCommentId: (commentId: string | null) => void;
  toggleCommentChecked: (commentId: string) => void;
  setCheckedCommentIds: (commentIds: string[]) => void;
  clearCheckedComments: () => void;
  addComment: (input: {
    anchor: CommentAnchor;
    body: string;
    attachments?: Array<{ label: string; dataUrl?: string; path?: string; mimeType?: string }>;
    autoCheck?: boolean;
  }) => Promise<DesignComment | undefined>;
  replyComment: (
    commentId: string,
    input: {
      body: string;
      attachments?: Array<{ label: string; dataUrl?: string; path?: string; mimeType?: string }>;
    },
  ) => Promise<void>;
  editComment: (commentId: string, body: string) => Promise<void>;
  setCommentStatus: (commentId: string, status: DesignCommentStatus) => Promise<void>;
  toggleCommentStatus: (comment: DesignComment) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;

  activateVariation: (setId: string, variantId: string) => Promise<void>;
  keepVariation: (setId: string, variantId?: string) => Promise<void>;
  discardVariation: (setId: string) => Promise<void>;

  runBaselineAudit: () => Promise<void>;
  loadReviewRefs: () => Promise<void>;
  startReview: (options?: { baseRefId?: string; targetRefId?: string }) => Promise<void>;
  stopReview: (stopDraftServer?: boolean) => Promise<void>;
  recordException: (input: RecordExceptionInput) => Promise<ExceptionRecord | undefined>;
  completeReviewAndMerge: (
    promotions: PromoteGovernanceInput[],
    mergeMessage?: string,
  ) => Promise<void>;

  discoverAdapters: () => Promise<void>;
  probeAdapters: (options?: { force?: boolean; adapterIds?: string[] }) => Promise<void>;
  updateProviderOverride: (
    adapterId: string,
    patch: Partial<AgentProviderOverride>,
  ) => Promise<void>;
  registerCustomAdapter: (spec: AgentAdapterSpec) => Promise<void>;
  removeCustomAdapter: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<WorkbenchSettings>) => Promise<void>;
  cleanupOrphanServers: () => Promise<void>;
  ensureAcpSession: (options?: { adapterId?: string; silent?: boolean }) => Promise<boolean>;
  refreshAcpThreads: (projectId?: string, draftId?: string) => Promise<void>;
  createAcpThread: (title?: string) => Promise<void>;
  switchAcpThread: (threadId: string) => Promise<void>;
  deleteAcpThread: (threadId: string) => Promise<void>;
  setAcpConfigOption: (configId: string, value: string | boolean) => Promise<void>;
  sendAcpPrompt: (userText: string) => Promise<void>;
  removeQueuedPrompt: (queueId: string) => Promise<void>;
  promoteQueuedPrompt: (queueId: string) => Promise<void>;
  resolveAcpPermission: (
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ) => Promise<void>;
  cancelAcpTurn: () => Promise<void>;
  rollbackAcpToMessage: (messageId: string) => Promise<string>;
  retryAcpTurn: (userMessageId: string) => Promise<void>;
  handleAcpEvent: (event: AcpSessionEvent) => void;
}

function getDraftKey(projectId: string | null, draftId: string | null): string | null {
  return projectId && draftId ? `${projectId}::${draftId}` : null;
}

function toErrMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^[A-Z][A-Za-z0-9]*Error:\s*/, "");
}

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
  sidebarOpen: true,
  rightDrawer: null,
  settingsOpen: false,
  settingsSection: "general",
  commandPaletteOpen: false,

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
  exceptionsResult: null,

  drafts: [],
  activeDraftId: null,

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
  variations: [],
  auditReport: null,
  reviewRefs: [],
  reviewSession: null,

  adapters: [],
  probingAdapters: false,
  selectedAdapterId: "codex",
  selectedModelByAdapter: {},
  selectedEffortByAdapter: {},
  acpSessions: {},
  acpThreads: {},
  skills: [],
  activeSkillIds: ["design-page"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) =>
    set((state) => ({
      activeTab,
      settingsOpen: false,
      workspaceMode: activeTab === "home" ? "home" : state.workspaceMode,
    })),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setRightDrawer: (rightDrawer) => set({ rightDrawer }),
  setSettingsOpen: (settingsOpen, section) =>
    set((state) => ({
      settingsOpen,
      settingsSection: section ?? state.settingsSection,
    })),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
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
    const { selectedProjectId, activeDraftId, acpConnecting, acpSessions } = get();
    const draftKey = getDraftKey(selectedProjectId, activeDraftId);
    if (acpConnecting || (draftKey && acpSessions[draftKey]?.isRunning)) {
      return;
    }
    const adapter = get().adapters.find((a) => a.id === adapterId);
    const model = get().selectedModelByAdapter[adapterId] ?? adapter?.defaultModel;
    const effort = get().selectedEffortByAdapter[adapterId] ?? adapter?.defaultEffort;
    set((state) => ({
      selectedAdapterId: adapterId,
      acpError: null,
      selectedModelByAdapter: model
        ? { ...state.selectedModelByAdapter, [adapterId]: model }
        : state.selectedModelByAdapter,
      selectedEffortByAdapter: effort
        ? { ...state.selectedEffortByAdapter, [adapterId]: effort }
        : state.selectedEffortByAdapter,
    }));
    if (selectedProjectId && activeDraftId) {
      const snapshot = await window.murasaki.acp
        .selectPreference({
          projectId: selectedProjectId,
          draftId: activeDraftId,
          adapterId,
          model,
          effort,
        })
        .catch(() => null);
      if (snapshot) {
        set((state) => ({
          acpSessions: { ...state.acpSessions, [snapshot.draftKey]: snapshot },
        }));
      }
    }
  },
  toggleSkill: (skillId) => {
    const nextSkillIds = get().activeSkillIds.includes(skillId)
      ? get().activeSkillIds.filter((s) => s !== skillId)
      : [...get().activeSkillIds, skillId];
    set({ activeSkillIds: nextSkillIds });
    const { selectedProjectId, activeDraftId, selectedAdapterId } = get();
    if (selectedProjectId && activeDraftId) {
      void window.murasaki.acp
        .syncSkills({
          projectId: selectedProjectId,
          draftId: activeDraftId,
          adapterId: selectedAdapterId,
          skillIds: nextSkillIds,
        })
        .catch(() => undefined);
    }
  },

  openProjectWorkspace: async (projectId, draftId) => {
    // Switch route immediately on click so cold navigation has zero perceived stall
    set({
      workspaceMode: "project",
      activeTab: "canvas",
      settingsOpen: false,
      selectedProjectId: projectId,
      ...(draftId !== undefined ? { activeDraftId: draftId } : {}),
      canvasDoc: null,
      canvasContextKey: null,
      projectInspection: null,
      projectResolvedDs: null,
      reviewRefs: [],
      reviewSession: null,
      auditReport: null,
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

    if (draftId) {
      await window.murasaki.draft.switchDraft(projectId, draftId).catch(() => undefined);
    }
    await get().refreshProjectAndDrafts(projectId);
    void get().ensureServerRunning(undefined, { silent: true });
  },

  openDesignSystemWorkspace: async (dsId) => {
    set({
      workspaceMode: "design-system",
      activeTab: "design-system",
      settingsOpen: false,
      selectedDsId: dsId,
      selectedDsVersion: undefined,
      dsInspection: null,
      rightDrawer: null,
      errorMessage: null,
    });

    await get().refreshDesignSystem(dsId, undefined);
    void get().ensureDesignSystemServerRunning(dsId);
  },

  loadCanvas: async () => {
    const { selectedProjectId, activeDraftId } = get();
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
    const nextContextKey = `${selectedProjectId}::${activeDraftId ?? "main"}`;
    const contextChanged = get().canvasContextKey !== nextContextKey;
    try {
      const [loaded, flowsDoc] = await Promise.all([
        window.murasaki.canvas.load(selectedProjectId, activeDraftId ?? undefined),
        window.murasaki.canvas
          .loadFlows(selectedProjectId, activeDraftId ?? undefined)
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
    const dsId = dsIdArg ?? get().selectedDsId;
    if (!dsId) {
      set({ dsInspection: null, dsVersions: [], selectedDsId: null });
      return;
    }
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
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectAndDrafts: async (projectIdArg) => {
    const projectId = projectIdArg ?? get().selectedProjectId;
    if (!projectId) {
      set({ projectInspection: null, drafts: [], activeDraftId: null, exceptionsResult: null });
      return;
    }
    try {
      const [projectInspection, draftList] = await Promise.all([
        window.murasaki.project.inspect(projectId),
        window.murasaki.draft.list(projectId),
      ]);
      const activeDraftId = draftList.activeDraftId ?? draftList.drafts[0]?.id ?? null;
      const exceptionsResult = await window.murasaki.audit.listExceptions(
        projectId,
        activeDraftId ?? undefined,
      );

      set({
        selectedProjectId: projectId,
        projectInspection,
        projectResolvedDs: projectInspection.resolvedDesignSystem,
        drafts: draftList.drafts,
        activeDraftId,
        exceptionsResult,
        selectedElement: null,
        selectedElements: [],
        serverError: null,
        acpError: null,
      });

      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectResolvedDs: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      set({ projectResolvedDs: null });
      return;
    }
    try {
      const projectResolvedDs = await window.murasaki.project.inspectResolvedDs(
        selectedProjectId,
        activeDraftId ?? undefined,
      );
      set({ projectResolvedDs });
    } catch {
      // Keep existing resolved DS on transient error
    }
  },

  refreshDraftScopedAssets: async () => {
    const { selectedProjectId, activeDraftId } = get();
    await Promise.all([get().loadCanvas(), get().refreshProjectResolvedDs()]);
    if (!selectedProjectId || !activeDraftId) {
      set({ comments: [], checkedCommentIds: [], activeCommentId: null, variations: [] });
      return;
    }
    try {
      const [comments, variations, acpSession, threadList] = await Promise.all([
        window.murasaki.comments.list(selectedProjectId, activeDraftId),
        window.murasaki.variations.list(selectedProjectId, activeDraftId),
        window.murasaki.acp.loadSession(selectedProjectId, activeDraftId),
        typeof window.murasaki.acp.listThreads === "function"
          ? window.murasaki.acp.listThreads(selectedProjectId, activeDraftId).catch(() => [])
          : Promise.resolve([]),
      ]);
      const key = getDraftKey(selectedProjectId, activeDraftId);
      set((state) => {
        const persistedAdapterEnabled =
          acpSession && state.adapters.some((a) => a.id === acpSession.adapterId && a.enabled);
        const nextAdapterId =
          persistedAdapterEnabled && acpSession ? acpSession.adapterId : state.selectedAdapterId;
        const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
        const prunedChecked = state.checkedCommentIds.filter((id) => activeIds.has(id));
        const nextActiveComment =
          state.activeCommentId && comments.some((c) => c.id === state.activeCommentId)
            ? state.activeCommentId
            : null;
        const nextSessions = { ...state.acpSessions };
        if (key) {
          if (acpSession) {
            nextSessions[key] = acpSession;
          } else {
            delete nextSessions[key];
          }
        }
        return {
          comments,
          checkedCommentIds: prunedChecked,
          activeCommentId: nextActiveComment,
          variations,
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
          acpThreads: key ? { ...state.acpThreads, [key]: threadList } : state.acpThreads,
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

  initDesignSystem: async (input, options = { autoReleaseInitial: true }) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.init(input);
      let releasedTag: string | undefined;
      if (options.autoReleaseInitial !== false) {
        const rel = await window.murasaki.ds.release(input.id, {
          version: "0.1.0",
          notes: "Initial DesignSystem release",
        });
        releasedTag = rel.tag;
      }
      const designSystems = await window.murasaki.ds.list();
      const targetVersion = releasedTag ? "0.1.0" : undefined;
      set({ designSystems, selectedDsId: input.id, selectedDsVersion: targetVersion });
      await get().refreshDesignSystem(input.id, targetVersion);
      set({
        statusBanner: releasedTag
          ? tCurrent("store.dsCreatedReleased", { id: input.id, tag: releasedTag })
          : tCurrent("store.dsCreatedDraft", { id: input.id }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  releaseDesignSystem: async (id, bump, notes) => {
    set({ busy: true, errorMessage: null });
    try {
      const res = await window.murasaki.ds.release(id, { bump, notes });
      const designSystems = await window.murasaki.ds.list();
      set({ designSystems, statusBanner: tCurrent("store.dsReleased", { id, tag: res.tag }) });
      await get().refreshDesignSystem(id, res.version);
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  trashDesignSystem: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.trash(id);
      const [designSystems, trashedDesignSystems, servers] = await Promise.all([
        window.murasaki.ds.list(),
        window.murasaki.ds.listTrashed(),
        window.murasaki.runtime.status(),
      ]);
      const isActiveStandalone =
        get().workspaceMode === "design-system" && get().selectedDsId === id;
      set({
        designSystems,
        trashedDesignSystems,
        servers,
        ...(isActiveStandalone
          ? {
              selectedDsId: null,
              selectedDsVersion: undefined,
              dsVersions: [],
              dsInspection: null,
              activeTab: "home" as const,
              workspaceMode: "home" as const,
            }
          : {}),
        statusBanner: tCurrent("store.dsTrashed", { id }),
      });
      if (get().workspaceMode === "project") {
        await get().refreshProjectResolvedDs();
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  restoreDesignSystem: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.restore(id);
      const [designSystems, trashedDesignSystems] = await Promise.all([
        window.murasaki.ds.list(),
        window.murasaki.ds.listTrashed(),
      ]);
      set({
        designSystems,
        trashedDesignSystems,
        statusBanner: tCurrent("store.dsRestored", { id }),
      });
      if (get().workspaceMode === "project") {
        await get().refreshProjectResolvedDs();
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  deleteDesignSystemPermanently: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.deletePermanently(id);
      const [trashedDesignSystems, servers] = await Promise.all([
        window.murasaki.ds.listTrashed(),
        window.murasaki.runtime.status(),
      ]);
      set({
        trashedDesignSystems,
        servers,
        statusBanner: tCurrent("store.dsDeleted", { id }),
      });
      if (get().workspaceMode === "project") {
        await get().refreshProjectResolvedDs();
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  exportTokens: async (format) => {
    const { selectedDsId, selectedDsVersion } = get();
    if (!selectedDsId) {
      return "";
    }
    const res = await window.murasaki.ds.exportTokens(selectedDsId, format, selectedDsVersion);
    return res.output;
  },

  exportProjectTokens: async (format) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      return "";
    }
    const res = await window.murasaki.project.exportResolvedTokens(
      selectedProjectId,
      format,
      activeDraftId ?? undefined,
    );
    return res.output;
  },

  saveFoundation: async (foundation, principlesMarkdown) => {
    const dsId = get().selectedDsId;
    if (!dsId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.saveFoundation({
        designSystemId: dsId,
        foundation,
        principlesMarkdown,
      });
      await get().refreshDesignSystem(dsId);
      set({ statusBanner: tCurrent("store.foundationSaved", { id: dsId }) });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  saveComponentAndSync: async (component, tsxSource) => {
    const dsId = get().selectedDsId;
    if (!dsId) return;
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.murasaki.ds.saveComponentAndSync({
        designSystemId: dsId,
        component,
        tsxSource,
        syncToProjects: true,
      });
      await Promise.all([get().refreshDesignSystem(dsId), get().refreshProjectAndDrafts()]);
      set({
        statusBanner: tCurrent("store.componentSynced", {
          name: component.name,
          count: result.syncedProjects.length,
        }),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  initProject: async ({ releaseInitialIfNeeded, ...input }) => {
    set({ busy: true, errorMessage: null });
    try {
      let currentSystems = await window.murasaki.ds.list();
      const targetDs = currentSystems.find((item) => item.id === input.designSystemId);
      let resolvedVersion = input.designSystemVersion;

      if (targetDs && targetDs.currentVersion === null && releaseInitialIfNeeded) {
        const rel = await window.murasaki.ds.release(targetDs.id, {
          version: "0.1.0",
          notes: "Initial SemVer release for Project binding",
        });
        resolvedVersion = rel.version;
        currentSystems = await window.murasaki.ds.list();
      }

      const created = await window.murasaki.project.init({
        ...input,
        designSystemVersion: resolvedVersion,
      });
      const projects = await window.murasaki.project.list();
      const primaryRef = created.designSystems[0] ?? created.designSystem;
      set({
        designSystems: currentSystems,
        projects,
        selectedDsId: primaryRef?.id ?? get().selectedDsId,
        selectedDsVersion: primaryRef?.version,
        selectedProjectId: created.id,
      });
      await Promise.all([
        primaryRef
          ? get().refreshDesignSystem(primaryRef.id, primaryRef.version)
          : Promise.resolve(),
        get().refreshProjectAndDrafts(created.id),
      ]);
      set({
        statusBanner: tCurrent("store.projectCreated", {
          id: created.id,
          dsId: primaryRef?.id ?? "standalone",
          dsVersion: primaryRef?.version ?? "0.0.0",
        }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  trashProject: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.trash(id);
      const [projects, trashedProjects, servers] = await Promise.all([
        window.murasaki.project.list(),
        window.murasaki.project.listTrashed(),
        window.murasaki.runtime.status(),
      ]);
      const isSelected = get().selectedProjectId === id;
      set({
        projects,
        trashedProjects,
        servers,
        ...(isSelected
          ? {
              selectedProjectId: null,
              projectInspection: null,
              projectResolvedDs: null,
              exceptionsResult: null,
              drafts: [],
              activeDraftId: null,
              canvasDoc: null,
              canvasContextKey: null,
              canvasPersisted: false,
              discoveredModules: [],
              activeCanvasPageId: null,
              selectedFrameId: null,
              selectedElement: null,
              selectedElements: [],
              comments: [],
              checkedCommentIds: [],
              activeCommentId: null,
              variations: [],
              auditReport: null,
              reviewRefs: [],
              reviewSession: null,
              rightDrawer: null,
              activeTab: "home" as const,
              workspaceMode: "home" as const,
            }
          : {}),
        statusBanner: tCurrent("store.projectTrashed", { id }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  restoreProject: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.restore(id);
      const [projects, trashedProjects] = await Promise.all([
        window.murasaki.project.list(),
        window.murasaki.project.listTrashed(),
      ]);
      set({
        projects,
        trashedProjects,
        statusBanner: tCurrent("store.projectRestored", { id }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  deleteProjectPermanently: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.deletePermanently(id);
      const [trashedProjects, servers] = await Promise.all([
        window.murasaki.project.listTrashed(),
        window.murasaki.runtime.status(),
      ]);
      set({
        trashedProjects,
        servers,
        statusBanner: tCurrent("store.projectDeleted", { id }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  emptyTrash: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const res = await window.murasaki.trash.empty();
      const [trashedProjects, trashedDesignSystems, servers] = await Promise.all([
        window.murasaki.project.listTrashed(),
        window.murasaki.ds.listTrashed(),
        window.murasaki.runtime.status(),
      ]);
      set({
        trashedProjects,
        trashedDesignSystems,
        servers,
        statusBanner: tCurrent("store.trashEmptied", {
          projects: res.deletedProjects,
          designSystems: res.deletedDesignSystems,
        }),
      });
      if (get().workspaceMode === "project") {
        await get().refreshProjectResolvedDs();
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  unbindProjectDesignSystem: async (designSystemId) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.unbindDesignSystem(projectId, designSystemId);
      const draftId = get().activeDraftId ?? undefined;
      const running = get().servers.some(
        (s) => s.alive && s.projectId === projectId && s.draftId === (draftId ?? null),
      );
      if (running) {
        await window.murasaki.runtime.stop(projectId, draftId).catch(() => undefined);
        await window.murasaki.runtime.start(projectId, draftId).catch(() => undefined);
      }
      const projects = await window.murasaki.project.list();
      set({
        projects,
        statusBanner: tCurrent("store.dsUnbound", { id: designSystemId }),
      });
      await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  rebindProjectDesignSystem: async (oldDsId, newDsId, version) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.unbindDesignSystem(projectId, oldDsId);
      await window.murasaki.project.bindDesignSystem(projectId, newDsId, version);
      const draftId = get().activeDraftId ?? undefined;
      const running = get().servers.some(
        (s) => s.alive && s.projectId === projectId && s.draftId === (draftId ?? null),
      );
      if (running) {
        await window.murasaki.runtime.stop(projectId, draftId).catch(() => undefined);
        await window.murasaki.runtime.start(projectId, draftId).catch(() => undefined);
      }
      const projects = await window.murasaki.project.list();
      set({
        projects,
        statusBanner: tCurrent("store.dsRebound", { fromId: oldDsId, toId: newDsId }),
      });
      await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  createDraft: async (input) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.draft.create(projectId, input);
      await get().refreshProjectAndDrafts(projectId);
      set({ statusBanner: tCurrent("store.draftCreated", { id: input.id }) });
      if (get().activeTab === "canvas") {
        void get().ensureServerRunning(input.id, { silent: true });
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  switchDraft: async (draftId) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.draft.switchDraft(projectId, draftId);
      await get().refreshProjectAndDrafts(projectId);
      set({ statusBanner: tCurrent("store.draftSwitched", { id: draftId }) });
      if (get().activeTab === "canvas") {
        void get().ensureServerRunning(draftId, { silent: true });
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  discardDraft: async (draftId) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.draft.discard(projectId, draftId);
      await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
      set({ statusBanner: tCurrent("store.draftDiscarded", { id: draftId }) });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  ensureServerRunning: async (draftIdArg, options = { silent: true }) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    const draftId = draftIdArg !== undefined ? draftIdArg : (get().activeDraftId ?? undefined);
    const key = `${projectId}::${draftId ?? "main"}`;

    const existing = get().servers.find(
      (s) => s.alive && s.projectId === projectId && s.draftId === (draftId ?? null),
    );
    if (existing) {
      return;
    }

    const activePromise = inFlightServerStarts.get(key);
    if (activePromise) {
      await activePromise;
      return;
    }

    const startTask = (async () => {
      set({ serverBusy: true, serverError: null });
      try {
        const server = await window.murasaki.runtime.start(projectId, draftId);
        await get().refreshServers();
        if (!options.silent) {
          set({ statusBanner: tCurrent("store.serverReady", { port: server.port }) });
        }
      } catch (error) {
        const msg = toErrMessage(error);
        set({
          serverError: msg,
          ...(options.silent ? {} : { errorMessage: msg }),
        });
      } finally {
        inFlightServerStarts.delete(key);
        set({ serverBusy: inFlightServerStarts.size > 0 });
      }
    })();

    inFlightServerStarts.set(key, startTask);
    await startTask;
  },

  ensureDesignSystemServerRunning: async (dsIdArg) => {
    const dsId = dsIdArg ?? get().selectedDsId;
    if (!dsId) return;
    const key = `ds::${dsId}`;

    const existing = get().servers.find((s) => s.alive && s.key === key);
    if (existing) {
      return;
    }

    const activePromise = inFlightServerStarts.get(key);
    if (activePromise) {
      await activePromise;
      return;
    }

    const startTask = (async () => {
      try {
        await window.murasaki.runtime.startDesignSystem(dsId);
        await get().refreshServers();
      } catch {
        // Silent background start
      } finally {
        inFlightServerStarts.delete(key);
      }
    })();

    inFlightServerStarts.set(key, startTask);
    await startTask;
  },

  captureCurrentRoute: async () => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId) return;
    set({ serverBusy: true, errorMessage: null });
    try {
      const capture = await window.murasaki.runtime.captureRoute({
        projectId: selectedProjectId,
        draftId: activeDraftId ?? undefined,
        route: activeRoute,
      });
      await get().refreshServers();
      set({
        lastCapture: capture,
        statusBanner: tCurrent("store.captureReady", { count: capture.consoleErrors.length }),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ serverBusy: false });
    }
  },

  resolveSelectedElement: async (payload) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      throw new Error(tCurrent("store.selectProjectFirst"));
    }
    const { frameId, append, clientBounds, computedStyles, domSnippet, ...resolveInput } = payload;
    let cropImagePath: string | undefined;
    if (
      activeDraftId &&
      clientBounds &&
      clientBounds.width >= 4 &&
      clientBounds.height >= 4 &&
      typeof window.murasaki.canvas.captureCrop === "function"
    ) {
      const cropped = await window.murasaki.canvas
        .captureCrop({
          projectId: selectedProjectId,
          draftId: activeDraftId,
          label: resolveInput.componentName ?? resolveInput.tagName ?? "element",
          rect: {
            x: Math.max(0, Math.floor(clientBounds.x - 24)),
            y: Math.max(0, Math.floor(clientBounds.y - 24)),
            width: Math.ceil(clientBounds.width + 48),
            height: Math.ceil(clientBounds.height + 48),
          },
        })
        .catch(() => null);
      cropImagePath = cropped?.path;
    }
    const resolved = await window.murasaki.canvas.resolveElement({
      projectId: selectedProjectId,
      draftId: activeDraftId ?? undefined,
      ...resolveInput,
      computedStyles,
      domSnippet,
      cropImagePath,
    });
    const enriched: SelectedCanvasElement = { ...resolved, frameId };
    get().toggleOrSelectElement(enriched, Boolean(append));
    return enriched;
  },

  refreshComments: async (projectIdOverride, draftIdOverride) => {
    const selectedProjectId = projectIdOverride ?? get().selectedProjectId;
    const activeDraftId = draftIdOverride ?? get().activeDraftId;
    if (!selectedProjectId || !activeDraftId) return;
    if (selectedProjectId !== get().selectedProjectId || activeDraftId !== get().activeDraftId) {
      return;
    }
    try {
      const comments = await window.murasaki.comments.list(selectedProjectId, activeDraftId);
      const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
      set((state) => ({
        comments,
        checkedCommentIds: state.checkedCommentIds.filter((id) => activeIds.has(id)),
        activeCommentId:
          state.activeCommentId && comments.some((c) => c.id === state.activeCommentId)
            ? state.activeCommentId
            : null,
      }));
    } catch {
      // Ignore transient refresh failure
    }
  },

  setActiveCommentId: (activeCommentId) => set({ activeCommentId }),

  toggleCommentChecked: (commentId) =>
    set((state) => {
      const target = state.comments.find((c) => c.id === commentId);
      if (!target || target.status === "closed") return state;
      const exists = state.checkedCommentIds.includes(commentId);
      return {
        checkedCommentIds: exists
          ? state.checkedCommentIds.filter((id) => id !== commentId)
          : [...state.checkedCommentIds, commentId],
      };
    }),

  setCheckedCommentIds: (checkedCommentIds) => set({ checkedCommentIds }),
  clearCheckedComments: () => set({ checkedCommentIds: [] }),

  addComment: async (input) => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: tCurrent("store.selectDraftForComment") });
      return undefined;
    }
    try {
      const created = await window.murasaki.comments.create(selectedProjectId, activeDraftId, {
        route: activeRoute,
        anchor: input.anchor,
        body: input.body,
        attachments: input.attachments,
      });
      await get().refreshComments(selectedProjectId, activeDraftId);
      set((state) => ({
        activeCommentId: created.id,
        checkedCommentIds: input.autoCheck
          ? Array.from(new Set([...state.checkedCommentIds, created.id]))
          : state.checkedCommentIds,
      }));
      return created;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return undefined;
    }
  },

  replyComment: async (commentId, input) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    try {
      await window.murasaki.comments.reply(selectedProjectId, activeDraftId, commentId, {
        authorRole: "human",
        body: input.body,
        attachments: input.attachments,
        nextStatus: "open",
      });
      await get().refreshComments(selectedProjectId, activeDraftId);
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  editComment: async (commentId, body) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.comments.update(selectedProjectId, activeDraftId, commentId, { body });
    await get().refreshComments(selectedProjectId, activeDraftId);
  },

  setCommentStatus: async (commentId, status) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.comments.updateStatus(
      selectedProjectId,
      activeDraftId,
      commentId,
      status,
    );
    await get().refreshComments(selectedProjectId, activeDraftId);
  },

  toggleCommentStatus: async (comment) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    if (comment.status === "closed") {
      await window.murasaki.comments.reopen(selectedProjectId, activeDraftId, comment.id);
    } else {
      await window.murasaki.comments.resolve(selectedProjectId, activeDraftId, comment.id);
    }
    await get().refreshComments(selectedProjectId, activeDraftId);
  },

  deleteComment: async (commentId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.comments.remove(selectedProjectId, activeDraftId, commentId);
    await get().refreshComments(selectedProjectId, activeDraftId);
  },

  activateVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.variations.activate(selectedProjectId, activeDraftId, setId, variantId);
    await get().refreshDraftScopedAssets();
  },

  keepVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const res = await window.murasaki.variations.keep(
      selectedProjectId,
      activeDraftId,
      setId,
      variantId,
    );
    await get().refreshDraftScopedAssets();
    set({
      statusBanner: tCurrent("store.variationKept", {
        variantId: res.keptVariantId,
        targetFile: res.targetFile,
      }),
    });
  },

  discardVariation: async (setId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const res = await window.murasaki.variations.discard(selectedProjectId, activeDraftId, setId);
    await get().refreshDraftScopedAssets();
    set({
      statusBanner: tCurrent("store.variationDiscarded", { targetFile: res.restoredTargetFile }),
    });
  },

  runBaselineAudit: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) return;
    set({ auditBusy: true, errorMessage: null });
    try {
      const report = await window.murasaki.audit.runAudit(selectedProjectId, {
        draftId: activeDraftId ?? undefined,
        runTypecheck: true,
      });
      set({
        auditReport: report,
        statusBanner: report.passed
          ? tCurrent("store.auditPassed")
          : tCurrent("store.auditFlagged", { count: report.blockingIssues.length }),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ auditBusy: false });
    }
  },

  loadReviewRefs: async () => {
    const { selectedProjectId } = get();
    if (!selectedProjectId) {
      set({ reviewRefs: [] });
      return;
    }
    try {
      const refs = await window.murasaki.review.listRefs(selectedProjectId);
      set({ reviewRefs: refs });
    } catch {
      // ignore transient errors
    }
  },

  startReview: async (options) => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId) return;
    set({ busy: true, errorMessage: null });
    try {
      const session = await window.murasaki.review.startSession({
        projectId: selectedProjectId,
        draftId: activeDraftId ?? undefined,
        baseRefId: options?.baseRefId,
        targetRefId: options?.targetRefId,
        route: activeRoute,
      });
      await get().refreshServers();
      set({
        reviewSession: session,
        auditReport: session.auditReport,
        activeTab: "review",
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  stopReview: async (stopDraftServer = false) => {
    const { reviewSession } = get();
    if (!reviewSession) return;
    set({ busy: true });
    try {
      await window.murasaki.review.stopSession({
        projectId: reviewSession.projectId,
        draftId: reviewSession.draftId,
        stopDraftServer,
      });
      await get().refreshServers();
      set({ reviewSession: null, statusBanner: tCurrent("store.reviewStopped") });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  recordException: async (input) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) return undefined;
    try {
      const record = await window.murasaki.audit.recordException(selectedProjectId, {
        ...input,
        draftId: activeDraftId ?? undefined,
      });
      const report = await window.murasaki.audit.runAudit(selectedProjectId, {
        draftId: activeDraftId ?? undefined,
        runTypecheck: true,
      });
      await get().refreshProjectAndDrafts(selectedProjectId);
      set((state) => ({
        auditReport: report,
        reviewSession: state.reviewSession ? { ...state.reviewSession, auditReport: report } : null,
        statusBanner: tCurrent("store.exceptionRecorded", { id: record.id }),
      }));
      return record;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return undefined;
    }
  },

  completeReviewAndMerge: async (promotions, mergeMessage) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.murasaki.review.completeAndMerge({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        promotions,
        mergeMessage,
        stopServers: true,
      });
      set({ reviewSession: null, auditReport: null, activeTab: "canvas" });
      await Promise.all([
        get().refreshProjectAndDrafts(selectedProjectId),
        get().refreshDesignSystem(),
        get().refreshServers(),
      ]);
      set({
        statusBanner: tCurrent("store.reviewMerged", {
          count: result.promotionResults.length,
          draftId: activeDraftId,
        }),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  discoverAdapters: async () => {
    const adapters = await window.murasaki.acp.discoverAdapters();
    set({ adapters });
  },

  probeAdapters: async (options) => {
    set({ probingAdapters: true });
    try {
      const adapters = await window.murasaki.acp.probeAdapters(options);
      set((state) => {
        const nextModels = { ...state.selectedModelByAdapter };
        const nextEfforts = { ...state.selectedEffortByAdapter };
        for (const adapter of adapters) {
          if (adapter.defaultModel && !nextModels[adapter.id]) {
            nextModels[adapter.id] = adapter.defaultModel;
          }
          if (adapter.defaultEffort && !nextEfforts[adapter.id]) {
            nextEfforts[adapter.id] = adapter.defaultEffort;
          }
        }
        const currentSelected = adapters.find((a) => a.id === state.selectedAdapterId);
        const fallbackSelected = currentSelected?.enabled
          ? state.selectedAdapterId
          : (adapters.find((a) => a.enabled && a.available)?.id ??
            adapters.find((a) => a.enabled)?.id ??
            state.selectedAdapterId);
        return {
          adapters,
          selectedModelByAdapter: nextModels,
          selectedEffortByAdapter: nextEfforts,
          selectedAdapterId: fallbackSelected,
        };
      });
    } finally {
      set({ probingAdapters: false });
    }
  },

  updateProviderOverride: async (adapterId, patch) => {
    set({ probingAdapters: true });
    try {
      const [adapters, settings] = await Promise.all([
        window.murasaki.acp.updateProviderOverride(adapterId, patch),
        window.murasaki.system.getSettings(),
      ]);
      set((state) => {
        const nextModels = { ...state.selectedModelByAdapter };
        const nextEfforts = { ...state.selectedEffortByAdapter };
        const updated = adapters.find((a) => a.id === adapterId);
        if (updated?.defaultModel) {
          nextModels[adapterId] = updated.defaultModel;
        }
        if (updated?.defaultEffort) {
          nextEfforts[adapterId] = updated.defaultEffort;
        }
        const currentSelected = adapters.find((a) => a.id === state.selectedAdapterId);
        const nextSelected = currentSelected?.enabled
          ? state.selectedAdapterId
          : (adapters.find((a) => a.enabled && a.available)?.id ??
            adapters.find((a) => a.enabled)?.id ??
            state.selectedAdapterId);
        return {
          adapters,
          settings,
          selectedModelByAdapter: nextModels,
          selectedEffortByAdapter: nextEfforts,
          selectedAdapterId: nextSelected,
        };
      });
    } finally {
      set({ probingAdapters: false });
    }
  },

  registerCustomAdapter: async (spec) => {
    const [adapters, settings] = await Promise.all([
      window.murasaki.acp.registerAdapter(spec),
      window.murasaki.system.getSettings(),
    ]);
    set({
      adapters,
      settings,
      selectedAdapterId: spec.id,
      statusBanner: tCurrent("store.adapterRegistered", { name: spec.name }),
    });
  },

  removeCustomAdapter: async (id) => {
    const [adapters, settings] = await Promise.all([
      window.murasaki.acp.removeAdapter(id),
      window.murasaki.system.getSettings(),
    ]);
    set((state) => ({
      adapters,
      settings,
      selectedAdapterId:
        state.selectedAdapterId === id ? settings.defaultAdapterId : state.selectedAdapterId,
      statusBanner: tCurrent("store.adapterRemoved", { id }),
    }));
  },

  updateSettings: async (patch) => {
    try {
      const settings = await window.murasaki.system.saveSettings(patch);
      applyLocalePreference(settings.locale);
      applyThemePreference(settings.theme);
      set((state) => ({
        settings,
        viewport: patch.defaultViewport !== undefined ? settings.defaultViewport : state.viewport,
        selectedAdapterId:
          patch.defaultAdapterId !== undefined
            ? settings.defaultAdapterId
            : state.selectedAdapterId,
        activeSkillIds:
          patch.defaultSkillIds !== undefined ? settings.defaultSkillIds : state.activeSkillIds,
        statusBanner: tCurrent("store.settingsSaved"),
      }));
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  cleanupOrphanServers: async () => {
    set({ serverBusy: true, errorMessage: null });
    try {
      const res = await window.murasaki.system.cleanupOrphans();
      await get().refreshServers();
      set({
        statusBanner:
          res.cleanedPids.length > 0
            ? tCurrent("store.orphansCleaned", { count: res.cleanedPids.length })
            : tCurrent("store.orphansNone"),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ serverBusy: false });
    }
  },

  ensureAcpSession: async (options = {}) => {
    const { selectedProjectId, activeDraftId } = get();
    const targetAdapterId = options.adapterId ?? get().selectedAdapterId;
    if (!selectedProjectId || !activeDraftId) {
      if (!options.silent) {
        set({ errorMessage: tCurrent("store.selectDraftForAcp") });
      }
      return false;
    }

    const draftKey = `${selectedProjectId}::${activeDraftId}`;
    const existing = get().acpSessions[draftKey];
    if (existing && existing.adapterId === targetAdapterId) {
      return true;
    }

    const connectKey = `${draftKey}::${targetAdapterId}`;
    const pending = inFlightAcpConnects.get(connectKey);
    if (pending) {
      return pending;
    }

    const task = (async () => {
      set({ acpConnecting: true, acpError: null });
      try {
        const snapshot = await window.murasaki.acp.ensureSession({
          projectId: selectedProjectId,
          draftId: activeDraftId,
          adapterId: targetAdapterId,
          skillIds: get().skills.map((s) => s.id),
        });
        set((state) => ({
          acpSessions: { ...state.acpSessions, [snapshot.draftKey]: snapshot },
          acpError: null,
        }));
        return true;
      } catch (error) {
        const msg = toErrMessage(error);
        set({
          acpError: msg,
          ...(options.silent ? {} : { errorMessage: msg }),
        });
        return false;
      } finally {
        inFlightAcpConnects.delete(connectKey);
        set({ acpConnecting: inFlightAcpConnects.size > 0 });
      }
    })();

    inFlightAcpConnects.set(connectKey, task);
    return task;
  },

  setAcpConfigOption: async (configId, value) => {
    const {
      selectedProjectId,
      activeDraftId,
      selectedAdapterId,
      adapters,
      acpConnecting,
      acpSessions,
    } = get();
    const guardDraftKey = getDraftKey(selectedProjectId, activeDraftId);
    if (acpConnecting || (guardDraftKey && acpSessions[guardDraftKey]?.isRunning)) {
      return;
    }
    const strVal = String(value);
    const activeAdapter = adapters.find((a) => a.id === selectedAdapterId);

    set((state) => {
      const nextModels = { ...state.selectedModelByAdapter };
      const nextEfforts = { ...state.selectedEffortByAdapter };
      if (configId === "model") {
        nextModels[selectedAdapterId] = strVal;
        const modelInfo = activeAdapter?.models.find((m) => m.value === strVal);
        if (modelInfo?.defaultEffort) {
          const validEfforts = new Set((modelInfo.efforts ?? []).map((e) => e.value));
          if (!validEfforts.has(nextEfforts[selectedAdapterId] ?? "")) {
            nextEfforts[selectedAdapterId] = modelInfo.defaultEffort;
          }
        }
      } else if (configId === "reasoning_effort" || configId === "thinking") {
        nextEfforts[selectedAdapterId] = strVal;
      }

      const draftKey =
        selectedProjectId && activeDraftId ? `${selectedProjectId}::${activeDraftId}` : null;
      const current = draftKey ? state.acpSessions[draftKey] : undefined;
      return {
        selectedModelByAdapter: nextModels,
        selectedEffortByAdapter: nextEfforts,
        ...(draftKey && current
          ? {
              acpSessions: {
                ...state.acpSessions,
                [draftKey]: {
                  ...current,
                  activeModel: nextModels[selectedAdapterId],
                  activeEffort: nextEfforts[selectedAdapterId],
                  configOptions: current.configOptions.map((opt) =>
                    opt.id === configId ? { ...opt, currentValue: value } : opt,
                  ),
                },
              },
            }
          : {}),
      };
    });

    if (!selectedProjectId || !activeDraftId) return;
    try {
      const snapshot = await window.murasaki.acp.selectPreference({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        adapterId: selectedAdapterId,
        model: get().selectedModelByAdapter[selectedAdapterId],
        effort: get().selectedEffortByAdapter[selectedAdapterId],
      });
      if (snapshot) {
        set((state) => ({
          acpSessions: { ...state.acpSessions, [snapshot.draftKey]: snapshot },
        }));
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshAcpThreads: async (projectIdOverride, draftIdOverride) => {
    const selectedProjectId = projectIdOverride ?? get().selectedProjectId;
    const activeDraftId = draftIdOverride ?? get().activeDraftId;
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    if (typeof window.murasaki.acp.listThreads !== "function") return;
    try {
      const threads = await window.murasaki.acp.listThreads(selectedProjectId, activeDraftId);
      set((state) => ({
        acpThreads: { ...state.acpThreads, [key]: threads },
      }));
    } catch {
      // ignore transient error
    }
  },

  createAcpThread: async (title) => {
    const {
      selectedProjectId,
      activeDraftId,
      selectedAdapterId,
      selectedModelByAdapter,
      selectedEffortByAdapter,
    } = get();
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    try {
      const res = await window.murasaki.acp.createThread({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        title,
        adapterId: selectedAdapterId,
        model: selectedModelByAdapter[selectedAdapterId],
        effort: selectedEffortByAdapter[selectedAdapterId],
      });
      set((state) => {
        const nextSessions = { ...state.acpSessions };
        if (res.snapshot) {
          nextSessions[key] = res.snapshot;
        } else {
          delete nextSessions[key];
        }
        return {
          acpError: null,
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [key]: res.threads },
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  switchAcpThread: async (threadId) => {
    const { selectedProjectId, activeDraftId } = get();
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    try {
      const res = await window.murasaki.acp.switchThread({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        threadId,
      });
      set((state) => {
        const nextSessions = { ...state.acpSessions };
        if (res.snapshot) {
          nextSessions[key] = res.snapshot;
        }
        const snap = res.snapshot;
        const enabledMatch =
          snap && state.adapters.some((a) => a.id === snap.adapterId && a.enabled);
        return {
          acpError: null,
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [key]: res.threads },
          ...(enabledMatch && snap ? { selectedAdapterId: snap.adapterId } : {}),
          ...(snap?.activeModel
            ? {
                selectedModelByAdapter: {
                  ...state.selectedModelByAdapter,
                  [snap.adapterId]: snap.activeModel,
                },
              }
            : {}),
          ...(snap?.activeEffort
            ? {
                selectedEffortByAdapter: {
                  ...state.selectedEffortByAdapter,
                  [snap.adapterId]: snap.activeEffort,
                },
              }
            : {}),
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  deleteAcpThread: async (threadId) => {
    const { selectedProjectId, activeDraftId } = get();
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    try {
      const res = await window.murasaki.acp.deleteThread({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        threadId,
      });
      set((state) => {
        const nextSessions = { ...state.acpSessions };
        if (res.snapshot) {
          nextSessions[key] = res.snapshot;
        } else {
          delete nextSessions[key];
        }
        return {
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [key]: res.threads },
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  sendAcpPrompt: async (userText) => {
    const {
      selectedProjectId,
      activeDraftId,
      activeRoute,
      selectedElement,
      selectedElements,
      comments,
      checkedCommentIds,
      lastCapture,
      skills,
      selectedAdapterId,
      selectedModelByAdapter,
      selectedEffortByAdapter,
    } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: tCurrent("store.selectDraftFirst") });
      return;
    }

    const checkedComments = comments.filter(
      (c) => checkedCommentIds.includes(c.id) && c.status !== "closed",
    );
    const allSkillIds = skills.map((s) => s.id);

    const context: AcpContextPayload = {
      projectId: selectedProjectId,
      draftId: activeDraftId,
      adapterId: selectedAdapterId,
      model: selectedModelByAdapter[selectedAdapterId],
      effort: selectedEffortByAdapter[selectedAdapterId],
      skillIds: allSkillIds,
      route: activeRoute,
      selectedElement,
      selectedElements: selectedElements.length > 0 ? selectedElements : undefined,
      comments: checkedComments,
      screenshots: lastCapture?.screenshots,
      skillHints: skills.map((s) => ({ id: s.id, summary: s.description })),
    };

    const key = getDraftKey(selectedProjectId, activeDraftId);
    const existingSnap = key ? get().acpSessions[key] : undefined;
    const hasLiveMatchingSession =
      Boolean(existingSnap?.connected) && existingSnap?.adapterId === selectedAdapterId;
    const isAlreadyRunning = Boolean(existingSnap?.isRunning);

    set({
      acpError: null,
      checkedCommentIds: [],
      ...(!hasLiveMatchingSession && !isAlreadyRunning
        ? { acpConnecting: true, connectingAdapterId: selectedAdapterId }
        : {}),
    });

    try {
      const res = await window.murasaki.acp.sendPrompt(userText, context);
      if (!res.queued) {
        await get().refreshDraftScopedAssets();
      } else {
        void get().refreshAcpThreads(selectedProjectId, activeDraftId);
      }
    } catch (error) {
      const msg = toErrMessage(error);
      set({ acpError: msg, errorMessage: msg });
      await get()
        .refreshDraftScopedAssets()
        .catch(() => undefined);
    } finally {
      set({ acpConnecting: false, connectingAdapterId: null });
    }
  },

  removeQueuedPrompt: async (queueId) => {
    const { selectedProjectId, activeDraftId } = get();
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    const snap = await window.murasaki.acp.removeQueuedPrompt(
      selectedProjectId,
      activeDraftId,
      queueId,
    );
    if (snap) {
      set((state) => ({
        acpSessions: { ...state.acpSessions, [key]: snap },
      }));
    }
  },

  promoteQueuedPrompt: async (queueId) => {
    const { selectedProjectId, activeDraftId } = get();
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!selectedProjectId || !activeDraftId || !key) return;
    const snap = await window.murasaki.acp.promoteQueuedPrompt(
      selectedProjectId,
      activeDraftId,
      queueId,
    );
    if (snap) {
      set((state) => ({
        acpSessions: { ...state.acpSessions, [key]: snap },
      }));
    }
  },

  resolveAcpPermission: async (requestId, decision) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.acp.resolvePermission(
      selectedProjectId,
      activeDraftId,
      requestId,
      decision,
    );
  },

  cancelAcpTurn: async () => {
    const { selectedProjectId, activeDraftId } = get();
    set({ acpConnecting: false, connectingAdapterId: null });
    if (!selectedProjectId || !activeDraftId) return;
    await window.murasaki.acp.cancelTurn(selectedProjectId, activeDraftId);
  },

  rollbackAcpToMessage: async (messageId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return "";
    try {
      const res = await window.murasaki.acp.rollbackToMessage(
        selectedProjectId,
        activeDraftId,
        messageId,
      );
      const draftKey = getDraftKey(selectedProjectId, activeDraftId);
      const nextSnapshot = res.snapshot;
      if (draftKey && nextSnapshot) {
        set((state) => ({
          acpError: null,
          acpSessions: { ...state.acpSessions, [draftKey]: nextSnapshot },
        }));
      }
      return res.restoredText;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return "";
    }
  },

  retryAcpTurn: async (userMessageId) => {
    const restoredText = await get().rollbackAcpToMessage(userMessageId);
    if (restoredText.trim()) {
      await get().sendAcpPrompt(restoredText);
    }
  },

  handleAcpEvent: (event) => {
    if (event.type === "session_state") {
      let shouldRefreshThreads = false;
      set((state) => {
        const currentKey = getDraftKey(state.selectedProjectId, state.activeDraftId);
        const clearConnecting =
          currentKey === event.snapshot.draftKey &&
          (event.snapshot.connected || event.snapshot.isRunning);
        if (
          currentKey === event.snapshot.draftKey &&
          event.snapshot.messages.length > 0 &&
          !(state.acpThreads[currentKey] ?? []).some((t) => t.id === event.snapshot.threadId)
        ) {
          shouldRefreshThreads = true;
        }
        return {
          acpSessions: {
            ...state.acpSessions,
            [event.snapshot.draftKey]: event.snapshot,
          },
          ...(clearConnecting ? { acpConnecting: false, connectingAdapterId: null } : {}),
        };
      });
      if (shouldRefreshThreads) {
        void get().refreshAcpThreads();
      }
    } else if (event.type === "turn_finished") {
      void get().refreshAcpThreads();
    }
  },
}));
