import type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpElementContextOptions,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessageElementEcho,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPlanStep,
  AcpPlanStepStatus,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpSessionPlan,
  AcpSessionSnapshot,
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentProtocol,
  AgentProviderOverride,
  AppConfig,
  AppMutationResult,
  AssetProp,
  AssetUsage,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPageKind,
  CaptureRouteResult,
  CheckPageInput,
  CommentAnchor,
  CommentMessage,
  CommitMilestoneInput,
  CommitMilestoneResult,
  CanvasDocument as CoreCanvasDocument,
  CanvasPage as CoreCanvasPage,
  CreateAppInput,
  CreateCommentInput,
  Ddr,
  DeleteAppResult,
  DesignAsset,
  DesignCollection,
  DesignComment,
  DesignCommentStatus,
  DesignSystemDiff,
  DesignSystemManifest,
  DesignSystemSnapshot,
  DesignSystemSourceMeta,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DomNodeSnapshot,
  DsUpdateStatus,
  ExportWorkspaceResult,
  ForkSnapshotResult,
  Foundation,
  FrameShell,
  GeneratedMilestoneSummary,
  InitWorkspaceInput,
  LoadedCanvasResult,
  LocalDesignSystemMeta,
  LocalDesignSystemReleasePreview,
  ManagedServerRecord,
  MilestoneType,
  PageCheckReport,
  PerceptualPatterns,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  PreviewServerStatusItem,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RegistryDesignSystemSummary,
  RegistryReleaseRecord,
  ReleaseBumpKind,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedDdrItem,
  ResolvedDesignAssetItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  RestoreSnapshotResult,
  SelectedElementAnchor,
  TargetPlatform,
  TimelineEntry,
  TimelineSnapshot,
  TokenExportFormat,
  TrashFilter,
  UpdateAppInput,
  UpdateCommentInput,
  UpstreamDesignSystemStatus,
  UserTurnIntent,
  ValidationResult,
  WorkspaceInspection,
  WorkspaceManifest,
  WorkspaceSummary,
  WorkspaceUpgradePreview,
  WorkspaceUpgradeResult,
} from "@murasaki/core";
import type { MurasakiSkillEntry, MurasakiSkillId } from "@murasaki/skills";

export type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpElementContextOptions,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessageElementEcho,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPlanStep,
  AcpPlanStepStatus,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpSessionPlan,
  AcpSessionSnapshot,
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentProtocol,
  AgentProviderOverride,
  AppConfig,
  AppMutationResult,
  AssetProp,
  AssetUsage,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPageKind,
  CaptureRouteResult,
  CheckPageInput,
  CommentAnchor,
  CommentMessage,
  CommitMilestoneInput,
  CommitMilestoneResult,
  CreateAppInput,
  CreateCommentInput,
  Ddr,
  DeleteAppResult,
  DesignAsset,
  DesignCollection,
  DesignComment,
  DesignCommentStatus,
  DesignSystemDiff,
  DesignSystemManifest,
  DesignSystemSnapshot,
  DesignSystemSourceMeta,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DomNodeSnapshot,
  DsUpdateStatus,
  ExportWorkspaceResult,
  ForkSnapshotResult,
  Foundation,
  FrameShell,
  GeneratedMilestoneSummary,
  InitWorkspaceInput,
  LoadedCanvasResult,
  LocalDesignSystemMeta,
  ManagedServerRecord,
  MilestoneType,
  MurasakiSkillEntry,
  MurasakiSkillId,
  PageCheckReport,
  PerceptualPatterns,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  PreviewServerStatusItem,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RegistryDesignSystemSummary,
  RegistryReleaseRecord,
  ReleaseBumpKind,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedDdrItem,
  ResolvedDesignAssetItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  RestoreSnapshotResult,
  SelectedElementAnchor,
  TargetPlatform,
  TimelineEntry,
  TimelineSnapshot,
  TokenExportFormat,
  TrashFilter,
  UpdateAppInput,
  UpdateCommentInput,
  UpstreamDesignSystemStatus,
  UserTurnIntent,
  ValidationResult,
  WorkspaceInspection,
  WorkspaceManifest,
  WorkspaceSummary,
  WorkspaceUpgradePreview,
  WorkspaceUpgradeResult,
};

/**
 * Workbench-side CanvasPage adds optional JSON-driven page grouping.
 * `@murasaki/core`'s strict schema strips unknown keys, so workbench preserves
 * `group` at the IPC boundary.
 */
