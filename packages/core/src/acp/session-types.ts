import type * as acp from "@agentclientprotocol/sdk";
import type { DesignSystemService } from "../design-system/service.js";
import type { PersistedAgentThread } from "../infra/state-db.js";
import type { ProjectService } from "../project/service.js";
import type { CapturedScreenshot } from "../runtime/viewport-capture.js";
import type { TimelineService } from "../timeline/service.js";
import type { DesignComment } from "../workbench/comments-service.js";
import type { SelectedElementAnchor } from "../workbench/source-resolver.js";
import type { AgentAdapterRegistry } from "./adapters.js";
import type {
  AcpConfigOptionChoice,
  AcpConfigOptionView,
  AcpToolCallRecord,
  AgentDriverSession,
  McpLaunchSpec,
} from "./drivers/types.js";
import type { AgentPermissionMode, AgentSandboxPolicy } from "./sandbox-guard.js";
import type { SkillMaterializeItem } from "./skill-injector.js";

export type { AcpConfigOptionChoice, AcpConfigOptionView, AcpToolCallRecord, McpLaunchSpec };

export const BASELINE_DRAFT_ID = "__baseline__";

export function makeDesignSystemBaselineProjectId(designSystemId: string): string {
  return `ds:${designSystemId}`;
}

export interface AcpPromptAttachment {
  id: string;
  name: string;
  kind: "image" | "file";
  mimeType?: string;
  path: string;
  sizeBytes?: number;
}

export type UserTurnIntent =
  | { type: "chat" }
  | { type: "review-comments"; commentIds: string[] }
  | { type: "commit-milestone"; suggestedTitle?: string }
  | { type: "publish-ds"; dsId: string; bump?: "patch" | "minor" | "major" }
  | { type: "fix-issue"; frameId?: string; errorSummary?: string };

export interface AcpElementContextOptions {
  includeScreenshot?: boolean;
  includeStyles?: boolean;
  includeDom?: boolean;
}

export interface AcpMessageElementEcho {
  selector: string;
  tagName: string;
  componentName?: string;
  sourceFile?: string;
  sourceLine?: number;
  bounds?: { x: number; y: number; width: number; height: number };
  cropImagePath?: string;
}

export interface AcpContextPayload {
  projectId: string;
  draftId?: string | null;
  threadId?: string;
  assetKind?: "project" | "design-system";
  assetTitle?: string;
  readOnlyBaseline?: boolean;
  hasDesignSystem?: boolean;
  designSystemId?: string;
  permissionMode?: AgentPermissionMode;
  adapterId?: string;
  model?: string;
  effort?: string;
  skillIds?: string[];
  route?: string;
  activeAppId?: string;
  projectApps?: Array<{
    id: string;
    name: string;
    targets: string[];
    designSystems: string[];
  }>;
  intent?: UserTurnIntent;
  elementContextOptions?: AcpElementContextOptions;
  selectedElement?: SelectedElementAnchor | null;
  selectedElements?: SelectedElementAnchor[];
  comments?: DesignComment[];
  screenshots?: CapturedScreenshot[];
  attachments?: AcpPromptAttachment[];
  referenceDirs?: string[];
  skillHints?: Array<{ id: string; summary?: string }>;
}

export type AcpMarkerKind =
  | "draft_opened"
  | "draft_switched"
  | "draft_finalized"
  | "draft_discarded"
  | "harness_switched";

export interface AcpMarkerMeta {
  draftId?: string | null;
  title?: string;
  versionTag?: string;
  adapterName?: string;
}

export type AcpPlanStepStatus = "pending" | "in_progress" | "done" | "failed" | "skipped";

export interface AcpPlanStep {
  id: string;
  title: string;
  detail?: string;
  status: AcpPlanStepStatus;
  startedAt?: number;
  completedAt?: number;
  error?: string;
}

export interface AcpSessionPlan {
  title?: string;
  updatedAt: number;
  steps: AcpPlanStep[];
}

export interface AcpQuestionOption {
  label: string;
  description?: string;
  frameId?: string;
}

export interface AcpQuestionItem {
  id: string;
  question: string;
  multiSelect?: boolean;
  options: AcpQuestionOption[];
}

export interface AcpQuestionRequestView {
  requestId: string;
  sessionId: string;
  draftKey: string;
  title?: string;
  questions: AcpQuestionItem[];
  status: "pending" | "answered" | "cancelled";
}

export interface AcpQuestionAnswerItem {
  questionId: string;
  selectedLabels: string[];
  customText?: string;
}

export interface AcpPermissionRequestView {
  requestId: string;
  sessionId: string;
  draftKey: string;
  toolCallId: string;
  title: string;
  description?: string;
  highImpact?: boolean;
  kind?: string;
  rawInput?: unknown;
  options: Array<{
    optionId: string;
    name: string;
    kind: string;
  }>;
  status: "pending" | "resolved" | "cancelled";
  chosenOptionId?: string;
}

export type AcpMessagePart =
  | { type: "thinking"; id: string; text: string }
  | { type: "tool"; id: string; toolCall: AcpToolCallRecord }
  | { type: "text"; id: string; text: string };

