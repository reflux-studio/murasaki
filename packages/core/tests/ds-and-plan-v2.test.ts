import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AcpSessionManager,
  DesignAssetSchema,
  resolveWorkspaceDesignSystem,
  WorkspaceService,
  writeStarterLocalDesignSystem,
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

describe("DesignAssetSchema v2 & Murasaki-owned Plan", () => {
  it("normalizes legacy entry and avoid fields into specimen and whenNotToUse", () => {
    const parsed = DesignAssetSchema.parse({
      id: "legacy-card",
      collectionId: "components",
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
    expect(parsed.usage?.whenNotToUse).toEqual(["Full-page layout wrapper"]);
    expect(parsed.props).toEqual([]);
    expect(parsed.slots).toEqual([]);
    expect(parsed.motion).toEqual([]);
    expect(parsed.responsive).toEqual([]);
    expect(parsed.keyboard).toEqual([]);
    expect(parsed.a11y).toEqual([]);
    expect(parsed.related).toEqual([]);
  });

  it("validates homogeneous motion and extended asset metadata with zero field loss", () => {
    const motion = DesignAssetSchema.parse({
      id: "shimmer-loader",
      collectionId: "motions",
      name: "Shimmer Loader",
      description: "Sweeping highlight across loading text",
      duration: "1.6s",
      easing: "linear",
      reducedMotion: "Cross-fade instead of shimmer",
      motion: ["translateX"],
      triggers: ["loading"],
      related: ["fade-in"],
    });
    expect(motion.id).toBe("shimmer-loader");
    expect(motion.collectionId).toBe("motions");
    expect(motion.duration).toBe("1.6s");
    expect(motion.easing).toBe("linear");
    expect(motion.reducedMotion).toBe("Cross-fade instead of shimmer");

    const specimenFromFile = DesignAssetSchema.parse({
      id: "inline-card",
      collectionId: "components",
      name: "Inline Card",
      description: "Card declared with legacy .tsx file field",
      file: "code/react/InlineCard.tsx",
    });
    expect(specimenFromFile.specimen).toEqual({ file: "code/react/InlineCard.tsx" });

    const extended = DesignAssetSchema.parse({
      id: "bar-chart",
      collectionId: "charts",
      name: "Bar Chart",
      category: "data-display",
      description: "Categorical comparison chart",
      sourceFile: "collections/charts/bar-chart.tsx",
      specimen: { file: "collections/charts/bar-chart.tsx", export: "BarChart" },
      props: [
        {
          name: "data",
          type: "number[]",
          required: true,
          description: "Series values rendered as bars",
        },
      ],
      slots: [{ name: "header", required: false, description: "Optional chart header slot" }],
      triggers: ["view", "hover"],
      components: ["card", "axis"],
      patterns: ["dashboard"],
      route: "/reports",
      duration: "320ms",
      easing: "ease-out",
      reducedMotion: "none",
      usage: {
        whenToUse: ["Compare finite categories"],
        whenNotToUse: ["Continuous time series"],
        instead: [{ scenario: "Time series", use: "Line chart", targetId: "line-chart" }],
      },
      motion: ["rise"],
      responsive: ["stack below 640px"],
      keyboard: ["ArrowLeft / ArrowRight"],
      a11y: ["role=img with descriptive aria-label"],
      related: ["line-chart"],
    });

    expect(extended).toMatchObject({
      id: "bar-chart",
      collectionId: "charts",
      category: "data-display",
      sourceFile: "collections/charts/bar-chart.tsx",
      specimen: { file: "collections/charts/bar-chart.tsx", export: "BarChart" },
      triggers: ["view", "hover"],
      components: ["card", "axis"],
      patterns: ["dashboard"],
      route: "/reports",
      duration: "320ms",
      easing: "ease-out",
      reducedMotion: "none",
      usage: {
        whenToUse: ["Compare finite categories"],
        whenNotToUse: ["Continuous time series"],
        instead: [{ scenario: "Time series", use: "Line chart", targetId: "line-chart" }],
      },
      motion: ["rise"],
      responsive: ["stack below 640px"],
      keyboard: ["ArrowLeft / ArrowRight"],
      a11y: ["role=img with descriptive aria-label"],
      related: ["line-chart"],
    });
    expect(extended.props).toHaveLength(1);
    expect(extended.slots).toHaveLength(1);
  });

  it("reads workspace-local DS source files, blocks path traversal, and resolves local layers", async () => {
    const homeDir = await makeTempDir();
    const workspaceService = new WorkspaceService({ homeDir });
    const workspace = await workspaceService.init({ id: "studio-ws", name: "Studio Workspace" });
    const dsDir = path.join(workspace.sandboxPath, "design-systems", "studio-ds");
    await writeStarterLocalDesignSystem(dsDir, {
      id: "studio-ds",
      name: "Studio DS",
      description: "Workspace-local design system",
    });

    const validation = await workspaceService.validateLocalDesignSystem("studio-ws", "studio-ds");
    expect(validation.valid).toBe(true);
    expect(validation.issues).toEqual([]);

    const code = await workspaceService.readLocalDsSourceFile(
      "studio-ws",
      "studio-ds",
      "code/react/Button.specimen.tsx",
    );
    expect(code).toContain("ButtonSpecimen");

    await expect(
      workspaceService.readLocalDsSourceFile("studio-ws", "studio-ds", "../../etc/passwd"),
    ).rejects.toThrow();

    const resolved = await resolveWorkspaceDesignSystem({
      workspaceDir: workspace.sandboxPath,
      homeDir,
    });
    expect(resolved.hasLocalDesignSystem).toBe(true);
    expect(resolved.localDesignSystems.map((ds) => ds.id)).toContain("studio-ds");
    expect(resolved.sources.map((source) => source.id)).toEqual(["studio-ds"]);
    expect(resolved.sources[0]?.kind).toBe("local");
    expect(resolved.sources[0]?.label).toBe("Studio DS");
    expect(
      resolved.assets.some((asset) => asset.id === "button" && asset.collectionId === "components"),
    ).toBe(true);
    expect(resolved.tokenSources["semantic.accent.primary"]?.sourceLabel).toBe("Studio DS");
  });

  it("tracks plan step timestamps and clears cleanly in AcpSessionManager", () => {
    const manager = new AcpSessionManager();
    const fakeState = {
      workspaceId: "ws-1",
      threadId: "thread-1",
      sandboxPolicy: {
        allowedWriteRoots: [],
        murasakiHomeDir: "/tmp",
      },
      sessionId: "sess-1",
      adapterId: "codex",
      adapterName: "Codex",
      cwd: "/tmp",
      driver: {
        protocol: "codex",
        adapterId: "codex",
        cwd: "/tmp",
        nativeThreadId: null,
        configOptions: [],
        isAlive: () => true,
        sendTurn: async () => ({ stopReason: "end_turn", nativeThreadId: null }),
        setConfigOption: async () => [],
        cancelTurn: async () => undefined,
        dispose: async () => undefined,
      },
      resumedFromPriorThread: false,
      priorSyncedSeq: 0,
      configOptions: [],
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
