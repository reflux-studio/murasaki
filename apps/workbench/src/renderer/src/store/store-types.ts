import type { StateCreator } from "zustand";
import type {
  AcpElementContextOptions,
  AcpQuestionAnswerItem,
  AcpSessionEvent,
  AcpSessionSnapshot,
  AcpThreadSummary,
  AgentAdapterSpec,
  AgentProviderOverride,
  CanvasDocument,
  CaptureRouteResult,
  ChatAttachmentDraft,
  CommentAnchor,
  CommitMilestoneInput,
  CreateAppInput,
  DesignComment,
  DesignCommentStatus,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  MurasakiSkillEntry,
  MurasakiSkillId,
  PageCheckReport,
  PresentationFlow,
  PreviewServerStatusItem,
  RegistryDesignSystemSummary,
  ReleaseBumpKind,
  ResolvedWorkspaceDesignSystem,
  SelectedElementAnchor,
  ThemePreference,
  TimelineChangedEvent,
  TimelineSnapshot,
  TokenExportFormat,
  UpdateAppInput,
  UserTurnIntent,
  WorkbenchSettings,
  WorkbenchSystemInfo,
  WorkspaceInspection,
  WorkspaceSummary,
  WorkspaceTokensExportOptions,
  WorkspaceUpgradePreview,
  WorkspaceUpgradeResult,
} from "../../../shared/ipc-types.js";
import { applyLocalePreference, getInitialLocale } from "../i18n/core";

export type WorkbenchTab = "home" | "canvas";
export type HomeSection = "overview" | "trash";
export type CanvasViewport = "desktop" | "narrow" | "fit";
export type CanvasTool = "interact" | "hand" | "inspect" | "comment";
export type RightDrawerMode = null | "inspect" | "comments" | "timeline" | "delta";
export type PresentationMode = "off" | "focus";
export type WorkspaceSettingsSection =
  | "general"
  | "apps"
  | "design-systems"
  | "publish"
  | "export"
  | "timeline";

export interface CanvasChoiceItem {
  groupTitle: string;
  frameTitle: string;
  frameId: string;
  recommended?: boolean;
}

export interface CanvasChoiceIntent {
  type: "canvas-choice";
  items: CanvasChoiceItem[];
  text?: string;
}

