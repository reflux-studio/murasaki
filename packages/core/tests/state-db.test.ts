import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MurasakiStateDb } from "../src/index.js";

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
  it("persists sessions, messages, per-harness threads, provider cache, and handoff transcripts across reopens", async () => {
    const homeDir = await makeTempHome();
    const db1 = new MurasakiStateDb(homeDir);

    db1.upsertSessionMeta({
      draftKey: "proj-1::draft-1",
      projectId: "proj-1",
      draftId: "draft-1",
      activeAdapterId: "codex",
      activeModel: "gpt-6.1-sol",
      activeEffort: "high",
    });

    const seq1 = db1.getNextMessageSeq("proj-1::draft-1");
    expect(seq1).toBe(1);
    db1.insertMessage({
      id: "usr-1",
      draftKey: "proj-1::draft-1",
      seq: seq1,
      role: "user",
      adapterId: "codex",
      model: "gpt-6.1-sol",
      text: "Design a dashboard",
      timestamp: "2026-12-02T10:00:00.000Z",
    });

    const seq2 = db1.getNextMessageSeq("proj-1::draft-1");
    expect(seq2).toBe(2);
    db1.insertMessage({
      id: "msg-1",
      draftKey: "proj-1::draft-1",
      seq: seq2,
      role: "assistant",
      adapterId: "codex",
      model: "gpt-6.1-sol",
      text: "",
      toolCallsJson: "[]",
      timestamp: "2026-12-02T10:00:01.000Z",
    });
    db1.updateMessage("msg-1", {
      text: "Done building DashboardPage.",
      stopReason: "end_turn",
      toolCallsJson: JSON.stringify([{ toolCallId: "tc-1", title: "Read", status: "completed" }]),
    });

    db1.upsertProviderThread({
      draftKey: "proj-1::draft-1",
      adapterId: "codex",
      nativeThreadId: "thread-xyz",
      lastSyncedSeq: 2,
      cwd: "/tmp/worktree",
    });

    db1.upsertProviderCache("codex", JSON.stringify({ adapterId: "codex", version: "0.167.1" }));
    const handoffPath = await db1.writeHandoffFile(
      "proj-1::draft-1",
      "### User\nDesign a dashboard",
    );
    expect(existsSync(handoffPath)).toBe(true);
    expect(await readFile(handoffPath, "utf8")).toContain("Design a dashboard");

    db1.close();

    // Reopen fresh instance against the same SQLite DB
    const db2 = new MurasakiStateDb(homeDir);
    const meta = db2.getSessionMeta("proj-1::draft-1");
    expect(meta?.activeAdapterId).toBe("codex");
    expect(meta?.activeModel).toBe("gpt-6.1-sol");
    expect(meta?.activeEffort).toBe("high");

    const messages = db2.listMessages("proj-1::draft-1");
    expect(messages).toHaveLength(2);
    expect(messages[1]?.text).toBe("Done building DashboardPage.");
    expect(messages[1]?.stopReason).toBe("end_turn");

    const thread = db2.getProviderThread("proj-1::draft-1", "codex");
    expect(thread?.nativeThreadId).toBe("thread-xyz");
    expect(thread?.lastSyncedSeq).toBe(2);

    const caches = db2.listProviderCache();
    expect(caches).toHaveLength(1);
    expect(JSON.parse(caches[0]?.snapshotJson ?? "{}")).toMatchObject({
      adapterId: "codex",
      version: "0.167.1",
    });

    // Rollback deletion helpers
    db2.insertMessage({
      id: "usr-2",
      draftKey: "proj-1::draft-1",
      seq: 3,
      role: "user",
      adapterId: "codex",
      text: "Follow up question",
      timestamp: "2026-12-02T10:01:00.000Z",
    });
    const deleted = db2.deleteMessagesFromSeq("proj-1::draft-1", 3);
    expect(deleted).toBe(1);
    expect(db2.listMessages("proj-1::draft-1")).toHaveLength(2);

    db2.deleteProviderThreadsForDraft("proj-1::draft-1");
    expect(db2.listProviderThreads("proj-1::draft-1")).toHaveLength(0);

    // Multi-thread management & legacy default thread migration (id = draftKey)
    const defaultThread = db2.ensureDefaultThread({
      draftKey: "proj-1::draft-1",
      projectId: "proj-1",
      draftId: "draft-1",
      defaultAdapterId: "codex",
    });
    expect(defaultThread.id).toBe("proj-1::draft-1");
    expect(defaultThread.isActive).toBe(true);
    expect(defaultThread.title).toBe("Design a dashboard");

    const secondThread = db2.createThread({
      draftKey: "proj-1::draft-1",
      projectId: "proj-1",
      draftId: "draft-1",
      activeAdapterId: "codex",
    });
    expect(secondThread.id).not.toBe("proj-1::draft-1");
    expect(secondThread.isActive).toBe(true);
    expect(db2.getActiveThread("proj-1::draft-1")?.id).toBe(secondThread.id);
    expect(db2.listThreads("proj-1::draft-1")).toHaveLength(2);

    db2.updateThreadTitleIfDefault(secondThread.id, "Refine sidebar typography");
    expect(db2.getActiveThread("proj-1::draft-1")?.title).toBe("Refine sidebar typography");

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
    expect(db2.listMessages("proj-1::draft-1")).toHaveLength(2);

    db2.setActiveThread("proj-1::draft-1", defaultThread.id);
    expect(db2.getActiveThread("proj-1::draft-1")?.id).toBe(defaultThread.id);

    const afterDelete = db2.deleteThread("proj-1::draft-1", secondThread.id);
    expect(afterDelete?.id).toBe(defaultThread.id);
    expect(db2.listThreads("proj-1::draft-1")).toHaveLength(1);
    expect(db2.listMessages(secondThread.id)).toHaveLength(0);

    db2.close();
  });
});
