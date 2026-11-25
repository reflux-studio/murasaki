import type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AgentAdapterSpec,
  AuditReport,
  BuildRuntimeEvent,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasFrameTarget,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
  CaptureRouteResult,
  CompileDiagnostic,
  CompiledEntryRecord,
  CompleteReviewAndMergeInput,
  CompleteReviewAndMergeResult,
  CreateCommentInput,
  CreateDraftInput,
  CreateVariationSetInput,
  Ddr,
  DesignComment,
  DesignSystemDiff,
  DesignSystemManifest,
  DesignSystemSnapshot,
  DesignSystemSummary,
  DevServerStatusItem,
  DiscoveredAgentAdapter,
  DiscoveredScene,
  DomDiffResult,
  DomNodeSnapshot,
  DraftRecord,
  ExceptionRecord,
  ExportProjectResult,
  Foundation,
  GovernanceProposal,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  LoadedCanvasResult,
  ManagedServerRecord,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
  PromoteGovernanceInput,
  PromoteGovernanceResult,
  ProposeGovernanceInput,
  RecordExceptionInput,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  ReviewSessionInfo,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
  SelectedElementAnchor,
  StartReviewSessionInput,
  TokenExportFormat,
  UpdateCommentInput,
  ValidationResult,
  VariationSetRecord,
  WorkspaceBuildManifest,
} from "@palladio/core";
import type { PalladioSkillEntry, PalladioSkillId } from "@palladio/skills";

export type {
  AcpChatMessage,
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AgentAdapterSpec,
  AuditReport,
  BuildRuntimeEvent,
  CanvasDocument,
  CanvasEdge,
  CanvasFrame,
  CanvasFrameTarget,
  CanvasGroup,
  CanvasGroupKind,
  CanvasNote,
  CanvasPage,
  CaptureRouteResult,
  CompileDiagnostic,
  CompiledEntryRecord,
  CompleteReviewAndMergeInput,
  CompleteReviewAndMergeResult,
  CreateCommentInput,
  CreateDraftInput,
  CreateVariationSetInput,
  Ddr,
  DesignComment,
  DesignSystemDiff,
  DesignSystemManifest,
  DesignSystemSnapshot,
  DesignSystemSummary,
  DevServerStatusItem,
  DiscoveredAgentAdapter,
  DiscoveredScene,
  DomDiffResult,
  DomNodeSnapshot,
  DraftRecord,
  ExceptionRecord,
  ExportProjectResult,
  Foundation,
  GovernanceProposal,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  LoadedCanvasResult,
  ManagedServerRecord,
  PalladioSkillEntry,
  PalladioSkillId,
  PresentationFlow,
  PresentationFlowStep,
  PresentationFlowsDocument,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  ProjectUpgradePreview,
  ProjectUpgradeResult,
  PromoteGovernanceInput,
  PromoteGovernanceResult,
  ProposeGovernanceInput,
  RecordExceptionInput,
  ReleaseDesignSystemInput,
  ReleaseDesignSystemResult,
  ReleaseRecord,
  ReviewSessionInfo,
  SaveComponentAndSyncInput,
  SaveComponentAndSyncResult,
  SelectedElementAnchor,
  StartReviewSessionInput,
  TokenExportFormat,
  UpdateCommentInput,
  ValidationResult,
  VariationSetRecord,
  WorkspaceBuildManifest,
};

export type ThemePreference = "system" | "light" | "dark";
export type LocalePreference = "zh-CN" | "en";
export type CanvasViewportPreference = "desktop" | "narrow" | "fit";

export interface WorkbenchSettings {
  locale: LocalePreference;
  theme: ThemePreference;
  defaultViewport: CanvasViewportPreference;
  autoReleaseInitialDs: boolean;
  defaultAdapterId: string;
  defaultSkillIds: PalladioSkillId[];
  customAdapters: AgentAdapterSpec[];
}

export interface WorkbenchSystemInfo {
  homeDir: string;
  mcpBinPath: string | null;
  chromiumPath: string | null;
  nodeVersion: string;
  electronVersion: string;
  platform: string;
}

