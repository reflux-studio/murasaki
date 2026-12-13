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
  AuditService,
  CommentService,
  DesignSystemService,
  DraftService,
  GovernanceError,
  GovernanceService,
  ProjectService,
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

describe("Seam 2: ACP Stdio Client, 1:1 Draft Isolation, Permissions, Context Injection, Cancel & Full Loop (Ticket 13)", () => {
  it("discovers adapters, isolates ACP sessions 1:1 per Draft, forwards element/comment/screenshot/skill/MCP context, handles Allow/Reject permissions & cancelTurn, enforces FS sandbox boundaries, and completes Baseline Audit + Promote", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "acp-ds", name: "ACP Design System" });
    await dsService.release("acp-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "acp-app",
      name: "ACP App",
      designSystemId: "acp-ds",
    });

    const draftService = new DraftService({ homeDir, projectService });
    const draftA = await draftService.create("acp-app", { id: "draft-a", title: "Draft A" });
    const draftB = await draftService.create("acp-app", { id: "draft-b", title: "Draft B" });

    const commentService = new CommentService({ homeDir, draftService });
    const openComment = await commentService.create("acp-app", "draft-a", {
      route: "/",
      anchor: {
        selector: '[data-murasaki-component="button"]',
        componentName: "Button",
        productComponentId: "button",
        sourceFile: "src/pages/HomePage.tsx",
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
      draftService,
      adapterRegistry: registry,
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

    // 1. Project-scoped threads share permanent workspace root cwd; dynamic switchThreadDraft stays in-thread & parallel threads isolate sessions
    const workspaceRoot = projectService.homeStore.getProjectWorkspaceDir("acp-app");
    const sessionAInit = await acpManager.ensureSession({
      projectId: "acp-app",
      draftId: "draft-a",
      adapterId: "fake-acp",
    });
    expect(sessionAInit.cwd).toBe(workspaceRoot);
    expect(sessionAInit.boundDraftId).toBe("draft-a");

    // Switching bound draft on the active thread preserves the live session & emits a draft_switched marker
    const switchedToB = await acpManager.switchThreadDraft({
      projectId: "acp-app",
      draftId: "draft-b",
    });
    expect(switchedToB.snapshot?.sessionId).toBe(sessionAInit.sessionId);
    expect(switchedToB.snapshot?.boundDraftId).toBe("draft-b");
    expect(switchedToB.snapshot?.messages.some((m) => m.markerKind === "draft_switched")).toBe(
      true,
    );
    await acpManager.switchThreadDraft({
      projectId: "acp-app",
      draftId: "draft-a",
    });

    // Materialize thread A with first prompt so parallel thread B gets its own isolated threadId + session
    await acpManager.sendPrompt("Initialize thread A", {
      projectId: "acp-app",
      draftId: "draft-a",
    });
    const sessionA = acpManager.getSessionSnapshot("acp-app");
    if (!sessionA) throw new Error("Expected active sessionA snapshot");

    // Parallel thread on draft-b gets its own isolated ACP session on the same workspaceRoot cwd
    await acpManager.createThread({
      projectId: "acp-app",
      draftId: "draft-b",
      adapterId: "fake-acp",
    });
    const sessionB = await acpManager.ensureSession({
      projectId: "acp-app",
      draftId: "draft-b",
      adapterId: "fake-acp",
    });

    expect(sessionA.sessionId).not.toBe(sessionB.sessionId);
    expect(sessionB.cwd).toBe(workspaceRoot);
    expect(sessionB.boundDraftId).toBe("draft-b");

    // Switch back to thread A before running context/permission/FS checks on draft-a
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

    // 1b. Live model & reasoning effort switching via session/set_config_option
    const updatedSnap = await acpManager.setConfigOption({
      projectId: "acp-app",
      draftId: "draft-a",
      configId: "model",
      value: "fake-astra",
    });
    expect(updatedSnap.configOptions.find((o) => o.id === "model")?.currentValue).toBe(
      "fake-astra",
    );
    const updatedThought = await acpManager.setConfigOption({
      projectId: "acp-app",
      draftId: "draft-a",
      configId: "reasoning_effort",
      value: "high",
    });
    expect(
      updatedThought.configOptions.find((o) => o.id === "reasoning_effort")?.currentValue,
    ).toBe("high");

    // 2. Context forwarding: multi-selected elements + comments + screenshot + skill + MCP server
    const contextPayload = {
      projectId: "acp-app",
      draftId: "draft-a",
      route: "/",
      selectedElements: [
        {
          selector: '[data-murasaki-component="button"]',
          tagName: "button",
          componentName: "Button",
          productComponentId: "button",
          sourceFile: "src/pages/HomePage.tsx",
          sourceLine: 14,
          textSnippet: "Create Record",
          bounds: { x: 10, y: 10, width: 100, height: 32 },
        },
        {
          selector: "header > h1",
          tagName: "h1",
          componentName: "HomePage",
          sourceFile: "src/pages/HomePage.tsx",
          sourceLine: 8,
          textSnippet: "Overview",
          bounds: { x: 10, y: 0, width: 180, height: 28 },
        },
      ],
      comments: [openComment],
      screenshots: [{ viewport: "desktop", width: 1440, height: 900, filePath: screenshotPath }],
      skillHints: [{ id: "design-page", summary: "Query DS first" }],
    };

    const resContext = await acpManager.sendPrompt(
      "Inspect header button and create Req11 page",
      contextPayload,
    );
    expect(resContext.stopReason).toBe("end_turn");
    expect(resContext.message?.text).toContain("mcp=murasaki");
    expect(resContext.message?.text).toContain("attachments=1");
    expect(resContext.message?.text).toContain("Selected Elements (2)");
    expect(resContext.message?.text).toContain("src/pages/HomePage.tsx:14");
    expect(resContext.message?.text).toContain("src/pages/HomePage.tsx:8");
    expect(resContext.message?.text).toContain("Align CTA button with DesignSystem spacing");
    expect(resContext.message?.text).toContain("design-page");
    expect(observedEvents.some((e) => e.type === "chunk" && e.draftKey === "acp-app")).toBe(true);

    // 3. Interactive Permission ALLOW flow
    const allowPromptPromise = acpManager.sendPrompt("TRIGGER_PERMISSION allow me", {
      projectId: "acp-app",
      draftId: "draft-a",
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
    await acpManager.resolvePermission("acp-app", "draft-a", permEventAllow.permission.requestId, {
      optionId: "allow",
    });
    const allowRes = await allowPromptPromise;
    expect(allowRes.stopReason).toBe("end_turn");
    expect(allowRes.message?.text).toContain("[permission:allowed]");

    // 4. Interactive Permission REJECT flow
    const rejectPromptPromise = acpManager.sendPrompt("TRIGGER_PERMISSION reject me", {
      projectId: "acp-app",
      draftId: "draft-a",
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
    await acpManager.resolvePermission("acp-app", "draft-a", permEventReject.permission.requestId, {
      optionId: "reject",
    });
    const rejectRes = await rejectPromptPromise;
    expect(rejectRes.stopReason).toBe("end_turn");
    expect(rejectRes.message?.text).toContain("[permission:rejected]");

    // 5. Turn cancellation via session/cancel
    const cancelTurnPromise = acpManager.sendPrompt("SLOW_CANCEL interruptible task", {
      projectId: "acp-app",
      draftId: "draft-a",
    });
    await new Promise<void>((resolve) => {
      const unsub = acpManager.onEvent((ev) => {
        if (ev.type === "chunk" && ev.delta.includes("working...")) {
          unsub();
          resolve();
        }
      });
    });
    await acpManager.cancelTurn("acp-app", "draft-a");
    const cancelRes = await cancelTurnPromise;
    expect(cancelRes.stopReason).toBe("cancelled");

    // 6. Sandboxed FS write inside Draft worktree + CoT thought streaming + escape blocking + Baseline Audit + Promote
    const writeRes = await acpManager.sendPrompt(
      "TRIGGER_THOUGHT WRITE_DRAFT_FILE:drafts/draft-a/src/pages/Req11Page.tsx and WRITE_ESCAPE_FILE",
      {
        projectId: "acp-app",
        draftId: "draft-a",
        permissionMode: "auto",
      },
    );
    expect(writeRes.message?.thoughtText).toContain("Evaluating layout hierarchy...");
    expect(writeRes.message?.text).toContain("[fs:wrote:drafts/draft-a/src/pages/Req11Page.tsx]");
    expect(writeRes.message?.text).toContain("[fs:escape:BLOCKED]");
    expect(existsSync(path.join(draftA.worktreePath, "src", "pages", "Req11Page.tsx"))).toBe(true);
    expect(existsSync(path.resolve(workspaceRoot, "../../outside-escape.txt"))).toBe(false);

    // Draft B must remain untouched
    expect(existsSync(path.join(draftB.worktreePath, "src", "pages", "Req11Page.tsx"))).toBe(false);

    const auditService = new AuditService({ homeDir, projectService, draftService });
    const auditReport = await auditService.runAudit("acp-app", {
      draftId: "draft-a",
      runTypecheck: false,
    });
    expect(auditReport.passed).toBe(true);
    expect(auditReport.dsDelta.addedPages).toContain("src/pages/Req11Page.tsx");

    const governanceService = new GovernanceService({
      homeDir,
      designSystemService: dsService,
      projectService,
      draftService,
    });
    const prop = await governanceService.propose("acp-app", {
      draftId: "draft-a",
      kind: "ddr",
      scope: "design-system",
      title: "Req 11 page layout conformance",
      payload: {
        id: "ddr-011-req11",
        rationale: "Validated via ACP workflow and Baseline Audit.",
        decision: "Use Button primary action inside Req11Page main container.",
      },
    });
    const promoted = await governanceService.promote("acp-app", {
      proposalId: prop.id,
      draftId: "draft-a",
      releaseBump: "minor",
    });
    expect(promoted.designSystemRelease?.version).toBe("0.2.0");

    // Clean disposal removes all sessions cleanly
    await acpManager.disposeAll();
    expect(acpManager.getSessionSnapshot("acp-app")).toBeNull();
    const createdPage = await readFile(
      path.join(draftA.worktreePath, "src", "pages", "Req11Page.tsx"),
      "utf8",
    );
    expect(createdPage).toContain("Generated Req 11 Action");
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

    // Built-in codex & claude-code resolve natively (never via npx bridge packages)
    const builtinCodex = registry.discoverAdapters().find((a) => a.id === "codex");
    expect(builtinCodex?.protocol).toBe("codex-app-server");
    if (builtinCodex?.resolvedCommand) {
      expect(path.basename(builtinCodex.resolvedCommand)).toBe("codex");
    }

    // Custom npxFallback + canonical registry distribution resolve cleanly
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

    // Setup Project + Draft to test ensureSession error diagnostics
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "diag-ds", name: "Diag DS" });
    await dsService.release("diag-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "diag-app", name: "Diag App", designSystemId: "diag-ds" });
    const draftService = new DraftService({ homeDir, projectService });
    await draftService.create("diag-app", { id: "diag-draft", title: "Diag Draft" });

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

    const acpManager = new AcpSessionManager({ homeDir, draftService, adapterRegistry: registry });
    acpManagersToCleanup.push(acpManager);

    await expect(
      acpManager.ensureSession({
        projectId: "diag-app",
        draftId: "diag-draft",
        adapterId: "unavailable-test",
      }),
    ).rejects.toMatchObject({ code: "ACP_ADAPTER_UNAVAILABLE" });

    await expect(
      acpManager.ensureSession({
        projectId: "diag-app",
        draftId: "diag-draft",
        adapterId: "failing-test",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof GovernanceError &&
        err.code === "ACP_CONNECT_FAILED" &&
        err.message.includes("ACP stderr diagnostic boom"),
    );

    // Dead-session recovery: unexpected child SIGKILL cleans session so ensureSession reconnects cleanly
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
      draftId: "diag-draft",
      adapterId: "killable-fake",
    });
    const spawnedPid = Number(await readFile(pidFile, "utf8"));
    expect(spawnedPid).toBeGreaterThan(0);

    process.kill(spawnedPid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 150));

    const reconnectedSnap = await acpManager.ensureSession({
      projectId: "diag-app",
      draftId: "diag-draft",
      adapterId: "killable-fake",
    });
    expect(reconnectedSnap.sessionId).not.toBe(firstSnap.sessionId);
  });

  it("splits active assistant messages chronologically around mid-turn draft_opened markers and records ordered parts", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "split-ds", name: "Split DS" });
    await dsService.release("split-ds", { version: "0.1.0" });

    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({
      id: "split-app",
      name: "Split App",
      designSystemId: "split-ds",
    });
    const draftService = new DraftService({ homeDir, projectService });
    const createdDraft = await draftService.openDraft({
      kind: "project",
      assetId: "split-app",
      title: "补充登录态",
    });

    const signalFile = path.join(homeDir, "mid-turn-ready");
    const ackFile = path.join(homeDir, "mid-turn-ack");
    const splitAgentScript = path.join(homeDir, "split-acp-agent.mjs");
    const acpSdkHref = import.meta.resolve("@agentclientprotocol/sdk");
    await writeFile(
      splitAgentScript,
      `
import { existsSync, writeFileSync } from "node:fs";
import { Readable, Writable } from "node:stream";
import * as acp from ${JSON.stringify(acpSdkHref)};

acp.agent({ name: "split-agent" })
  .onRequest(acp.methods.agent.initialize, async () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { loadSession: false },
  }))
  .onRequest(acp.methods.agent.session.new, async () => ({
    sessionId: "split-sess-1",
    configOptions: [],
  }))
  .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Planning draft..." } },
    });
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: { sessionUpdate: "tool_call", toolCallId: "tc-pre", title: "Inspect", kind: "read", status: "completed" },
    });
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Opening draft now." } },
    });
    writeFileSync(${JSON.stringify(signalFile)}, "ready");
    while (!existsSync(${JSON.stringify(ackFile)})) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: { sessionUpdate: "tool_call", toolCallId: "tc-post", title: "WritePage", kind: "edit", status: "completed" },
    });
    await ctx.client.notify(acp.methods.client.session.update, {
      sessionId: ctx.params.sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Draft updated." } },
    });
    return { stopReason: "end_turn" };
  })
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`,
    );

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "split-fake",
      name: "Split Fake ACP",
      command: process.execPath,
      args: [splitAgentScript],
      description: "Mid-turn marker split test agent",
    });

    const acpManager = new AcpSessionManager({ homeDir, draftService, adapterRegistry: registry });
    acpManagersToCleanup.push(acpManager);

    const turnPromise = acpManager.sendPrompt("Please add login states", {
      projectId: "split-app",
      adapterId: "split-fake",
    });

    for (let i = 0; i < 100 && !existsSync(signalFile); i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(existsSync(signalFile)).toBe(true);

    await acpManager.handleDraftLifecycle({
      action: "opened",
      assetKind: "project",
      assetId: "split-app",
      draftId: createdDraft.id,
      title: createdDraft.title,
    });
    await writeFile(ackFile, "go");

    const turnRes = await turnPromise;
    expect(turnRes.stopReason).toBe("end_turn");

    const snap = acpManager.getSessionSnapshot("split-app");
    expect(snap).not.toBeNull();
    const msgs = snap?.messages ?? [];
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "system", "assistant"]);
    expect(msgs[1]?.parts?.map((p) => p.type)).toEqual(["thinking", "tool", "text"]);
    expect(msgs[2]?.markerKind).toBe("draft_opened");
    expect(msgs[2]?.markerMeta?.title).toBe("补充登录态");
    expect(msgs[3]?.parts?.map((p) => p.type)).toEqual(["tool", "text"]);
    expect(msgs[3]?.text).toContain("Draft updated.");
  });

  it("deduplicates inline approvals, aborts cleanly on AbortSignal, and resolves user questions", async () => {
    const homeDir = await createTempHome();
    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "ask-ds", name: "Ask DS" });
    await dsService.release("ask-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "ask-app", name: "Ask App", designSystemId: "ask-ds" });
    const draftService = new DraftService({ homeDir, projectService });
    const draft = await draftService.openDraft({
      kind: "project",
      assetId: "ask-app",
      title: "交互确认",
    });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Inline question & approval test",
    });

    const mgr = new AcpSessionManager({ homeDir, draftService, adapterRegistry: registry });
    acpManagersToCleanup.push(mgr);

    await mgr.ensureSession({
      projectId: "ask-app",
      draftId: draft.id,
      adapterId: "fake-acp",
    });

    const ac1 = new AbortController();
    const p1 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "finalize_draft",
      highImpact: true,
      rawInput: { assetId: "ask-app", draftId: draft.id },
      signal: ac1.signal,
    });
    const ac2 = new AbortController();
    const p2 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "finalize_draft",
      highImpact: true,
      rawInput: { assetId: "ask-app", draftId: draft.id },
      signal: ac2.signal,
    });

    // Superseding p1 cancels it automatically, leaving only 1 pending permission card
    expect(await p1).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(1);

    // Aborting ac2 removes the card cleanly without hanging
    ac2.abort();
    expect(await p2).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(0);

    // User question prompt resolves cleanly via resolveUserQuestion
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
    await mgr.resolveUserQuestion("ask-app", draft.id, pendingQ.requestId, {
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(await qPromise).toEqual({
      answered: true,
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingQuestions).toHaveLength(0);
  });
});
