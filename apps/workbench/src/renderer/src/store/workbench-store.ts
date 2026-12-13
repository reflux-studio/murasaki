import { create } from "zustand";
import { applyLocalePreference, getInitialLocale, tCurrent } from "@/i18n/core";
import type {
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpMessagePart,
  AcpQuestionAnswerItem,
  AcpSessionEvent,
  AcpThreadSummary,
  AgentAdapterSpec,
  AgentPermissionMode,
  AgentProviderOverride,
  AuditReport,
  CanvasDocument,
  CaptureRouteResult,
  ChatAttachmentDraft,
  CommentAnchor,
  CreateDraftInput,
  DesignComment,
  DesignCommentStatus,
  DesignSystemSummary,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DraftAssetKind,
  DraftLifecycleEvent,
  DraftRecord,
  ExceptionRecord,
  FinalizeDraftResult,
  Foundation,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  MurasakiSkillEntry,
  MurasakiSkillId,
  OpenDraftInput,
  PresentationFlow,
  PreviewServerStatusItem,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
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
export type HomeSection = "overview" | "trash";
export type CanvasViewport = "desktop" | "narrow" | "fit";
export type CanvasTool = "hand" | "inspect" | "comment";
export type RightDrawerMode = null | "comments" | "delta";

export const BASELINE_DRAFT_ID = "__baseline__";

export function makeDsBaselineProjectId(dsId: string): string {
  return `ds:${dsId}`;
}

export interface SelectedCanvasElement extends SelectedElementAnchor {
  frameId?: string;
}

const initialLocale = getInitialLocale();
applyLocalePreference(initialLocale);

const DEFAULT_CLIENT_SETTINGS: WorkbenchSettings = {
  locale: initialLocale,
  theme: "system",
  defaultViewport: "desktop",
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
  defaultPermissionMode: "supervised",
  defaultAdapterId: "codex",
  defaultSkillIds: [
    "ds-extract",
    "ds-author",
    "design-page",
    "design-deck",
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
let projectServerSeq = 0;

export function applyThemePreference(theme: ThemePreference): void {
  if (typeof document === "undefined") return;
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
}

export interface WorkbenchState {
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
  homeSection: HomeSection;
  sidebarOpen: boolean;
  rightDrawer: RightDrawerMode;
  settingsOpen: boolean;
  settingsSection: "general" | "agents" | "skills" | "runtime";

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
  assetVersions: ReleaseRecord[];
  permissionMode: AgentPermissionMode;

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
  referenceDirsByAsset: Record<string, string[]>;
  pendingAttachmentsByAsset: Record<string, ChatAttachmentDraft[]>;
  skills: MurasakiSkillEntry[];
  activeSkillIds: MurasakiSkillId[];

  systemInfo: WorkbenchSystemInfo | null;
  settings: WorkbenchSettings;

  clearMessages: () => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setHomeSection: (section: HomeSection) => void;
  setSidebarOpen: (open: boolean) => void;
  setRightDrawer: (mode: RightDrawerMode) => void;
  setSettingsOpen: (open: boolean, section?: "general" | "agents" | "skills" | "runtime") => void;
  setSettingsSection: (section: "general" | "agents" | "skills" | "runtime") => void;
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
  setPermissionMode: (mode: AgentPermissionMode) => Promise<void>;
  toggleSkill: (skillId: MurasakiSkillId) => void;

  openProjectWorkspace: (projectId: string, draftId?: string) => Promise<void>;
  openDesignSystemWorkspace: (dsId: string, draftId?: string) => Promise<void>;
  createFromHomePrompt: (input: {
    kind: "project" | "design-system";
    prompt: string;
    designSystems?: Array<{ id: string; version?: string }>;
  }) => Promise<boolean>;
  ensureProjectPreview: (projectId: string, force?: boolean) => Promise<void>;
  loadCanvas: () => Promise<void>;

  bootstrapAll: () => Promise<void>;
  refreshTrash: () => Promise<void>;
  refreshDesignSystem: (dsId?: string, version?: string) => Promise<void>;
  refreshProjectAndDrafts: (projectId?: string) => Promise<void>;
  refreshProjectResolvedDs: () => Promise<void>;
  refreshDraftScopedAssets: () => Promise<void>;
  refreshActiveAcpSession: () => Promise<void>;
  refreshServers: () => Promise<void>;

  initDesignSystem: (input: InitDesignSystemInput) => Promise<boolean>;
  duplicateDesignSystem: (id: string) => Promise<boolean>;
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

  initProject: (input: InitProjectInput) => Promise<boolean>;
  duplicateProject: (id: string) => Promise<boolean>;
  trashProject: (id: string) => Promise<boolean>;
  restoreProject: (id: string) => Promise<boolean>;
  deleteProjectPermanently: (id: string) => Promise<boolean>;
  emptyTrash: () => Promise<boolean>;
  bindProjectDesignSystem: (
    projectId: string,
    designSystemId: string,
    version?: string,
  ) => Promise<boolean>;
  unbindProjectDesignSystem: (designSystemId: string) => Promise<boolean>;
  rebindProjectDesignSystem: (
    oldDsId: string,
    newDsId: string,
    version?: string,
  ) => Promise<boolean>;
  previewProjectDsUpgrade: (
    projectId: string,
    targetVersion: string,
    designSystemId?: string,
  ) => Promise<ProjectUpgradePreview>;
  upgradeProjectDesignSystem: (
    projectId: string,
    targetVersion: string,
    designSystemId?: string,
  ) => Promise<ProjectUpgradeResult | null>;
  openManualDraft: (title: string) => Promise<DraftRecord | null>;
  createDraft: (input: CreateDraftInput) => Promise<boolean>;
  openDraft: (input: OpenDraftInput) => Promise<DraftRecord | null>;
  switchDraft: (draftId: string) => Promise<void>;
  switchActiveDraft: (draftId: string | null) => Promise<void>;
  finalizeActiveDraft: (
    summary?: string,
    bump?: "patch" | "minor" | "major",
  ) => Promise<FinalizeDraftResult | null>;
  discardActiveDraft: (draftIdOverride?: string) => Promise<boolean>;
  discardDraft: (draftId: string) => Promise<void>;
  handleDraftLifecycleEvent: (event: DraftLifecycleEvent) => Promise<void>;

  ensureServerRunning: (draftId?: string, options?: { silent?: boolean }) => Promise<void>;
  ensureDesignSystemServerRunning: (dsId?: string, draftId?: string) => Promise<void>;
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
  switchThreadDraft: (draftId: string | null) => Promise<void>;
  deleteAcpThread: (threadId: string) => Promise<void>;
  addReferenceDir: (dir: string) => void;
  removeReferenceDir: (dir: string) => void;
  addChatAttachments: (items: ChatAttachmentDraft[]) => void;
  removeChatAttachment: (id: string) => void;
  clearChatAttachments: () => void;
  setAcpConfigOption: (configId: string, value: string | boolean) => Promise<void>;
  sendAcpPrompt: (userText: string) => Promise<void>;
  removeQueuedPrompt: (queueId: string) => Promise<void>;
  promoteQueuedPrompt: (queueId: string) => Promise<void>;
  resolveAcpPermission: (
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ) => Promise<void>;
  resolveAcpQuestion: (
    requestId: string,
    decision: { answers?: AcpQuestionAnswerItem[]; cancelled?: boolean },
  ) => Promise<void>;
  focusCanvasFrame: (frameId: string) => void;
  cancelAcpTurn: () => Promise<void>;
  rollbackAcpToMessage: (messageId: string) => Promise<string>;
  retryAcpTurn: (userMessageId: string) => Promise<void>;
  handleAcpEvent: (event: AcpSessionEvent) => void;
}

export interface ResolvedAcpTarget {
  projectId: string;
  draftId: string;
  draftKey: string;
  readOnlyBaseline: boolean;
}

export function resolveProjectEditId(
  state: Pick<WorkbenchState, "workspaceMode" | "activeDraftId">,
): string | null {
  return state.workspaceMode === "project" ? (state.activeDraftId ?? null) : null;
}

export function resolveActiveAcpTarget(
  state: Pick<
    WorkbenchState,
    "workspaceMode" | "selectedProjectId" | "selectedDsId" | "activeDraftId"
  >,
): ResolvedAcpTarget | null {
  if (state.workspaceMode === "project" && state.selectedProjectId) {
    const draftId = state.activeDraftId ?? BASELINE_DRAFT_ID;
    return {
      projectId: state.selectedProjectId,
      draftId,
      draftKey: state.selectedProjectId,
      readOnlyBaseline: !state.activeDraftId,
    };
  }
  if (state.workspaceMode === "design-system" && state.selectedDsId) {
    const projectId = makeDsBaselineProjectId(state.selectedDsId);
    const draftId = state.activeDraftId ?? BASELINE_DRAFT_ID;
    return {
      projectId,
      draftId,
      draftKey: projectId,
      readOnlyBaseline: !state.activeDraftId,
    };
  }
  return null;
}

function matchesProjectServer(
  server: PreviewServerStatusItem,
  projectId: string,
  editRefId: string | undefined,
): boolean {
  if (!server.alive || server.projectId !== projectId) return false;
  return server.draftId === (editRefId ?? null);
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
  exceptionsResult: null,

  drafts: [],
  activeDraftId: null,
  assetVersions: [],
  permissionMode: "supervised",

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
  referenceDirsByAsset: {},
  pendingAttachmentsByAsset: {},
  skills: [],
  activeSkillIds: ["design-page"],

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
  setPermissionMode: async (mode) => {
    set({ permissionMode: mode });
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    const snap = await window.murasaki.acp
      .setPermissionMode(target.projectId, target.draftId, mode)
      .catch(() => null);
    if (snap) {
      set((prev) => ({
        permissionMode: snap.permissionMode ?? mode,
        acpSessions: { ...prev.acpSessions, [snap.draftKey]: snap },
      }));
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
    projectServerSeq += 1;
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

    await get().refreshProjectAndDrafts(projectId);
    const currentState = get();
    if (currentState.selectedProjectId !== projectId) return;

    // When opening a project without an explicit draftId, sync canvas branch to the active thread's boundDraftId
    let resolvedDraftId = currentState.activeDraftId;
    if (explicitDraftId === undefined) {
      const threadDraftId = currentState.acpSessions[projectId]?.boundDraftId ?? null;
      const validThreadDraft =
        threadDraftId &&
        currentState.drafts.some((d) => d.id === threadDraftId && d.status === "active")
          ? threadDraftId
          : null;
      if (validThreadDraft !== resolvedDraftId) {
        resolvedDraftId = validThreadDraft;
        set({ activeDraftId: resolvedDraftId });
        await get().refreshDraftScopedAssets();
      }
    }
    void get().ensureServerRunning(resolvedDraftId ?? undefined, { silent: true });
  },

  openDesignSystemWorkspace: async (dsId, draftId) => {
    projectServerSeq += 1;
    const explicitDraftId = draftId !== undefined ? (draftId ?? null) : undefined;
    const assetKey = makeDsBaselineProjectId(dsId);
    set({
      workspaceMode: "design-system",
      activeTab: "design-system",
      settingsOpen: false,
      selectedDsId: dsId,
      selectedDsVersion: undefined,
      activeDraftId: explicitDraftId ?? null,
      dsInspection: null,
      rightDrawer: null,
      errorMessage: null,
    });

    await get().refreshDesignSystem(dsId, undefined);
    await get().refreshActiveAcpSession();
    const currentState = get();
    if (currentState.selectedDsId !== dsId) return;

    let resolvedDraftId = currentState.activeDraftId;
    if (explicitDraftId === undefined) {
      const threadDraftId = currentState.acpSessions[assetKey]?.boundDraftId ?? null;
      const validThreadDraft =
        threadDraftId &&
        currentState.drafts.some((d) => d.id === threadDraftId && d.status === "active")
          ? threadDraftId
          : null;
      if (validThreadDraft !== resolvedDraftId) {
        resolvedDraftId = validThreadDraft;
        set({ activeDraftId: resolvedDraftId });
        await get().refreshDesignSystem(dsId, undefined);
      }
    }
    void get().ensureDesignSystemServerRunning(dsId, resolvedDraftId ?? undefined);
  },

  createFromHomePrompt: async ({ kind, prompt, designSystems: requestedSystems }) => {
    const trimmed = prompt.trim();
    if (!trimmed) return false;
    set({ busy: true, errorMessage: null });
    try {
      const meta = await window.murasaki.utility.deriveMeta({ kind, prompt: trimmed });
      if (kind === "design-system") {
        await window.murasaki.ds.init({
          id: meta.slug,
          name: meta.title,
          description: trimmed.slice(0, 160),
        });
        const initialDraft = await window.murasaki.draft.open({
          kind: "design-system",
          assetId: meta.slug,
          title: tCurrent("drafts.initialSetupTitle"),
          description: trimmed.slice(0, 160),
        });
        const designSystems = await window.murasaki.ds.list();
        set({ designSystems, sidebarOpen: true });
        await get().openDesignSystemWorkspace(meta.slug, initialDraft.id);
        void get().sendAcpPrompt(trimmed);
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
        id: meta.slug,
        name: meta.title,
        description: trimmed.slice(0, 160),
        ...(resolvedRefs ? { designSystems: resolvedRefs } : {}),
      });
      const initialDraft = await window.murasaki.draft.open({
        kind: "project",
        assetId: meta.slug,
        title: tCurrent("drafts.initialSetupTitle"),
        description: trimmed.slice(0, 160),
      });
      const [projects, designSystems] = await Promise.all([
        window.murasaki.project.list(),
        window.murasaki.ds.list(),
      ]);
      set({ projects, designSystems, sidebarOpen: true });
      await get().openProjectWorkspace(meta.slug, initialDraft.id);
      void get().sendAcpPrompt(trimmed);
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
        permissionMode: wasInitialized ? get().permissionMode : settings.defaultPermissionMode,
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
    const dsDraftId =
      !versionArg && isDsWorkspace && state.selectedDsId === dsId
        ? (state.activeDraftId ?? undefined)
        : undefined;
    try {
      const [versions, inspection, draftList] = await Promise.all([
        window.murasaki.ds.listVersions(dsId),
        window.murasaki.ds.inspect(
          dsId,
          versionArg || dsDraftId
            ? {
                ...(versionArg ? { version: versionArg } : {}),
                ...(dsDraftId ? { draftId: dsDraftId } : {}),
              }
            : undefined,
        ),
        isDsWorkspace
          ? window.murasaki.draft
              .listAsset("design-system", dsId, { includeClosed: false })
              .catch(() => null)
          : Promise.resolve(null),
      ]);
      set((prev) => {
        const nextDrafts = draftList?.drafts ?? prev.drafts;
        const nextActiveDraftId =
          isDsWorkspace && prev.activeDraftId
            ? nextDrafts.some((d) => d.id === prev.activeDraftId && d.status === "active")
              ? prev.activeDraftId
              : null
            : prev.activeDraftId;
        return {
          selectedDsId: dsId,
          selectedDsVersion: versionArg,
          dsVersions: versions,
          dsInspection: inspection,
          ...(isDsWorkspace
            ? {
                drafts: nextDrafts,
                activeDraftId: nextActiveDraftId,
                assetVersions: versions,
              }
            : {}),
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectAndDrafts: async (projectIdArg) => {
    const projectId = projectIdArg ?? get().selectedProjectId;
    if (!projectId) {
      set({
        projectInspection: null,
        drafts: [],
        activeDraftId: null,
        assetVersions: [],
        exceptionsResult: null,
      });
      return;
    }
    try {
      const [projectInspection, draftList, versions] = await Promise.all([
        window.murasaki.project.inspect(projectId),
        window.murasaki.draft.listAsset("project", projectId, { includeClosed: false }),
        window.murasaki.draft.listVersions("project", projectId).catch(() => []),
      ]);
      const prevActive = get().selectedProjectId === projectId ? get().activeDraftId : null;
      const validActiveDraftId =
        prevActive && draftList.drafts.some((d) => d.id === prevActive && d.status === "active")
          ? prevActive
          : null;
      const exceptionsResult = await window.murasaki.audit.listExceptions(
        projectId,
        validActiveDraftId ?? undefined,
      );

      set({
        selectedProjectId: projectId,
        projectInspection,
        projectResolvedDs: projectInspection.resolvedDesignSystem,
        drafts: draftList.drafts,
        activeDraftId: validActiveDraftId,
        assetVersions: versions,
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
          ...(acpSession?.permissionMode ? { permissionMode: acpSession.permissionMode } : {}),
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
    const editRefId = resolveProjectEditId(state);
    await Promise.all([
      get().loadCanvas(),
      get().refreshProjectResolvedDs(),
      get().refreshActiveAcpSession(),
    ]);
    if (!selectedProjectId || !editRefId) {
      set({ comments: [], checkedCommentIds: [], activeCommentId: null, variations: [] });
      return;
    }
    try {
      const [comments, variations] = await Promise.all([
        window.murasaki.comments.list(selectedProjectId, editRefId),
        window.murasaki.variations.list(selectedProjectId, editRefId),
      ]);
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
          variations,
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

  initDesignSystem: async (input) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.ds.init(input);
      const designSystems = await window.murasaki.ds.list();
      set({ designSystems, selectedDsId: input.id, selectedDsVersion: undefined });
      await get().refreshDesignSystem(input.id, undefined);
      set({
        statusBanner: tCurrent("store.dsCreatedDraft", { id: input.id }),
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  duplicateDesignSystem: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      const created = await window.murasaki.ds.duplicate(id);
      const designSystems = await window.murasaki.ds.list();
      set({
        designSystems,
        statusBanner: tCurrent("store.dsDuplicated", { name: created.name }),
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
    const state = get();
    const { selectedProjectId } = state;
    if (!selectedProjectId) {
      return "";
    }
    const editRefId = resolveProjectEditId(state);
    const res = await window.murasaki.project.exportResolvedTokens(
      selectedProjectId,
      format,
      editRefId ?? undefined,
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

  initProject: async (input) => {
    set({ busy: true, errorMessage: null });
    try {
      const currentSystems = await window.murasaki.ds.list();
      const created = await window.murasaki.project.init(input);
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

  duplicateProject: async (id) => {
    set({ busy: true, errorMessage: null });
    try {
      const created = await window.murasaki.project.duplicate(id);
      const projects = await window.murasaki.project.list();
      set({
        projects,
        statusBanner: tCurrent("store.projectDuplicated", { name: created.name }),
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

  bindProjectDesignSystem: async (projectId, designSystemId, version) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.bindDesignSystem(projectId, designSystemId, version);
      const draftId = resolveProjectEditId(get()) ?? undefined;
      const running = get().servers.some((s) => matchesProjectServer(s, projectId, draftId));
      if (running) {
        await window.murasaki.runtime.stop(projectId, draftId).catch(() => undefined);
        await window.murasaki.runtime.start(projectId, draftId).catch(() => undefined);
      }
      const projects = await window.murasaki.project.list();
      set({
        projects,
        statusBanner: tCurrent("store.dsBound", { id: designSystemId }),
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

  unbindProjectDesignSystem: async (designSystemId) => {
    const state = get();
    const projectId = state.selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.unbindDesignSystem(projectId, designSystemId);
      const draftId = resolveProjectEditId(get()) ?? undefined;
      const running = get().servers.some((s) => matchesProjectServer(s, projectId, draftId));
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
    const state = get();
    const projectId = state.selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.project.unbindDesignSystem(projectId, oldDsId);
      await window.murasaki.project.bindDesignSystem(projectId, newDsId, version);
      const draftId = resolveProjectEditId(get()) ?? undefined;
      const running = get().servers.some((s) => matchesProjectServer(s, projectId, draftId));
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

  previewProjectDsUpgrade: async (projectId, targetVersion, designSystemId) => {
    return window.murasaki.project.previewUpgrade(projectId, targetVersion, designSystemId);
  },

  upgradeProjectDesignSystem: async (projectId, targetVersion, designSystemId) => {
    set({ busy: true, errorMessage: null });
    try {
      const res = await window.murasaki.project.upgradeDesignSystem(
        projectId,
        targetVersion,
        designSystemId,
      );
      const draftId = resolveProjectEditId(get()) ?? undefined;
      const running = get().servers.some((s) => matchesProjectServer(s, projectId, draftId));
      if (running) {
        await window.murasaki.runtime.stop(projectId, draftId).catch(() => undefined);
        await window.murasaki.runtime.start(projectId, draftId).catch(() => undefined);
      }
      const projects = await window.murasaki.project.list();
      set({
        projects,
        statusBanner: tCurrent("store.dsUpgraded", {
          id: res.designSystemId,
          version: res.toVersion,
        }),
      });
      await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
      return res;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  openManualDraft: async (title) => {
    const state = get();
    const kind: DraftAssetKind =
      state.workspaceMode === "design-system" ? "design-system" : "project";
    const assetId = kind === "design-system" ? state.selectedDsId : state.selectedProjectId;
    if (!assetId) return null;
    const cleanTitle = title.trim();
    if (!cleanTitle) return null;
    set({ busy: true, errorMessage: null });
    try {
      const created = await window.murasaki.draft.open({
        kind,
        assetId,
        title: cleanTitle,
      });
      if (kind === "project") {
        await get().refreshProjectAndDrafts(assetId);
      } else {
        await get().refreshDesignSystem(assetId);
      }
      await get().switchThreadDraft(created.id);
      set({
        statusBanner: tCurrent("store.draftCreated", { id: created.title || created.id }),
      });
      return created;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  createDraft: async (input) => {
    const state = get();
    const kind: DraftAssetKind =
      state.workspaceMode === "design-system" ? "design-system" : "project";
    const assetId = kind === "design-system" ? state.selectedDsId : state.selectedProjectId;
    if (!assetId) return false;
    const created = await get().openDraft({
      kind,
      assetId,
      id: input.id,
      title: input.title,
      description: input.description,
    });
    return Boolean(created);
  },

  openDraft: async (input) => {
    set({ busy: true, errorMessage: null });
    try {
      const created = await window.murasaki.draft.open(input);
      await window.murasaki.draft
        .switchAsset(input.kind, input.assetId, created.id)
        .catch(() => undefined);
      set({
        activeDraftId: created.id,
        statusBanner: tCurrent("store.draftCreated", { id: created.title || created.id }),
      });
      if (input.kind === "project") {
        await get().refreshProjectAndDrafts(input.assetId);
        void get().ensureServerRunning(created.id, { silent: true });
      } else {
        await Promise.all([
          get().refreshDesignSystem(input.assetId),
          get().refreshActiveAcpSession(),
        ]);
        void get().ensureDesignSystemServerRunning(input.assetId, created.id);
      }
      return created;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  switchDraft: async (draftId) => {
    await get().switchActiveDraft(draftId);
  },

  switchActiveDraft: async (draftId) => {
    const state = get();
    const kind: DraftAssetKind =
      state.workspaceMode === "design-system" ? "design-system" : "project";
    const assetId = kind === "design-system" ? state.selectedDsId : state.selectedProjectId;
    if (!assetId) return;
    set({
      busy: true,
      errorMessage: null,
      activeDraftId: draftId,
      selectedElement: null,
      selectedElements: [],
      checkedCommentIds: [],
      activeCommentId: null,
      reviewSession: null,
    });
    try {
      await window.murasaki.draft.switchAsset(kind, assetId, draftId);
      if (kind === "project") {
        await get().refreshProjectAndDrafts(assetId);
        void get().ensureServerRunning(draftId ?? undefined, { silent: true });
      } else {
        await Promise.all([get().refreshDesignSystem(assetId), get().refreshActiveAcpSession()]);
        void get().ensureDesignSystemServerRunning(assetId, draftId ?? undefined);
      }
      set({
        statusBanner: draftId
          ? tCurrent("store.draftSwitched", { id: draftId })
          : tCurrent("store.draftBaselineActive"),
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  finalizeActiveDraft: async (summary, bump) => {
    const state = get();
    const kind: DraftAssetKind =
      state.workspaceMode === "design-system" ? "design-system" : "project";
    const assetId = kind === "design-system" ? state.selectedDsId : state.selectedProjectId;
    const draftId = state.activeDraftId;
    if (!assetId || !draftId) return null;
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.murasaki.draft.finalize({
        kind,
        assetId,
        draftId,
        summary,
        bump,
      });
      if (result.status === "conflict") {
        set({
          errorMessage: tCurrent("store.draftSyncConflicted", {
            count: result.conflictedFiles.length,
          }),
        });
        return result;
      }
      set({
        activeDraftId: null,
        reviewSession: null,
        auditReport: null,
        statusBanner: tCurrent("store.draftFinalized", { tag: result.versionTag }),
      });
      const [designSystems, projects] = await Promise.all([
        window.murasaki.ds.list(),
        window.murasaki.project.list(),
        get().refreshServers(),
      ]);
      set({ designSystems, projects });
      if (kind === "project") {
        await get().refreshProjectAndDrafts(assetId);
        void get().ensureServerRunning(undefined, { silent: true });
      } else {
        await Promise.all([get().refreshDesignSystem(assetId), get().refreshActiveAcpSession()]);
        void get().ensureDesignSystemServerRunning(assetId, undefined);
      }
      return result;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return null;
    } finally {
      set({ busy: false });
    }
  },

  discardActiveDraft: async (draftIdOverride) => {
    const state = get();
    const kind: DraftAssetKind =
      state.workspaceMode === "design-system" ? "design-system" : "project";
    const assetId = kind === "design-system" ? state.selectedDsId : state.selectedProjectId;
    const targetDraftId = draftIdOverride ?? state.activeDraftId;
    if (!assetId || !targetDraftId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.murasaki.draft.discardAsset(kind, assetId, targetDraftId);
      const nextActive = state.activeDraftId === targetDraftId ? null : state.activeDraftId;
      set({
        activeDraftId: nextActive,
        reviewSession: null,
        statusBanner: tCurrent("store.draftDiscarded", { id: targetDraftId }),
      });
      await get().refreshServers();
      if (kind === "project") {
        await get().refreshProjectAndDrafts(assetId);
        void get().ensureServerRunning(nextActive ?? undefined, { silent: true });
      } else {
        await Promise.all([get().refreshDesignSystem(assetId), get().refreshActiveAcpSession()]);
        void get().ensureDesignSystemServerRunning(assetId, nextActive ?? undefined);
      }
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  discardDraft: async (draftId) => {
    await get().discardActiveDraft(draftId);
  },

  handleDraftLifecycleEvent: async (event) => {
    const state = get();
    const matchesCurrentProject =
      state.workspaceMode === "project" &&
      event.assetKind === "project" &&
      state.selectedProjectId === event.assetId;
    const matchesCurrentDs =
      state.workspaceMode === "design-system" &&
      event.assetKind === "design-system" &&
      state.selectedDsId === event.assetId;

    const [designSystems, projects] = await Promise.all([
      window.murasaki.ds.list().catch(() => state.designSystems),
      window.murasaki.project.list().catch(() => state.projects),
      get()
        .refreshServers()
        .catch(() => undefined),
    ]);
    set({ designSystems, projects });

    if (matchesCurrentProject) {
      if (event.action === "opened") {
        set({
          activeDraftId: event.draftId,
        });
        await get().refreshProjectAndDrafts(event.assetId);
        void get().ensureServerRunning(event.draftId, { silent: true });
      } else {
        const wasViewingEventDraft = state.activeDraftId === event.draftId;
        set({
          ...(wasViewingEventDraft ? { activeDraftId: null, reviewSession: null } : {}),
          statusBanner:
            event.action === "finalized" && event.versionTag
              ? tCurrent("store.draftFinalized", { tag: event.versionTag })
              : tCurrent("store.draftDiscarded", { id: event.draftId }),
        });
        await get().refreshProjectAndDrafts(event.assetId);
        if (wasViewingEventDraft) {
          void get().ensureServerRunning(undefined, { silent: true });
        }
      }
    } else if (matchesCurrentDs) {
      if (event.action === "opened") {
        set({
          activeDraftId: event.draftId,
        });
        await Promise.all([
          get().refreshDesignSystem(event.assetId),
          get().refreshActiveAcpSession(),
        ]);
        void get().ensureDesignSystemServerRunning(event.assetId, event.draftId);
      } else {
        const wasViewingEventDraft = state.activeDraftId === event.draftId;
        set({
          ...(wasViewingEventDraft ? { activeDraftId: null } : {}),
          statusBanner:
            event.action === "finalized" && event.versionTag
              ? tCurrent("store.draftFinalized", { tag: event.versionTag })
              : tCurrent("store.draftDiscarded", { id: event.draftId }),
        });
        await Promise.all([
          get().refreshDesignSystem(event.assetId),
          get().refreshActiveAcpSession(),
        ]);
        if (wasViewingEventDraft) {
          void get().ensureDesignSystemServerRunning(event.assetId, undefined);
        }
      }
    }
  },

  ensureServerRunning: async (draftIdArg, options = { silent: true }) => {
    const state = get();
    const projectId = state.selectedProjectId;
    if (!projectId) return;
    const editRefId =
      draftIdArg !== undefined ? draftIdArg : (resolveProjectEditId(state) ?? undefined);
    const key = `${projectId}::${editRefId ?? "main"}`;
    const launchSeq = ++projectServerSeq;

    const existing = state.servers.find((s) => matchesProjectServer(s, projectId, editRefId));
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
        if (
          launchSeq !== projectServerSeq ||
          get().selectedProjectId !== projectId ||
          (resolveProjectEditId(get()) ?? undefined) !== editRefId
        ) {
          return;
        }
        const server = await window.murasaki.runtime.start(projectId, editRefId);
        await get().refreshServers();
        if (!options.silent) {
          set({ statusBanner: tCurrent("store.serverReady", { port: server.port }) });
        }
      } catch (error) {
        const msg = toErrMessage(error);
        const staleDraft =
          (resolveProjectEditId(get()) ?? undefined) !== editRefId ||
          get().selectedProjectId !== projectId;
        if (!staleDraft) {
          set({
            serverError: msg,
            ...(options.silent ? {} : { errorMessage: msg }),
          });
        }
      } finally {
        inFlightServerStarts.delete(key);
        set({ serverBusy: inFlightServerStarts.size > 0 });
      }
    })();

    inFlightServerStarts.set(key, startTask);
    await startTask;
  },

  ensureDesignSystemServerRunning: async (dsIdArg, draftIdArg) => {
    const state = get();
    const dsId = dsIdArg ?? state.selectedDsId;
    if (!dsId) return;
    const draftId =
      draftIdArg !== undefined
        ? draftIdArg
        : state.workspaceMode === "design-system" && state.selectedDsId === dsId
          ? (state.activeDraftId ?? undefined)
          : undefined;
    const key = draftId ? `ds::${dsId}::${draftId}` : `ds::${dsId}`;

    const existing = state.servers.find((s) => s.alive && s.key === key);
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
        await window.murasaki.runtime.startDesignSystem(dsId, draftId);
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
    const state = get();
    const { selectedProjectId, activeRoute } = state;
    if (!selectedProjectId) return;
    const editRefId = resolveProjectEditId(state);
    set({ serverBusy: true, errorMessage: null });
    try {
      const capture = await window.murasaki.runtime.captureRoute({
        projectId: selectedProjectId,
        draftId: editRefId ?? undefined,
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
    const state = get();
    const { selectedProjectId } = state;
    if (!selectedProjectId) {
      throw new Error(tCurrent("store.selectProjectFirst"));
    }
    const editRefId = resolveProjectEditId(state);
    const { frameId, append, clientBounds, computedStyles, domSnippet, ...resolveInput } = payload;
    let cropImagePath: string | undefined;
    if (
      editRefId &&
      clientBounds &&
      clientBounds.width >= 4 &&
      clientBounds.height >= 4 &&
      typeof window.murasaki.canvas.captureCrop === "function"
    ) {
      const cropped = await window.murasaki.canvas
        .captureCrop({
          projectId: selectedProjectId,
          draftId: editRefId,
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
      draftId: editRefId ?? undefined,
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
    const state = get();
    const selectedProjectId = projectIdOverride ?? state.selectedProjectId;
    const currentEditId = resolveProjectEditId(state);
    const editRefId = draftIdOverride ?? currentEditId;
    if (!selectedProjectId || !editRefId) return;
    if (selectedProjectId !== state.selectedProjectId || editRefId !== currentEditId) {
      return;
    }
    try {
      const comments = await window.murasaki.comments.list(selectedProjectId, editRefId);
      const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
      set((prev) => ({
        comments,
        checkedCommentIds: prev.checkedCommentIds.filter((id) => activeIds.has(id)),
        activeCommentId:
          prev.activeCommentId && comments.some((c) => c.id === prev.activeCommentId)
            ? prev.activeCommentId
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
    const state = get();
    const { selectedProjectId, activeRoute } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) {
      set({ errorMessage: tCurrent("store.selectDraftForComment") });
      return undefined;
    }
    try {
      const created = await window.murasaki.comments.create(selectedProjectId, editRefId, {
        route: activeRoute,
        anchor: input.anchor,
        body: input.body,
        attachments: input.attachments,
      });
      await get().refreshComments(selectedProjectId, editRefId);
      set((prev) => ({
        activeCommentId: created.id,
        checkedCommentIds: input.autoCheck
          ? Array.from(new Set([...prev.checkedCommentIds, created.id]))
          : prev.checkedCommentIds,
      }));
      return created;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return undefined;
    }
  },

  replyComment: async (commentId, input) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    try {
      await window.murasaki.comments.reply(selectedProjectId, editRefId, commentId, {
        authorRole: "human",
        body: input.body,
        attachments: input.attachments,
        nextStatus: "open",
      });
      await get().refreshComments(selectedProjectId, editRefId);
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  editComment: async (commentId, body) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    await window.murasaki.comments.update(selectedProjectId, editRefId, commentId, { body });
    await get().refreshComments(selectedProjectId, editRefId);
  },

  setCommentStatus: async (commentId, status) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    await window.murasaki.comments.updateStatus(selectedProjectId, editRefId, commentId, status);
    await get().refreshComments(selectedProjectId, editRefId);
  },

  toggleCommentStatus: async (comment) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    if (comment.status === "closed") {
      await window.murasaki.comments.reopen(selectedProjectId, editRefId, comment.id);
    } else {
      await window.murasaki.comments.resolve(selectedProjectId, editRefId, comment.id);
    }
    await get().refreshComments(selectedProjectId, editRefId);
  },

  deleteComment: async (commentId) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    await window.murasaki.comments.remove(selectedProjectId, editRefId, commentId);
    await get().refreshComments(selectedProjectId, editRefId);
  },

  activateVariation: async (setId, variantId) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    await window.murasaki.variations.activate(selectedProjectId, editRefId, setId, variantId);
    await get().refreshDraftScopedAssets();
  },

  keepVariation: async (setId, variantId) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    const res = await window.murasaki.variations.keep(
      selectedProjectId,
      editRefId,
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
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    const res = await window.murasaki.variations.discard(selectedProjectId, editRefId, setId);
    await get().refreshDraftScopedAssets();
    set({
      statusBanner: tCurrent("store.variationDiscarded", { targetFile: res.restoredTargetFile }),
    });
  },

  runBaselineAudit: async () => {
    const state = get();
    const { selectedProjectId } = state;
    if (!selectedProjectId) return;
    const editRefId = resolveProjectEditId(state);
    set({ auditBusy: true, errorMessage: null });
    try {
      const report = await window.murasaki.audit.runAudit(selectedProjectId, {
        draftId: editRefId ?? undefined,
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
    const state = get();
    const { selectedProjectId, activeRoute } = state;
    if (!selectedProjectId) return;
    const editRefId = resolveProjectEditId(state);
    set({ busy: true, errorMessage: null });
    try {
      const session = await window.murasaki.review.startSession({
        projectId: selectedProjectId,
        draftId: editRefId ?? undefined,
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
    const state = get();
    const { selectedProjectId } = state;
    if (!selectedProjectId) return undefined;
    const editRefId = resolveProjectEditId(state);
    try {
      const record = await window.murasaki.audit.recordException(selectedProjectId, {
        ...input,
        draftId: editRefId ?? undefined,
      });
      const report = await window.murasaki.audit.runAudit(selectedProjectId, {
        draftId: editRefId ?? undefined,
        runTypecheck: true,
      });
      await get().refreshProjectAndDrafts(selectedProjectId);
      set((prev) => ({
        auditReport: report,
        reviewSession: prev.reviewSession ? { ...prev.reviewSession, auditReport: report } : null,
        statusBanner: tCurrent("store.exceptionRecorded", { id: record.id }),
      }));
      return record;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return undefined;
    }
  },

  completeReviewAndMerge: async (promotions, mergeMessage) => {
    const state = get();
    const { selectedProjectId } = state;
    const editRefId = resolveProjectEditId(state);
    if (!selectedProjectId || !editRefId) return;
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.murasaki.review.completeAndMerge({
        projectId: selectedProjectId,
        draftId: editRefId,
        promotions,
        mergeMessage,
        stopServers: true,
      });
      set({
        reviewSession: null,
        auditReport: null,
        activeTab: "canvas",
        activeDraftId: null,
      });
      const [designSystems, projects] = await Promise.all([
        window.murasaki.ds.list(),
        window.murasaki.project.list(),
        get().refreshProjectAndDrafts(selectedProjectId),
        get().refreshDesignSystem(),
        get().refreshServers(),
      ]);
      set({
        designSystems,
        projects,
        statusBanner: tCurrent("store.reviewMerged", {
          count: result.promotionResults.length,
          draftId: editRefId,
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
        permissionMode:
          patch.defaultPermissionMode !== undefined
            ? settings.defaultPermissionMode
            : state.permissionMode,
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
    const state = get();
    const target = resolveActiveAcpTarget(state);
    const targetAdapterId = options.adapterId ?? state.selectedAdapterId;
    if (!target) {
      if (!options.silent) {
        set({ errorMessage: tCurrent("store.selectDraftForAcp") });
      }
      return false;
    }

    const existing = state.acpSessions[target.draftKey];
    if (existing && existing.adapterId === targetAdapterId) {
      return true;
    }

    const connectKey = `${target.draftKey}::${targetAdapterId}`;
    const pending = inFlightAcpConnects.get(connectKey);
    if (pending) {
      return pending;
    }

    const task = (async () => {
      set({ acpConnecting: true, acpError: null });
      try {
        const snapshot = await window.murasaki.acp.ensureSession({
          projectId: target.projectId,
          draftId: target.draftId,
          adapterId: targetAdapterId,
          skillIds: get().skills.map((s) => s.id),
        });
        set((prev) => ({
          acpSessions: { ...prev.acpSessions, [snapshot.draftKey]: snapshot },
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
    const state = get();
    const target = resolveActiveAcpTarget(state);
    const { selectedAdapterId, adapters, acpConnecting, acpSessions } = state;
    if (acpConnecting || (target && acpSessions[target.draftKey]?.isRunning)) {
      return;
    }
    const strVal = String(value);
    const activeAdapter = adapters.find((a) => a.id === selectedAdapterId);

    set((prev) => {
      const nextModels = { ...prev.selectedModelByAdapter };
      const nextEfforts = { ...prev.selectedEffortByAdapter };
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

      const draftKey = target?.draftKey ?? null;
      const current = draftKey ? prev.acpSessions[draftKey] : undefined;
      return {
        selectedModelByAdapter: nextModels,
        selectedEffortByAdapter: nextEfforts,
        ...(draftKey && current
          ? {
              acpSessions: {
                ...prev.acpSessions,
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

    if (!target) return;
    try {
      const snapshot = await window.murasaki.acp.selectPreference({
        projectId: target.projectId,
        draftId: target.draftId,
        adapterId: selectedAdapterId,
        model: get().selectedModelByAdapter[selectedAdapterId],
        effort: get().selectedEffortByAdapter[selectedAdapterId],
      });
      if (snapshot) {
        set((prev) => ({
          acpSessions: { ...prev.acpSessions, [snapshot.draftKey]: snapshot },
        }));
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshAcpThreads: async (projectIdOverride, _draftIdOverride) => {
    const target = resolveActiveAcpTarget(get());
    const projectId = projectIdOverride ?? target?.projectId;
    if (!projectId) return;
    if (typeof window.murasaki.acp.listThreads !== "function") return;
    try {
      const threads = await window.murasaki.acp.listThreads(projectId);
      set((state) => ({
        acpThreads: { ...state.acpThreads, [projectId]: threads },
      }));
    } catch {
      // ignore transient error
    }
  },

  createAcpThread: async (title) => {
    const state = get();
    const target = resolveActiveAcpTarget(state);
    const { selectedAdapterId, selectedModelByAdapter, selectedEffortByAdapter } = state;
    if (!target) return;
    try {
      const res = await window.murasaki.acp.createThread({
        projectId: target.projectId,
        draftId: target.draftId,
        title,
        adapterId: selectedAdapterId,
        model: selectedModelByAdapter[selectedAdapterId],
        effort: selectedEffortByAdapter[selectedAdapterId],
      });
      set((prev) => {
        const nextSessions = { ...prev.acpSessions };
        if (res.snapshot) {
          nextSessions[target.draftKey] = res.snapshot;
        } else {
          delete nextSessions[target.draftKey];
        }
        return {
          acpError: null,
          acpSessions: nextSessions,
          acpThreads: { ...prev.acpThreads, [target.draftKey]: res.threads },
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  switchAcpThread: async (threadId) => {
    const prevState = get();
    const target = resolveActiveAcpTarget(prevState);
    if (!target) return;
    try {
      const res = await window.murasaki.acp.switchThread({
        projectId: target.projectId,
        draftId: target.draftId,
        threadId,
      });
      const snap = res.snapshot;
      const rawNextDraft = snap?.boundDraftId ?? null;
      const validNextDraft =
        rawNextDraft && get().drafts.some((d) => d.id === rawNextDraft && d.status === "active")
          ? rawNextDraft
          : null;
      const draftChanged = validNextDraft !== get().activeDraftId;

      set((state) => {
        const nextSessions = { ...state.acpSessions };
        if (snap) {
          nextSessions[target.draftKey] = snap;
        }
        const enabledMatch =
          snap && state.adapters.some((a) => a.id === snap.adapterId && a.enabled);
        return {
          acpError: null,
          activeDraftId: validNextDraft,
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [target.draftKey]: res.threads },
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

      if (draftChanged) {
        if (get().workspaceMode === "project" && get().selectedProjectId) {
          await get().refreshDraftScopedAssets();
          void get().ensureServerRunning(validNextDraft ?? undefined, { silent: true });
        } else if (get().workspaceMode === "design-system" && get().selectedDsId) {
          await get().refreshDesignSystem();
          void get().ensureDesignSystemServerRunning(
            get().selectedDsId ?? undefined,
            validNextDraft ?? undefined,
          );
        }
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  switchThreadDraft: async (draftId) => {
    const state = get();
    const target = resolveActiveAcpTarget(state);
    if (!target) return;
    const draftObj = draftId ? state.drafts.find((d) => d.id === draftId) : undefined;
    try {
      const res = await window.murasaki.acp.switchThreadDraft({
        projectId: target.projectId,
        draftId,
        reason: "user",
        title: draftObj?.title,
      });
      set((prev) => {
        const nextSessions = { ...prev.acpSessions };
        if (res.snapshot) {
          nextSessions[target.draftKey] = res.snapshot;
        }
        return {
          acpError: null,
          activeDraftId: draftId,
          acpSessions: nextSessions,
          acpThreads: { ...prev.acpThreads, [target.draftKey]: res.threads },
        };
      });
      if (state.workspaceMode === "project" && state.selectedProjectId) {
        await get().refreshDraftScopedAssets();
        void get().ensureServerRunning(draftId ?? undefined, { silent: true });
      } else if (state.workspaceMode === "design-system" && state.selectedDsId) {
        await get().refreshDesignSystem();
        void get().ensureDesignSystemServerRunning(state.selectedDsId, draftId ?? undefined);
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  deleteAcpThread: async (threadId) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    try {
      const res = await window.murasaki.acp.deleteThread({
        projectId: target.projectId,
        draftId: target.draftId,
        threadId,
      });
      set((state) => {
        const nextSessions = { ...state.acpSessions };
        if (res.snapshot) {
          nextSessions[target.draftKey] = res.snapshot;
        } else {
          delete nextSessions[target.draftKey];
        }
        return {
          acpSessions: nextSessions,
          acpThreads: { ...state.acpThreads, [target.draftKey]: res.threads },
        };
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  addReferenceDir: (dir) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    const clean = dir.trim();
    if (!clean) return;
    set((state) => {
      const existing = state.referenceDirsByAsset[target.draftKey] ?? [];
      if (existing.includes(clean)) return state;
      return {
        referenceDirsByAsset: {
          ...state.referenceDirsByAsset,
          [target.draftKey]: [...existing, clean],
        },
      };
    });
  },

  removeReferenceDir: (dir) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    set((state) => {
      const existing = state.referenceDirsByAsset[target.draftKey] ?? [];
      return {
        referenceDirsByAsset: {
          ...state.referenceDirsByAsset,
          [target.draftKey]: existing.filter((d) => d !== dir),
        },
      };
    });
  },

  addChatAttachments: (items) => {
    const target = resolveActiveAcpTarget(get());
    if (!target || items.length === 0) return;
    set((state) => {
      const existing = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
      const existingIds = new Set(existing.map((a) => a.id));
      const deduped = items.filter((a) => !existingIds.has(a.id));
      if (deduped.length === 0) return state;
      return {
        pendingAttachmentsByAsset: {
          ...state.pendingAttachmentsByAsset,
          [target.draftKey]: [...existing, ...deduped],
        },
      };
    });
  },

  removeChatAttachment: (id) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    set((state) => {
      const existing = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
      return {
        pendingAttachmentsByAsset: {
          ...state.pendingAttachmentsByAsset,
          [target.draftKey]: existing.filter((a) => a.id !== id),
        },
      };
    });
  },

  clearChatAttachments: () => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    set((state) => ({
      pendingAttachmentsByAsset: {
        ...state.pendingAttachmentsByAsset,
        [target.draftKey]: [],
      },
    }));
  },

  sendAcpPrompt: async (userText) => {
    const state = get();
    const target = resolveActiveAcpTarget(state);
    const {
      workspaceMode,
      selectedDsId,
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
    } = state;
    if (!target) {
      set({ errorMessage: tCurrent("store.selectDraftFirst") });
      return;
    }

    const checkedComments = comments.filter(
      (c) => checkedCommentIds.includes(c.id) && c.status !== "closed",
    );
    const allSkillIds = skills.map((s) => s.id);
    const pendingAttachments = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
    const referenceDirs = state.referenceDirsByAsset[target.draftKey] ?? [];

    const context: AcpContextPayload = {
      projectId: target.projectId,
      draftId: target.draftId,
      readOnlyBaseline: target.readOnlyBaseline,
      permissionMode: state.permissionMode,
      ...(workspaceMode === "design-system" && selectedDsId
        ? { designSystemId: selectedDsId }
        : {}),
      adapterId: selectedAdapterId,
      model: selectedModelByAdapter[selectedAdapterId],
      effort: selectedEffortByAdapter[selectedAdapterId],
      skillIds: allSkillIds,
      route: activeRoute,
      selectedElement,
      selectedElements: selectedElements.length > 0 ? selectedElements : undefined,
      comments: checkedComments,
      screenshots: lastCapture?.screenshots,
      ...(pendingAttachments.length > 0
        ? {
            attachments: pendingAttachments.map(({ previewDataUrl: _preview, ...rest }) => rest),
          }
        : {}),
      ...(referenceDirs.length > 0 ? { referenceDirs } : {}),
      skillHints: skills.map((s) => ({ id: s.id, summary: s.description })),
    };

    const existingSnap = get().acpSessions[target.draftKey];
    const hasLiveMatchingSession =
      Boolean(existingSnap?.connected) && existingSnap?.adapterId === selectedAdapterId;
    const isAlreadyRunning = Boolean(existingSnap?.isRunning);

    set((prev) => ({
      acpError: null,
      checkedCommentIds: [],
      pendingAttachmentsByAsset: {
        ...prev.pendingAttachmentsByAsset,
        [target.draftKey]: [],
      },
      ...(!hasLiveMatchingSession && !isAlreadyRunning
        ? { acpConnecting: true, connectingAdapterId: selectedAdapterId }
        : {}),
    }));

    try {
      const res = await window.murasaki.acp.sendPrompt(userText, context);
      const stillOnTarget = resolveActiveAcpTarget(get())?.draftKey === target.draftKey;
      if (!res.queued) {
        if (stillOnTarget && get().workspaceMode === "project") {
          await get().refreshDraftScopedAssets();
        } else if (stillOnTarget) {
          await get().refreshActiveAcpSession();
        }
        if (stillOnTarget && get().workspaceMode === "design-system") {
          void get().refreshDesignSystem();
        }
      } else if (stillOnTarget) {
        void get().refreshAcpThreads(target.projectId, target.draftId);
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
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    const snap = await window.murasaki.acp.removeQueuedPrompt(
      target.projectId,
      target.draftId,
      queueId,
    );
    if (snap) {
      set((state) => ({
        acpSessions: { ...state.acpSessions, [target.draftKey]: snap },
      }));
    }
  },

  promoteQueuedPrompt: async (queueId) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    const snap = await window.murasaki.acp.promoteQueuedPrompt(
      target.projectId,
      target.draftId,
      queueId,
    );
    if (snap) {
      set((state) => ({
        acpSessions: { ...state.acpSessions, [target.draftKey]: snap },
      }));
    }
  },

  resolveAcpPermission: async (requestId, decision) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    await window.murasaki.acp.resolvePermission(
      target.projectId,
      target.draftId,
      requestId,
      decision,
    );
  },

  resolveAcpQuestion: async (requestId, decision) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return;
    await window.murasaki.acp.resolveQuestion(
      target.projectId,
      target.draftId,
      requestId,
      decision,
    );
  },

  focusCanvasFrame: (frameId) => {
    set((state) => ({
      ...(state.workspaceMode === "project" ? { activeTab: "canvas" as const } : {}),
      selectedFrameId: frameId,
    }));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("murasaki:focus-frame", { detail: { frameId } }));
    }
  },

  cancelAcpTurn: async () => {
    const target = resolveActiveAcpTarget(get());
    set({ acpConnecting: false, connectingAdapterId: null });
    if (!target) return;
    await window.murasaki.acp.cancelTurn(target.projectId, target.draftId);
  },

  rollbackAcpToMessage: async (messageId) => {
    const target = resolveActiveAcpTarget(get());
    if (!target) return "";
    try {
      const res = await window.murasaki.acp.rollbackToMessage(
        target.projectId,
        target.draftId,
        messageId,
      );
      const nextSnapshot = res.snapshot;
      if (nextSnapshot) {
        set((state) => ({
          acpError: null,
          acpSessions: { ...state.acpSessions, [target.draftKey]: nextSnapshot },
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
        const snap = event.snapshot;
        const currentKey = resolveActiveAcpTarget(state)?.draftKey ?? null;
        const draftThreads = state.acpThreads[snap.draftKey] ?? [];
        const existingThread = draftThreads.find((t) => t.id === snap.threadId);
        const existingSnap = state.acpSessions[snap.draftKey];
        const isBackgroundInactiveThread =
          Boolean(existingThread && !existingThread.isActive) &&
          existingSnap?.threadId !== snap.threadId;

        if (currentKey === snap.draftKey && snap.messages.length > 0 && !existingThread) {
          shouldRefreshThreads = true;
        }

        const nextThreads = existingThread
          ? draftThreads.map((t) =>
              t.id === snap.threadId
                ? {
                    ...t,
                    isRunning: snap.isRunning,
                    pendingPermissionCount: snap.pendingPermissions.length,
                  }
                : t,
            )
          : draftThreads;

        const clearConnecting =
          currentKey === snap.draftKey &&
          !isBackgroundInactiveThread &&
          (snap.connected || snap.isRunning);

        return {
          ...(existingThread
            ? { acpThreads: { ...state.acpThreads, [snap.draftKey]: nextThreads } }
            : {}),
          ...(!isBackgroundInactiveThread
            ? {
                acpSessions: {
                  ...state.acpSessions,
                  [snap.draftKey]: snap,
                },
                ...(currentKey === snap.draftKey && snap.permissionMode
                  ? { permissionMode: snap.permissionMode }
                  : {}),
              }
            : {}),
          ...(clearConnecting ? { acpConnecting: false, connectingAdapterId: null } : {}),
        };
      });
      if (shouldRefreshThreads) {
        void get().refreshAcpThreads();
      }
      return;
    }

    if (event.type === "thought_chunk") {
      set((state) => {
        const snap = state.acpSessions[event.draftKey];
        if (!snap) return state;
        if (event.threadId && snap.threadId !== event.threadId) return state;
        let touched = false;
        const nextMessages = snap.messages.map((m) => {
          if (m.id !== event.messageId) return m;
          touched = true;
          const prevParts = m.parts ?? [];
          const last = prevParts[prevParts.length - 1];
          const nextParts: AcpMessagePart[] =
            last && last.type === "thinking"
              ? [...prevParts.slice(0, -1), { ...last, text: last.text + event.delta }]
              : [
                  ...prevParts,
                  {
                    type: "thinking",
                    id: `th-${m.id}-${prevParts.length}`,
                    text: event.delta,
                  },
                ];
          return {
            ...m,
            thoughtText: (m.thoughtText ?? "") + event.delta,
            parts: nextParts,
          };
        });
        if (!touched) return state;
        return {
          acpSessions: {
            ...state.acpSessions,
            [event.draftKey]: { ...snap, messages: nextMessages },
          },
        };
      });
      return;
    }

    if (event.type === "chunk") {
      set((state) => {
        const snap = state.acpSessions[event.draftKey];
        if (!snap) return state;
        if (event.threadId && snap.threadId !== event.threadId) return state;
        let touched = false;
        const nextMessages = snap.messages.map((m) => {
          if (m.id !== event.messageId) return m;
          touched = true;
          const prevParts = m.parts ?? [];
          const last = prevParts[prevParts.length - 1];
          const nextParts: AcpMessagePart[] =
            last && last.type === "text"
              ? [...prevParts.slice(0, -1), { ...last, text: last.text + event.delta }]
              : [
                  ...prevParts,
                  {
                    type: "text",
                    id: `tx-${m.id}-${prevParts.length}`,
                    text: event.delta,
                  },
                ];
          return { ...m, text: m.text + event.delta, parts: nextParts };
        });
        if (!touched) return state;
        return {
          acpSessions: {
            ...state.acpSessions,
            [event.draftKey]: { ...snap, messages: nextMessages },
          },
        };
      });
      return;
    }

    if (event.type === "tool_call") {
      set((state) => {
        const snap = state.acpSessions[event.draftKey];
        if (!snap) return state;
        if (event.threadId && snap.threadId !== event.threadId) return state;
        const targetMsgId =
          event.messageId ?? [...snap.messages].reverse().find((m) => m.role === "assistant")?.id;
        if (!targetMsgId) return state;
        let touched = false;
        const nextMessages = snap.messages.map((m) => {
          if (m.id !== targetMsgId) return m;
          touched = true;
          const prevCalls = m.toolCalls ?? [];
          const idx = prevCalls.findIndex((tc) => tc.toolCallId === event.toolCall.toolCallId);
          const nextCalls =
            idx >= 0
              ? prevCalls.map((tc, i) => (i === idx ? event.toolCall : tc))
              : [...prevCalls, event.toolCall];

          const prevParts = m.parts ?? [];
          const partIdx = prevParts.findIndex(
            (p) => p.type === "tool" && p.id === event.toolCall.toolCallId,
          );
          const nextParts: AcpMessagePart[] =
            partIdx >= 0
              ? prevParts.map((p, i) =>
                  i === partIdx
                    ? { type: "tool", id: event.toolCall.toolCallId, toolCall: event.toolCall }
                    : p,
                )
              : [
                  ...prevParts,
                  { type: "tool", id: event.toolCall.toolCallId, toolCall: event.toolCall },
                ];
          return { ...m, toolCalls: nextCalls, parts: nextParts };
        });
        if (!touched) return state;
        return {
          acpSessions: {
            ...state.acpSessions,
            [event.draftKey]: { ...snap, messages: nextMessages },
          },
        };
      });
      return;
    }

    if (event.type === "turn_finished") {
      const state = get();
      const currentTarget = resolveActiveAcpTarget(state);
      if (currentTarget?.draftKey === event.draftKey) {
        void get().refreshAcpThreads();
        if (state.workspaceMode === "project") {
          void get().loadCanvas();
          void get().refreshProjectResolvedDs();
        } else if (state.workspaceMode === "design-system") {
          void get().refreshDesignSystem();
        }
      }
    }
  },
}));
