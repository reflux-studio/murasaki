import type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentPermissionMode,
  AgentProtocol,
  AgentProviderOverride,
  AuditReport,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
  CaptureRouteResult,
  CommentAnchor,
  CommentMessage,
  CompleteReviewAndMergeInput,
  CompleteReviewAndMergeResult,
  ComponentDemo,
  CreateCommentInput,
  CreateDraftInput,
  CreateVariationSetInput,
  Ddr,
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
  DomDiffResult,
  DomNodeSnapshot,
  DraftAssetKind,
  DraftRecord,
  ExceptionRecord,
  ExportProjectResult,
  FinalizeDraftInput,
  FinalizeDraftResult,
  Foundation,
  GovernanceProposal,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  LoadedCanvasResult,
  ManagedServerRecord,
  OpenDraftInput,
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
  PromoteGovernanceInput,
  PromoteGovernanceResult,
  ProposeGovernanceInput,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RecordExceptionInput,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedExemplarItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  ReviewRefOption,
  ReviewSessionInfo,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
  SelectedElementAnchor,
  StartReviewSessionInput,
  TokenExportFormat,
  TrashFilter,
  UpdateCommentInput,
  UpstreamDesignSystemStatus,
  ValidationResult,
  VariationSetRecord,
} from "@murasaki/core";
import type { McpDraftLifecycleEvent } from "@murasaki/mcp";
import type { MurasakiSkillEntry, MurasakiSkillId } from "@murasaki/skills";

export type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpMarkerKind,
  AcpMarkerMeta,
  AcpMessagePart,
  AcpPermissionRequestView,
  AcpPromptAttachment,
  AcpQuestionAnswerItem,
  AcpQuestionItem,
  AcpQuestionOption,
  AcpQuestionRequestView,
  AcpQueuedPromptView,
  AcpSessionEvent,
  AcpThreadSummary,
  AcpToolCallRecord,
  AgentAdapterSpec,
  AgentPermissionMode,
  AgentProtocol,
  AgentProviderOverride,
  AuditReport,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
  CaptureRouteResult,
  CommentAnchor,
  CommentMessage,
  CompleteReviewAndMergeInput,
  CompleteReviewAndMergeResult,
  ComponentDemo,
  CreateCommentInput,
  CreateDraftInput,
  CreateVariationSetInput,
  Ddr,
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
  DomDiffResult,
  DomNodeSnapshot,
  DraftAssetKind,
  DraftRecord,
  ExceptionRecord,
  ExportProjectResult,
  FinalizeDraftInput,
  FinalizeDraftResult,
  Foundation,
  GovernanceProposal,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  LoadedCanvasResult,
  ManagedServerRecord,
  MurasakiSkillEntry,
  MurasakiSkillId,
  OpenDraftInput,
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
  PromoteGovernanceInput,
  PromoteGovernanceResult,
  ProposeGovernanceInput,
  ProviderEffortChoice,
  ProviderModelChoice,
  ProviderProbeSnapshot,
  RecordExceptionInput,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  RenderMode,
  RenderTarget,
  ReplyCommentInput,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedExemplarItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  ResolvedWorkspaceDesignSystem,
  ReviewRefOption,
  ReviewSessionInfo,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
  SelectedElementAnchor,
  StartReviewSessionInput,
  TokenExportFormat,
  TrashFilter,
  UpdateCommentInput,
  UpstreamDesignSystemStatus,
  ValidationResult,
  VariationSetRecord,
};

export type DraftLifecycleEvent = McpDraftLifecycleEvent;

