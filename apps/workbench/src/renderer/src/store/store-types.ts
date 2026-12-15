import type { StateCreator } from "zustand";
import { applyLocalePreference, getInitialLocale } from "@/i18n/core";
import type {
  AcpDraftSessionSnapshot,
  AcpQuestionAnswerItem,
  AcpSessionEvent,
  AcpThreadSummary,
  AgentAdapterSpec,
  AgentProviderOverride,
  CanvasDocument,
  CaptureRouteResult,
  ChatAttachmentDraft,
  CommentAnchor,
  CommitMilestoneInput,
  DesignComment,
  DesignCommentStatus,
  DesignSystemSummary,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  Foundation,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  MurasakiSkillEntry,
  MurasakiSkillId,
  PageCheckReport,
  PresentationFlow,
  PreviewServerStatusItem,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
  ReleaseRecord,
  ResolvedWorkspaceDesignSystem,
  SelectedElementAnchor,
  ThemePreference,
  TimelineChangedEvent,
  TimelineSnapshot,
  TokenExportFormat,
  WorkbenchSettings,
  WorkbenchSystemInfo,
} from "../../../shared/ipc-types.js";

export type WorkbenchTab = "home" | "canvas" | "design-system";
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

export const DEFAULT_CLIENT_SETTINGS: WorkbenchSettings = {
  locale: initialLocale,
  theme: "system",
  defaultViewport: "desktop",
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
  defaultPermissionMode: "auto",
  defaultAdapterId: "codex",
  defaultSkillIds: [
    "using-murasaki",
    "design-discover",
    "design-architect",
    "design-craft",
    "design-audit",
    "design-revise",
    "design-distill",
    "design-extract",
    "design-deck",
    "design-handoff",
  ],
  customAdapters: [],
  providerOverrides: {},
};

// Module-level deduplication maps to keep background auto-start & auto-connect idempotent
export const inFlightServerStarts = new Map<string, Promise<void>>();
export const inFlightAcpConnects = new Map<string, Promise<boolean>>();
export const serverSeqState = { projectServerSeq: 0 };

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

  activeDraftId: string | null;
  assetVersions: ReleaseRecord[];

  timeline: TimelineSnapshot | null;
  timelineOpen: boolean;
  timelineBusy: boolean;
  pageCheckReport: PageCheckReport | null;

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
  toggleSkill: (skillId: MurasakiSkillId) => void;

  openProjectWorkspace: (projectId: string, draftId?: string) => Promise<void>;
  openDesignSystemWorkspace: (dsId: string, draftId?: string) => Promise<void>;
  createFromHomePrompt: (input: {
    kind?: "auto" | "project" | "design-system";
    prompt: string;
    designSystems?: Array<{ id: string; version?: string }>;
    referenceDirs?: string[];
    attachments?: ChatAttachmentDraft[];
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
  renameDesignSystem: (id: string, name: string) => Promise<boolean>;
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
  renameProject: (id: string, name: string) => Promise<boolean>;
  duplicateProject: (id: string) => Promise<boolean>;
  trashProject: (id: string) => Promise<boolean>;
  trashAssetsBatch: (
    items: Array<{ kind: "project" | "design-system"; id: string }>,
  ) => Promise<boolean>;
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
  setTimelineOpen: (open: boolean) => void;
  refreshTimeline: () => Promise<void>;
  commitTimelineMilestone: (
    input: Omit<CommitMilestoneInput, "assetKind" | "assetId">,
  ) => Promise<boolean>;
  restoreTimelineSnapshot: (ref: string) => Promise<boolean>;
  forkTimelineSnapshot: (ref: string, name?: string) => Promise<boolean>;
  handleTimelineChangedEvent: (event: TimelineChangedEvent) => Promise<void>;
  runPageCheck: (options?: { route?: string; frameId?: string }) => Promise<void>;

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

export function matchesProjectServer(
  server: PreviewServerStatusItem,
  projectId: string,
  editRefId: string | undefined,
): boolean {
  if (!server.alive || server.projectId !== projectId) return false;
  return server.draftId === (editRefId ?? null);
}

export function toErrMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^[A-Z][A-Za-z0-9]*Error:\s*/, "");
}

export type WorkbenchSliceSet = Parameters<StateCreator<WorkbenchState>>[0];
export type WorkbenchSliceGet = Parameters<StateCreator<WorkbenchState>>[1];
