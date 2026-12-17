import type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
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
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentPermissionMode,
  AgentProtocol,
  AgentProviderOverride,
  AppConfig,
  AppMutationResult,
  AssetKind,
  AssetProp,
  AssetUsage,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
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
  DesignSystemRef,
  DesignSystemSnapshot,
  DesignSystemSourceMeta,
  DesignSystemSummary,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DomNodeSnapshot,
  DsUpdateStatus,
  ExportProjectResult,
  ForkSnapshotResult,
  Foundation,
  FrameShell,
  GeneratedMilestoneSummary,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  LoadedCanvasResult,
  LocalDesignSystemMeta,
  ManagedServerRecord,
  MilestoneType,
  MotionAsset,
  PageCheckReport,
  PerceptualPatterns,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  PreviewServerStatusItem,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectTemplateId,
  ProjectTemplateMeta,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RegistryReleaseRecord,
  ReleaseBumpKind,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedDesignAssetItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  RestoreSnapshotResult,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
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
} from "@murasaki/core";
import type { McpTimelineChangedEvent } from "@murasaki/mcp";
import type { MurasakiSkillEntry, MurasakiSkillId } from "@murasaki/skills";

export type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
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
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentPermissionMode,
  AgentProtocol,
  AgentProviderOverride,
  AppConfig,
  AppMutationResult,
  AssetKind,
  AssetProp,
  AssetUsage,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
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
  DesignSystemRef,
  DesignSystemSnapshot,
  DesignSystemSourceMeta,
  DesignSystemSummary,
  DiscoveredAgentAdapter,
  DiscoveredModule,
  DomNodeSnapshot,
  DsUpdateStatus,
  ExportProjectResult,
  ForkSnapshotResult,
  Foundation,
  FrameShell,
  GeneratedMilestoneSummary,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  LoadedCanvasResult,
  LocalDesignSystemMeta,
  ManagedServerRecord,
  MilestoneType,
  MotionAsset,
  MurasakiSkillEntry,
  MurasakiSkillId,
  PageCheckReport,
  PerceptualPatterns,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  PreviewServerStatusItem,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectTemplateId,
  ProjectTemplateMeta,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RegistryReleaseRecord,
  ReleaseBumpKind,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedDesignAssetItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  RestoreSnapshotResult,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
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
};

export type TimelineChangedEvent = McpTimelineChangedEvent;

export interface UtilityDeriveMetaResult {
  kind?: "project" | "design-system";
  title: string;
  slug: string;
  usedUtilityModel: boolean;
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
  defaultPermissionMode: AgentPermissionMode;
  defaultAdapterId: string;
  defaultSkillIds: MurasakiSkillId[];
  utilityAdapterId?: string;
  utilityModel?: string;
  utilityEffort?: string;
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
  projectId: string;
  draftId: string;
  commentId?: string;
}

export type WorkspaceDeltaBucket = "meta" | "css" | "code";

export interface WorkspaceDeltaEvent {
  assetKind: AssetKind;
  assetId: string;
  bucket: WorkspaceDeltaBucket;
  paths: string[];
  timestamp: number;
}

