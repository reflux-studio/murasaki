import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AcpSessionEvent,
  AcpSessionManager,
  AgentAdapterRegistry,
  buildContextualPrompt,
  classifySubagentToolCall,
  DesignSystemService,
  ProjectService,
} from "../src/index.js";

const FAKE_ACP_AGENT = path.resolve(import.meta.dirname, "fixtures/fake-acp-agent.mjs");

const tempHomes: string[] = [];
const managersToCleanup: AcpSessionManager[] = [];

async function createTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-drivers-"));
  tempHomes.push(dir);
  return dir;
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

      if (effectiveText.includes("TRIGGER_APPROVAL")) {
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
  const effective = (input.split("--- End Handoff ---").pop() || input).trim();
  process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "claude-sess-42" }) + "\\n");
  process.stdout.write(JSON.stringify({
    type: "stream_event",
    session_id: "claude-sess-42",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: "Claude reply: " + effective.slice(0, 40) } }
  }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "result", session_id: "claude-sess-42", is_error: false }) + "\\n");
});
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
  return scriptPath;
}

describe("Native 4-driver Agent Core, Probe Cache, Pooling & Cross-Harness Handoff", () => {
  it("shares one codex app-server across drafts, probes models, skips disabled adapters, and resumes persisted history", async () => {
    const homeDir = await createTempHome();
    const binDir = path.join(homeDir, "bin");
    const pidLogPath = path.join(homeDir, "codex-pids.log");
    const claudeArgvLog = path.join(homeDir, "claude-argv.log");

    const dsService = new DesignSystemService({ homeDir });
    await dsService.init({ id: "drv-ds", name: "Drivers DS" });
    await dsService.release("drv-ds", { version: "0.1.0" });
    const projectService = new ProjectService({ homeDir, designSystemService: dsService });
    await projectService.init({ id: "drv-app", name: "Drivers App", designSystemId: "drv-ds" });

    const { mkdir } = await import("node:fs/promises");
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
      projectService,
      adapterRegistry: registry,
      defaultPermissionMode: "supervised",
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
    expect(mgr1.getSessionSnapshot("drv-app", "draft-1")).toBeNull();
    const res1 = await mgr1.sendPrompt("First turn on Codex", {
      projectId: "drv-app",
      draftId: "draft-1",
      adapterId: "codex",
      model: "gpt-6-astra",
      effort: "ultra",
    });
    expect(res1.message?.text).toContain("model=gpt-6-astra");
    expect(res1.message?.text).toContain("effort=ultra");
    const thread1Id = mgr1.getSessionSnapshot("drv-app")?.threadId;
    if (!thread1Id) throw new Error("Expected thread1Id");

    await mgr1.createThread({
      projectId: "drv-app",
      draftId: "draft-2",
      adapterId: "codex",
    });
    const res2 = await mgr1.sendPrompt("Parallel draft on same Codex pool", {
      projectId: "drv-app",
      draftId: "draft-2",
      adapterId: "codex",
    });
    expect(res2.stopReason).toBe("end_turn");
    const thread2Id = mgr1.getSessionSnapshot("drv-app")?.threadId;
    if (!thread2Id) throw new Error("Expected thread2Id");

    const spawnedPids = (await readFile(pidLogPath, "utf8")).trim().split(/\r?\n/).filter(Boolean);
    expect(new Set(spawnedPids).size).toBe(1);

    await mgr1.switchThread({ projectId: "drv-app", threadId: thread1Id });

    // 3. Codex interactive approval & turn interruption
    const approvalPromise = mgr1.sendPrompt("TRIGGER_APPROVAL run audit", {
      projectId: "drv-app",
      draftId: "draft-1",
      adapterId: "codex",
    });
    const permEv = await new Promise<Extract<AcpSessionEvent, { type: "permission_requested" }>>(
      (resolve) => {
        const unsub = mgr1.onEvent((ev) => {
          if (ev.type === "permission_requested" && ev.draftKey === "drv-app") {
            unsub();
            resolve(ev);
          }
        });
      },
    );
    await mgr1.resolvePermission("drv-app", "draft-1", permEv.permission.requestId, {
      optionId: "accept",
    });
    const approvedRes = await approvalPromise;
    expect(approvedRes.message?.text).toContain("[approval:accept]");

    const cancelPromise = mgr1.sendPrompt("SLOW_INTERRUPT cancel me", {
      projectId: "drv-app",
      draftId: "draft-1",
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
    await mgr1.cancelTurn("drv-app", "draft-1");
    const cancelledRes = await cancelPromise;
    expect(cancelledRes.stopReason).toBe("cancelled");

    // 4. Cross-harness switch: codex -> fake-acp -> codex
    const acpRes = await mgr1.sendPrompt("Continue on Fake ACP", {
      projectId: "drv-app",
      draftId: "draft-1",
      adapterId: "fake-acp",
    });
    expect(acpRes.message?.text).toContain("Cross-Harness Context Handoff");
    expect(acpRes.message?.text).toContain("First turn on Codex");

    // Switch back to codex: should natively resume codex-thread-1 AND deliver delta handoff
    const codexBackRes = await mgr1.sendPrompt("Back to Codex now", {
      projectId: "drv-app",
      draftId: "draft-1",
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
    const mgr2 = new AcpSessionManager({ homeDir, projectService, adapterRegistry: registry2 });
    managersToCleanup.push(mgr2);

    const hydratedAdapters = mgr2.discoverAdapters();
    expect(hydratedAdapters.find((a) => a.id === "codex")?.models.length).toBe(2);

    const hydratedSession = await mgr2.loadPersistedSession("drv-app", "draft-1");
    expect(hydratedSession?.connected).toBe(false);
    expect(hydratedSession?.adapterId).toBe("codex");
    expect(hydratedSession?.messages.some((m) => m.text.includes("First turn on Codex"))).toBe(
      true,
    );
    expect(
      hydratedSession?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(true);

    // 6. Verify Pi RPC handles U+2028 cleanly & Claude CLI writes prompt via stdin + --resume
    await mgr2.switchThread({ projectId: "drv-app", threadId: thread2Id });
    const piRes = await mgr2.sendPrompt("Test Pi prompt", {
      projectId: "drv-app",
      draftId: "draft-2",
      adapterId: "pi",
    });
    expect(piRes.message?.text).toContain("Pi says\u2028hello");

    const claudeRes1 = await mgr2.sendPrompt("Claude turn 1", {
      projectId: "drv-app",
      draftId: "draft-2",
      adapterId: "claude-code",
      model: "claude-sonnet-4-6",
    });
    expect(claudeRes1.message?.text).toContain("Claude reply: Claude turn 1");

    const claudeRes2 = await mgr2.sendPrompt("Claude turn 2", {
      projectId: "drv-app",
      draftId: "draft-2",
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
    await mgr2.switchThread({ projectId: "drv-app", threadId: thread1Id });
    await expect(
      mgr2.sendPrompt("FAIL_TURN on codex", {
        projectId: "drv-app",
        draftId: "draft-1",
        adapterId: "codex",
      }),
    ).rejects.toThrow("Simulated Codex failure");

    const afterFail = await mgr2.loadPersistedSession("drv-app", "draft-1");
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
      projectId: "drv-app",
      draftId: "draft-1",
      messageId: failedUserMsg.id,
    });
    expect(rolledBack.restoredText).toBe("FAIL_TURN on codex");
    expect(rolledBack.snapshot?.messages.some((m) => m.text.includes("FAIL_TURN"))).toBe(false);
    expect(rolledBack.snapshot?.messages.some((m) => m.stopReason === "error")).toBe(false);
    expect(mgr2.stateDb?.listProviderThreads(thread1Id)).toHaveLength(0);

    // 8. Verify lazy thread creation & same-harness replay never emits false "Switched to" system divider
    await projectService.init({ id: "drv-app-2", name: "Drivers App 2", designSystemId: "drv-ds" });
    const emptyThreadsBefore = await mgr2.listThreads("drv-app-2", "main");
    expect(emptyThreadsBefore).toHaveLength(0);
    const persistedBeforeFirst = await mgr2.loadPersistedSession("drv-app-2", "draft-3");
    expect(persistedBeforeFirst).toBeNull();
    const afterBlankPlus = await mgr2.createThread({
      projectId: "drv-app-2",
      draftId: "draft-3",
      adapterId: "fake-acp",
    });
    expect(afterBlankPlus.snapshot).toBeNull();
    expect(afterBlankPlus.threads).toHaveLength(0);

    await mgr2.sendPrompt("First message creates thread lazily", {
      projectId: "drv-app-2",
      draftId: "draft-3",
      adapterId: "fake-acp",
    });
    const threadsAfterFirst = await mgr2.listThreads("drv-app-2", "draft-3");
    expect(threadsAfterFirst).toHaveLength(1);
    expect(threadsAfterFirst[0]?.title).toContain("First message creates thread lazily");
    const firstThreadId = threadsAfterFirst[0]?.id;
    if (!firstThreadId) {
      throw new Error("Expected first thread id");
    }

    // Enter New Conversation composer without discarding history, then switch back to firstThreadId
    const newChatRes = await mgr2.createThread({ projectId: "drv-app-2", draftId: "draft-3" });
    expect(newChatRes.snapshot).toBeNull();
    expect(newChatRes.threads).toHaveLength(1);
    await mgr2.switchThread({
      projectId: "drv-app-2",
      draftId: "draft-3",
      threadId: firstThreadId,
    });

    // Send another prompt on the SAME live harness (fake-acp): reuses live process with NO handoffNotice divider
    const followUpSameHarness = await mgr2.sendPrompt("Follow up on same fake-acp harness", {
      projectId: "drv-app-2",
      draftId: "draft-3",
      adapterId: "fake-acp",
    });
    expect(followUpSameHarness.message?.text).toContain("Follow up on same fake-acp harness");
    const reloadedSameHarness = await mgr2.loadPersistedSession("drv-app-2", "draft-3");
    expect(
      reloadedSameHarness?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(false);

    // After process restart (new manager), same-harness replay restores context without emitting a false "Switched to" divider
    await mgr2.disposeAll();
    const mgr3 = new AcpSessionManager({
      homeDir,
      projectService,
      adapterRegistry: registry2,
    });
    managersToCleanup.push(mgr3);
    const replayAfterRestart = await mgr3.sendPrompt("Follow up after cold restart", {
      projectId: "drv-app-2",
      draftId: "draft-3",
      adapterId: "fake-acp",
    });
    expect(replayAfterRestart.message?.text).toContain("Prior Conversation Context Replay");
    const reloadedAfterRestart = await mgr3.loadPersistedSession("drv-app-2", "draft-3");
    expect(
      reloadedAfterRestart?.messages.some((m) => m.role === "system" && Boolean(m.handoffNotice)),
    ).toBe(false);
  });

  it("includes attachments (resource_link) and read-only referenceDirs in contextual prompt", () => {
    const built = buildContextualPrompt("Extract tokens from my existing codebase", {
      projectId: "demo-app",
      draftId: "draft-1",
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
    expect(built.text).toContain("Attached Local Reference Directories (READ-ONLY");
    expect(built.text).toContain("/Users/demo/existing-repo");
    expect(built.text).toContain('[Attached image "mockup.png" is saved at: /tmp/mockup.png]');
    expect(built.blocks.some((b) => b.type === "resource_link" && b.name === "mockup.png")).toBe(
      true,
    );
  });

  it("classifies native subagent tool calls across Claude Code, Codex, Antigravity, DSH, and OpenCode", () => {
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
    expect(classifySubagentToolCall("read_file", { path: "a.ts" })).toEqual({ isSubagent: false });
  });
});
