import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAgentActionPayload } from "../src/renderer/src/store/agent-actions.js";
import type { AgentActionIntent } from "../src/renderer/src/store/store-types.js";
import {
  allocateWorkspaceId,
  deriveInitialWorkspaceName,
} from "../src/renderer/src/store/workspace-naming.js";
import type { DesignComment } from "../src/shared/ipc-types.js";

const sendPrompt = vi.fn();
const inspectResolvedDs = vi.fn();
const loadCanvas = vi.fn();
const loadFlows = vi.fn();
const listComments = vi.fn();
const loadSession = vi.fn();
const listThreads = vi.fn();

const mockDesktopApi = {
  workspace: {
    inspectResolvedDs,
    list: vi.fn(async () => []),
    listTrashed: vi.fn(async () => []),
  },
  canvas: {
    load: loadCanvas,
    loadFlows,
  },
  comments: {
    list: listComments,
  },
  acp: {
    sendPrompt,
    loadSession,
    listThreads,
    onEvent: vi.fn(() => () => undefined),
  },
  system: {
    saveSettings: vi.fn(),
  },
};

let store: typeof import("../src/renderer/src/store/workbench-store.js").useWorkbenchStore;
let previousWindow: PropertyDescriptor | undefined;

const EMPTY_RESOLVED_DS = {
  workspaceDir: "",
  hasLocalDesignSystem: false,
  localRootDir: null,
  localDesignSystems: [],
  upstreams: [],
  missingUpstreams: [],
  sources: [],
  collections: [],
  snapshot: {
    manifest: {
      schemaVersion: "1",
      id: "empty",
      name: "Empty",
      description: "",
      createdAt: new Date(0).toISOString(),
    },
    foundation: undefined,
    tokens: {},
    assets: [],
    ddrs: [],
  },
  assets: [],
  tokenSources: {},
};

const EMPTY_CANVAS = {
  schemaVersion: "1",
  activePage: "overview",
  pages: [{ id: "overview", name: "概览" }],
  groups: {},
  frames: {},
  edges: [],
  notes: {},
};