export type AgentActionIntent = UserTurnIntent | CanvasChoiceIntent;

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
export const serverSeqState = { workspaceServerSeq: 0 };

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
  homeSection: HomeSection;
  sidebarOpen: boolean;
  rightDrawer: RightDrawerMode;
  settingsOpen: boolean;
  settingsSection: "general" | "agents" | "skills" | "runtime";
  workspaceSettingsOpen: boolean;
  workspaceSettingsSection: WorkspaceSettingsSection;
  presentationMode: PresentationMode;

  registryDesignSystems: RegistryDesignSystemSummary[];
  workspaces: WorkspaceSummary[];
  trashedWorkspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  workspaceInspection: WorkspaceInspection | null;
  workspaceResolvedDs: ResolvedWorkspaceDesignSystem | null;

  timeline: TimelineSnapshot | null;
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
  elementContextOptions: AcpElementContextOptions;

  comments: DesignComment[];
  checkedCommentIds: string[];
  activeCommentId: string | null;

  adapters: DiscoveredAgentAdapter[];
  probingAdapters: boolean;
  selectedAdapterId: string;
  selectedModelByAdapter: Record<string, string>;
  selectedEffortByAdapter: Record<string, string>;
  acpSessions: Record<string, AcpSessionSnapshot>;
  acpThreads: Record<string, AcpThreadSummary[]>;
  referenceDirsByWorkspace: Record<string, string[]>;
  pendingAttachmentsByWorkspace: Record<string, ChatAttachmentDraft[]>;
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
  setWorkspaceSettingsOpen: (open: boolean, section?: WorkspaceSettingsSection) => void;
  setWorkspaceSettingsSection: (section: WorkspaceSettingsSection) => void;
  setPresentationMode: (mode: PresentationMode) => void;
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
  setElementContextOptions: (patch: Partial<AcpElementContextOptions>) => void;
  setSelectedAdapterId: (adapterId: string) => void;
  switchAcpAdapter: (adapterId: string) => Promise<void>;
  toggleSkill: (skillId: MurasakiSkillId) => void;

  openWorkspace: (workspaceId: string) => Promise<void>;
  createFromHomePrompt: (input: {
    prompt: string;
    designSystems?: Array<{ id: string; version?: string }>;
    referenceDirs?: string[];
    attachments?: ChatAttachmentDraft[];
    template?: "blank" | "pitch-deck" | "event-poster" | "saas-app";
  }) => Promise<boolean>;
  ensureWorkspacePreview: (workspaceId: string, force?: boolean) => Promise<void>;
  loadCanvas: () => Promise<void>;

  bootstrapAll: () => Promise<void>;
  refreshTrash: () => Promise<void>;
  refreshRegistryDesignSystems: () => Promise<void>;
  refreshWorkspaceAndDrafts: (workspaceId?: string) => Promise<void>;
  refreshWorkspaceResolvedDs: () => Promise<void>;
  refreshWorkspaceScopedAssets: () => Promise<void>;
  refreshActiveAcpSession: () => Promise<void>;
  refreshServers: () => Promise<void>;

  initWorkspace: (input: {
    id: string;
    name: string;
    description?: string;
    template?: "blank" | "pitch-deck" | "event-poster" | "saas-app";
    designSystems?: Array<{ id: string; version?: string }>;
  }) => Promise<boolean>;
  renameWorkspace: (id: string, name: string) => Promise<boolean>;
  duplicateWorkspace: (id: string) => Promise<boolean>;
  trashWorkspace: (id: string) => Promise<boolean>;
  trashWorkspacesBatch: (ids: string[]) => Promise<boolean>;
  restoreWorkspace: (id: string) => Promise<boolean>;
  deleteWorkspacePermanently: (id: string) => Promise<boolean>;
  emptyTrash: () => Promise<boolean>;
  bindDesignSystem: (
    workspaceId: string,
    designSystemId: string,
    version?: string,
  ) => Promise<boolean>;
  unbindDesignSystem: (designSystemId: string) => Promise<boolean>;
  rebindDesignSystem: (oldDsId: string, newDsId: string, version?: string) => Promise<boolean>;
  previewWorkspaceDsUpgrade: (
    workspaceId: string,
    designSystemId: string,
    targetVersion: string,
  ) => Promise<WorkspaceUpgradePreview>;
  upgradeWorkspaceDesignSystem: (
    workspaceId: string,
    designSystemId: string,
    targetVersion: string,
  ) => Promise<WorkspaceUpgradeResult | null>;
  createWorkspaceApp: (workspaceId: string, input: CreateAppInput) => Promise<boolean>;
  updateWorkspaceApp: (
    workspaceId: string,
    appId: string,
    patch: UpdateAppInput,
  ) => Promise<boolean>;
  deleteWorkspaceApp: (workspaceId: string, appId: string) => Promise<boolean>;
  exportWorkspaceTokens: (
    format: TokenExportFormat,
    options?: WorkspaceTokensExportOptions,
  ) => Promise<string>;
  publishLocalDesignSystem: (
    workspaceId: string,
    dsId: string,
    input: { bump: ReleaseBumpKind; title?: string; notes?: string },
  ) => Promise<boolean>;
  refreshTimeline: () => Promise<void>;
  commitTimelineMilestone: (input: Omit<CommitMilestoneInput, "workspaceId">) => Promise<boolean>;
  restoreTimelineSnapshot: (ref: string) => Promise<boolean>;
  forkTimelineSnapshot: (ref: string, name?: string) => Promise<boolean>;
  handleTimelineChangedEvent: (event: TimelineChangedEvent) => Promise<void>;
  runPageCheck: (options?: { route?: string; frameId?: string }) => Promise<void>;

  ensureServerRunning: (options?: { silent?: boolean }) => Promise<void>;
  captureCurrentRoute: () => Promise<void>;

  resolveSelectedElement: (payload: {
    frameId?: string;
    append?: boolean;
    selector: string;
    tagName?: string;
    componentName?: string;
    componentBreadcrumb?: string[];
    productComponentId?: string;
    textSnippet?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    clientBounds?: { x: number; y: number; width: number; height: number };
    isDesignSystem?: boolean;
    sizingMode?: SelectedElementAnchor["sizingMode"];
    boxModel?: SelectedElementAnchor["boxModel"];
    ancestors?: SelectedElementAnchor["ancestors"];
    dataSource?: string;
    debugStack?: string;
    computedStyles?: Record<string, string>;
    domSnippet?: string;
  }) => Promise<SelectedCanvasElement>;

  refreshComments: (workspaceId?: string) => Promise<void>;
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
  refreshAcpThreads: (workspaceId?: string) => Promise<void>;
  createAcpThread: (title?: string) => Promise<void>;
  switchAcpThread: (threadId: string) => Promise<void>;
  deleteAcpThread: (threadId: string) => Promise<void>;
  addReferenceDir: (dir: string) => void;
  removeReferenceDir: (dir: string) => void;
  addChatAttachments: (items: ChatAttachmentDraft[]) => void;
  removeChatAttachment: (id: string) => void;
  clearChatAttachments: () => void;
  setAcpConfigOption: (configId: string, value: string | boolean) => Promise<void>;
  sendAcpPrompt: (userText: string, options?: { intent?: UserTurnIntent }) => Promise<void>;
  dispatchAgentAction: (intent: AgentActionIntent, options?: { text?: string }) => Promise<void>;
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

export function resolveActiveWorkspaceId(
  state: Pick<WorkbenchState, "activeWorkspaceId">,
): string | null {
  return state.activeWorkspaceId;
}

export function toErrMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^[A-Z][A-Za-z0-9]*Error:\s*/, "");
}

export type WorkbenchSliceSet = Parameters<StateCreator<WorkbenchState>>[0];
export type WorkbenchSliceGet = Parameters<StateCreator<WorkbenchState>>[1];
