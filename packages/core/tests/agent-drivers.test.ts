import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AcpSessionEvent,
  AcpSessionManager,
  AgentAdapterRegistry,
  buildContextualPrompt,
  classifySubagentToolCall,
  getDefaultExtraBinDirs,
  WorkspaceService,
} from "../src/index.js";
import { createWorkspaceGitignore } from "../src/workspace/templates.js";

const FAKE_ACP_AGENT = path.resolve(import.meta.dirname, "fixtures/fake-acp-agent.mjs");
const requireFromTest = createRequire(import.meta.url);

const tempHomes: string[] = [];
const managersToCleanup: AcpSessionManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-drivers-"));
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

afterEach(async () => {
  while (managersToCleanup.length > 0) {
    const mgr = managersToCleanup.pop();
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

async function writeFakeCodexScript(binDir: string, pidLogPath: string): Promise<string> {
  const scriptPath = path.join(binDir, "codex");
  const script = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");

if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.167.1\\n");
  process.exit(0);
}

appendFileSync(${JSON.stringify(pidLogPath)}, String(process.pid) + "\\n");

let buf = "";
let nextThread = 1;
let nextServerReq = 9000;
const pendingApprovals = new Map();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let idx;
  while ((idx = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { userAgent: "murasaki/0.167.1 (Mac OS; arm64)" } });
    } else if (msg.method === "account/read") {
      send({ jsonrpc: "2.0", id: msg.id, result: { account: { type: "chatgpt", email: "dev@example.com", planType: "plus" }, requiresOpenaiAuth: true } });
    } else if (msg.method === "model/list") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          data: [
            {
              id: "gpt-6.1-sol",
              model: "gpt-6.1-sol",
              displayName: "GPT-6.1-Sol",
              description: "Workhorse model",
              isDefault: true,
              defaultReasoningEffort: "medium",
              supportedReasoningEfforts: [
                { reasoningEffort: "low", description: "Fast" },
                { reasoningEffort: "medium", description: "Balanced" },
                { reasoningEffort: "high", description: "Deep" },
              ],
              inputModalities: ["text", "image"],
            },
            {
              id: "gpt-6-astra",
              model: "gpt-6-astra",
              displayName: "GPT-6-Astra",
              description: "Frontier model",
              defaultReasoningEffort: "high",
              supportedReasoningEfforts: [
                { reasoningEffort: "medium", description: "Balanced" },
                { reasoningEffort: "high", description: "Deep" },
                { reasoningEffort: "ultra", description: "Maximum" },
              ],
            },
          ],
        },
      });
    } else if (msg.method === "thread/start") {
      const tid = "codex-thread-" + nextThread++;
      send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: tid, cwd: msg.params?.cwd } } });
    } else if (msg.method === "thread/resume") {
      send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: msg.params.threadId, cwd: msg.params?.cwd } } });
    } else if (msg.method === "turn/start") {
      const threadId = msg.params.threadId;
      const turnId = "turn-" + Math.random().toString(36).slice(2, 8);
      send({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: turnId } } });
      send({ jsonrpc: "2.0", method: "turn/started", params: { threadId, turn: { id: turnId } } });

      const textInput = (msg.params.input || []).find((i) => i.type === "text")?.text || "";
      const effectiveText = textInput.split("--- End Handoff ---").pop() || textInput;
      const imgCount = (msg.params.input || []).filter((i) => i.type === "localImage").length;

      if (effectiveText.includes("TRIGGER_HIGH_IMPACT")) {
        const reqId = nextServerReq++;
        const command = effectiveText.includes("HIGH_IMPACT_PUBLISH")
          ? "murasaki_ds_publish"
          : "murasaki_commit";
        pendingApprovals.set(reqId, { threadId, turnId, model: msg.params.model });
        send({
          jsonrpc: "2.0",
          id: reqId,
          method: "item/commandExecution/requestApproval",
          params: { threadId, itemId: "item-hi-1", command },
        });
      } else if (effectiveText.includes("TRIGGER_SUBAGENT")) {
        send({
          jsonrpc: "2.0",
          method: "item/started",
          params: {
            threadId,
            item: {
              id: "tc-sub-1",
              type: "collabAgentToolCall",
              tool: "spawn_agent",
              title: "Design Director",
              prompt: "Audit page",
            },
          },
        });
        send({
          jsonrpc: "2.0",
          method: "item/completed",
          params: {
            threadId,
            item: {
              id: "tc-sub-1",
              type: "collabAgentToolCall",
              tool: "spawn_agent",
              title: "Design Director",
              prompt: "Audit page",
              status: "completed",
            },
          },
        });
        send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { threadId, delta: "[subagent:sent]" } });
        send({ jsonrpc: "2.0", method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      } else if (effectiveText.includes("TRIGGER_APPROVAL")) {
        const reqId = nextServerReq++;
        pendingApprovals.set(reqId, { threadId, turnId, model: msg.params.model });
        send({
          jsonrpc: "2.0",
          id: reqId,
          method: "item/commandExecution/requestApproval",
          params: { threadId, itemId: "item-cmd-1", command: "pnpm check" },
        });
      } else if (effectiveText.includes("SLOW_INTERRUPT")) {
        send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { threadId, delta: "working..." } });
      } else if (effectiveText.includes("FAIL_TURN")) {
        send({
          jsonrpc: "2.0",
          method: "turn/completed",
          params: {
            threadId,
            turn: {
              id: turnId,
              status: "failed",
              error: { message: "Simulated Codex failure" },
            },
          },
        });
      } else {
        send({
          jsonrpc: "2.0",
          method: "item/started",
          params: { threadId, item: { id: "tc-codex-1", type: "commandExecution", command: "ls" } },
        });
        send({
          jsonrpc: "2.0",
          method: "item/completed",
          params: { threadId, item: { id: "tc-codex-1", type: "commandExecution", command: "ls", status: "completed" } },
        });
        send({
          jsonrpc: "2.0",
          method: "item/agentMessage/delta",
          params: {
            threadId,
            delta: "[codex thread=" + threadId + " model=" + (msg.params.model || "default") + " effort=" + (msg.params.effort || "default") + " imgs=" + imgCount + "] " + textInput.slice(0, 120),
          },
        });
        send({ jsonrpc: "2.0", method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      }
    } else if (msg.method === "turn/interrupt") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      send({
        jsonrpc: "2.0",
        method: "turn/completed",
        params: { threadId: msg.params.threadId, turn: { id: msg.params.turnId, status: "interrupted" } },
      });
    } else if (!msg.method && msg.id && pendingApprovals.has(msg.id)) {
      const ctx = pendingApprovals.get(msg.id);
      pendingApprovals.delete(msg.id);
      send({
        jsonrpc: "2.0",
        method: "item/agentMessage/delta",
        params: { threadId: ctx.threadId, delta: "[approval:" + (msg.result?.decision || "unknown") + "]" },
      });
      send({
        jsonrpc: "2.0",
        method: "turn/completed",
        params: { threadId: ctx.threadId, turn: { id: ctx.turnId, status: "completed" } },
      });
    }
  }
});
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
  return scriptPath;
}

