import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AcpSessionEvent,
  AcpSessionManager,
  AgentAdapterRegistry,
  CommentService,
  evaluateToolPermissionGuard,
  GovernanceError,
  PageCheckService,
  TimelineService,
  WorkspaceService,
} from "../src/index.js";

const FAKE_ACP_AGENT = path.resolve(import.meta.dirname, "fixtures/fake-acp-agent.mjs");
const MCP_BIN_PATH = path.resolve(import.meta.dirname, "../../mcp/dist/bin.js");
const requireFromTest = createRequire(import.meta.url);

const tempHomes: string[] = [];
const acpManagersToCleanup: AcpSessionManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-acp-e2e-"));
  tempHomes.push(dir);
  return dir;
}

function waitForPermissionEvent(
  manager: AcpSessionManager,
  predicate: (event: Extract<AcpSessionEvent, { type: "permission_requested" }>) => boolean,
): Promise<Extract<AcpSessionEvent, { type: "permission_requested" }>> {
  return new Promise((resolve) => {
    const unsub = manager.onEvent((ev) => {
      if (ev.type === "permission_requested" && predicate(ev)) {
        unsub();
        resolve(ev);
      }
    });
  });
}

function buildFakeProtoAcpScript(): string {
  const sdkPath = requireFromTest.resolve("@agentclientprotocol/sdk");
  const sdkUrl = pathToFileURL(sdkPath).href;
  return `#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import * as acp from ${JSON.stringify(sdkUrl)};

const sessions = new Map();

async function sendText(client, sessionId, text) {
  await client.notify(acp.methods.client.session.update, {
    sessionId,
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  });
}

acp
  .agent({ name: "murasaki-proto-acp" })
  .onRequest(acp.methods.agent.initialize, async () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: { loadSession: false, promptCapabilities: { image: true } },
  }))
  .onRequest(acp.methods.agent.session.new, async (ctx) => {
    const sessionId = "proto-sess-" + randomUUID().slice(0, 8);
    const configOptions = [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "proto-sol",
        options: [
          { value: "proto-sol", name: "Proto Sol" },
          { value: "proto-astra", name: "Proto Astra" },
        ],
      },
      {
        id: "reasoning_effort",
        name: "Reasoning",
        category: "thought_level",
        type: "select",
        currentValue: "medium",
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      },
    ];
    sessions.set(sessionId, { cwd: ctx.params.cwd, configOptions });
    return { sessionId, configOptions };
  })
  .onRequest(acp.methods.agent.session.setConfigOption, async (ctx) => {
    const session = sessions.get(ctx.params.sessionId);
    if (!session) throw new Error("Unknown session " + ctx.params.sessionId);
    session.configOptions = session.configOptions.map((opt) =>
      opt.id === ctx.params.configId ? { ...opt, currentValue: ctx.params.value } : opt,
    );
    return { configOptions: session.configOptions };
  })
  .onRequest(acp.methods.agent.session.prompt, async (ctx) => {
    const session = sessions.get(ctx.params.sessionId);
    if (!session) throw new Error("Unknown session " + ctx.params.sessionId);
    const blocks = Array.isArray(ctx.params.prompt) ? ctx.params.prompt : [];
    const promptText = blocks
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\\n");
    const imageCount = blocks.filter((b) => b.type === "image").length;
    await sendText(
      ctx.client,
      ctx.params.sessionId,
      "[proto-acp] cwd=" + session.cwd + " imgs=" + imageCount,
    );

    if (promptText.includes("TRIGGER_SUBAGENT")) {
      const toolCallId = "call_sub_" + randomUUID().slice(0, 6);
      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId,
          title: "Agent",
          kind: "tool",
          status: "pending",
          rawInput: { subagent_type: "Design Director", description: "Audit page" },
        },
      });
      await sendText(ctx.client, ctx.params.sessionId, "[subagent:sent]");
    }

    if (promptText.includes("TRIGGER_PERMISSION")) {
      const isPublish = promptText.includes("TRIGGER_PERMISSION_REJECT");
      const title = isPublish
        ? "murasaki:murasaki_ds_publish"
        : "mcp__murasaki__murasaki_commit";
      const toolCallId = "call_perm_" + randomUUID().slice(0, 6);
      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: { sessionUpdate: "tool_call", toolCallId, title, kind: "execute", status: "pending" },
      });
      const permission = await ctx.client.request(acp.methods.client.session.requestPermission, {
        sessionId: ctx.params.sessionId,
        toolCall: { toolCallId, title, kind: "execute", status: "pending" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      const outcome =
        permission.outcome.outcome === "selected"
          ? permission.outcome.optionId
          : permission.outcome.outcome;
      await sendText(ctx.client, ctx.params.sessionId, "[permission-outcome:" + outcome + "]");
    }

    await sendText(ctx.client, ctx.params.sessionId, "[proto-echo] " + promptText.slice(0, 120));
    return { stopReason: "end_turn" };
  })
  .onNotification(acp.methods.agent.session.cancel, async () => {})
  .connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`;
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
  it("discovers adapters, forwards element/comment/screenshot/skill/MCP context, handles workspace edit permissions & cancelTurn, enforces FS sandbox boundaries, and runs PageCheck + Timeline commit", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    const ws = await workspaceService.init({ id: "acp-app", name: "ACP App" });
    await workspaceService.createApp("acp-app", { id: "main", name: "ACP App" });
    const timelineService = new TimelineService({ homeDir, workspaceService });
    await timelineService.commitMilestone({
      workspaceId: "acp-app",
      type: "milestone",
      title: "Add main app",
      summary: "Initial main app scaffold.",
    });

    const commentService = new CommentService({ homeDir, workspaceService });
    const openComment = await commentService.create("acp-app", {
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
      workspaceService,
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

    const workspaceRoot = workspaceService.homeStore.getWorkspaceDir("acp-app");
    const sessionAInit = await acpManager.ensureSession({
      workspaceId: "acp-app",
      adapterId: "fake-acp",
    });
    expect(sessionAInit.cwd).toBe(workspaceRoot);

    await acpManager.sendPrompt("Initialize thread A", {
      workspaceId: "acp-app",
    });
    const sessionA = acpManager.getSessionSnapshot("acp-app");
    if (!sessionA) throw new Error("Expected active sessionA snapshot");

    // Parallel thread gets its own isolated ACP session on the same workspaceRoot cwd
    await acpManager.createThread({
      workspaceId: "acp-app",
      adapterId: "fake-acp",
    });
    const sessionB = await acpManager.ensureSession({
      workspaceId: "acp-app",
      adapterId: "fake-acp",
    });

    expect(sessionA.sessionId).not.toBe(sessionB.sessionId);
    expect(sessionB.cwd).toBe(workspaceRoot);

    await acpManager.switchThread({
      workspaceId: "acp-app",
      threadId: sessionA.threadId,
    });
    expect(sessionA.configOptions.find((o) => o.category === "model")?.currentValue).toBe(
      "fake-sol",
    );
    expect(sessionA.configOptions.find((o) => o.category === "thought_level")?.currentValue).toBe(
      "medium",
    );

    const updatedSnap = await acpManager.setConfigOption({
      workspaceId: "acp-app",
      configId: "model",
      value: "fake-astra",
    });
    expect(updatedSnap.configOptions.find((o) => o.id === "model")?.currentValue).toBe(
      "fake-astra",
    );
    const updatedThought = await acpManager.setConfigOption({
      workspaceId: "acp-app",
      configId: "reasoning_effort",
      value: "high",
    });
    expect(
      updatedThought.configOptions.find((o) => o.id === "reasoning_effort")?.currentValue,
    ).toBe("high");

    // Context forwarding: multi-selected elements + comments + screenshot + skill + MCP server
    const contextPayload = {
      workspaceId: "acp-app",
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
    expect(observedEvents.some((e) => e.type === "chunk" && e.workspaceId === "acp-app")).toBe(
      true,
    );

    // Regular workspace writes are auto-allowed without prompting (no legacy permission-mode gate)
    const autoAllowRes = await acpManager.sendPrompt("TRIGGER_PERMISSION allow me", {
      workspaceId: "acp-app",
    });
    expect(autoAllowRes.stopReason).toBe("end_turn");
    expect(autoAllowRes.message?.text).toContain("[permission:allowed]");
    expect(acpManager.getSessionSnapshot("acp-app")?.pendingPermissions).toHaveLength(0);

    // Turn cancellation via session/cancel
    const cancelTurnPromise = acpManager.sendPrompt("SLOW_CANCEL interruptible task", {
      workspaceId: "acp-app",
    });
    await new Promise<void>((resolve) => {
      const unsub = acpManager.onEvent((ev) => {
        if (ev.type === "chunk" && ev.delta.includes("working...")) {
          unsub();
          resolve();
        }
      });
    });
    await acpManager.cancelTurn("acp-app");
    const cancelRes = await cancelTurnPromise;
    expect(cancelRes.stopReason).toBe("cancelled");

    // Sandboxed FS write inside workspace root + CoT thought streaming + escape blocking + PageCheck + Timeline commit
    const writeRes = await acpManager.sendPrompt(
      "TRIGGER_THOUGHT WRITE_DRAFT_FILE:apps/main/src/pages/Req11Page.tsx and WRITE_ESCAPE_FILE",
      {
        workspaceId: "acp-app",
      },
    );
    expect(writeRes.message?.thoughtText).toContain("Evaluating layout hierarchy...");
    expect(writeRes.message?.text).toContain("[fs:wrote:apps/main/src/pages/Req11Page.tsx]");
    expect(writeRes.message?.text).toContain("[fs:escape:BLOCKED]");
    expect(
      existsSync(path.join(ws.sandboxPath, "apps", "main", "src", "pages", "Req11Page.tsx")),
    ).toBe(true);
    expect(existsSync(path.resolve(workspaceRoot, "../../outside-escape.txt"))).toBe(false);

    const pageCheckService = new PageCheckService({ homeDir, workspaceService });
    const checkReport = await pageCheckService.checkPage({
      workspaceId: "acp-app",
      skipRuntime: true,
      runTypecheck: false,
    });
    expect(checkReport.floor.syntaxErrors).toEqual([]);
    expect(checkReport.delta.changedPages).toContain("apps/main/src/pages/Req11Page.tsx");

    const committed = await timelineService.commitMilestone({
      workspaceId: "acp-app",
      type: "page",
      title: "Add Req11Page",
      summary: "Implemented Req11Page with primary Button CTA.",
    });
    expect(committed.type).toBe("page");
    expect(committed.title).toBe("Add Req11Page");

    await acpManager.disposeAll();
    expect(acpManager.getSessionSnapshot("acp-app")).toBeNull();
    const createdPage = await readFile(
      path.join(ws.sandboxPath, "apps", "main", "src", "pages", "Req11Page.tsx"),
      "utf8",
    );
    expect(createdPage).toContain("Generated Req 11 Action");
  });

  it("enforces TC-05 workspace sandbox boundaries, protected metadata paths, symlink escape, high-impact MCP prompts, and read-only tool allowances", async () => {
    const homeDir = await createTempHome();
    const wsDir = path.join(homeDir, "workspaces", "ws-guard");
    await mkdir(wsDir, { recursive: true });
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), "murasaki-outside-"));
    tempHomes.push(outsideDir);
    await symlink(outsideDir, path.join(wsDir, "evil-link"), "dir");

    const policy = {
      workspaceRoot: wsDir,
      allowedReadRoots: [wsDir],
      allowedWriteRoots: [wsDir],
      murasakiHomeDir: homeDir,
    };

    // Normal workspace writes are allowed through all common path parameter names
    for (const param of ["path", "target_file", "cwd", "dest"]) {
      const allowed = evaluateToolPermissionGuard(
        {
          title: "write_file",
          kind: "edit",
          rawInput: {
            [param]: path.join(wsDir, "apps", "main", "src", "pages", "Home.tsx"),
          },
        },
        policy,
        wsDir,
      );
      expect(allowed, `regular workspace write via ${param}`).toEqual({ action: "allow" });
    }
    const relativeAllowed = evaluateToolPermissionGuard(
      {
        title: "edit_file",
        kind: "edit",
        rawInput: { path: "apps/main/src/pages/Home.tsx" },
      },
      policy,
      wsDir,
    );
    expect(relativeAllowed).toEqual({ action: "allow" });

    // Symlink escape pointing outside the workspace is denied after realpath canonicalization
    for (const target of ["evil-link/hack.txt", path.join(wsDir, "evil-link", "hack.txt")]) {
      const symlinkDecision = evaluateToolPermissionGuard(
        {
          title: "write_file",
          kind: "edit",
          rawInput: { path: target },
        },
        policy,
        wsDir,
      );
      expect(symlinkDecision, `symlink escape ${target}`).toMatchObject({
        action: "deny",
        code: "OUTSIDE_WORKSPACE",
      });
    }

    // Protected metadata, traversal, and global read-only registry writes are denied for target_file / cwd / dest
    const protectedTargets = [
      ".git/config",
      ".murasaki/x.json",
      "apps/../.murasaki/x",
      path.join(homeDir, "registry", "design-systems", "a", "0.1.0", "ds.json"),
    ];
    for (const param of ["target_file", "cwd", "dest"]) {
      for (const target of protectedTargets) {
        const denied = evaluateToolPermissionGuard(
          {
            title: "write_file",
            kind: "edit",
            rawInput: { [param]: target },
          },
          policy,
          wsDir,
        );
        expect(denied, `${param}=${target}`).toMatchObject({
          action: "deny",
          code: "OUTSIDE_WORKSPACE",
        });
      }
    }

    // High-impact MCP tools always require inline human confirmation across bare/prefixed names
    for (const title of [
      "murasaki_commit",
      "mcp__murasaki__murasaki_commit",
      "murasaki:murasaki_ds_publish",
    ]) {
      const decision = evaluateToolPermissionGuard({ title }, policy, wsDir);
      expect(decision, title).toMatchObject({ action: "prompt", highImpact: true });
      expect(decision.action).not.toBe("deny");
    }

    // Read-only MCP inspection/query tools are auto-allowed
    for (const title of ["murasaki_ds_query", "preview_console"]) {
      const decision = evaluateToolPermissionGuard({ title }, policy, wsDir);
      expect(decision, title).toEqual({ action: "allow" });
    }

    // No legacy ask-mode branch remains in the sandbox guard
    const legacyBranchSymbol = ["ASK", "MODE"].join("_");
    const legacyPermissionField = ["permission", "Mode"].join("");
    const guardSource = await readFile(
      path.resolve(import.meta.dirname, "../src/acp/sandbox-guard.ts"),
      "utf8",
    );
    expect(guardSource).not.toContain(legacyBranchSymbol);
    expect(guardSource).not.toContain(legacyPermissionField);
  });

  it("handles interactive ACP permission pause/resume, high-impact MCP approvals, image blocks, and native subagents", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "proto-app", name: "Proto App" });
    const binDir = path.join(homeDir, "bin");
    await mkdir(binDir, { recursive: true });
    const scriptPath = path.join(binDir, "fake-proto-acp.mjs");
    await writeFile(scriptPath, buildFakeProtoAcpScript(), "utf8");
    await chmod(scriptPath, 0o755);

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp-proto",
      name: "Fake Proto ACP",
      command: process.execPath,
      args: [scriptPath],
      description: "Deterministic ACP agent with image blocks, subagents, and approvals",
    });

    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    acpManagersToCleanup.push(mgr);
    await mgr.ensureSession({ workspaceId: "proto-app", adapterId: "fake-acp-proto" });

    // Native image ContentBlock forwarded when the agent advertises promptCapabilities.image
    const imagePath = path.join(homeDir, "mockup.png");
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const imageRes = await mgr.sendPrompt("Inspect the attached mockup", {
      workspaceId: "proto-app",
      attachments: [
        {
          id: "att-1",
          name: "mockup.png",
          kind: "image",
          mimeType: "image/png",
          path: imagePath,
        },
      ],
    });
    expect(imageRes.message?.text).toContain("[proto-acp]");
    expect(imageRes.message?.text).toContain("imgs=1");

    // Native subagent tool calls surface as kind: "subagent" with a role title
    const subRes = await mgr.sendPrompt("TRIGGER_SUBAGENT audit the page", {
      workspaceId: "proto-app",
    });
    expect(subRes.message?.text).toContain("[subagent:sent]");
    const lastAssistant = mgr
      .getSessionSnapshot("proto-app")
      ?.messages.filter((m) => m.role === "assistant")
      .at(-1);
    const subTool = lastAssistant?.toolCalls?.find((t) => t.kind === "subagent");
    expect(subTool?.title).toBe("Subagent · Design Director");

    // High-impact murasaki_commit via prefixed ACP permission pauses and resumes on allow
    const allowEventPromise = waitForPermissionEvent(
      mgr,
      (ev) => ev.workspaceId === "proto-app" && ev.permission.highImpact === true,
    );
    let allowSettled = false;
    const allowPromptPromise = mgr
      .sendPrompt("TRIGGER_PERMISSION allow commit", { workspaceId: "proto-app" })
      .then((res) => {
        allowSettled = true;
        return res;
      });
    const allowEvent = await allowEventPromise;
    expect(allowEvent.permission.title).toContain("murasaki_commit");
    expect(allowEvent.permission.highImpact).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(allowSettled).toBe(false);
    expect(mgr.getSessionSnapshot("proto-app")?.pendingPermissions).toHaveLength(1);
    await mgr.resolvePermission("proto-app", allowEvent.permission.requestId, {
      optionId: "allow",
    });
    const allowRes = await allowPromptPromise;
    expect(allowRes.message?.text).toContain("[permission-outcome:allow]");
    expect(mgr.getSessionSnapshot("proto-app")?.pendingPermissions).toHaveLength(0);

    // High-impact murasaki_ds_publish pauses and resumes on reject
    const rejectEventPromise = waitForPermissionEvent(
      mgr,
      (ev) =>
        ev.workspaceId === "proto-app" &&
        ev.permission.highImpact === true &&
        ev.permission.title.includes("murasaki_ds_publish"),
    );
    const rejectPromptPromise = mgr.sendPrompt("TRIGGER_PERMISSION_REJECT publish", {
      workspaceId: "proto-app",
    });
    const rejectEvent = await rejectEventPromise;
    expect(rejectEvent.permission.title).toContain("murasaki:murasaki_ds_publish");
    await mgr.resolvePermission("proto-app", rejectEvent.permission.requestId, {
      optionId: "reject",
    });
    const rejectRes = await rejectPromptPromise;
    expect(rejectRes.message?.text).toContain("[permission-outcome:reject]");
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

    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "diag-app", name: "Diag App" });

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
      workspaceService,
      adapterRegistry: registry,
    });
    acpManagersToCleanup.push(acpManager);

    await expect(
      acpManager.ensureSession({
        workspaceId: "diag-app",
        adapterId: "unavailable-test",
      }),
    ).rejects.toMatchObject({ code: "ACP_ADAPTER_UNAVAILABLE" });

    await expect(
      acpManager.ensureSession({
        workspaceId: "diag-app",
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
      workspaceId: "diag-app",
      adapterId: "killable-fake",
    });
    const spawnedPid = Number(await readFile(pidFile, "utf8"));
    expect(spawnedPid).toBeGreaterThan(0);

    process.kill(spawnedPid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 150));

    const reconnectedSnap = await acpManager.ensureSession({
      workspaceId: "diag-app",
      adapterId: "killable-fake",
    });
    expect(reconnectedSnap.sessionId).not.toBe(firstSnap.sessionId);
  });

  it("deduplicates inline approvals, aborts cleanly on AbortSignal, resumes approvals, and resolves user questions", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "ask-app", name: "Ask App" });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Inline question & approval test",
    });

    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    acpManagersToCleanup.push(mgr);

    await mgr.ensureSession({
      workspaceId: "ask-app",
      adapterId: "fake-acp",
    });

    const ac1 = new AbortController();
    const p1 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "commit_milestone",
      highImpact: true,
      rawInput: { workspaceId: "ask-app" },
      signal: ac1.signal,
    });
    const ac2 = new AbortController();
    const p2 = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "commit_milestone",
      highImpact: true,
      rawInput: { workspaceId: "ask-app" },
      signal: ac2.signal,
    });

    expect(await p1).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(1);

    ac2.abort();
    expect(await p2).toMatchObject({ approved: false });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(0);

    // High-impact commit approval pauses and resumes with approval
    const commitPromise = mgr.requestInlineApproval("ask-app", {
      title: "确认定稿",
      kind: "commit_milestone",
      highImpact: true,
      rawInput: { workspaceId: "ask-app" },
    });
    let commitSettled = false;
    commitPromise.then(() => {
      commitSettled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(commitSettled).toBe(false);
    const pendingCommit = mgr.getSessionSnapshot("ask-app")?.pendingPermissions[0];
    expect(pendingCommit?.highImpact).toBe(true);
    if (!pendingCommit) throw new Error("Expected pending commit approval");
    await mgr.resolvePermission("ask-app", pendingCommit.requestId, { optionId: "approve" });
    expect(await commitPromise).toEqual({ approved: true });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingPermissions).toHaveLength(0);

    // High-impact DS publish approval pauses and resumes with denial
    const publishPromise = mgr.requestInlineApproval("ask-app", {
      title: "确认发版",
      kind: "ds_publish",
      highImpact: true,
      rawInput: { workspaceId: "ask-app" },
    });
    const pendingPublish = mgr.getSessionSnapshot("ask-app")?.pendingPermissions[0];
    if (!pendingPublish) throw new Error("Expected pending publish approval");
    await mgr.resolvePermission("ask-app", pendingPublish.requestId, { optionId: "deny" });
    expect(await publishPromise).toMatchObject({ approved: false });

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
    await mgr.resolveUserQuestion("ask-app", pendingQ.requestId, {
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(await qPromise).toEqual({
      answered: true,
      answers: [{ questionId: "dir", selectedLabels: ["Editorial"] }],
    });
    expect(mgr.getSessionSnapshot("ask-app")?.pendingQuestions).toHaveLength(0);
  });
  it("stores per-thread adapter/model/effort preferences on agent_threads without ::t- keys in agent_sessions (TC-03)", async () => {
    const homeDir = await createTempHome();
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "thread-pref-app", name: "Thread Pref App" });

    const registry = new AgentAdapterRegistry();
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Fake ACP agent for thread preference persistence",
    });
    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    acpManagersToCleanup.push(mgr);

    await mgr.ensureSession({ workspaceId: "thread-pref-app", adapterId: "fake-acp" });
    await mgr.sendPrompt("Initialize thread A", { workspaceId: "thread-pref-app" });
    const threadA = mgr.getSessionSnapshot("thread-pref-app")?.threadId;
    expect(threadA).toMatch(/::t-/);
    if (!threadA) throw new Error("Expected thread A");
    await mgr.setConfigOption({
      workspaceId: "thread-pref-app",
      configId: "model",
      value: "fake-astra",
    });
    await mgr.setConfigOption({
      workspaceId: "thread-pref-app",
      configId: "reasoning_effort",
      value: "high",
    });

    await mgr.createThread({ workspaceId: "thread-pref-app", adapterId: "fake-acp" });
    await mgr.ensureSession({ workspaceId: "thread-pref-app", adapterId: "fake-acp" });
    await mgr.sendPrompt("Initialize thread B", { workspaceId: "thread-pref-app" });
    const threadB = mgr.getSessionSnapshot("thread-pref-app")?.threadId;
    expect(threadB).toMatch(/::t-/);
    expect(threadB).not.toBe(threadA);
    if (!threadB) throw new Error("Expected thread B");
    await mgr.setConfigOption({
      workspaceId: "thread-pref-app",
      configId: "model",
      value: "fake-sol",
    });
    await mgr.setConfigOption({
      workspaceId: "thread-pref-app",
      configId: "reasoning_effort",
      value: "low",
    });

    // Cold restart: thread preferences must restore from agent_threads, not agent_sessions.
    await mgr.disposeAll();
    const registry2 = new AgentAdapterRegistry();
    registry2.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Fake ACP agent for thread preference persistence",
    });
    const mgr2 = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry2 });
    acpManagersToCleanup.push(mgr2);

    const restoredBInitial = await mgr2.loadPersistedSession("thread-pref-app");
    expect(restoredBInitial?.threadId).toBe(threadB);
    expect(restoredBInitial?.activeModel).toBe("fake-sol");
    expect(restoredBInitial?.activeEffort).toBe("low");

    await mgr2.switchThread({ workspaceId: "thread-pref-app", threadId: threadA });
    const restoredA = await mgr2.loadPersistedSession("thread-pref-app");
    expect(restoredA?.threadId).toBe(threadA);
    expect(restoredA?.adapterId).toBe("fake-acp");
    expect(restoredA?.activeModel).toBe("fake-astra");
    expect(restoredA?.activeEffort).toBe("high");

    await mgr2.switchThread({ workspaceId: "thread-pref-app", threadId: threadB });
    const restoredB = await mgr2.loadPersistedSession("thread-pref-app");
    expect(restoredB?.threadId).toBe(threadB);
    expect(restoredB?.activeModel).toBe("fake-sol");
    expect(restoredB?.activeEffort).toBe("low");

    const db = new DatabaseSync(path.join(homeDir, "state", "murasaki.db"));
    const sessionRows = db.prepare("SELECT workspace_id FROM agent_sessions").all() as Array<{
      workspace_id?: string;
    }>;
    db.close();
    expect(sessionRows.length).toBeGreaterThan(0);
    expect(sessionRows.every((row) => !String(row.workspace_id).includes("::t-"))).toBe(true);
    expect(sessionRows.some((row) => row.workspace_id === "thread-pref-app")).toBe(true);
  });
});