export type CanvasPage = CoreCanvasPage & {
  group?: string;
};

export type CanvasDocument = Omit<CoreCanvasDocument, "pages"> & {
  pages: CanvasPage[];
};

export interface TimelineChangedEvent {
  action: "committed" | "restored";
  workspaceId: string;
  sha?: string;
  title?: string;
}

export type ThemePreference = "system" | "light" | "dark";
export type LocalePreference = "zh-CN" | "en";
export type CanvasViewportPreference = "desktop" | "narrow" | "fit";

export interface ChatAttachmentDraft extends AcpPromptAttachment {
  previewDataUrl?: string;
}

export interface WorkbenchSettings {
  locale: LocalePreference;
  theme: ThemePreference;
  defaultViewport: CanvasViewportPreference;
  defaultExpandWorkSteps: boolean;
  sendShortcut: "enter" | "cmd-enter";
  defaultAdapterId: string;
  defaultSkillIds: MurasakiSkillId[];
  customAdapters: AgentAdapterSpec[];
  providerOverrides: Record<string, AgentProviderOverride>;
}

export interface WorkbenchSystemInfo {
  homeDir: string;
  mcpBinPath: string | null;
  loopbackMcpUrl?: string;
  chromiumPath: string | null;
  nodeVersion: string;
  electronVersion: string;
  platform: string;
}

export interface CommentsChangedEvent {
  workspaceId: string;
  commentId?: string;
}

export type WorkspaceDeltaBucket = "meta" | "css" | "code";

export interface WorkspaceDeltaEvent {
  workspaceId: string;
  bucket: WorkspaceDeltaBucket;
  paths: string[];
  timestamp: number;
}

export interface WorkspaceTokensExportOptions {
  dsId?: string;
  version?: string;
  appId?: string;
}