async function writeFakePiScript(binDir: string): Promise<string> {
  const scriptPath = path.join(binDir, "pi");
  const script = `#!/usr/bin/env node
if (process.argv.includes("--version")) {
  process.stdout.write("0.55.2\\n");
  process.exit(0);
}
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let idx;
  while ((idx = buf.indexOf("\\n")) !== -1) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    const cmd = JSON.parse(line);
    if (cmd.type === "prompt") {
      // Include literal U+2028 inside JSON string to verify strict LF framing
      process.stdout.write(JSON.stringify({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "Pi says\\u2028hello: " + cmd.message.slice(0, 40) }
      }) + "\\n");
      process.stdout.write(JSON.stringify({ type: "agent_end" }) + "\\n");
    } else if (cmd.type === "abort") {
      process.stdout.write(JSON.stringify({ type: "agent_end" }) + "\\n");
    }
  }
});
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
  return scriptPath;
}

async function writeFakeClaudeScript(binDir: string, argvLogPath: string): Promise<string> {
  const scriptPath = path.join(binDir, "claude");
  const script = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");

if (process.argv.includes("--version")) {
  process.stdout.write("2.1.4 (Claude Code)\\n");
  process.exit(0);
}

appendFileSync(${JSON.stringify(argvLogPath)}, JSON.stringify(process.argv.slice(2)) + "\\n");

let input = "";
process.stdin.on("data", (chunk) => {
  input += chunk.toString("utf8");
});
process.stdin.on("end", () => {
  let effective = input.trim();
  let imageCount = 0;
  try {
    const parsed = JSON.parse(input);
    if (parsed && parsed.type === "user" && parsed.message && Array.isArray(parsed.message.content)) {
      imageCount = parsed.message.content.filter((b) => b && b.type === "image").length;
      effective = parsed.message.content
        .filter((b) => b && b.type === "text")
        .map((b) => b.text)
        .join("\\n");
    }
  } catch {
    // plain text input
  }
  effective = (effective.split("--- End Handoff ---").pop() || effective).trim();
  process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "claude-sess-42" }) + "\\n");
  if (effective.includes("TRIGGER_SUBAGENT")) {
    process.stdout.write(JSON.stringify({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "claude-sub-1",
            name: "Agent",
            input: { subagent_type: "Design Director", description: "Audit page" },
          },
        ],
      },
    }) + "\\n");
  }
  process.stdout.write(JSON.stringify({
    type: "stream_event",
    session_id: "claude-sess-42",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: "Claude reply: " + effective.slice(0, 40) + " imgs=" + imageCount } }
  }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "result", session_id: "claude-sess-42", is_error: false }) + "\\n");
});
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
  return scriptPath;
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
      await ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "call_sub_" + randomUUID().slice(0, 6),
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

describe("Native 4-driver Agent Core, Probe Cache, Pooling & Cross-Harness Handoff", () => {
  it("shares one codex app-server across threads, probes models, skips disabled adapters, and resumes persisted history", async () => {
    const homeDir = await createTempHome();
    const binDir = path.join(homeDir, "bin");
    const pidLogPath = path.join(homeDir, "codex-pids.log");
    const claudeArgvLog = path.join(homeDir, "claude-argv.log");

    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "drv-app", name: "Drivers App" });
    await mkdir(binDir, { recursive: true });
    await writeFakeCodexScript(binDir, pidLogPath);
    await writeFakePiScript(binDir);
    await writeFakeClaudeScript(binDir, claudeArgvLog);

    const registry = new AgentAdapterRegistry({
      extraBinDirs: [binDir],
      initialOverrides: {
        // Explicitly disable claude-code to verify disabled adapters are NOT probed;
        // also isolate from host-installed agy/dsh during deterministic unit testing
        "claude-code": { enabled: false },
        antigravity: { enabled: false },
        "deepseek-harness": { enabled: false },
      },
    });
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Test ACP agent",
    });

    const mgr1 = new AcpSessionManager({
      homeDir,
      workspaceService,
      adapterRegistry: registry,
    });
    managersToCleanup.push(mgr1);

    // 1. Probe enabled adapters only (claude-code is disabled so auth/probe stays skipped)
    const probed = await mgr1.probeAdapters({ force: true });
    const codexAdapter = probed.find((a) => a.id === "codex");
    expect(codexAdapter?.protocol).toBe("codex-app-server");
    expect(codexAdapter?.enabled).toBe(true);
    expect(codexAdapter?.version).toBe("0.167.1");
    expect(codexAdapter?.authStatus).toBe("ready");
    expect(codexAdapter?.authDetail).toContain("dev@example.com");
    expect(codexAdapter?.models.map((m) => m.value)).toEqual(["gpt-6.1-sol", "gpt-6-astra"]);

    const disabledClaude = probed.find((a) => a.id === "claude-code");
    expect(disabledClaude?.enabled).toBe(false);
    expect(disabledClaude?.probedAt).toBeUndefined();

    const fakeAcpAdapter = probed.find((a) => a.id === "fake-acp");
    expect(fakeAcpAdapter?.authStatus).toBe("ready");
    expect(fakeAcpAdapter?.models.map((m) => m.value)).toEqual(["fake-sol", "fake-astra"]);

    // 2. Lazy connect + shared Codex process pool across two parallel threads
    expect(mgr1.getSessionSnapshot("drv-app")).toBeNull();
    const res1 = await mgr1.sendPrompt("First turn on Codex", {
      workspaceId: "drv-app",
      adapterId: "codex",
      model: "gpt-6-astra",
      effort: "ultra",
    });
    expect(res1.message?.text).toContain("model=gpt-6-astra");
    expect(res1.message?.text).toContain("effort=ultra");
    const thread1Id = mgr1.getSessionSnapshot("drv-app")?.threadId;
    if (!thread1Id) throw new Error("Expected thread1Id");

    await mgr1.createThread({
      workspaceId: "drv-app",
      adapterId: "codex",
    });
    const res2 = await mgr1.sendPrompt("Parallel thread on same Codex pool", {
      workspaceId: "drv-app",
      adapterId: "codex",
    });
    expect(res2.stopReason).toBe("end_turn");
    const thread2Id = mgr1.getSessionSnapshot("drv-app")?.threadId;
    if (!thread2Id) throw new Error("Expected thread2Id");

    const spawnedPids = (await readFile(pidLogPath, "utf8")).trim().split(/\r?\n/).filter(Boolean);
    expect(new Set(spawnedPids).size).toBe(1);

    await mgr1.switchThread({ workspaceId: "drv-app", threadId: thread1Id });

    // 3. Codex interactive approval, high-impact MCP approval pause/resume & turn interruption
    const approvalPromise = mgr1.sendPrompt("TRIGGER_APPROVAL run audit", {
      workspaceId: "drv-app",
      adapterId: "codex",
    });
    const approvedRes = await approvalPromise;
    expect(approvedRes.message?.text).toContain("[approval:accept]");
    expect(mgr1.getSessionSnapshot("drv-app")?.pendingPermissions).toHaveLength(0);

    const hiEventPromise = waitForPermissionEvent(
      mgr1,
      (ev) => ev.workspaceId === "drv-app" && ev.permission.highImpact === true,
    );
    let hiSettled = false;
    const hiPromptPromise = mgr1
      .sendPrompt("TRIGGER_HIGH_IMPACT commit", {
        workspaceId: "drv-app",
        adapterId: "codex",
      })
      .then((res) => {
        hiSettled = true;
        return res;
      });
    const hiEvent = await hiEventPromise;
    expect(hiEvent.permission.title).toContain("murasaki_commit");
    expect(hiEvent.permission.highImpact).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hiSettled).toBe(false);
    expect(mgr1.getSessionSnapshot("drv-app")?.pendingPermissions).toHaveLength(1);
    await mgr1.resolvePermission("drv-app", hiEvent.permission.requestId, {
      optionId: "accept",
    });
    const hiRes = await hiPromptPromise;
    expect(hiRes.message?.text).toContain("[approval:accept]");

    const cancelPromise = mgr1.sendPrompt("SLOW_INTERRUPT cancel me", {
      workspaceId: "drv-app",
      adapterId: "codex",
    });
    await new Promise<void>((resolve) => {
      const unsub = mgr1.onEvent((ev) => {
        if (ev.type === "chunk" && ev.delta.includes("working...")) {
          unsub();
          resolve();
        }
      });
    });
    await mgr1.cancelTurn("drv-app");
    const cancelledRes = await cancelPromise;
    expect(cancelledRes.stopReason).toBe("cancelled");

    // 4. Cross-harness switch: codex -> fake-acp -> codex
    const acpRes = await mgr1.sendPrompt("Continue on Fake ACP", {
      workspaceId: "drv-app",
      adapterId: "fake-acp",
    });
    expect(acpRes.message?.text).toContain("Cross-Harness Context Handoff");
    expect(acpRes.message?.text).toContain("First turn on Codex");

    // Switch back to codex: should natively resume codex-thread-1 AND deliver delta handoff
    const codexBackRes = await mgr1.sendPrompt("Back to Codex now", {
      workspaceId: "drv-app",
      adapterId: "codex",
    });
    expect(codexBackRes.message?.text).toContain("thread=codex-thread-1");
    const handoffFile = path.join(homeDir, "state", "handoffs", "drv-app.md");
    expect(existsSync(handoffFile)).toBe(true);

    await mgr1.disposeAll();

    // 5. Cold restart: new manager loads persisted messages + cached models with zero spawn
    const registry2 = new AgentAdapterRegistry({ extraBinDirs: [binDir] });
    registry2.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Test ACP agent",
    });
    const mgr2 = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry2 });
    managersToCleanup.push(mgr2);

    const hydratedAdapters = mgr2.discoverAdapters();
    expect(hydratedAdapters.find((a) => a.id === "codex")?.models.length).toBe(2);

    const hydratedSession = await mgr2.loadPersistedSession("drv-app");
    expect(hydratedSession?.connected).toBe(false);
    expect(hydratedSession?.adapterId).toBe("codex");
    expect(hydratedSession?.messages.some((m) => m.text.includes("First turn on Codex"))).toBe(
      true,
    );
    expect(
      hydratedSession?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(true);

    // 6. Verify Pi RPC handles U+2028 cleanly & Claude CLI writes prompt via stdin + --resume
    await mgr2.switchThread({ workspaceId: "drv-app", threadId: thread2Id });
    const piRes = await mgr2.sendPrompt("Test Pi prompt", {
      workspaceId: "drv-app",
      adapterId: "pi",
    });
    expect(piRes.message?.text).toContain("Pi says\u2028hello");

    const claudeRes1 = await mgr2.sendPrompt("Claude turn 1", {
      workspaceId: "drv-app",
      adapterId: "claude-code",
      model: "claude-sonnet-4-6",
    });
    expect(claudeRes1.message?.text).toContain("Claude reply: Claude turn 1");

    const claudeRes2 = await mgr2.sendPrompt("Claude turn 2", {
      workspaceId: "drv-app",
      adapterId: "claude-code",
    });
    expect(claudeRes2.message?.text).toContain("Claude reply: Claude turn 2");
    const claudeInvocations = (await readFile(claudeArgvLog, "utf8"))
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as string[]);
    expect(claudeInvocations).toHaveLength(2);
    expect(claudeInvocations[1]).toContain("--resume");
    expect(claudeInvocations[1]).toContain("claude-sess-42");

    // 7. Verify failed Codex turn persists inline error message & rollbackToMessage resets cleanly
    await mgr2.switchThread({ workspaceId: "drv-app", threadId: thread1Id });
    await expect(
      mgr2.sendPrompt("FAIL_TURN on codex", {
        workspaceId: "drv-app",
        adapterId: "codex",
      }),
    ).rejects.toThrow("Simulated Codex failure");

    const afterFail = await mgr2.loadPersistedSession("drv-app");
    const failedAssistant = afterFail?.messages[afterFail.messages.length - 1];
    expect(failedAssistant?.role).toBe("assistant");
    expect(failedAssistant?.stopReason).toBe("error");
    expect(failedAssistant?.text).toContain("Simulated Codex failure");

    const failedUserMsg = afterFail?.messages
      .slice()
      .reverse()
      .find((m) => m.role === "user" && m.text.includes("FAIL_TURN"));
    expect(failedUserMsg).toBeDefined();
    if (!failedUserMsg) {
      throw new Error("Expected failed user message to be persisted");
    }

    const rolledBack = await mgr2.rollbackToMessage({
      workspaceId: "drv-app",
      messageId: failedUserMsg.id,
    });
    expect(rolledBack.restoredText).toBe("FAIL_TURN on codex");
    expect(rolledBack.snapshot?.messages.some((m) => m.text.includes("FAIL_TURN"))).toBe(false);
    expect(rolledBack.snapshot?.messages.some((m) => m.stopReason === "error")).toBe(false);
    expect(mgr2.stateDb?.listProviderThreads(thread1Id)).toHaveLength(0);

    // 8. Verify lazy thread creation & same-harness replay never emits false "Switched to" system divider
    await workspaceService.init({ id: "drv-app-2", name: "Drivers App 2" });
    const emptyThreadsBefore = await mgr2.listThreads("drv-app-2");
    expect(emptyThreadsBefore).toHaveLength(0);
    const persistedBeforeFirst = await mgr2.loadPersistedSession("drv-app-2");
    expect(persistedBeforeFirst).toBeNull();
    const afterBlankPlus = await mgr2.createThread({
      workspaceId: "drv-app-2",
      adapterId: "fake-acp",
    });
    expect(afterBlankPlus.snapshot).toBeNull();
    expect(afterBlankPlus.threads).toHaveLength(0);

    await mgr2.sendPrompt("First message creates thread lazily", {
      workspaceId: "drv-app-2",
      adapterId: "fake-acp",
    });
    const threadsAfterFirst = await mgr2.listThreads("drv-app-2");
    expect(threadsAfterFirst).toHaveLength(1);
    expect(threadsAfterFirst[0]?.title).toContain("First message creates thread lazily");
    const firstThreadId = threadsAfterFirst[0]?.id;
    if (!firstThreadId) {
      throw new Error("Expected first thread id");
    }

    // Enter New Conversation composer without discarding history, then switch back to firstThreadId
    const newChatRes = await mgr2.createThread({ workspaceId: "drv-app-2" });
    expect(newChatRes.snapshot).toBeNull();
    expect(newChatRes.threads).toHaveLength(1);
    await mgr2.switchThread({
      workspaceId: "drv-app-2",
      threadId: firstThreadId,
    });

    // Send another prompt on the SAME live harness (fake-acp): reuses live process with NO handoffNotice divider
    const followUpSameHarness = await mgr2.sendPrompt("Follow up on same fake-acp harness", {
      workspaceId: "drv-app-2",
      adapterId: "fake-acp",
    });
    expect(followUpSameHarness.message?.text).toContain("Follow up on same fake-acp harness");
    const reloadedSameHarness = await mgr2.loadPersistedSession("drv-app-2");
    expect(
      reloadedSameHarness?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(false);

    // After process restart (new manager), same-harness replay restores context without emitting a false "Switched to" divider
    await mgr2.disposeAll();
    const mgr3 = new AcpSessionManager({
      homeDir,
      workspaceService,
      adapterRegistry: registry2,
    });
    managersToCleanup.push(mgr3);
    const replayAfterRestart = await mgr3.sendPrompt("Follow up after cold restart", {
      workspaceId: "drv-app-2",
      adapterId: "fake-acp",
    });
    expect(replayAfterRestart.message?.text).toContain("Prior Conversation Context Replay");
    const reloadedAfterRestart = await mgr3.loadPersistedSession("drv-app-2");
    expect(
      reloadedAfterRestart?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(false);
  });

  it("includes attachments (resource_link) and read-only referenceDirs in contextual prompt", () => {
    const built = buildContextualPrompt("Extract tokens from my existing codebase", {
      workspaceId: "demo-app",
      referenceDirs: ["/Users/demo/existing-repo"],
      attachments: [
        {
          id: "att-1",
          name: "mockup.png",
          kind: "image",
          mimeType: "image/png",
          path: "/tmp/mockup.png",
        },
      ],
    });
    expect(built.text).toContain("Workspace: demo-app");
    expect(built.text).toContain("Attached Local Reference Directories (READ-ONLY");
    expect(built.text).toContain("/Users/demo/existing-repo");
    expect(built.text).toContain('[Attached image "mockup.png" is saved at: /tmp/mockup.png]');
    expect(built.blocks.some((b) => b.type === "resource_link" && b.name === "mockup.png")).toBe(
      true,
    );
    // TC-18 Core prompt contract: no legacy path/kind/permission-mode text; naming + split-frame rules present
    for (const forbidden of ["main/", "../design-systems/", "kind=", "Permission Mode:"]) {
      expect(built.text, `prompt must not contain "${forbidden}"`).not.toContain(forbidden);
    }
    expect(built.text).toContain("workspace.json");
    expect(built.text).toMatch(/4[–-]14/);
    expect(built.text).toMatch(/split distinct screens\/pages into separate TSX files/);
    expect(built.text).toContain("individual frames");
  });

  it("forwards native image blocks and recognizes native subagent tool calls across Claude CLI, Codex App Server, and ACP drivers", async () => {
    const homeDir = await createTempHome();
    const binDir = path.join(homeDir, "bin");
    const pidLogPath = path.join(homeDir, "codex-pids.log");
    const claudeArgvLog = path.join(homeDir, "claude-argv.log");
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "media-app", name: "Media App" });
    await mkdir(binDir, { recursive: true });
    await writeFakeCodexScript(binDir, pidLogPath);
    await writeFakePiScript(binDir);
    await writeFakeClaudeScript(binDir, claudeArgvLog);

    const protoAcpScript = path.join(binDir, "fake-proto-acp.mjs");
    await writeFile(protoAcpScript, buildFakeProtoAcpScript(), "utf8");
    await chmod(protoAcpScript, 0o755);

    const registry = new AgentAdapterRegistry({ extraBinDirs: [binDir] });
    registry.registerAdapter({
      id: "fake-acp-proto",
      name: "Fake Proto ACP",
      command: process.execPath,
      args: [protoAcpScript],
      description: "ACP agent with image blocks and subagents",
    });
    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    managersToCleanup.push(mgr);

    const imagePath = path.join(homeDir, "mockup.png");
    await writeFile(imagePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const imageContext = {
      attachments: [
        {
          id: "att-1",
          name: "mockup.png",
          kind: "image" as const,
          mimeType: "image/png",
          path: imagePath,
        },
      ],
    };

    const latestAssistantToolCalls = () =>
      mgr
        .getSessionSnapshot("media-app")
        ?.messages.filter((m) => m.role === "assistant")
        .at(-1)?.toolCalls ?? [];

    // Codex App Server: localImage input + collabAgentToolCall subagent classification
    const codexImage = await mgr.sendPrompt("Codex image turn", {
      workspaceId: "media-app",
      adapterId: "codex",
      ...imageContext,
    });
    expect(codexImage.message?.text).toContain("imgs=1");
    const codexSub = await mgr.sendPrompt("TRIGGER_SUBAGENT audit", {
      workspaceId: "media-app",
      adapterId: "codex",
    });
    expect(codexSub.message?.text).toContain("[subagent:sent]");
    const codexSubTool = latestAssistantToolCalls().find((t) => t.kind === "subagent");
    expect(codexSubTool?.title).toBe("Subagent · Design Director");

    // Claude CLI: native stream-json image ContentBlock + Agent tool_use subagent classification
    const claudeImage = await mgr.sendPrompt("Claude image turn", {
      workspaceId: "media-app",
      adapterId: "claude-code",
      ...imageContext,
    });
    expect(claudeImage.message?.text).toContain("imgs=1");
    const claudeInvocations = (await readFile(claudeArgvLog, "utf8"))
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l) as string[]);
    const imageInvocation = claudeInvocations.at(-1) ?? [];
    expect(imageInvocation).toContain("--input-format");
    expect(imageInvocation).toContain("stream-json");
    const claudeSub = await mgr.sendPrompt("TRIGGER_SUBAGENT audit", {
      workspaceId: "media-app",
      adapterId: "claude-code",
    });
    expect(claudeSub.message?.text).toContain("Claude reply:");
    const claudeSubTool = latestAssistantToolCalls().find((t) => t.kind === "subagent");
    expect(claudeSubTool?.title).toBe("Subagent · Design Director");

    // ACP: native image block advertised via promptCapabilities + Agent tool_call subagent classification
    const acpImage = await mgr.sendPrompt("ACP image turn", {
      workspaceId: "media-app",
      adapterId: "fake-acp-proto",
      ...imageContext,
    });
    expect(acpImage.message?.text).toContain("[proto-acp]");
    expect(acpImage.message?.text).toContain("imgs=1");
    const acpSub = await mgr.sendPrompt("TRIGGER_SUBAGENT audit", {
      workspaceId: "media-app",
      adapterId: "fake-acp-proto",
    });
    expect(acpSub.message?.text).toContain("[subagent:sent]");
    const acpSubTool = latestAssistantToolCalls().find((t) => t.kind === "subagent");
    expect(acpSubTool?.title).toBe("Subagent · Design Director");
  });

  it("collects native image blocks via Claude CLI, Codex App Server, and ACP while keeping the Pi loop responsive", async () => {
    const homeDir = await createTempHome();
    const binDir = path.join(homeDir, "bin");
    const pidLogPath = path.join(homeDir, "codex-pids.log");
    const claudeArgvLog = path.join(homeDir, "claude-argv.log");
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "loop-app", name: "Loop App" });
    await mkdir(binDir, { recursive: true });
    await writeFakeCodexScript(binDir, pidLogPath);
    await writeFakePiScript(binDir);
    await writeFakeClaudeScript(binDir, claudeArgvLog);

    const registry = new AgentAdapterRegistry({ extraBinDirs: [binDir] });
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Test ACP agent",
    });
    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    managersToCleanup.push(mgr);

    // Pi RPC loop still works through the unified workspace session manager
    const piRes = await mgr.sendPrompt("Pi loop turn", {
      workspaceId: "loop-app",
      adapterId: "pi",
    });
    expect(piRes.stopReason).toBe("end_turn");
    expect(piRes.message?.text).toContain("Pi says\u2028hello");

    // ACP loop (standard fixture) works and reports its workspace cwd
    const acpRes = await mgr.sendPrompt("ACP loop turn", {
      workspaceId: "loop-app",
      adapterId: "fake-acp",
    });
    expect(acpRes.stopReason).toBe("end_turn");
    expect(acpRes.message?.text).toContain("[fake-agent]");
    expect(acpRes.message?.text).toContain("cwd=");
  });

  it("pauses and resumes high-impact MCP inline approvals across all four drivers", async () => {
    const homeDir = await createTempHome();
    const binDir = path.join(homeDir, "bin");
    const pidLogPath = path.join(homeDir, "codex-pids.log");
    const claudeArgvLog = path.join(homeDir, "claude-argv.log");
    const workspaceService = new WorkspaceService({ homeDir });
    await workspaceService.init({ id: "approval-app", name: "Approval App" });
    await mkdir(binDir, { recursive: true });
    await writeFakeCodexScript(binDir, pidLogPath);
    await writeFakePiScript(binDir);
    await writeFakeClaudeScript(binDir, claudeArgvLog);

    const registry = new AgentAdapterRegistry({ extraBinDirs: [binDir] });
    registry.registerAdapter({
      id: "fake-acp",
      name: "Fake ACP",
      command: process.execPath,
      args: [FAKE_ACP_AGENT],
      description: "Fake ACP agent for approval loop",
    });
    const mgr = new AcpSessionManager({ homeDir, workspaceService, adapterRegistry: registry });
    managersToCleanup.push(mgr);

    for (const adapterId of ["claude-code", "codex", "pi", "fake-acp"]) {
      await mgr.sendPrompt(`Driver loop ${adapterId} before approvals`, {
        workspaceId: "approval-app",
        adapterId,
      });
      expect(mgr.getSessionSnapshot("approval-app")?.adapterId).toBe(adapterId);

      // murasaki_commit approval pauses and resumes on approve
      let commitSettled = false;
      const commitPromise = mgr
        .requestInlineApproval("approval-app", {
          title: "确认定稿",
          kind: "commit_milestone",
          highImpact: true,
          rawInput: { workspaceId: "approval-app" },
        })
        .then((res) => {
          commitSettled = true;
          return res;
        });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(commitSettled, `${adapterId} commit approval should pause`).toBe(false);
      const pendingCommit = mgr.getSessionSnapshot("approval-app")?.pendingPermissions[0];
      expect(pendingCommit?.highImpact).toBe(true);
      if (!pendingCommit) throw new Error(`Expected pending commit approval for ${adapterId}`);
      await mgr.resolvePermission("approval-app", pendingCommit.requestId, {
        optionId: "approve",
      });
      expect(await commitPromise).toEqual({ approved: true });
      expect(mgr.getSessionSnapshot("approval-app")?.pendingPermissions).toHaveLength(0);

      // murasaki_ds_publish approval pauses and resumes on deny
      const publishPromise = mgr.requestInlineApproval("approval-app", {
        title: "确认发布",
        kind: "ds_publish",
        highImpact: true,
        rawInput: { workspaceId: "approval-app" },
      });
      const pendingPublish = mgr.getSessionSnapshot("approval-app")?.pendingPermissions[0];
      if (!pendingPublish) throw new Error(`Expected pending publish approval for ${adapterId}`);
      await mgr.resolvePermission("approval-app", pendingPublish.requestId, {
        optionId: "deny",
      });
      expect(await publishPromise).toMatchObject({ approved: false });
      expect(mgr.getSessionSnapshot("approval-app")?.pendingPermissions).toHaveLength(0);
    }
  });

  it("registers MiniMax Code (`mcode acp`) as a built-in ACP adapter with binary discovery", () => {
    expect(getDefaultExtraBinDirs()).toContain(path.join(os.homedir(), ".minimax-code", "bin"));

    const registry = new AgentAdapterRegistry();
    const minimax = registry.discoverAdapters().find((a) => a.id === "minimax-code");
    expect(minimax).toBeDefined();
    expect(minimax?.name).toBe("MiniMax Code");
    expect(minimax?.protocol).toBe("acp");
    expect(minimax?.command).toBe("mcode");
    expect(minimax?.args).toEqual(["acp"]);
    expect(minimax?.builtin).toBe(true);
    expect(minimax?.candidateCommands).toEqual(["mcode", "minimax-code"]);
    expect(minimax?.distribution?.binary).toEqual({
      commands: ["mcode", "minimax-code"],
      args: ["acp"],
    });
    expect(minimax?.localAuthHint).toEqual({
      commands: ["mcode", "minimax-code"],
      homeDirs: [".minimax", ".minimax-code"],
      envVars: ["MINIMAX_API_KEY"],
    });
  });

  it("ignores MiniMax workspace artifacts in generated workspace .gitignore", () => {
    expect(createWorkspaceGitignore().split("\n")).toContain(".minimax/");
  });

  it("classifies native subagent tool calls across Claude Code, Codex, Antigravity, DSH, MiniMax Code, and OpenCode", () => {
    expect(
      classifySubagentToolCall("Agent", {
        subagent_type: "Design Director",
        description: "Audit page",
      }),
    ).toEqual({
      isSubagent: true,
      roleTitle: "Subagent · Design Director",
    });
    expect(
      classifySubagentToolCall("invoke_subagent", {
        Role: "Visual Auditor",
        Prompt: "Check hierarchy",
      }),
    ).toEqual({
      isSubagent: true,
      roleTitle: "Subagent · Visual Auditor",
    });
    expect(
      classifySubagentToolCall("subagent", { role: "design-critic", prompt: "Inspect contrast" }),
    ).toEqual({
      isSubagent: true,
      roleTitle: "Subagent · design-critic",
    });
    expect(
      classifySubagentToolCall("subagent_fork", { description: "Review design system adherence" }),
    ).toMatchObject({ isSubagent: true });
    expect(classifySubagentToolCall("spawn_agent", { prompt: "Explore layout" })).toMatchObject({
      isSubagent: true,
    });
    expect(classifySubagentToolCall("task", { description: "Run review" })).toMatchObject({
      isSubagent: true,
    });
    expect(classifySubagentToolCall("delegate", { role: "UI Reviewer" })).toEqual({
      isSubagent: true,
      roleTitle: "Subagent · UI Reviewer",
    });
    expect(classifySubagentToolCall("delegation", { role: "UI Reviewer" })).toMatchObject({
      isSubagent: true,
    });
    expect(classifySubagentToolCall("read_file", { path: "a.ts" })).toEqual({ isSubagent: false });
  });
});
