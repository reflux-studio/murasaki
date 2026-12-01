import { create } from "zustand";
import { applyLocalePreference, getInitialLocale, tCurrent } from "@/i18n/core";
import type {
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AgentAdapterSpec,
  AuditReport,
  CanvasDocument,
  CaptureRouteResult,
  CreateDraftInput,
  DesignComment,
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
  PalladioSkillEntry,
  PalladioSkillId,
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
export type CanvasTool = "select" | "hand" | "comment";
export type RightDrawerMode = null | "inspector" | "delta";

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
  defaultAdapterId: "claude-code",
  defaultSkillIds: ["design-page"],
  customAdapters: [],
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
  acpError: string | null;
  auditBusy: boolean;
  errorMessage: string | null;
  statusBanner: string | null;
  activeTab: WorkbenchTab;
  workspaceMode: WorkspaceMode;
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
  variations: VariationSetRecord[];
  auditReport: AuditReport | null;
  reviewRefs: ReviewRefOption[];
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

  bootstrapAll: () => Promise<void>;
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
  exportTokens: (format: TokenExportFormat) => Promise<string>;
  exportProjectTokens: (format: TokenExportFormat) => Promise<string>;
  saveFoundation: (foundation: Foundation, principlesMarkdown?: string) => Promise<void>;
  saveComponentAndSync: (component: ProductComponent, tsxSource?: string) => Promise<void>;

  initProject: (input: InitProjectInput & { releaseInitialIfNeeded?: boolean }) => Promise<boolean>;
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
  loadReviewRefs: () => Promise<void>;
  startReview: (options?: { baseRefId?: string; targetRefId?: string }) => Promise<void>;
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
  workspaceMode: "home",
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
  canvasTool: "select",

  servers: [],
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
  reviewRefs: [],
  reviewSession: null,

  adapters: [],
  selectedAdapterId: "claude-code",
  acpSessions: {},
  skills: [],
  activeSkillIds: ["design-page"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) =>
    set((state) => ({
      activeTab,
      workspaceMode: activeTab === "home" ? "home" : state.workspaceMode,
    })),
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
  toggleSkill: (skillId) => {
    const nextSkillIds = get().activeSkillIds.includes(skillId)
      ? get().activeSkillIds.filter((s) => s !== skillId)
      : [...get().activeSkillIds, skillId];
    set({ activeSkillIds: nextSkillIds });
    const { selectedProjectId, activeDraftId, selectedAdapterId } = get();
    if (selectedProjectId && activeDraftId) {
      void window.palladio.acp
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
      rightDrawer: null,
      errorMessage: null,
    });

    if (draftId) {
      await window.palladio.draft.switchDraft(projectId, draftId).catch(() => undefined);
    }
    await get().refreshProjectAndDrafts(projectId);
    void get().ensureServerRunning(undefined, { silent: true });
  },

  openDesignSystemWorkspace: async (dsId) => {
    set({
      workspaceMode: "design-system",
      activeTab: "design-system",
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
      });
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
      const projectResolvedDs = await window.palladio.project.inspectResolvedDs(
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

  exportProjectTokens: async (format) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      return "";
    }
    const res = await window.palladio.project.exportResolvedTokens(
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
        await window.palladio.runtime.startDesignSystem(dsId);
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

  loadReviewRefs: async () => {
    const { selectedProjectId } = get();
    if (!selectedProjectId) {
      set({ reviewRefs: [] });
      return;
    }
    try {
      const refs = await window.palladio.review.listRefs(selectedProjectId);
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
      const session = await window.palladio.review.startSession({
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
          skillIds: get().activeSkillIds,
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