export interface MurasakiDesktopApi {
  workspace: {
    list: () => Promise<WorkspaceSummary[]>;
    listTrashed: () => Promise<WorkspaceSummary[]>;
    init: (input: InitWorkspaceInput) => Promise<WorkspaceSummary>;
    rename: (id: string, name: string) => Promise<WorkspaceSummary>;
    duplicate: (id: string, name?: string) => Promise<WorkspaceSummary>;
    trash: (id: string) => Promise<WorkspaceSummary>;
    restore: (id: string) => Promise<WorkspaceSummary>;
    deletePermanently: (id: string) => Promise<{ id: string; deleted: boolean }>;
    inspect: (id: string, targetDirOverride?: string) => Promise<WorkspaceInspection>;
    inspectResolvedDs: (id: string, appId?: string) => Promise<ResolvedWorkspaceDesignSystem>;
    readResolvedDsSourceFile: (id: string, sourceId: string, relPath: string) => Promise<string>;
    bindDesignSystem: (
      id: string,
      designSystemId: string,
      version?: string,
    ) => Promise<{
      workspaceId: string;
      designSystems: WorkspaceManifest["designSystems"];
      commitSha: string;
    }>;
    unbindDesignSystem: (
      id: string,
      designSystemId: string,
    ) => Promise<{
      workspaceId: string;
      designSystems: WorkspaceManifest["designSystems"];
      commitSha: string;
    }>;
    previewUpgrade: (
      id: string,
      designSystemId: string,
      targetVersion: string,
    ) => Promise<WorkspaceUpgradePreview>;
    upgradeDesignSystem: (
      id: string,
      designSystemId: string,
      targetVersion: string,
    ) => Promise<WorkspaceUpgradeResult>;
    createApp: (workspaceId: string, input: CreateAppInput) => Promise<AppMutationResult>;
    updateApp: (
      workspaceId: string,
      appId: string,
      patch: UpdateAppInput,
    ) => Promise<AppMutationResult>;
    deleteApp: (workspaceId: string, appId: string) => Promise<DeleteAppResult>;
    capturePreview: (
      workspaceId: string,
      options?: { force?: boolean },
    ) => Promise<{ saved: boolean; previewDataUrl?: string }>;
    exportWorkspace: (id: string, outputDir: string) => Promise<ExportWorkspaceResult>;
    exportTokens: (
      id: string,
      format: TokenExportFormat,
      options?: WorkspaceTokensExportOptions,
    ) => Promise<{ format: TokenExportFormat; output: string }>;
    validateLocalDs: (id: string, dsId?: string) => Promise<ValidationResult>;
    previewLocalDsRelease: (
      workspaceId: string,
      dsId?: string,
      bump?: ReleaseBumpKind,
    ) => Promise<LocalDesignSystemReleasePreview>;
    publishLocalDs: (
      workspaceId: string,
      dsId: string,
      input: { bump: ReleaseBumpKind; title?: string; notes?: string },
    ) => Promise<RegistryReleaseRecord>;
    watchStart: (workspaceId: string) => Promise<{ watching: boolean }>;
    watchStop: (workspaceId: string) => Promise<{ stopped: boolean }>;
    onDelta: (listener: (event: WorkspaceDeltaEvent) => void) => () => void;
  };
  registry: {
    list: () => Promise<RegistryDesignSystemSummary[]>;
    listVersions: (dsId: string) => Promise<RegistryReleaseRecord[]>;
    checkUpdateStatus: (dsId: string, pinnedVersion: string) => Promise<DsUpdateStatus>;
  };
  dialog: {
    pickFiles: (workspaceId: string) => Promise<ChatAttachmentDraft[]>;
    pickDirectory: () => Promise<string | null>;
    savePastedAttachment: (input: {
      workspaceId: string;
      name: string;
      mimeType: string;
      dataUrl: string;
    }) => Promise<ChatAttachmentDraft>;
  };
  timeline: {
    list: (workspaceId: string, limit?: number) => Promise<TimelineSnapshot>;
    commit: (input: CommitMilestoneInput) => Promise<CommitMilestoneResult>;
    captureCheckpoint: (workspaceId: string, label: string) => Promise<TimelineEntry>;
    restore: (workspaceId: string, ref: string) => Promise<RestoreSnapshotResult>;
    fork: (workspaceId: string, ref: string, name?: string) => Promise<ForkSnapshotResult>;
    generateSummary: (workspaceId: string) => Promise<GeneratedMilestoneSummary>;
    onChanged: (listener: (event: TimelineChangedEvent) => void) => () => void;
  };
  runtime: {
    start: (workspaceId: string) => Promise<ManagedServerRecord>;
    stop: (workspaceId: string) => Promise<{ stopped: boolean }>;
    status: () => Promise<PreviewServerStatusItem[]>;
    captureRoute: (input: { workspaceId: string; route?: string }) => Promise<CaptureRouteResult>;
  };
  canvas: {
    load: (workspaceId: string) => Promise<LoadedCanvasResult>;
    save: (input: { workspaceId: string; canvas: CanvasDocument }) => Promise<LoadedCanvasResult>;
    listModules: (workspaceId: string) => Promise<DiscoveredModule[]>;
    loadFlows: (workspaceId: string) => Promise<PresentationFlowsDocument>;
    saveFlows: (input: {
      workspaceId: string;
      document: PresentationFlowsDocument;
    }) => Promise<PresentationFlowsDocument>;
    resolveElement: (input: {
      workspaceId: string;
      selector: string;
      tagName?: string;
      componentName?: string;
      componentBreadcrumb?: string[];
      productComponentId?: string;
      textSnippet?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      isDesignSystem?: boolean;
      sizingMode?: SelectedElementAnchor["sizingMode"];
      boxModel?: SelectedElementAnchor["boxModel"];
      ancestors?: SelectedElementAnchor["ancestors"];
      dataSource?: string;
      debugStack?: string;
      computedStyles?: Record<string, string>;
      domSnippet?: string;
      cropImagePath?: string;
    }) => Promise<SelectedElementAnchor>;
    captureCrop: (input: {
      workspaceId: string;
      label?: string;
      rect: { x: number; y: number; width: number; height: number };
    }) => Promise<{ path: string; mimeType: string; bytes: number }>;
  };
  comments: {
    list: (workspaceId: string) => Promise<DesignComment[]>;
    create: (workspaceId: string, input: CreateCommentInput) => Promise<DesignComment>;
    reply: (
      workspaceId: string,
      commentId: string,
      input: ReplyCommentInput,
    ) => Promise<DesignComment>;
    update: (
      workspaceId: string,
      commentId: string,
      input: UpdateCommentInput,
    ) => Promise<DesignComment>;
    updateStatus: (
      workspaceId: string,
      commentId: string,
      status: DesignCommentStatus,
    ) => Promise<DesignComment>;
    resolve: (workspaceId: string, commentId: string) => Promise<DesignComment>;
    reopen: (workspaceId: string, commentId: string) => Promise<DesignComment>;
    remove: (workspaceId: string, commentId: string) => Promise<{ removed: boolean }>;
    onChanged: (listener: (event: CommentsChangedEvent) => void) => () => void;
  };
  pageCheck: {
    run: (input: CheckPageInput) => Promise<PageCheckReport>;
  };
  acp: {
    discoverAdapters: () => Promise<DiscoveredAgentAdapter[]>;
    probeAdapters: (options?: {
      force?: boolean;
      adapterIds?: string[];
    }) => Promise<DiscoveredAgentAdapter[]>;
    updateProviderOverride: (
      adapterId: string,
      patch: Partial<AgentProviderOverride>,
    ) => Promise<DiscoveredAgentAdapter[]>;
    registerAdapter: (spec: AgentAdapterSpec) => Promise<DiscoveredAgentAdapter[]>;
    removeAdapter: (id: string) => Promise<DiscoveredAgentAdapter[]>;
    loadSession: (workspaceId: string) => Promise<AcpSessionSnapshot | null>;
    listThreads: (workspaceId: string) => Promise<AcpThreadSummary[]>;
    createThread: (input: {
      workspaceId: string;
      title?: string;
      adapterId?: string;
      model?: string;
      effort?: string;
    }) => Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    switchThread: (input: {
      workspaceId: string;
      threadId: string;
    }) => Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    deleteThread: (input: {
      workspaceId: string;
      threadId: string;
    }) => Promise<{ snapshot: AcpSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    selectPreference: (input: {
      workspaceId: string;
      adapterId: string;
      model?: string;
      effort?: string;
    }) => Promise<AcpSessionSnapshot | null>;
    ensureSession: (input: {
      workspaceId: string;
      adapterId: string;
      threadId?: string;
      model?: string;
      effort?: string;
      skillIds?: string[];
    }) => Promise<AcpSessionSnapshot>;
    syncSkills: (input: {
      workspaceId: string;
      adapterId: string;
      skillIds: string[];
    }) => Promise<{ skillsDir: string; count: number }>;
    getSession: (workspaceId: string) => Promise<AcpSessionSnapshot | null>;
    setConfigOption: (
      workspaceId: string,
      configId: string,
      value: string | boolean,
    ) => Promise<AcpSessionSnapshot>;
    sendPrompt: (
      userText: string,
      context: AcpContextPayload,
    ) => Promise<{
      queued: boolean;
      queueId?: string;
      stopReason?: string;
      message?: AcpChatMessage;
    }>;
    removeQueuedPrompt: (
      workspaceId: string,
      queueId: string,
    ) => Promise<AcpSessionSnapshot | null>;
    promoteQueuedPrompt: (
      workspaceId: string,
      queueId: string,
    ) => Promise<AcpSessionSnapshot | null>;
    resolvePermission: (
      workspaceId: string,
      requestId: string,
      decision: { optionId?: string; cancelled?: boolean },
    ) => Promise<void>;
    resolveQuestion: (
      workspaceId: string,
      requestId: string,
      decision: { answers?: AcpQuestionAnswerItem[]; cancelled?: boolean },
    ) => Promise<void>;
    cancelTurn: (workspaceId: string, threadId?: string) => Promise<{ cancelled: boolean }>;
    rollbackToMessage: (
      workspaceId: string,
      messageId: string,
    ) => Promise<{ snapshot: AcpSessionSnapshot | null; restoredText: string }>;
    disposeSession: (workspaceId: string, threadId?: string) => Promise<void>;
    onEvent: (listener: (event: AcpSessionEvent) => void) => () => void;
  };
  skills: {
    list: () => Promise<MurasakiSkillEntry[]>;
    read: (id: MurasakiSkillId) => Promise<string>;
  };
  trash: {
    empty: () => Promise<{ deletedWorkspaces: number }>;
  };
  system: {
    getInfo: () => Promise<WorkbenchSystemInfo>;
    getSettings: () => Promise<WorkbenchSettings>;
    saveSettings: (patch: Partial<WorkbenchSettings>) => Promise<WorkbenchSettings>;
    cleanupOrphans: () => Promise<{ cleanedPids: number[] }>;
    openPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
    readFileDataUrl: (targetPath: string) => Promise<{
      ok: boolean;
      dataUrl?: string;
      mimeType?: string;
      fileName?: string;
      sizeBytes?: number;
      error?: string;
    }>;
    saveFileAs: (input: {
      sourcePath?: string;
      dataUrl?: string;
      suggestedName?: string;
    }) => Promise<{ ok: boolean; savedPath?: string; canceled?: boolean; error?: string }>;
  };
}

declare global {
  interface Window {
    murasaki: MurasakiDesktopApi;
  }
}
