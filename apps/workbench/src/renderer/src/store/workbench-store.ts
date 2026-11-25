import { create } from "zustand";
import { applyLocalePreference, getInitialLocale, tCurrent } from "@/i18n/core";
import type {
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AgentAdapterSpec,
  AuditReport,
  BuildRuntimeEvent,
  CanvasDocument,
  CaptureRouteResult,
  CreateDraftInput,
  DesignComment,
  DesignSystemSummary,
  DevServerStatusItem,
  DiscoveredAgentAdapter,
  DiscoveredScene,
  DraftRecord,
  ExceptionRecord,
  Foundation,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  PalladioSkillEntry,
  PalladioSkillId,
  PresentationFlow,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  PromoteGovernanceInput,
  RecordExceptionInput,
  ReleaseRecord,
  ReviewSessionInfo,
  SelectedElementAnchor,
  ThemePreference,
  TokenExportFormat,
  VariationSetRecord,
  WorkbenchSettings,
  WorkbenchSystemInfo,
} from "../../../shared/ipc-types.js";

export type WorkbenchTab = "home" | "canvas" | "design-system" | "review";
export type CanvasViewport = "desktop" | "narrow" | "fit";
export type CanvasTool = "select" | "hand" | "comment";
export type RightDrawerMode = null | "inspector" | "delta";

export interface SelectedCanvasElement extends SelectedElementAnchor {
  frameId?: string;
}

const MAX_CANVAS_HISTORY = 50;

const initialLocale = getInitialLocale();
applyLocalePreference(initialLocale);

const DEFAULT_CLIENT_SETTINGS: WorkbenchSettings = {
  locale: initialLocale,
  theme: "system",
  defaultViewport: "desktop",
  autoReleaseInitialDs: true,
  defaultAdapterId: "claude-code",
  defaultSkillIds: ["design-page"],
  customAdapters: [],
};

// Module-level deduplication maps to keep background auto-start & auto-connect idempotent
const inFlightServerStarts = new Map<string, Promise<void>>();
const inFlightAcpConnects = new Map<string, Promise<boolean>>();

