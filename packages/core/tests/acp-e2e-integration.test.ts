import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AcpSessionEvent,
  AcpSessionManager,
  AgentAdapterRegistry,
  CommentService,
  DesignSystemService,
  evaluateToolPermissionGuard,
  GovernanceError,
  PageCheckService,
  ProjectService,
  TimelineService,
} from "../src/index.js";

const FAKE_ACP_AGENT = path.resolve(import.meta.dirname, "fixtures/fake-acp-agent.mjs");
const MCP_BIN_PATH = path.resolve(import.meta.dirname, "../../mcp/dist/bin.js");

const tempHomes: string[] = [];
const acpManagersToCleanup: AcpSessionManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-acp-e2e-"));
  tempHomes.push(dir);
  return dir;
}

afterEach(async () => {
  while (acpManagersToCleanup.length > 0) {
    const mgr = acpManagersToCleanup.pop();
    if (mgr) {
      await mgr.disposeAll().catch(() => undefined);
    }
  }
  while (tempHomes.length > 0) {
    const dir = tempHomes.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("Seam 2: ACP Stdio Client, Linear Workspace, Permissions, Context Injection, Cancel & Timeline", () => {
  it("discovers adapters, forwards element/comment/screenshot/skill/MCP context, handles Allow/Reject permissions & cancelTurn, enforces FS sandbox boundaries, and runs PageCheck + Timeline commit", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acp-ds", name: "ACP Design System" });
    await dsService.release("acp-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    const proj = await projectService.init({
      id: "acp-app",
      name: "ACP App",
      designSystemId: "acp-ds",
    });

    const commentService = new CommentService({ homeDir, projectService });
    const openComment = await commentService.create("acp-app", "main", {
      route: "/",
      anchor: {
        kind: "element",
        selector: '[data-murasaki-component="button"]',
        componentName: "Button",
        productComponentId: "button",
        sourceFile: "apps/main/src/pages/HomePage.tsx",
        sourceLine: 14,
      },
      body: "Align CTA button with DesignSystem spacing",
    });

    const screenshotPath = path.join(homeDir, "shot-desktop.png");
    await writeFile(screenshotPath, Buffer.from("fake-png-bytes"));

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP Agent",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Deterministic local stdio ACP test agent",
    });

    const discovered = registry.discoverAdapters();
    expect(discovered.some((a) => a.id === "claude-code")).toBe(true);
    const fakeAdapter = discovered.find((a) => a.id === "fake-acp");
    expect(fakeAdapter?.available).toBe(true);

    const acpManager = new AcpSessionManager({
      homeDir,
      projectService,
      adapterRegistry: registry,
      defaultPermissionMode: "supervised",
      defaultMcpServer: {
        name: "murasaki",
        command: process.execPath,
        args: [MCP_BIN_PATH],
        env: { MURASAKI_HOME: homeDir },
      },
    });
    acpManagersToCleanup.push(acpManager);

    const observedEvents: AcpSessionEvent[] = [];
    acpManager.onEvent((ev) => observedEvents.push(ev));

    const workspaceRoot = projectService.homeStore.getProjectWorkspaceDir("acp-app");
    const sessionAInit = await acpManager.ensureSession({
      projectId: "acp-app",
      adapterId: "fake-acp",
    });
    expect(sessionAInit.cwd).toBe(workspaceRoot);

    await acpManager.sendPrompt("Initialize thread A", {
      projectId: "acp-app",
    });
    const sessionA = acpManager.getSessionSnapshot("acp-app");
    if (!sessionA) throw new Error("Expected active sessionA snapshot");

    // Parallel thread gets its own isolated ACP session on the same workspaceRoot cwd
    await acpManager.createThread({
      projectId: "acp-app",
      adapterId: "fake-acp",
    });
    const sessionB = await acpManager.ensureSession({
      projectId: "acp-app",
      adapterId: "fake-acp",
    });

    expect(sessionA.sessionId).not.toBe(sessionB.sessionId);
    expect(sessionB.cwd).toBe(workspaceRoot);

    await acpManager.switchThread({
      projectId: "acp-app",
      threadId: sessionA.threadId,
    });
    expect(sessionA.configOptions.find((o) => o.category === "model")?.currentValue).toBe(
      "fake-sol",
    );
    expect(sessionA.configOptions.find((o) => o.category === "thought_level")?.currentValue).toBe(
      "medium",
    );

    const updatedSnap = await acpManager.setConfigOption({
      projectId: "acp-app",
      configId: "model",
      value: "fake-astra",
    });
    expect(updatedSnap.configOptions.find((o) => o.id === "model")?.currentValue).toBe(
      "fake-astra",
    );
    const updatedThought = await acpManager.setConfigOption({
      projectId: "acp-app",
      configId: "reasoning_effort",
      value: "high",
    });
    expect(
      updatedThought.configOptions.find((o) => o.id === "reasoning_effort")?.currentValue,
    ).toBe("high");

    // Context forwarding: multi-selected elements + comments + screenshot + skill + MCP server
    const contextPayload = {
      projectId: "acp-app",
      route: "/",
      selectedElements: [
        {
          selector: '[data-murasaki-component="button"]',
          tagName: "button",
          componentName: "Button",
          productComponentId: "button",
          sourceFile: "apps/main/src/pages/HomePage.tsx",
          sourceLine: 14,
          textSnippet: "Create Record",
          bounds: { x: 10, y: 10, width: 100, height: 32 },
        },
        {
          selector: "header > h1",
          tagName: "h1",
          componentName: "HomePage",
          sourceFile: "apps/main/src/pages/HomePage.tsx",
          sourceLine: 8,
          textSnippet: "Overview",
          bounds: { x: 10, y: 0, width: 180, height: 28 },
        },
      ],
      comments: [openComment],
      screenshots: [{ viewport: "desktop", width: 1440, height: 900, filePath: screenshotPath }],
      skillHints: [{ id: "design-craft", summary: "Craft UI pages from DS" }],
    };

    const resContext = await acpManager.sendPrompt(
      "Inspect header button and create Req11 page",
      contextPayload,
    );
    expect(resContext.stopReason).toBe("end_turn");
    expect(resContext.message?.text).toContain("mcp=murasaki");
    expect(resContext.message?.text).toContain("attachments=1");
    expect(resContext.message?.text).toContain("Selected Elements (2)");
    expect(resContext.message?.text).toContain("apps/main/src/pages/HomePage.tsx:14");
    expect(resContext.message?.text).toContain("apps/main/src/pages/HomePage.tsx:8");
    expect(resContext.message?.text).toContain("Align CTA button with DesignSystem spacing");
    expect(resContext.message?.text).toContain("design-craft");
    expect(observedEvents.some((e) => e.type === "chunk" && e.draftKey === "acp-app")).toBe(true);

    // Interactive Permission ALLOW flow
    const allowPromptPromise = acpManager.sendPrompt("TRIGGER_PERMISSION allow me", {
      projectId: "acp-app",
    });
    const permEventAllow = await new Promise<
      Extract<AcpSessionEvent, { type: "permission_requested" }>
    >((resolve) => {
      const unsub = acpManager.onEvent((ev) => {
        if (ev.type === "permission_requested" && ev.draftKey === "acp-app") {
          unsub();
          resolve(ev);
        }
      });
    });
    await acpManager.resolvePermission("acp-app", "main", permEventAllow.permission.requestId, {
      optionId: "allow",
    });
    const allowRes = await allowPromptPromise;
    expect(allowRes.stopReason).toBe("end_turn");
    expect(allowRes.message?.text).toContain("[permission:allowed]");

    // Interactive Permission REJECT flow
    const rejectPromptPromise = acpManager.sendPrompt("TRIGGER_PERMISSION reject me", {
      projectId: "acp-app",
    });
    const permEventReject = await new Promise<
      Extract<AcpSessionEvent, { type: "permission_requested" }>
    >((resolve) => {
      const unsub = acpManager.onEvent((ev) => {
        if (ev.type === "permission_requested" && ev.draftKey === "acp-app") {
          unsub();
          resolve(ev);
        }
      });
    });
    await acpManager.resolvePermission("acp-app", "main", permEventReject.permission.requestId, {
      optionId: "reject",
    });
    const rejectRes = await rejectPromptPromise;
    expect(rejectRes.stopReason).toBe("end_turn");
    expect(rejectRes.message?.text).toContain("[permission:rejected]");

    // Turn cancellation via session/cancel
    const cancelTurnPromise = acpManager.sendPrompt("SLOW_CANCEL interruptible task", {
      projectId: "acp-app",
    });
    await new Promise<void>((resolve) => {
      const unsub = acpManager.onEvent((ev) => {
        if (ev.type === "chunk" && ev.delta.includes("working...")) {
          unsub();
          resolve();
        }
      });
    });
    await acpManager.cancelTurn("acp-app", "main");
    const cancelRes = await cancelTurnPromise;
    expect(cancelRes.stopReason).toBe("cancelled");

    // Sandboxed FS write inside workspace root + CoT thought streaming + escape blocking + PageCheck + Timeline commit
    const writeRes = await acpManager.sendPrompt(
      "TRIGGER_THOUGHT WRITE_DRAFT_FILE:apps/main/src/pages/Req11Page.tsx and WRITE_ESCAPE_FILE",
      {
        projectId: "acp-app",
        permissionMode: "auto",
      },
    );
    expect(writeRes.message?.thoughtText).toContain("Evaluating layout hierarchy...");
    expect(writeRes.message?.text).toContain("[fs:wrote:apps/main/src/pages/Req11Page.tsx]");
    expect(writeRes.message?.text).toContain("[fs:escape:BLOCKED]");
    expect(
      existsSync(path.join(proj.sandboxPath, "apps", "main", "src", "pages", "Req11Page.tsx")),
    ).toBe(true);
    expect(existsSync(path.resolve(workspaceRoot, "../../outside-escape.txt"))).toBe(false);

    const pageCheckService = new PageCheckService({ homeDir, projectService });
    const checkReport = await pageCheckService.checkPage({
      projectId: "acp-app",
      skipRuntime: true,
      runTypecheck: false,
    });
    expect(checkReport.floor.syntaxErrors).toEqual([]);
    expect(checkReport.delta.changedPages).toContain("apps/main/src/pages/Req11Page.tsx");

    const timelineService = new TimelineService({
      homeDir,
      projectService,
      designSystemService: dsService,
    });
    const committed = await timelineService.commitMilestone({
      assetKind: "project",
      assetId: "acp-app",
      type: "page",
      title: "Add Req11Page",
      summary: "Implemented Req11Page with primary Button CTA.",
    });
    expect(committed.type).toBe("page");
    expect(committed.title).toBe("Add Req11Page");

    await acpManager.disposeAll();
    expect(acpManager.getSessionSnapshot("acp-app")).toBeNull();
    const createdPage = await readFile(
      path.join(proj.sandboxPath, "apps", "main", "src", "pages", "Req11Page.tsx"),
      "utf8",
    );
    expect(createdPage).toContain("Generated Req 11 Action");
  });

  it("enforces mandatory inline confirmation for murasaki_commit across ask, supervised, and auto modes", () => {
    const basePolicy = {
      allowedWriteRoots: ["/tmp/murasaki/projects/demo/main"],
      murasakiHomeDir: "/tmp/murasaki",
    };
    const askDecision = evaluateToolPermissionGuard(
      { title: "murasaki_commit" },
      { ...basePolicy, permissionMode: "ask" },
    );
    expect(askDecision.action).toBe("deny");

    const supervisedDecision = evaluateToolPermissionGuard(
      { title: "murasaki_commit" },
      { ...basePolicy, permissionMode: "supervised" },
    );
    expect(supervisedDecision).toMatchObject({ action: "prompt", highImpact: true });

    const autoDecision = evaluateToolPermissionGuard(
      { title: "murasaki_commit" },
      { ...basePolicy, permissionMode: "auto" },
    );
    expect(autoDecision).toMatchObject({ action: "prompt", highImpact: true });

    // Regular workspace writes are auto-allowed in auto mode
    const autoWrite = evaluateToolPermissionGuard(
      {
        title: "write_file",
        kind: "edit",
        rawInput: { path: "/tmp/murasaki/projects/demo/main/src/App.tsx" },
      },
      { ...basePolicy, permissionMode: "auto" },
    );
    expect(autoWrite.action).toBe("allow");
  });

  it("resolves ACP bridge fallback via npx instead of spawning interactive CLIs and surfaces stderr on connect failures", async () => {
    const homeDir = await createTempHome();
    const fakeBinDir = path.join(homeDir, "fake-bin");
    await writeFile(path.join(homeDir, ".keep"), "");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(fakeBinDir, { recursive: true });

    const triggerPath = path.join(fakeBinDir, "my-cli-trigger");
    const npxPath = path.join(fakeBinDir, "npx");
    await writeFile(triggerPath, "#!/bin/sh\nexit 0\n");
    await writeFile(npxPath, "#!/bin/sh\nexit 0\n");
    await chmod(triggerPath, 0o755);
    await chmod(npxPath, 0o755);

    const registry = new AgentAdapterRegistry({ extraBinDirs: [fakeBinDir] });

    const builtinCodex = registry.discoverAdapters().find((a) => a.id === "codex");
    expect(builtinCodex?.protocol).toBe("codex-app-server");
    if (builtinCodex?.resolvedCommand) {
      expect(path.basename(builtinCodex.resolvedCommand)).toBe("codex");
    }

    registry.registerAdapter({
      id: "bridge-test",
      name: "Bridge Test Adapter",
      command: "missing-dedicated-acp-bin-xyz",
      candidateCommands: ["missing-dedicated-acp-bin-xyz"],
      args: [],
      npxFallback: {
        packageName: "@agentclientprotocol/codex-acp",
        triggerCommands: ["my-cli-trigger"],
      },
      description: "Test npx bridge resolution",
    });

    registry.registerAdapter({
      id: "registry-dist-test",
      name: "Registry Distribution Test",
      command: "missing-dedicated-acp-bin-xyz",
      args: [],
      distribution: {
        binary: { commands: ["missing-dedicated-acp-bin-xyz"] },
        npx: { package: "@agentclientprotocol/codex-acp" },
      },
      localAuthHint: {
        commands: ["my-cli-trigger"],
      },
      description: "Canonical ACP registry distribution schema",
    });

    const bridgeAdapter = registry.discoverAdapters().find((a) => a.id === "bridge-test");
    expect(bridgeAdapter?.available).toBe(true);
    expect(bridgeAdapter?.resolutionMode).toBe("npx-bridge");
    expect(bridgeAdapter?.resolvedCommand).toBe(npxPath);
    expect(bridgeAdapter?.resolvedArgs).toEqual(["-y", "@agentclientprotocol/codex-acp"]);

    const distAdapter = registry.discoverAdapters().find((a) => a.id === "registry-dist-test");
    expect(distAdapter?.available).toBe(true);
    expect(distAdapter?.resolutionMode).toBe("npx-bridge");
    expect(distAdapter?.resolvedCommand).toBe(npxPath);
    expect(distAdapter?.resolvedArgs).toEqual(["-y", "@agentclientprotocol/codex-acp"]);
    expect(distAdapter?.localAuthDetected).toBe(true);

    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "diag-ds", name: "Diag DS" });
    await dsService.release("diag-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "diag-app", name: "Diag App", designSystemId: "diag-ds" });

    registry.registerAdapter({
      id: "unavailable-test",
      name: "Unavailable Test",
      command: "nonexistent-acp-bin-999",
      args: [],
      description: "Missing binary",
    });

    const failingScript = path.join(fakeBinDir, "failing-acp.mjs");
    await writeFile(
      failingScript,
      'process.stderr.write("ACP stderr diagnostic boom\\n"); process.exit(1);\n',
    );
    registry.registerAdapter({
      id: "failing-test",
      name: "Failing ACP Binary",
      command: process.execPath,
      args: [failingScript],
      description: "Exits prematurely with stderr",
    });

    const acpManager = new AcpSessionManager({
      homeDir,
      projectService,
      adapterRegistry: registry,
    });
    acpManagersToCleanup.push(acpManager);

    await expect(
      acpManager.ensureSession({
        projectId: "diag-app",
        adapterId: "unavailable-test",
      }),
    ).rejects.toMatchObject({ code: "ACP_ADAPTER_UNAVAILABLE" });

    await expect(
      acpManager.ensureSession({
        projectId: "diag-app",
        adapterId: "failing-test",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof GovernanceError &&
        err.code === "ACP_CONNECT_FAILED" &&
        err.message.includes("ACP stderr diagnostic boom"),
    );

    const pidFile = path.join(homeDir, "killable-acp.pid");
    const killableWrapper = path.join(fakeBinDir, "killable-acp.mjs");
    await writeFile(
      killableWrapper,
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nawait import(${JSON.stringify(pathToFileURL(FAKE_ACP_AGENT).href)});\n`,
    );
    registry.registerAdapter({
      id: "killable-fake",
      name: "Killable Fake ACP",
      command: process.execPath,
      args: [killableWrapper],
      description: "Tracks child pid for dead-session reconnect verification",
    });

    const firstSnap = await acpManager.ensureSession({
      projectId: "diag-app",
      adapterId: "killable-fake",
    });
    const spawnedPid = Number(await readFile(pidFile, "utf8"));
    expect(spawnedPid).toBeGreaterThan(0);

    process.kill(spawnedPid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 150));

    const reconnectedSnap = await acpManager.ensureSession({
      projectId: "diag-app",
      adapterId: "killable-fake",
    });
    expect(reconnectedSnap.sessionId).not.toBe(firstSnap.sessionId);
  });

  it("deduplicates inline approvals, aborts cleanly on AbortSignal, and resolves user questions", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "ask-ds", name: "Ask DS" });
    await dsService.release("ask-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "ask-app", name: "Ask App", designSystemId: "ask-ds" });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Inline question & approval test",
    });

    const mgr = new AcpSessionManager({ homeDir, projectService, adapterRegistry: registry });
    acpManagersToCleanup.push(mgr);

    await mgr.ensureSession({
      projectId: "ask-app",
      adapterId: "fake-acp",
    });

    const ac1 = new AbortController();
    const p1 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "commit_milestone",
      highImpact: true,
      rawInput: { assetId: "ask-app" },
      signal: ac1.signal,
    });
    const ac2 = new AbortController();
    const p2 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "commit_milestone",
      highImpact: true,
      rawInput: { assetId: "ask-app" },
      signal: ac2.signal,
    });

    expect(await p1).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(1);

    ac2.abort();
    expect(await p2).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(0);

    const qAc = new AbortController();
    const qPromise = mgr.requestUserQuestions("ask-app", {
      title: "Choose visual direction",
      questions: [
        {
          id: "dir",
          question: "Which visual option?",
          options: [
            { label: "Editorial", frameId: "f-edit" },
            { label: "Dense", frameId: "f-dense" },
          ],
        },
      ],
      signal: qAc.signal,
    });
    const pendingQ = mgr.getSessionSnapshot("ask-app")?.pendingQuestions[0];
    expect(pendingQ).toBeTruthy();
    if (!pendingQ) throw new Error("Expected pending question");
    await mgr.resolveUserQuestion("ask-app", "main", pendingQ.requestId, {
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(await qPromise).toEqual({
      answered: true,
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingQuestions).toHaveLength(0);
  });
});