export interface MurasakiDesktopApi {
  ds: {
    list: () => Promise<DesignSystemSummary[]>;
    listTrashed: () => Promise<DesignSystemSummary[]>;
    init: (input: InitDesignSystemInput) => Promise<DesignSystemSummary>;
    rename: (id: string, name: string) => Promise<DesignSystemSummary>;
    duplicate: (id: string, name?: string) => Promise<DesignSystemSummary>;
    trash: (id: string) => Promise<DesignSystemSummary>;
    restore: (id: string) => Promise<DesignSystemSummary>;
    deletePermanently: (
      id: string,
    ) => Promise<{ id: string; deleted: boolean; removedStoreDirs: string[] }>;
    inspect: (
      id: string,
      options?: { version?: string; draftId?: string },
    ) => Promise<InspectDesignSystemResult>;
    readSourceFile: (
      id: string,
      relPath: string,
      options?: { version?: string },
    ) => Promise<string>;
    deleteDdr: (id: string, ddrId: string) => Promise<void>;
    validate: (id: string) => Promise<ValidationResult>;
    listVersions: (id: string) => Promise<ReleaseRecord[]>;
    release: (id: string, input?: ReleaseDesignSystemInput) => Promise<ReleaseDesignSystemResult>;
    diffVersions: (id: string, fromVersion: string, toVersion: string) => Promise<DesignSystemDiff>;
    exportTokens: (
      id: string,
      format: TokenExportFormat,
      version?: string,
    ) => Promise<{ format: TokenExportFormat; output: string }>;
    saveFoundation: (input: {
      designSystemId: string;
      foundation: Foundation;
      principlesMarkdown?: string;
    }) => Promise<DesignSystemSnapshot>;
    saveComponentAndSync: (input: SaveComponentAndSyncInput) => Promise<SaveComponentAndSyncResult>;
    publishRegistry: (
      id: string,
      input?: { bump?: ReleaseBumpKind; summary?: string },
    ) => Promise<RegistryReleaseRecord>;
    checkUpdateStatus: (id: string, currentVersion: string) => Promise<DsUpdateStatus>;
  };
  project: {
    list: () => Promise<ProjectSummary[]>;
    listTrashed: () => Promise<ProjectSummary[]>;
    init: (input: InitProjectInput) => Promise<ProjectSummary>;
    rename: (id: string, name: string) => Promise<ProjectSummary>;
    duplicate: (id: string, name?: string) => Promise<ProjectSummary>;
    trash: (id: string) => Promise<ProjectSummary>;
    restore: (id: string) => Promise<ProjectSummary>;
    deletePermanently: (id: string) => Promise<{ id: string; deleted: boolean }>;
    inspect: (id: string, targetDirOverride?: string) => Promise<ProjectInspection>;
    inspectResolvedDs: (
      id: string,
      draftOrChangeId?: string,
    ) => Promise<ResolvedWorkspaceDesignSystem>;
    readResolvedDsSourceFile: (id: string, sourceId: string, relPath: string) => Promise<string>;
    exportResolvedTokens: (
      id: string,
      format: TokenExportFormat,
      draftOrChangeId?: string,
    ) => Promise<{ format: TokenExportFormat; output: string }>;
    bindDesignSystem: (
      id: string,
      designSystemId: string,
      version?: string,
    ) => Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }>;
    unbindDesignSystem: (
      id: string,
      designSystemId: string,
    ) => Promise<{ projectId: string; designSystems: DesignSystemRef[]; commitSha: string }>;
    previewUpgrade: (
      id: string,
      targetVersion: string,
      designSystemId?: string,
    ) => Promise<ProjectUpgradePreview>;
    upgradeDesignSystem: (
      id: string,
      targetVersion: string,
      designSystemId?: string,
    ) => Promise<ProjectUpgradeResult>;
    createApp: (projectId: string, input: CreateAppInput) => Promise<AppMutationResult>;
    updateApp: (
      projectId: string,
      appId: string,
      patch: UpdateAppInput,
    ) => Promise<AppMutationResult>;
    deleteApp: (projectId: string, appId: string) => Promise<DeleteAppResult>;
    capturePreview: (
      projectId: string,
      options?: { force?: boolean },
    ) => Promise<{ saved: boolean; previewDataUrl?: string }>;
    exportProject: (id: string, outputDir: string) => Promise<ExportProjectResult>;
  };
  dialog: {
    pickFiles: (assetId: string) => Promise<ChatAttachmentDraft[]>;
    pickDirectory: () => Promise<string | null>;
    savePastedAttachment: (input: {
      assetId: string;
      name: string;
      mimeType: string;
      dataUrl: string;
    }) => Promise<ChatAttachmentDraft>;
  };
  timeline: {
    list: (assetKind: AssetKind, assetId: string, limit?: number) => Promise<TimelineSnapshot>;
    commit: (input: CommitMilestoneInput) => Promise<CommitMilestoneResult>;
    captureCheckpoint: (
      assetKind: AssetKind,
      assetId: string,
      label: string,
    ) => Promise<TimelineEntry>;
    restore: (assetKind: AssetKind, assetId: string, ref: string) => Promise<RestoreSnapshotResult>;
    fork: (
      assetKind: AssetKind,
      assetId: string,
      ref: string,
      name?: string,
    ) => Promise<ForkSnapshotResult>;
    generateSummary: (
      assetKind: AssetKind,
      assetId: string,
      type?: MilestoneType,
    ) => Promise<GeneratedMilestoneSummary>;
    onChanged: (listener: (event: TimelineChangedEvent) => void) => () => void;
  };
  workspace: {
    watchStart: (assetKind: AssetKind, assetId: string) => Promise<{ watching: boolean }>;
    watchStop: (assetKind: AssetKind, assetId: string) => Promise<{ stopped: boolean }>;
    onDelta: (listener: (event: WorkspaceDeltaEvent) => void) => () => void;
  };
  runtime: {
    start: (projectId: string, draftId?: string) => Promise<ManagedServerRecord>;
    startDesignSystem: (designSystemId: string, draftId?: string) => Promise<ManagedServerRecord>;
    stop: (projectId: string, draftId?: string) => Promise<{ stopped: boolean }>;
    stopDesignSystem: (designSystemId: string, draftId?: string) => Promise<{ stopped: boolean }>;
    status: () => Promise<PreviewServerStatusItem[]>;
    captureRoute: (input: {
      projectId: string;
      draftId?: string;
      route?: string;
    }) => Promise<CaptureRouteResult>;
  };
  canvas: {
    load: (projectId: string, draftId?: string) => Promise<LoadedCanvasResult>;
    save: (input: {
      projectId: string;
      draftId?: string;
      canvas: CanvasDocument;
    }) => Promise<LoadedCanvasResult>;
    listModules: (projectId: string, draftId?: string) => Promise<DiscoveredModule[]>;
    loadFlows: (projectId: string, draftId?: string) => Promise<PresentationFlowsDocument>;
    getInspectorOverlayScript: (selectionEnabled?: boolean) => Promise<string>;
    resolveElement: (input: {
      projectId: string;
      draftId?: string;
      selector: string;
      tagName?: string;
      componentName?: string;
      productComponentId?: string;
      textSnippet?: string;
      bounds?: { x: number; y: number; width: number; height: number };
      dataSource?: string;
      debugStack?: string;
      computedStyles?: Record<string, string>;
      domSnippet?: string;
      cropImagePath?: string;
    }) => Promise<SelectedElementAnchor>;
    captureCrop: (input: {
      projectId: string;
      draftId: string;
      label?: string;
      rect: { x: number; y: number; width: number; height: number };
    }) => Promise<{ path: string; mimeType: string; bytes: number }>;
  };
  comments: {
    list: (projectId: string, draftId: string) => Promise<DesignComment[]>;
    create: (
      projectId: string,
      draftId: string,
      input: CreateCommentInput,
    ) => Promise<DesignComment>;
    reply: (
      projectId: string,
      draftId: string,
      commentId: string,
      input: ReplyCommentInput,
    ) => Promise<DesignComment>;
    update: (
      projectId: string,
      draftId: string,
      commentId: string,
      input: UpdateCommentInput,
    ) => Promise<DesignComment>;
    updateStatus: (
      projectId: string,
      draftId: string,
      commentId: string,
      status: DesignCommentStatus,
    ) => Promise<DesignComment>;
    resolve: (projectId: string, draftId: string, commentId: string) => Promise<DesignComment>;
    reopen: (projectId: string, draftId: string, commentId: string) => Promise<DesignComment>;
    remove: (
      projectId: string,
      draftId: string,
      commentId: string,
    ) => Promise<{ removed: boolean }>;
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
    loadSession: (
      projectId: string,
      draftId?: string | null,
    ) => Promise<AcpDraftSessionSnapshot | null>;
    listThreads: (projectId: string, draftId?: string | null) => Promise<AcpThreadSummary[]>;
    createThread: (input: {
      projectId: string;
      draftId?: string | null;
      title?: string;
      adapterId?: string;
      model?: string;
      effort?: string;
    }) => Promise<{ snapshot: AcpDraftSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    switchThread: (input: {
      projectId: string;
      draftId?: string | null;
      threadId: string;
    }) => Promise<{ snapshot: AcpDraftSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    deleteThread: (input: {
      projectId: string;
      draftId?: string | null;
      threadId: string;
    }) => Promise<{ snapshot: AcpDraftSessionSnapshot | null; threads: AcpThreadSummary[] }>;
    selectPreference: (input: {
      projectId: string;
      draftId?: string | null;
      adapterId: string;
      model?: string;
      effort?: string;
    }) => Promise<AcpDraftSessionSnapshot | null>;
    ensureSession: (input: {
      projectId: string;
      draftId?: string | null;
      adapterId: string;
      threadId?: string;
      model?: string;
      effort?: string;
      skillIds?: string[];
    }) => Promise<AcpDraftSessionSnapshot>;
    syncSkills: (input: {
      projectId: string;
      draftId?: string | null;
      adapterId: string;
      skillIds: string[];
    }) => Promise<{ skillsDir: string; count: number }>;
    getSession: (
      projectId: string,
      draftId?: string | null,
    ) => Promise<AcpDraftSessionSnapshot | null>;
    setConfigOption: (
      projectId: string,
      draftId: string | null | undefined,
      configId: string,
      value: string | boolean,
    ) => Promise<AcpDraftSessionSnapshot>;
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
      projectId: string,
      draftId: string | null | undefined,
      queueId: string,
    ) => Promise<AcpDraftSessionSnapshot | null>;
    promoteQueuedPrompt: (
      projectId: string,
      draftId: string | null | undefined,
      queueId: string,
    ) => Promise<AcpDraftSessionSnapshot | null>;
    resolvePermission: (
      projectId: string,
      draftId: string | null | undefined,
      requestId: string,
      decision: { optionId?: string; cancelled?: boolean },
    ) => Promise<AcpDraftSessionSnapshot>;
    resolveQuestion: (
      projectId: string,
      draftId: string | null | undefined,
      requestId: string,
      decision: { answers?: AcpQuestionAnswerItem[]; cancelled?: boolean },
    ) => Promise<void>;
    cancelTurn: (projectId: string, draftId?: string | null) => Promise<{ cancelled: boolean }>;
    rollbackToMessage: (
      projectId: string,
      draftId: string | null | undefined,
      messageId: string,
    ) => Promise<{ snapshot: AcpDraftSessionSnapshot | null; restoredText: string }>;
    disposeSession: (projectId: string, draftId?: string | null) => Promise<{ disposed: boolean }>;
    onEvent: (listener: (event: AcpSessionEvent) => void) => () => void;
  };
  skills: {
    list: () => Promise<MurasakiSkillEntry[]>;
    read: (id: MurasakiSkillId) => Promise<string>;
  };
  trash: {
    empty: () => Promise<{ deletedProjects: number; deletedDesignSystems: number }>;
  };
  utility: {
    deriveMeta: (input: {
      kind: "auto" | "project" | "design-system" | "draft";
      assetId?: string;
      prompt: string;
      hasSelectedDesignSystem?: boolean;
    }) => Promise<UtilityDeriveMetaResult>;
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