export interface PalladioDesktopApi {
  ds: {
    list: () => Promise<DesignSystemSummary[]>;
    init: (input: InitDesignSystemInput) => Promise<DesignSystemSummary>;
    inspect: (id: string, options?: { version?: string }) => Promise<InspectDesignSystemResult>;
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
    init: (input: InitProjectInput) => Promise<ProjectSummary>;
    inspect: (id: string, targetDirOverride?: string) => Promise<ProjectInspection>;
    previewUpgrade: (id: string, targetVersion: string) => Promise<ProjectUpgradePreview>;
    upgradeDesignSystem: (id: string, targetVersion: string) => Promise<ProjectUpgradeResult>;
    exportProject: (id: string, outputDir: string) => Promise<ExportProjectResult>;
  };
  draft: {
    list: (
      projectId: string,
      options?: { includeClosed?: boolean },
    ) => Promise<{ projectId: string; activeDraftId: string | null; drafts: DraftRecord[] }>;
    create: (projectId: string, input: CreateDraftInput) => Promise<DraftRecord>;
    switchDraft: (projectId: string, draftId: string) => Promise<DraftRecord>;
    discard: (projectId: string, draftId: string) => Promise<DraftRecord>;
  };
  runtime: {
    start: (projectId: string, draftId?: string) => Promise<ManagedServerRecord>;
    stop: (projectId: string, draftId?: string) => Promise<{ stopped: boolean }>;
    rebuild: (projectId: string, draftId?: string) => Promise<WorkspaceBuildManifest>;
    status: () => Promise<DevServerStatusItem[]>;
    readLogs: (keyOrProject: {
      key?: string;
      projectId?: string;
      draftId?: string;
      tailLines?: number;
    }) => Promise<string>;
    captureRoute: (input: {
      projectId: string;
      draftId?: string;
      route?: string;
    }) => Promise<CaptureRouteResult>;
    onBuildEvent: (listener: (event: BuildRuntimeEvent) => void) => () => void;
  };
  canvas: {
    load: (projectId: string, draftId?: string) => Promise<LoadedCanvasResult>;
    save: (input: {
      projectId: string;
      draftId?: string;
      canvas: CanvasDocument;
    }) => Promise<LoadedCanvasResult>;
    listScenes: (projectId: string, draftId?: string) => Promise<DiscoveredScene[]>;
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
    }) => Promise<SelectedElementAnchor>;
  };
  comments: {
    list: (projectId: string, draftId: string) => Promise<DesignComment[]>;
    create: (
      projectId: string,
      draftId: string,
      input: CreateCommentInput,
    ) => Promise<DesignComment>;
    update: (
      projectId: string,
      draftId: string,
      commentId: string,
      input: UpdateCommentInput,
    ) => Promise<DesignComment>;
    resolve: (projectId: string, draftId: string, commentId: string) => Promise<DesignComment>;
    reopen: (projectId: string, draftId: string, commentId: string) => Promise<DesignComment>;
    remove: (
      projectId: string,
      draftId: string,
      commentId: string,
    ) => Promise<{ removed: boolean }>;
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
    startSession: (input: StartReviewSessionInput) => Promise<ReviewSessionInfo>;
    stopSession: (input: {
      projectId: string;
      draftId: string;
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
    registerAdapter: (spec: AgentAdapterSpec) => Promise<DiscoveredAgentAdapter[]>;
    removeAdapter: (id: string) => Promise<DiscoveredAgentAdapter[]>;
    ensureSession: (input: {
      projectId: string;
      draftId: string;
      adapterId: string;
    }) => Promise<AcpDraftSessionSnapshot>;
    getSession: (projectId: string, draftId: string) => Promise<AcpDraftSessionSnapshot | null>;
    setConfigOption: (
      projectId: string,
      draftId: string,
      configId: string,
      value: string | boolean,
    ) => Promise<AcpDraftSessionSnapshot>;
    sendPrompt: (
      userText: string,
      context: AcpContextPayload,
    ) => Promise<{ queued: boolean; stopReason?: string; message?: AcpChatMessage }>;
    resolvePermission: (
      projectId: string,
      draftId: string,
      requestId: string,
      decision: { optionId?: string; cancelled?: boolean },
    ) => Promise<void>;
    cancelTurn: (projectId: string, draftId: string) => Promise<{ cancelled: boolean }>;
    disposeSession: (projectId: string, draftId: string) => Promise<void>;
    onEvent: (listener: (event: AcpSessionEvent) => void) => () => void;
  };
  skills: {
    list: () => Promise<PalladioSkillEntry[]>;
    read: (id: PalladioSkillId) => Promise<string>;
  };
  system: {
    getInfo: () => Promise<WorkbenchSystemInfo>;
    getSettings: () => Promise<WorkbenchSettings>;
    saveSettings: (patch: Partial<WorkbenchSettings>) => Promise<WorkbenchSettings>;
    cleanupOrphans: () => Promise<{ cleanedPids: number[] }>;
  };
}