function cloneCanvas(doc: CanvasDocument): CanvasDocument {
  return structuredClone(doc);
}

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
  acpError: string | null;
  auditBusy: boolean;
  errorMessage: string | null;
  statusBanner: string | null;
  activeTab: WorkbenchTab;
  sidebarOpen: boolean;
  rightDrawer: RightDrawerMode;
  settingsOpen: boolean;
  commandPaletteOpen: boolean;

  designSystems: DesignSystemSummary[];
  selectedDsId: string | null;
  selectedDsVersion: string | undefined;
  dsVersions: ReleaseRecord[];
  dsInspection: InspectDesignSystemResult | null;

  projects: ProjectSummary[];
  selectedProjectId: string | null;
  projectInspection: ProjectInspection | null;
  exceptionsResult: ListExceptionsResult | null;

  drafts: DraftRecord[];
  activeDraftId: string | null;

  canvasDoc: CanvasDocument | null;
  canvasContextKey: string | null;
  canvasPersisted: boolean;
  canvasHistoryPast: CanvasDocument[];
  canvasHistoryFuture: CanvasDocument[];
  discoveredScenes: DiscoveredScene[];
  activeCanvasPageId: string | null;
  selectedFrameId: string | null;
  canvasTool: CanvasTool;

  servers: DevServerStatusItem[];
  buildStatuses: Record<string, BuildRuntimeEvent>;
  presentationFlows: PresentationFlow[];
  lastCapture: CaptureRouteResult | null;

  viewport: CanvasViewport;
  activeRoute: string;
  selectionMode: boolean;
  selectedElement: SelectedCanvasElement | null;
  selectedElements: SelectedCanvasElement[];

  comments: DesignComment[];
  variations: VariationSetRecord[];
  auditReport: AuditReport | null;
  reviewSession: ReviewSessionInfo | null;

  adapters: DiscoveredAgentAdapter[];
  selectedAdapterId: string;
  acpSessions: Record<string, AcpDraftSessionSnapshot>;
  skills: PalladioSkillEntry[];
  activeSkillIds: PalladioSkillId[];

  systemInfo: WorkbenchSystemInfo | null;
  settings: WorkbenchSettings;

  clearMessages: () => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setSidebarOpen: (open: boolean) => void;
  setRightDrawer: (mode: RightDrawerMode) => void;
  setSettingsOpen: (open: boolean) => void;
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
  toggleSkill: (skillId: PalladioSkillId) => void;

  openProjectWorkspace: (projectId: string, draftId?: string) => Promise<void>;
  openDesignSystemWorkspace: (dsId: string) => Promise<void>;
  loadCanvas: () => Promise<void>;
  saveCanvas: (canvas: CanvasDocument, options?: { recordHistory?: boolean }) => Promise<void>;
  undoCanvas: () => Promise<void>;
  redoCanvas: () => Promise<void>;

  bootstrapAll: () => Promise<void>;
  refreshDesignSystem: (dsId?: string, version?: string) => Promise<void>;
  refreshProjectAndDrafts: (projectId?: string) => Promise<void>;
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
  exportTokens: (format: TokenExportFormat) => Promise<string>;
  saveFoundation: (foundation: Foundation, principlesMarkdown?: string) => Promise<void>;
  saveComponentAndSync: (component: ProductComponent, tsxSource?: string) => Promise<void>;

  initProject: (input: InitProjectInput & { releaseInitialIfNeeded?: boolean }) => Promise<boolean>;
  createDraft: (input: CreateDraftInput) => Promise<boolean>;
  switchDraft: (draftId: string) => Promise<void>;
  discardDraft: (draftId: string) => Promise<void>;

  ensureServerRunning: (draftId?: string, options?: { silent?: boolean }) => Promise<void>;
  startServer: (draftId?: string) => Promise<void>;
  stopServer: (draftId?: string) => Promise<void>;
  rebuildServer: (draftId?: string) => Promise<void>;
  handleBuildEvent: (event: BuildRuntimeEvent) => void;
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
    dataSource?: string;
    debugStack?: string;
  }) => Promise<SelectedCanvasElement>;

  addComment: (
    body: string,
    attachments?: Array<{ label: string; dataUrl: string; mimeType?: string }>,
  ) => Promise<void>;
  editComment: (commentId: string, body: string) => Promise<void>;
  toggleCommentStatus: (comment: DesignComment) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;

  activateVariation: (setId: string, variantId: string) => Promise<void>;
  keepVariation: (setId: string, variantId?: string) => Promise<void>;
  discardVariation: (setId: string) => Promise<void>;

  runBaselineAudit: () => Promise<void>;
  startReview: () => Promise<void>;
  stopReview: (stopDraftServer?: boolean) => Promise<void>;
  recordException: (input: RecordExceptionInput) => Promise<ExceptionRecord | undefined>;
  completeReviewAndMerge: (
    promotions: PromoteGovernanceInput[],
    mergeMessage?: string,
  ) => Promise<void>;

  discoverAdapters: () => Promise<void>;
  registerCustomAdapter: (spec: AgentAdapterSpec) => Promise<void>;
  removeCustomAdapter: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<WorkbenchSettings>) => Promise<void>;
  cleanupOrphanServers: () => Promise<void>;
  ensureAcpSession: (options?: { adapterId?: string; silent?: boolean }) => Promise<boolean>;
  setAcpConfigOption: (configId: string, value: string | boolean) => Promise<void>;
  sendAcpPrompt: (userText: string) => Promise<void>;
  resolveAcpPermission: (
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ) => Promise<void>;
  cancelAcpTurn: () => Promise<void>;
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
  acpError: null,
  auditBusy: false,
  errorMessage: null,
  statusBanner: null,
  activeTab: "home",
  sidebarOpen: true,
  rightDrawer: null,
  settingsOpen: false,
  commandPaletteOpen: false,

  designSystems: [],
  selectedDsId: null,
  selectedDsVersion: undefined,
  dsVersions: [],
  dsInspection: null,

  projects: [],
  selectedProjectId: null,
  projectInspection: null,
  exceptionsResult: null,

  drafts: [],
  activeDraftId: null,

  canvasDoc: null,
  canvasContextKey: null,
  canvasPersisted: false,
  canvasHistoryPast: [],
  canvasHistoryFuture: [],
  discoveredScenes: [],
  activeCanvasPageId: null,
  selectedFrameId: null,
  canvasTool: "select",

  servers: [],
  buildStatuses: {},
  presentationFlows: [],
  lastCapture: null,

  viewport: "desktop",
  activeRoute: "/",
  selectionMode: true,
  selectedElement: null,
  selectedElements: [],

  comments: [],
  variations: [],
  auditReport: null,
  reviewSession: null,

  adapters: [],
  selectedAdapterId: "claude-code",
  acpSessions: {},
  skills: [],
  activeSkillIds: ["design-page"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setRightDrawer: (rightDrawer) => set({ rightDrawer }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setCanvasTool: (canvasTool) =>
    set({
      canvasTool,
      selectionMode: canvasTool === "select" || canvasTool === "comment",
    }),
  setActiveCanvasPageId: (activeCanvasPageId) =>
    set({
      activeCanvasPageId,
      selectedFrameId: null,
      selectedElement: null,
      selectedElements: [],
    }),
  setSelectedFrameId: (selectedFrameId) => set({ selectedFrameId }),
  setViewport: (viewport) => set({ viewport }),
  setActiveRoute: (activeRoute) => set({ activeRoute }),
  setSelectionMode: (selectionMode) =>
    set({ selectionMode, canvasTool: selectionMode ? "select" : "hand" }),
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
    set({ selectedAdapterId: adapterId, acpError: null });
    const { selectedProjectId, activeDraftId } = get();
    if (selectedProjectId && activeDraftId) {
      await get().ensureAcpSession({ adapterId, silent: true });
    }
  },
  toggleSkill: (skillId) =>
    set((state) => ({
      activeSkillIds: state.activeSkillIds.includes(skillId)
        ? state.activeSkillIds.filter((s) => s !== skillId)
        : [...state.activeSkillIds, skillId],
    })),

  openProjectWorkspace: async (projectId, draftId) => {
    await get().refreshProjectAndDrafts(projectId);
    if (draftId && draftId !== get().activeDraftId) {
      await get().switchDraft(draftId);
    }
    const project = get().projects.find((p) => p.id === projectId);
    if (project?.designSystem.id && project.designSystem.id !== get().selectedDsId) {
      await get().refreshDesignSystem(project.designSystem.id, undefined);
    }
    set({ activeTab: "canvas" });
    // Transparently boot Vite dev server in the background without blocking navigation
    void get().ensureServerRunning(undefined, { silent: true });
  },

  openDesignSystemWorkspace: async (dsId) => {
    await get().refreshDesignSystem(dsId, undefined);
    set({ activeTab: "design-system" });
  },

  loadCanvas: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      set({
        canvasDoc: null,
        canvasContextKey: null,
        canvasPersisted: false,
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        discoveredScenes: [],
        activeCanvasPageId: null,
        selectedFrameId: null,
      });
      return;
    }
    const nextContextKey = `${selectedProjectId}::${activeDraftId ?? "main"}`;
    const contextChanged = get().canvasContextKey !== nextContextKey;
    try {
      const [loaded, flowsDoc] = await Promise.all([
        window.palladio.canvas.load(selectedProjectId, activeDraftId ?? undefined),
        window.palladio.canvas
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
        discoveredScenes: loaded.discoveredScenes,
        presentationFlows: flowsDoc.flows,
        activeCanvasPageId: validPage,
        ...(contextChanged ? { canvasHistoryPast: [], canvasHistoryFuture: [] } : {}),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  saveCanvas: async (canvas, options = {}) => {
    const { selectedProjectId, activeDraftId, canvasDoc, canvasHistoryPast } = get();
    if (!selectedProjectId) return;
    const recordHistory = options.recordHistory !== false;
    const nextPast =
      recordHistory && canvasDoc
        ? [...canvasHistoryPast.slice(-(MAX_CANVAS_HISTORY - 1)), cloneCanvas(canvasDoc)]
        : canvasHistoryPast;

    set({
      canvasDoc: canvas,
      ...(recordHistory ? { canvasHistoryPast: nextPast, canvasHistoryFuture: [] } : {}),
    });

    try {
      const saved = await window.palladio.canvas.save({
        projectId: selectedProjectId,
        draftId: activeDraftId ?? undefined,
        canvas,
      });
      set({
        canvasDoc: saved.canvas,
        canvasPersisted: saved.persisted,
        discoveredScenes: saved.discoveredScenes,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  undoCanvas: async () => {
    const { canvasHistoryPast, canvasHistoryFuture, canvasDoc } = get();
    if (canvasHistoryPast.length === 0 || !canvasDoc) return;
    const previous = canvasHistoryPast[canvasHistoryPast.length - 1];
    if (!previous) return;
    set({
      canvasHistoryPast: canvasHistoryPast.slice(0, -1),
      canvasHistoryFuture: [cloneCanvas(canvasDoc), ...canvasHistoryFuture].slice(
        0,
        MAX_CANVAS_HISTORY,
      ),
    });
    await get().saveCanvas(previous, { recordHistory: false });
  },

  redoCanvas: async () => {
    const { canvasHistoryPast, canvasHistoryFuture, canvasDoc } = get();
    if (canvasHistoryFuture.length === 0 || !canvasDoc) return;
    const [nextDoc, ...restFuture] = canvasHistoryFuture;
    if (!nextDoc) return;
    set({
      canvasHistoryPast: [
        ...canvasHistoryPast.slice(-(MAX_CANVAS_HISTORY - 1)),
        cloneCanvas(canvasDoc),
      ],
      canvasHistoryFuture: restFuture,
    });
    await get().saveCanvas(nextDoc, { recordHistory: false });
  },

  bootstrapAll: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const wasInitialized = get().initialized;
      const [designSystems, projects, servers, adapters, skills, systemInfo, settings] =
        await Promise.all([
          window.palladio.ds.list(),
          window.palladio.project.list(),
          window.palladio.runtime.status(),
          window.palladio.acp.discoverAdapters(),
          window.palladio.skills.list(),
          window.palladio.system.getInfo(),
          window.palladio.system.getSettings(),
        ]);

      applyLocalePreference(settings.locale);
      applyThemePreference(settings.theme);

      const preferredAdapter = adapters.find(
        (a) => a.id === settings.defaultAdapterId && a.available,
      );
      const bestReadyAdapter =
        preferredAdapter &&
        (preferredAdapter.localAuthDetected || preferredAdapter.resolutionMode === "binary")
          ? preferredAdapter
          : (adapters.find(
              (a) => a.available && (a.localAuthDetected || a.resolutionMode === "binary"),
            ) ??
            preferredAdapter ??
            adapters.find((a) => a.available) ??
            adapters.find((a) => a.id === settings.defaultAdapterId) ??
            adapters[0]);
      const firstAvailable = bestReadyAdapter?.id ?? "claude-code";
      const nextDsId = get().selectedDsId ?? designSystems[0]?.id ?? null;
      const nextProjectId = get().selectedProjectId ?? projects[0]?.id ?? null;

      set({
        initialized: true,
        designSystems,
        projects,
        servers,
        adapters,
        selectedAdapterId: wasInitialized ? get().selectedAdapterId : firstAvailable,
        skills,
        systemInfo,
        settings,
        viewport: wasInitialized ? get().viewport : settings.defaultViewport,
        activeSkillIds: wasInitialized ? get().activeSkillIds : settings.defaultSkillIds,
        selectedDsId: nextDsId,
        selectedProjectId: nextProjectId,
      });

      if (nextDsId) {
        await get().refreshDesignSystem(nextDsId, get().selectedDsVersion);
      }
      if (nextProjectId) {
        await get().refreshProjectAndDrafts(nextProjectId);
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  refreshDesignSystem: async (dsIdArg, versionArg) => {
    const dsId = dsIdArg ?? get().selectedDsId;
    if (!dsId) {
      set({ dsInspection: null, dsVersions: [], selectedDsId: null });
      return;
    }
    try {
      const [versions, inspection] = await Promise.all([
        window.palladio.ds.listVersions(dsId),
        window.palladio.ds.inspect(dsId, versionArg ? { version: versionArg } : undefined),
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
        window.palladio.project.inspect(projectId),
        window.palladio.draft.list(projectId),
      ]);
      const activeDraftId = draftList.activeDraftId ?? draftList.drafts[0]?.id ?? null;
      const exceptionsResult = await window.palladio.audit.listExceptions(
        projectId,
        activeDraftId ?? undefined,
      );

      set({
        selectedProjectId: projectId,
        projectInspection,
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

  refreshDraftScopedAssets: async () => {
    const { selectedProjectId, activeDraftId } = get();
    await get().loadCanvas();
    if (!selectedProjectId || !activeDraftId) {
      set({ comments: [], variations: [] });
      return;
    }
    try {
      const [comments, variations, acpSession] = await Promise.all([
        window.palladio.comments.list(selectedProjectId, activeDraftId),
        window.palladio.variations.list(selectedProjectId, activeDraftId),
        window.palladio.acp.getSession(selectedProjectId, activeDraftId),
      ]);
      const key = getDraftKey(selectedProjectId, activeDraftId);
      set((state) => ({
        comments,
        variations,
        acpSessions:
          key && acpSession ? { ...state.acpSessions, [key]: acpSession } : state.acpSessions,
      }));
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshServers: async () => {
    const servers = await window.palladio.runtime.status();
    set({ servers });
  },

  initDesignSystem: async (input, options = { autoReleaseInitial: true }) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.ds.init(input);
      let releasedTag: string | undefined;
      if (options.autoReleaseInitial !== false) {
        const rel = await window.palladio.ds.release(input.id, {
          version: "0.1.0",
          notes: "Initial DesignSystem release",
        });
        releasedTag = rel.tag;
      }
      const designSystems = await window.palladio.ds.list();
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
      const res = await window.palladio.ds.release(id, { bump, notes });
      const designSystems = await window.palladio.ds.list();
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

  exportTokens: async (format) => {
    const { selectedDsId, selectedDsVersion } = get();
    if (!selectedDsId) {
      return "";
    }
    const res = await window.palladio.ds.exportTokens(selectedDsId, format, selectedDsVersion);
    return res.output;
  },

  saveFoundation: async (foundation, principlesMarkdown) => {
    const dsId = get().selectedDsId;
    if (!dsId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.ds.saveFoundation({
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
      const result = await window.palladio.ds.saveComponentAndSync({
        designSystemId: dsId,
        component,
        tsxSource,
        syncToProjects: true,
      });
      await Promise.all([get().refreshDesignSystem(dsId), get().refreshProjectAndDrafts()]);
      const { selectedProjectId, activeDraftId } = get();
      if (tsxSource && selectedProjectId) {
        const running = get().servers.some(
          (s) =>
            s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
        );
        if (running) {
          await get().rebuildServer(activeDraftId ?? undefined);
        } else {
          await get().ensureServerRunning(activeDraftId ?? undefined, { silent: true });
        }
      }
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
      let currentSystems = await window.palladio.ds.list();
      const targetDs = currentSystems.find((item) => item.id === input.designSystemId);
      let resolvedVersion = input.designSystemVersion;

      if (targetDs && targetDs.currentVersion === null && releaseInitialIfNeeded) {
        const rel = await window.palladio.ds.release(targetDs.id, {
          version: "0.1.0",
          notes: "Initial SemVer release for Project binding",
        });
        resolvedVersion = rel.version;
        currentSystems = await window.palladio.ds.list();
      }

      const created = await window.palladio.project.init({
        ...input,
        designSystemVersion: resolvedVersion,
      });
      const projects = await window.palladio.project.list();
      set({
        designSystems: currentSystems,
        projects,
        selectedDsId: created.designSystem.id,
        selectedDsVersion: created.designSystem.version,
        selectedProjectId: created.id,
      });
      await Promise.all([
        get().refreshDesignSystem(created.designSystem.id, created.designSystem.version),
        get().refreshProjectAndDrafts(created.id),
      ]);
      set({
        statusBanner: tCurrent("store.projectCreated", {
          id: created.id,
          dsId: created.designSystem.id,
          dsVersion: created.designSystem.version,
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

  createDraft: async (input) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.draft.create(projectId, input);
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
      await window.palladio.draft.switchDraft(projectId, draftId);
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
      await window.palladio.draft.discard(projectId, draftId);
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
        const server = await window.palladio.runtime.start(projectId, draftId);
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

  startServer: async (draftIdArg) => {
    await get().ensureServerRunning(draftIdArg, { silent: false });
  },

  stopServer: async (draftIdArg) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ serverBusy: true, serverError: null });
    try {
      await window.palladio.runtime.stop(projectId, draftIdArg);
      await get().refreshServers();
      set({ statusBanner: tCurrent("store.serverStopped", { target: draftIdArg ?? projectId }) });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ serverBusy: false });
    }
  },

  captureCurrentRoute: async () => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId) return;
    set({ serverBusy: true, errorMessage: null });
    try {
      const capture = await window.palladio.runtime.captureRoute({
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
    const { frameId, append, ...resolveInput } = payload;
    const resolved = await window.palladio.canvas.resolveElement({
      projectId: selectedProjectId,
      draftId: activeDraftId ?? undefined,
      ...resolveInput,
    });
    const enriched: SelectedCanvasElement = { ...resolved, frameId };
    get().toggleOrSelectElement(enriched, Boolean(append));
    return enriched;
  },

  addComment: async (body, attachments) => {
    const { selectedProjectId, activeDraftId, selectedElement, activeRoute } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: tCurrent("store.selectDraftForComment") });
      return;
    }
    if (!selectedElement) {
      set({ errorMessage: tCurrent("store.selectElementForComment") });
      return;
    }
    try {
      await window.palladio.comments.create(selectedProjectId, activeDraftId, {
        route: activeRoute,
        anchor: {
          selector: selectedElement.selector,
          tagName: selectedElement.tagName,
          componentName: selectedElement.componentName,
          productComponentId: selectedElement.productComponentId,
          sourceFile: selectedElement.sourceFile,
          sourceLine: selectedElement.sourceLine,
          sourceColumn: selectedElement.sourceColumn,
          textSnippet: selectedElement.textSnippet,
          bounds: selectedElement.bounds,
        },
        body,
        attachments,
      });
      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  editComment: async (commentId, body) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.comments.update(selectedProjectId, activeDraftId, commentId, { body });
    await get().refreshDraftScopedAssets();
  },

  toggleCommentStatus: async (comment) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    if (comment.status === "open") {
      await window.palladio.comments.resolve(selectedProjectId, activeDraftId, comment.id);
    } else {
      await window.palladio.comments.reopen(selectedProjectId, activeDraftId, comment.id);
    }
    await get().refreshDraftScopedAssets();
  },

  deleteComment: async (commentId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.comments.remove(selectedProjectId, activeDraftId, commentId);
    await get().refreshDraftScopedAssets();
  },

  activateVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.variations.activate(selectedProjectId, activeDraftId, setId, variantId);
    await get().refreshDraftScopedAssets();
  },

  keepVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const res = await window.palladio.variations.keep(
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
    const res = await window.palladio.variations.discard(selectedProjectId, activeDraftId, setId);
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
      const report = await window.palladio.audit.runAudit(selectedProjectId, {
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

  startReview: async () => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: tCurrent("store.selectDraftForReview") });
      return;
    }
    set({ busy: true, errorMessage: null });
    try {
      const session = await window.palladio.review.startSession({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        route: activeRoute,
      });
      await get().refreshServers();
      set({
        reviewSession: session,
        auditReport: session.auditReport,
        activeTab: "review",
        statusBanner: tCurrent("store.reviewReady", {
          v1Port: session.v1Port,
          v2Port: session.v2Port,
        }),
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
      await window.palladio.review.stopSession({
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
      const record = await window.palladio.audit.recordException(selectedProjectId, {
        ...input,
        draftId: activeDraftId ?? undefined,
      });
      const report = await window.palladio.audit.runAudit(selectedProjectId, {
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
      const result = await window.palladio.review.completeAndMerge({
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
    const adapters = await window.palladio.acp.discoverAdapters();
    set({ adapters });
  },

  registerCustomAdapter: async (spec) => {
    const [adapters, settings] = await Promise.all([
      window.palladio.acp.registerAdapter(spec),
      window.palladio.system.getSettings(),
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
      window.palladio.acp.removeAdapter(id),
      window.palladio.system.getSettings(),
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
      const settings = await window.palladio.system.saveSettings(patch);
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
      const res = await window.palladio.system.cleanupOrphans();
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
        const snapshot = await window.palladio.acp.ensureSession({
          projectId: selectedProjectId,
          draftId: activeDraftId,
          adapterId: targetAdapterId,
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
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const draftKey = `${selectedProjectId}::${activeDraftId}`;
    const current = get().acpSessions[draftKey];
    if (current) {
      set((state) => ({
        acpSessions: {
          ...state.acpSessions,
          [draftKey]: {
            ...current,
            configOptions: current.configOptions.map((opt) =>
              opt.id === configId ? { ...opt, currentValue: value } : opt,
            ),
          },
        },
      }));
    }
    try {
      const snapshot = await window.palladio.acp.setConfigOption(
        selectedProjectId,
        activeDraftId,
        configId,
        value,
      );
      set((state) => ({
        acpSessions: { ...state.acpSessions, [snapshot.draftKey]: snapshot },
      }));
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
      lastCapture,
      skills,
      activeSkillIds,
      selectedAdapterId,
    } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: tCurrent("store.selectDraftFirst") });
      return;
    }
    const key = getDraftKey(selectedProjectId, activeDraftId);
    const currentSession = key ? get().acpSessions[key] : undefined;
    if (!currentSession || currentSession.adapterId !== selectedAdapterId) {
      const connected = await get().ensureAcpSession({ adapterId: selectedAdapterId });
      if (!connected || !key || !get().acpSessions[key]) {
        return;
      }
    }
    const context: AcpContextPayload = {
      projectId: selectedProjectId,
      draftId: activeDraftId,
      route: activeRoute,
      selectedElement,
      selectedElements: selectedElements.length > 0 ? selectedElements : undefined,
      comments,
      screenshots: lastCapture?.screenshots,
      skillHints: skills
        .filter((s) => activeSkillIds.includes(s.id))
        .map((s) => ({ id: s.id, summary: s.description })),
    };

    try {
      await window.palladio.acp.sendPrompt(userText, context);
      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  resolveAcpPermission: async (requestId, decision) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.acp.resolvePermission(
      selectedProjectId,
      activeDraftId,
      requestId,
      decision,
    );
  },

  cancelAcpTurn: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.acp.cancelTurn(selectedProjectId, activeDraftId);
  },

  handleBuildEvent: (event) => {
    set((state) => ({
      buildStatuses: {
        ...state.buildStatuses,
        [event.key]: event,
      },
      servers: state.servers.map((srv) =>
        srv.key === event.key && event.manifest ? { ...srv, buildStatus: event.manifest } : srv,
      ),
    }));
  },

  rebuildServer: async (draftIdArg) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    const draftId = draftIdArg !== undefined ? draftIdArg : (get().activeDraftId ?? undefined);
    set({ serverBusy: true, serverError: null });
    try {
      const manifest = await window.palladio.runtime.rebuild(projectId, draftId);
      const key = draftId ? `${projectId}::${draftId}` : projectId;
      get().handleBuildEvent({
        key,
        projectId,
        draftId: draftId ?? null,
        status: manifest.status,
        buildId: manifest.buildId,
        durationMs: manifest.durationMs,
        errors: manifest.errors,
        manifest,
      });
    } catch (error) {
      set({ serverError: toErrMessage(error) });
    } finally {
      set({ serverBusy: false });
    }
  },

  handleAcpEvent: (event) => {
    if (event.type === "session_state") {
      set((state) => ({
        acpSessions: {
          ...state.acpSessions,
          [event.snapshot.draftKey]: event.snapshot,
        },
      }));
    }
  },
}));