export interface UtilityDeriveMetaResult {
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

export interface MurasakiDesktopApi {
  ds: {
    list: () => Promise<DesignSystemSummary[]>;
    listTrashed: () => Promise<DesignSystemSummary[]>;
    init: (input: InitDesignSystemInput) => Promise<DesignSystemSummary>;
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
  };
  project: {
    list: () => Promise<ProjectSummary[]>;
    listTrashed: () => Promise<ProjectSummary[]>;
    init: (input: InitProjectInput) => Promise<ProjectSummary>;
    duplicate: (id: string, name?: string) => Promise<ProjectSummary>;
    trash: (id: string) => Promise<ProjectSummary>;
    restore: (id: string) => Promise<ProjectSummary>;
    deletePermanently: (id: string) => Promise<{ id: string; deleted: boolean }>;
    inspect: (id: string, targetDirOverride?: string) => Promise<ProjectInspection>;
    inspectResolvedDs: (
      id: string,
      draftOrChangeId?: string,
    ) => Promise<ResolvedWorkspaceDesignSystem>;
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
  draft: {
    list: (
      projectId: string,
      options?: { includeClosed?: boolean },
    ) => Promise<{ projectId: string; activeDraftId: string | null; drafts: DraftRecord[] }>;
    create: (projectId: string, input: CreateDraftInput) => Promise<DraftRecord>;
    switchDraft: (projectId: string, draftId: string) => Promise<DraftRecord>;
    discard: (projectId: string, draftId: string) => Promise<DraftRecord>;
    open: (input: OpenDraftInput) => Promise<DraftRecord>;
    listAsset: (
      kind: DraftAssetKind,
      assetId: string,
      options?: { includeClosed?: boolean },
    ) => Promise<{
      kind: DraftAssetKind;
      assetId: string;
      activeDraftId: string | null;
      drafts: DraftRecord[];
    }>;
    switchAsset: (
      kind: DraftAssetKind,
      assetId: string,
      draftId: string | null,
    ) => Promise<DraftRecord | null>;
    finalize: (input: FinalizeDraftInput) => Promise<FinalizeDraftResult>;
    discardAsset: (kind: DraftAssetKind, assetId: string, draftId: string) => Promise<DraftRecord>;
    listVersions: (kind: DraftAssetKind, assetId: string) => Promise<ReleaseRecord[]>;
    onChanged: (listener: (event: DraftLifecycleEvent) => void) => () => void;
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
  variations: {
    list: (projectId: string, draftId: string) => Promise<VariationSetRecord[]>;
    createSet: (
      projectId: string,
      draftId: string,
      input: CreateVariationSetInput,
    ) => Promise<VariationSetRecord>;
    activate: (
      projectId: string,
      draftId: string,
      setId: string,
      variantId: string,
    ) => Promise<VariationSetRecord>;
    keep: (
      projectId: string,
      draftId: string,
      setId: string,
      variantId?: string,
    ) => Promise<{ keptVariantId: string; targetFile: string }>;
    discard: (
      projectId: string,
      draftId: string,
      setId: string,
    ) => Promise<{ restoredTargetFile: string }>;
  };
  audit: {
    runAudit: (
      projectId: string,
      options?: { draftId?: string; runTypecheck?: boolean },
    ) => Promise<AuditReport>;
    recordException: (projectId: string, input: RecordExceptionInput) => Promise<ExceptionRecord>;
    listExceptions: (projectId: string, draftId?: string) => Promise<ListExceptionsResult>;
    propose: (projectId: string, input: ProposeGovernanceInput) => Promise<GovernanceProposal>;
    promote: (projectId: string, input: PromoteGovernanceInput) => Promise<PromoteGovernanceResult>;
  };
  review: {
    listRefs: (projectId: string) => Promise<ReviewRefOption[]>;
    startSession: (input: StartReviewSessionInput) => Promise<ReviewSessionInfo>;
    stopSession: (input: {
      projectId: string;
      draftId?: string | null;
      stopDraftServer?: boolean;
    }) => Promise<{ stoppedV1: boolean; stoppedV2: boolean; cleanedWorktree: boolean }>;
    computeDomDiff: (
      v1Nodes: DomNodeSnapshot[],
      v2Nodes: DomNodeSnapshot[],
    ) => Promise<DomDiffResult>;
    completeAndMerge: (input: CompleteReviewAndMergeInput) => Promise<CompleteReviewAndMergeResult>;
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
    switchThreadDraft: (input: {
      projectId: string;
      threadId?: string;
      draftId: string | null;
      reason?: "user" | "opened" | "finalized" | "discarded";
      title?: string;
      versionTag?: string;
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
    setPermissionMode: (
      projectId: string,
      draftId: string | null | undefined,
      mode: AgentPermissionMode,
    ) => Promise<AcpDraftSessionSnapshot | null>;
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
      kind: "project" | "design-system" | "draft";
      assetId?: string;
      prompt: string;
    }) => Promise<UtilityDeriveMetaResult>;
  };
  system: {
    getInfo: () => Promise<WorkbenchSystemInfo>;
    getSettings: () => Promise<WorkbenchSettings>;
    saveSettings: (patch: Partial<WorkbenchSettings>) => Promise<WorkbenchSettings>;
    cleanupOrphans: () => Promise<{ cleanedPids: number[] }>;
    openPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
  };
}

declare global {
  interface Window {
    murasaki: MurasakiDesktopApi;
  }
}
