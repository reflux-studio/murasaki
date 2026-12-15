import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionManager,
  DesignSystemService,
  MotionsIndexSchema,
  ProductComponentSchema,
} from "../src/index.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-ds-plan-v2-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("DS Schema v2 & Murasaki-owned Plan", () => {
  it("normalizes legacy entry and avoid fields into specimen and whenNotToUse", () => {
    const parsed = ProductComponentSchema.parse({
      id: "legacy-card",
      name: "Legacy Card",
      description: "Legacy component format",
      entry: { file: "code/react/Card.tsx", export: "Card" },
      variants: { size: { values: ["sm", "md"], default: "md" } },
      usage: {
        whenToUse: ["Group related content"],
        avoid: ["Full-page layout wrapper"],
        instead: [],
      },
    });

    expect(parsed.specimen).toEqual({ file: "code/react/Card.tsx", export: "Card" });
    expect(parsed.usage.whenNotToUse).toEqual(["Full-page layout wrapper"]);
    expect(parsed.props).toEqual([]);
  });

  it("validates MotionsIndexSchema cleanly", () => {
    const res = MotionsIndexSchema.parse({
      motions: [
        {
          id: "shimmer-loader",
          name: "Shimmer Loader",
          description: "Sweeping highlight across loading text",
          duration: "1.6s",
          easing: "linear",
        },
      ],
    });
    expect(res.motions).toHaveLength(1);
    expect(res.motions[0]?.id).toBe("shimmer-loader");
  });

  it("reads DS source files and blocks path traversal", async () => {
    const homeDir = await makeTempDir();
    const ds = new DesignSystemService({ homeDir });
    await ds.init({ id: "studio-ds", name: "Studio DS" });

    const code = await ds.readSourceFile("studio-ds", "code/react/Button.specimen.tsx");
    expect(code).toContain("ButtonSpecimen");

    await expect(ds.readSourceFile("studio-ds", "../../etc/passwd")).rejects.toThrow();
  });

  it("tracks plan step timestamps and clears cleanly in AcpSessionManager", () => {
    const manager = new AcpSessionManager();
    const fakeState = {
      draftKey: "proj-1",
      threadId: "thread-1",
      projectId: "proj-1",
      boundDraftId: null,
      sandboxPolicy: {
        permissionMode: "auto" as const,
        isBaseline: false,
        allowedWriteRoots: [],
        murasakiHomeDir: "/tmp",
      },
      sessionId: "sess-1",
      adapterId: "codex",
      cwd: "/tmp",
      configOptions: [],
      driver: {
        nativeThreadId: null,
        isAlive: () => true,
        sendPrompt: async () => undefined,
        cancel: async () => undefined,
        dispose: async () => undefined,
      },
      messages: [],
      activeAssistantMessageId: null,
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      plan: null,
      queue: [],
      isRunning: true,
    };

    // Register via internal map for deterministic unit test
    (manager as unknown as { sessionsByThread: Map<string, unknown> }).sessionsByThread.set(
      "thread-1",
      fakeState,
    );

    const plan1 = manager.updateSessionPlan("thread-1", {
      title: "Refactor DS",
      steps: [
        { id: "s1", title: "Update schema", status: "in_progress" },
        { id: "s2", title: "Update UI", status: "pending" },
      ],
    });

    expect(plan1?.steps).toHaveLength(2);
    expect(plan1?.steps[0]?.startedAt).toBeTypeOf("number");
    expect(plan1?.steps[0]?.completedAt).toBeUndefined();
    expect(plan1?.steps[1]?.startedAt).toBeUndefined();

    const plan2 = manager.updateSessionPlan("thread-1", {
      steps: [
        { id: "s1", title: "Update schema", status: "done" },
        { id: "s2", title: "Update UI", status: "in_progress" },
      ],
    });
    expect(plan2?.steps[0]?.startedAt).toBe(plan1?.steps[0]?.startedAt);
    expect(plan2?.steps[0]?.completedAt).toBeTypeOf("number");
    expect(plan2?.steps[1]?.startedAt).toBeTypeOf("number");

    const cleared = manager.updateSessionPlan("thread-1", { clear: true });
    expect(cleared).toBeNull();
  });
});