export interface AcpChatMessage {
  id: string;
  seq?: number;
  role: "user" | "assistant" | "system";
  adapterId?: string;
  model?: string;
  text: string;
  thoughtText?: string;
  timestamp: string;
  stopReason?: string;
  toolCalls?: AcpToolCallRecord[];
  parts?: AcpMessagePart[];
  attachments?: AcpPromptAttachment[];
  elements?: AcpMessageElementEcho[];
  intent?: UserTurnIntent;
  markerKind?: AcpMarkerKind;
  markerMeta?: AcpMarkerMeta;
  handoffNotice?: string;
}

export interface AcpQueuedPromptView {
  id: string;
  text: string;
  createdAt: string;
}

export type AcpThreadSummary = PersistedAgentThread & {
  isRunning?: boolean;
  pendingPermissionCount?: number;
};

export interface AcpDraftSessionSnapshot {
  draftKey: string;
  threadId: string;
  projectId: string;
  draftId: string | null;
  boundDraftId: string | null;
  permissionMode: AgentPermissionMode;
  isBaseline: boolean;
  allowedWriteRoots?: string[];
  sessionId: string;
  adapterId: string;
  cwd: string;
  connected: boolean;
  isRunning: boolean;
  queueLength: number;
  queuedPrompts: AcpQueuedPromptView[];
  activeModel?: string;
  activeEffort?: string;
  configOptions: AcpConfigOptionView[];
  messages: AcpChatMessage[];
  pendingPermissions: AcpPermissionRequestView[];
  pendingQuestions: AcpQuestionRequestView[];
  plan?: AcpSessionPlan | null;
  /** Harness-native session id (e.g. Codex thread / ACP session) for debugging. */
  nativeThreadId?: string | null;
}

export type AcpSessionEvent =
  | {
      type: "session_state";
      snapshot: AcpDraftSessionSnapshot;
    }
  | {
      type: "chunk";
      draftKey: string;
      threadId?: string;
      messageId: string;
      delta: string;
    }
  | {
      type: "thought_chunk";
      draftKey: string;
      threadId?: string;
      messageId: string;
      delta: string;
    }
  | {
      type: "tool_call";
      draftKey: string;
      threadId?: string;
      messageId?: string;
      toolCall: AcpToolCallRecord;
    }
  | {
      type: "permission_requested";
      draftKey: string;
      threadId?: string;
      permission: AcpPermissionRequestView;
    }
  | {
      type: "permission_resolved";
      draftKey: string;
      threadId?: string;
      requestId: string;
      outcome: string;
    }
  | {
      type: "question_requested";
      draftKey: string;
      threadId?: string;
      question: AcpQuestionRequestView;
    }
  | {
      type: "question_resolved";
      draftKey: string;
      threadId?: string;
      requestId: string;
      outcome: string;
    }
  | {
      type: "turn_finished";
      draftKey: string;
      threadId?: string;
      stopReason: string;
    };

export interface AcpSessionManagerOptions {
  homeDir?: string;
  timelineService?: TimelineService;
  designSystemService?: DesignSystemService;
  projectService?: ProjectService;
  defaultPermissionMode?: AgentPermissionMode;
  adapterRegistry?: AgentAdapterRegistry;
  defaultMcpServer?: McpLaunchSpec;
  resolveSkills?: (skillIds?: string[]) => Promise<SkillMaterializeItem[]>;
}

export interface PendingPermissionInternal {
  view: AcpPermissionRequestView;
  resolve: (response: acp.RequestPermissionResponse) => void;
  cleanup?: () => void;
}

export interface PendingQuestionInternal {
  view: AcpQuestionRequestView;
  resolve: (result: {
    answered: boolean;
    answers: AcpQuestionAnswerItem[];
    reason?: string;
  }) => void;
  cleanup?: () => void;
}

export interface QueuedPrompt {
  id: string;
  userText: string;
  context: AcpContextPayload;
  createdAt: string;
}

export interface ManagedSessionState {
  draftKey: string;
  threadId: string;
  projectId: string;
  draftId: string | null;
  boundDraftId: string | null;
  sandboxPolicy: AgentSandboxPolicy;
  sessionId: string;
  adapterId: string;
  adapterName: string;
  cwd: string;
  driver: AgentDriverSession;
  resumedFromPriorThread: boolean;
  priorSyncedSeq: number;
  activeModel?: string;
  activeEffort?: string;
  configOptions: AcpConfigOptionView[];
  messages: AcpChatMessage[];
  activeAssistantMessageId: string | null;
  pendingPermissions: Map<string, PendingPermissionInternal>;
  pendingQuestions: Map<string, PendingQuestionInternal>;
  plan: AcpSessionPlan | null;
  queue: QueuedPrompt[];
  isRunning: boolean;
}

/**
 * Manages project-scoped Agent conversations (each standing on a mutable active Draft worktree
 * or read-only `main/`) inside a permanent workspace root cwd, across 4 native driver protocols.
 */
