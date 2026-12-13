import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { appendMessagePart, MurasakiStateDb, resolveMessageParts } from "../src/index.js";

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "murasaki-state-db-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("MurasakiStateDb (node:sqlite WAL persistence)", () => {
  it("persists project-scoped threads, bound drafts, CoT thoughts, markers, provider cache, and handoff transcripts across reopens", async () => {
    const homeDir = await makeTempHome();
    const db1 = new MurasakiStateDb(homeDir);

    const thread1 = db1.createThread({
      draftKey: "proj-1",
      projectId: "proj-1",
      draftId: "draft-1",
      activeAdapterId: "codex",
      activeModel: "gpt-6.1-sol",
      activeEffort: "high",
    });
    expect(thread1.boundDraftId).toBe("draft-1");
    expect(thread1.isActive).toBe(true);

    const seq1 = db1.getNextMessageSeq(thread1.id);
    expect(seq1).toBe(1);
    db1.insertMessage({
      id: "usr-1",
      draftKey: thread1.id,
      seq: seq1,
      role: "user",
      adapterId: "codex",
      model: "gpt-6.1-sol",
      text: "Design a dashboard",
      timestamp: "2026-12-02T10:00:00.000Z",
    });

    const seq2 = db1.getNextMessageSeq(thread1.id);
    expect(seq2).toBe(2);
    db1.insertMessage({
      id: "msg-1",
      draftKey: thread1.id,
      seq: seq2,
      role: "assistant",
      adapterId: "codex",
      model: "gpt-6.1-sol",
      text: "",
      thoughtText: "",
      toolCallsJson: "[]",
      partsJson: "[]",
      timestamp: "2026-12-02T10:00:01.000Z",
    });
    const orderedParts = appendMessagePart(
      appendMessagePart(
        appendMessagePart(undefined, {
          type: "thinking",
          delta: "Inspecting dashboard tokens first",
        }),
        { type: "tool", toolCall: { toolCallId: "tc-1", title: "Read", status: "completed" } },
      ),
      { type: "text", delta: "Done building DashboardPage." },
    );
    db1.updateMessage("msg-1", {
      thoughtText: "Inspecting dashboard tokens first",
      text: "Done building DashboardPage.",
      stopReason: "end_turn",
      toolCallsJson: JSON.stringify([{ toolCallId: "tc-1", title: "Read", status: "completed" }]),
      partsJson: JSON.stringify(orderedParts),
    });

    const seq3 = db1.getNextMessageSeq(thread1.id);
    db1.insertMessage({
      id: "sys-1",
      draftKey: thread1.id,
      seq: seq3,
      role: "system",
      text: "Switched to Official",
      markerKind: "draft_switched",
      markerMetaJson: JSON.stringify({ draftId: null }),
      timestamp: "2026-12-02T10:00:02.000Z",
    });
    db1.updateThreadBoundDraft(thread1.id, null);

    db1.upsertProviderThread({
      draftKey: thread1.id,
      adapterId: "codex",
      nativeThreadId: "thread-xyz",
      lastSyncedSeq: 2,
      cwd: "/tmp/proj-1",
    });

    db1.upsertProviderCache("codex", JSON.stringify({ adapterId: "codex", version: "0.167.1" }));
    const handoffPath = await db1.writeHandoffFile("proj-1", "### User\nDesign a dashboard");
    expect(existsSync(handoffPath)).toBe(true);
    expect(await readFile(handoffPath, "utf8")).toContain("Design a dashboard");

    db1.close();

    // Reopen fresh instance against the same SQLite DB
    const db2 = new MurasakiStateDb(homeDir);
    const active = db2.getActiveThread("proj-1");
    expect(active?.id).toBe(thread1.id);
    expect(active?.boundDraftId).toBeNull();
    expect(active?.activeAdapterId).toBe("codex");
    expect(active?.activeModel).toBe("gpt-6.1-sol");
    expect(active?.activeEffort).toBe("high");

    const messages = db2.listMessages(thread1.id);
    expect(messages).toHaveLength(3);
    expect(messages[1]?.thoughtText).toBe("Inspecting dashboard tokens first");
    expect(messages[1]?.text).toBe("Done building DashboardPage.");
    expect(messages[1]?.stopReason).toBe("end_turn");
    expect(JSON.parse(messages[1]?.partsJson ?? "[]").map((p: { type: string }) => p.type)).toEqual(
      ["thinking", "tool", "text"],
    );
    expect(messages[2]?.markerKind).toBe("draft_switched");

    const providerThread = db2.getProviderThread(thread1.id, "codex");
    expect(providerThread?.nativeThreadId).toBe("thread-xyz");
    expect(providerThread?.lastSyncedSeq).toBe(2);

    const caches = db2.listProviderCache();
    expect(caches).toHaveLength(1);
    expect(JSON.parse(caches[0]?.snapshotJson ?? "{}")).toMatchObject({
      adapterId: "codex",
      version: "0.167.1",
    });

    // Rollback deletion helpers
    db2.insertMessage({
      id: "usr-2",
      draftKey: thread1.id,
      seq: 4,
      role: "user",
      adapterId: "codex",
      text: "Follow up question",
      timestamp: "2026-12-02T10:01:00.000Z",
    });
    const deleted = db2.deleteMessagesFromSeq(thread1.id, 4);
    expect(deleted).toBe(1);
    expect(db2.listMessages(thread1.id)).toHaveLength(3);

    db2.deleteProviderThreadsForDraft(thread1.id);
    expect(db2.listProviderThreads(thread1.id)).toHaveLength(0);

    // Multi-thread management under the same project assetKey
    const secondThread = db2.createThread({
      draftKey: "proj-1",
      projectId: "proj-1",
      draftId: "draft-2",
      activeAdapterId: "codex",
    });
    expect(secondThread.id).not.toBe(thread1.id);
    expect(secondThread.isActive).toBe(true);
    expect(db2.getActiveThread("proj-1")?.id).toBe(secondThread.id);
    expect(db2.listThreads("proj-1")).toHaveLength(2);

    db2.updateThreadTitleIfDefault(secondThread.id, "Refine sidebar typography");
    expect(db2.getActiveThread("proj-1")?.title).toBe("Refine sidebar typography");

    db2.insertMessage({
      id: "thr2-msg-1",
      draftKey: secondThread.id,
      seq: 1,
      role: "user",
      adapterId: "codex",
      text: "Check spacing",
      timestamp: "2026-12-02T10:05:00.000Z",
    });
    expect(db2.listMessages(secondThread.id)).toHaveLength(1);
    expect(db2.listMessages(thread1.id)).toHaveLength(3);

    db2.setActiveThread("proj-1", thread1.id);
    expect(db2.getActiveThread("proj-1")?.id).toBe(thread1.id);

    const afterDelete = db2.deleteThread("proj-1", secondThread.id);
    expect(afterDelete?.id).toBe(thread1.id);
    expect(db2.listThreads("proj-1")).toHaveLength(1);
    expect(db2.listMessages(secondThread.id)).toHaveLength(0);

    db2.close();
  });

  it("auto-migrates older agent_messages tables missing parts_json and preserves interleaved parts order", async () => {
    const homeDir = await makeTempHome();
    const stateDir = path.join(homeDir, "state");
    await mkdir(stateDir, { recursive: true });
    const legacyDb = new DatabaseSync(path.join(stateDir, "murasaki.db"));
    legacyDb.exec(`
      CREATE TABLE agent_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        adapter_id TEXT,
        model TEXT,
        text TEXT NOT NULL,
        thought_text TEXT,
        stop_reason TEXT,
        tool_calls_json TEXT,
        marker_kind TEXT,
        marker_meta_json TEXT,
        timestamp TEXT NOT NULL
      );
      INSERT INTO agent_messages (id, thread_id, seq, role, text, thought_text, tool_calls_json, timestamp)
      VALUES ('legacy-1', 'thr-legacy', 1, 'assistant', 'Final answer', 'Initial thought', '[{"toolCallId":"tc-legacy","title":"Read","status":"completed"}]', '2026-12-01T00:00:00.000Z');
    `);
    legacyDb.close();

    const db = new MurasakiStateDb(homeDir);
    const msgs = db.listMessages("thr-legacy");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.partsJson).toBeUndefined();
    const fallbackParts = resolveMessageParts({
      id: "legacy-1",
      thoughtText: msgs[0]?.thoughtText,
      toolCalls: JSON.parse(msgs[0]?.toolCallsJson ?? "[]"),
      text: msgs[0]?.text ?? "",
    });
    expect(fallbackParts.map((p) => p.type)).toEqual(["thinking", "tool", "text"]);

    let parts = appendMessagePart(undefined, { type: "thinking", delta: "Step 1" });
    parts = appendMessagePart(parts, {
      type: "tool",
      toolCall: { toolCallId: "t1", title: "Inspect", status: "in_progress" },
    });
    parts = appendMessagePart(parts, {
      type: "tool",
      toolCall: { toolCallId: "t1", title: "Inspect", status: "completed" },
    });
    parts = appendMessagePart(parts, { type: "text", delta: "Checked." });
    parts = appendMessagePart(parts, {
      type: "tool",
      toolCall: { toolCallId: "t2", title: "Write", status: "completed" },
    });
    parts = appendMessagePart(parts, { type: "text", delta: "Done." });

    expect(parts.map((p) => p.type)).toEqual(["thinking", "tool", "text", "tool", "text"]);

    db.insertMessage({
      id: "interleaved-1",
      draftKey: "thr-legacy",
      seq: 2,
      role: "assistant",
      text: "Checked.Done.",
      partsJson: JSON.stringify(parts),
      timestamp: "2026-12-01T00:01:00.000Z",
    });
    const reloaded = db.listMessages("thr-legacy");
    expect(reloaded).toHaveLength(2);
    expect(JSON.parse(reloaded[1]?.partsJson ?? "[]").map((p: { type: string }) => p.type)).toEqual(
      ["thinking", "tool", "text", "tool", "text"],
    );
    db.close();
  });
});