function makeComment(id: string): DesignComment {
  return {
    id,
    workspaceId: "ws-test",
    route: "/",
    anchorKind: "general",
    anchor: { kind: "general" },
    body: `Comment ${id}`,
    attachments: [],
    messages: [
      {
        id: `${id}-msg`,
        threadId: id,
        authorRole: "human",
        body: `Comment ${id}`,
        attachments: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    status: "open",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function selectedAnchor(selector: string) {
  return {
    frameId: "frame-1",
    selector,
    tagName: "button",
    textSnippet: "Save",
    bounds: { x: 0, y: 0, width: 80, height: 32 },
  };
}

function resetStoreState(): void {
  store.setState({
    activeWorkspaceId: "ws-test",
    activeTab: "canvas",
    presentationMode: "off",
    canvasDoc: EMPTY_CANVAS as never,
    canvasContextKey: "ws-test",
    workspaceInspection: {
      manifest: {
        schemaVersion: "1",
        id: "ws-test",
        name: "Test Workspace",
        description: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        apps: [],
        designSystems: [],
      },
      sandboxPath: "",
      pages: [],
      localDdrs: [],
    },
    workspaceResolvedDs: EMPTY_RESOLVED_DS as never,
    selectedElement: selectedAnchor("[data-test=a]") as never,
    selectedElements: [selectedAnchor("[data-test=a]"), selectedAnchor("[data-test=b]")] as never,
    checkedCommentIds: ["c1", "c2"],
    comments: [makeComment("c1"), makeComment("c2")],
    pendingAttachmentsByWorkspace: {
      "ws-test": [
        {
          id: "att-1",
          name: "a.png",
          kind: "image",
          mimeType: "image/png",
          path: "/tmp/a.png",
        },
        {
          id: "att-2",
          name: "b.pdf",
          kind: "file",
          mimeType: "application/pdf",
          path: "/tmp/b.pdf",
        },
      ],
      "ws-other": [
        {
          id: "att-other",
          name: "other.png",
          kind: "image",
          path: "/tmp/other.png",
        },
      ],
    },
    referenceDirsByWorkspace: { "ws-test": ["/tmp/ref"] },
    acpSessions: {},
    acpThreads: {},
    acpConnecting: false,
    acpError: null,
    errorMessage: null,
  });
}

beforeAll(async () => {
  previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: {
      murasaki: mockDesktopApi,
      localStorage: undefined,
      matchMedia: undefined,
    },
  });
  inspectResolvedDs.mockResolvedValue(EMPTY_RESOLVED_DS);
  loadCanvas.mockResolvedValue({
    canvas: EMPTY_CANVAS,
    persisted: true,
    filePath: "/tmp/canvas.json",
    discoveredModules: [],
  });
  loadFlows.mockResolvedValue({ schemaVersion: "1", flows: [] });
  listComments.mockResolvedValue([]);
  loadSession.mockResolvedValue(null);
  listThreads.mockResolvedValue([]);
  const mod = await import("../src/renderer/src/store/workbench-store.js");
  store = mod.useWorkbenchStore;
});

afterAll(() => {
  if (previousWindow) {
    Object.defineProperty(globalThis, "window", previousWindow);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  inspectResolvedDs.mockResolvedValue(EMPTY_RESOLVED_DS);
  loadCanvas.mockResolvedValue({
    canvas: EMPTY_CANVAS,
    persisted: true,
    filePath: "/tmp/canvas.json",
    discoveredModules: [],
  });
  loadFlows.mockResolvedValue({ schemaVersion: "1", flows: [] });
  listComments.mockResolvedValue([]);
  loadSession.mockResolvedValue(null);
  listThreads.mockResolvedValue([]);
  resetStoreState();
});

describe("workspace naming helpers", () => {
  it("derives the first prompt line capped at 26 characters", () => {
    expect(deriveInitialWorkspaceName("  极简记账工作台\n第二行说明")).toBe("极简记账工作台");
    const longLine = "这是一个非常长的工作区首行描述用于验证前二十六个字符截断规则";
    expect(deriveInitialWorkspaceName(longLine)).toHaveLength(26);
    expect(deriveInitialWorkspaceName("   \n  ")).toBe("新工作区");
  });

  it("allocates ws-<6hex> ids across active and trashed lists without collisions", () => {
    const existing = new Set(["ws-000001", "ws-abcdef"]);
    const attempts = ["000001", "abcdef", "a1b2c3"];
    const id = allocateWorkspaceId(existing, () => attempts.shift() ?? "ffffff");
    expect(id).toBe("ws-a1b2c3");
  });
});

describe("dispatchAgentAction payload construction (TC-23)", () => {
  it("builds payloads for all five unified intents", () => {
    const fix = buildAgentActionPayload({
      type: "fix-issue",
      frameId: "f1",
      errorSummary: "Home.tsx - Unexpected token",
    });
    expect(fix.text).toContain("请修复问题");
    expect(fix.text).toContain("Unexpected token");
    expect(fix.coreIntent).toEqual({
      type: "fix-issue",
      frameId: "f1",
      errorSummary: "Home.tsx - Unexpected token",
    });

    const choice = buildAgentActionPayload({
      type: "canvas-choice",
      items: [
        {
          groupTitle: "首屏方案",
          frameTitle: "Cover A",
          frameId: "frame-a",
          recommended: true,
        },
      ],
    });
    expect(choice.text).toContain("<!-- murasaki:choice-card ");
    expect(choice.text).toContain("Cover A");
    expect(choice.text).toContain("frame-a");
    expect(choice.coreIntent).toBeUndefined();

    const review = buildAgentActionPayload({
      type: "review-comments",
      commentIds: ["c1", "c2"],
    });
    expect(review.text).toContain("2 条画布评论");
    expect(review.coreIntent).toEqual({ type: "review-comments", commentIds: ["c1", "c2"] });

    const commit = buildAgentActionPayload({
      type: "commit-milestone",
      suggestedTitle: "完成首页",
    });
    expect(commit.text).toContain("murasaki_commit");
    expect(commit.text).toContain("完成首页");
    expect(commit.coreIntent).toEqual({
      type: "commit-milestone",
      suggestedTitle: "完成首页",
    });

    const publish = buildAgentActionPayload({
      type: "publish-ds",
      dsId: "ink-ui",
      bump: "minor",
    });
    expect(publish.text).toContain("ink-ui");
    expect(publish.text).toContain("minor");
    expect(publish.coreIntent).toEqual({ type: "publish-ds", dsId: "ink-ui", bump: "minor" });
  });
});

describe("store atomic clear on send & dispatchAgentAction (TC-23)", () => {
  async function assertDispatchClears(
    intent: AgentActionIntent,
    expected: { textIncludes: string; intentType?: string },
  ): Promise<void> {
    let resolveSend: ((value: { queued: false }) => void) | null = null;
    sendPrompt.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve;
        }),
    );
    const pending = store.getState().dispatchAgentAction(intent);
    const stateWhileSending = store.getState();
    expect(sendPrompt).toHaveBeenCalledTimes(1);
    const [sentText, sentContext] = sendPrompt.mock.calls[0] as [string, Record<string, unknown>];
    expect(sentText).toContain(expected.textIncludes);
    expect(sentContext.workspaceId).toBe("ws-test");
    if (expected.intentType) {
      expect((sentContext.intent as { type?: string } | undefined)?.type).toBe(expected.intentType);
    }
    const retiredContextKeys = [
      ["draft", "Id"].join(""),
      ["draft", "Key"].join(""),
      ["permission", "Mode"].join(""),
      ["readOnly", "Baseline"].join(""),
    ];
    for (const retiredKey of retiredContextKeys) {
      expect(sentContext).not.toHaveProperty(retiredKey);
    }

    // Structured kernel actions preserve untouched composer drafts (selected elements, attachments, unrelated comments).
    if (expected.intentType) {
      expect(stateWhileSending.selectedElement).not.toBeNull();
      expect(stateWhileSending.selectedElements).toHaveLength(2);
      expect(stateWhileSending.pendingAttachmentsByWorkspace["ws-test"]).toHaveLength(2);
      if (expected.intentType === "review-comments") {
        expect(stateWhileSending.checkedCommentIds).toEqual([]);
      } else {
        expect(stateWhileSending.checkedCommentIds).toEqual(["c1", "c2"]);
      }
    } else {
      // Composer / choice submissions clear composer draft synchronously BEFORE the IPC prompt resolves.
      expect(stateWhileSending.checkedCommentIds).toEqual([]);
      expect(stateWhileSending.selectedElement).toBeNull();
      expect(stateWhileSending.selectedElements).toEqual([]);
      expect(stateWhileSending.pendingAttachmentsByWorkspace["ws-test"]).toEqual([]);
    }
    // Other workspace drafts always stay untouched.
    expect(stateWhileSending.pendingAttachmentsByWorkspace["ws-other"]).toHaveLength(1);

    resolveSend?.({ queued: false });
    await pending;
    const after = store.getState();
    if (!expected.intentType) {
      expect(after.checkedCommentIds).toEqual([]);
      expect(after.selectedElements).toEqual([]);
      expect(after.pendingAttachmentsByWorkspace["ws-test"]).toEqual([]);
    }
  }

  it("preserves composer drafts while dispatching fix-issue", async () => {
    await assertDispatchClears(
      { type: "fix-issue", frameId: "f1", errorSummary: "render failed" },
      { textIncludes: "render failed", intentType: "fix-issue" },
    );
  });

  it("clears all pending selections for canvas-choice", async () => {
    await assertDispatchClears(
      {
        type: "canvas-choice",
        items: [{ groupTitle: "方案", frameTitle: "A", frameId: "f1" }],
      },
      { textIncludes: "<!-- murasaki:choice-card " },
    );
  });

  it("consumes only targeted comments for review-comments while preserving composer elements/attachments", async () => {
    await assertDispatchClears(
      { type: "review-comments", commentIds: ["c1", "c2"] },
      { textIncludes: "2 条画布评论", intentType: "review-comments" },
    );
    const [, context] = sendPrompt.mock.calls[0] as [string, { comments?: DesignComment[] }];
    expect(context.comments?.map((comment) => comment.id)).toEqual(["c1", "c2"]);
  });

  it("preserves composer drafts while dispatching commit-milestone", async () => {
    await assertDispatchClears(
      { type: "commit-milestone", suggestedTitle: "首页定稿" },
      { textIncludes: "murasaki_commit", intentType: "commit-milestone" },
    );
  });

  it("preserves composer drafts while dispatching publish-ds", async () => {
    await assertDispatchClears(
      { type: "publish-ds", dsId: "ink-ui", bump: "patch" },
      { textIncludes: "ink-ui", intentType: "publish-ds" },
    );
  });

  it("also atomically clears when sending a plain prompt", async () => {
    sendPrompt.mockResolvedValue({ queued: false });
    await store.getState().sendAcpPrompt("请优化首页");
    const state = store.getState();
    expect(state.checkedCommentIds).toEqual([]);
    expect(state.selectedElement).toBeNull();
    expect(state.selectedElements).toEqual([]);
    expect(state.pendingAttachmentsByWorkspace["ws-test"]).toEqual([]);
    expect(sendPrompt).toHaveBeenCalledTimes(1);
  });
});
