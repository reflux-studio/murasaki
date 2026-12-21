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
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("MurasakiStateDb (node:sqlite WAL persistence)", () => {
  it("persists workspace-scoped threads, CoT thoughts, markers, provider cache, and handoff transcripts across reopens", async () => {
    const homeDir = await makeTempHome();
    const db1 = new MurasakiStateDb(homeDir);

    const thread1 = db1.createThread({
      workspaceId: "ws-1",
      activeAdapterId: "codex",
      activeModel: "gpt-6.1-sol",
      activeEffort: "high",
    });
    expect(thread1.workspaceId).toBe("ws-1");
    expect(thread1.id).toMatch(/^ws-1::t-/);
    expect(thread1.isActive).toBe(true);
    const threadSchemaDb = new DatabaseSync(db1.dbPath);
    const threadColumns = threadSchemaDb
      .prepare("PRAGMA table_info(agent_threads)")
      .all() as Array<{ name?: string }>;
    threadSchemaDb.close();
    expect(threadColumns.some((c) => c.name === "bound_draft_id")).toBe(false);

    const seq1 = db1.getNextMessageSeq(thread1.id);
    expect(seq1).toBe(1);
    db1.insertMessage({
      id: "usr-1",
      threadId: thread1.id,
      seq: seq1,
      role: "user",
      adapterId: "codex",
      model: "gpt-6.1-sol",
      text: "Design a dashboard",
      timestamp: "2026-12-02T10:00:00.000Z",
    });

    const seq2 = db1.getNextMessageSeq(thread1.id);
    db1.insertMessage({
      id: "msg-1",
      threadId: thread1.id,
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

    db1.upsertProviderThread({
      threadId: thread1.id,
      adapterId: "codex",
      nativeThreadId: "thread-xyz",
      lastSyncedSeq: 2,
      cwd: "/tmp/ws-1",
    });
    db1.upsertProviderCache("codex", JSON.stringify({ adapterId: "codex", version: "0.167.1" }));
    const handoffPath = await db1.writeHandoffFile("ws-1", "### User\nDesign a dashboard");
    expect(existsSync(handoffPath)).toBe(true);
    expect(await readFile(handoffPath, "utf8")).toContain("Design a dashboard");

    db1.close();

    const db2 = new MurasakiStateDb(homeDir);
    const active = db2.getActiveThread("ws-1");
    expect(active?.id).toBe(thread1.id);
    expect(active?.activeAdapterId).toBe("codex");
    expect(active?.activeModel).toBe("gpt-6.1-sol");
    expect(active?.activeEffort).toBe("high");

    const messages = db2.listMessages(thread1.id);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.thoughtText).toBe("Inspecting dashboard tokens first");
    expect(messages[1]?.stopReason).toBe("end_turn");
    expect(JSON.parse(messages[1]?.partsJson ?? "[]").map((p: { type: string }) => p.type)).toEqual(
      ["thinking", "tool", "text"],
    );

    const providerThread = db2.getProviderThread(thread1.id, "codex");
    expect(providerThread?.nativeThreadId).toBe("thread-xyz");

    const secondThread = db2.createThread({ workspaceId: "ws-1", activeAdapterId: "codex" });
    expect(secondThread.id).not.toBe(thread1.id);
    expect(db2.listThreads("ws-1")).toHaveLength(2);

    db2.setActiveThread("ws-1", thread1.id);
    expect(db2.getActiveThread("ws-1")?.id).toBe(thread1.id);

    const afterDelete = db2.deleteThread("ws-1", secondThread.id);
    expect(afterDelete?.id).toBe(thread1.id);
    expect(db2.listThreads("ws-1")).toHaveLength(1);
    db2.close();
  });

  it("auto-migrates older agent_messages tables missing parts_json", async () => {
    const homeDir = await makeTempHome();
    const stateDir = path.join(homeDir, "state");
    await mkdir(stateDir, { recursive: true });
    const legacyDb = new DatabaseSync(path.join(stateDir, "murasaki.db"));
    legacyDb.exec(`
      CREATE TABLE agent_messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL,
        adapter_id TEXT, model TEXT, text TEXT NOT NULL, thought_text TEXT, stop_reason TEXT,
        tool_calls_json TEXT, marker_kind TEXT, marker_meta_json TEXT, timestamp TEXT NOT NULL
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
    db.close();
  });

  it("smoothly migrates legacy multi-key tables to single-key workspace model (TC-03)", async () => {
    const homeDir = await makeTempHome();
    await mkdir(path.join(homeDir, "workspaces", "p-c9a1c1"), { recursive: true });
    await mkdir(path.join(homeDir, "workspaces", "ds-a8dc16"), { recursive: true });
    const stateDir = path.join(homeDir, "state");
    await mkdir(stateDir, { recursive: true });

    const legacyDb = new DatabaseSync(path.join(stateDir, "murasaki.db"));
    legacyDb.exec(`
      CREATE TABLE agent_sessions (
        asset_key TEXT PRIMARY KEY, active_adapter_id TEXT NOT NULL, active_model TEXT, active_effort TEXT, updated_at TEXT NOT NULL
      );
      INSERT INTO agent_sessions VALUES ('p-c9a1c1', 'codex', NULL, NULL, '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_sessions VALUES ('p-c9a1c1::t-2b25', 'codex', 'm2', NULL, '2026-01-02T00:00:00.000Z');
      INSERT INTO agent_sessions VALUES ('ds:ds-a8dc16', 'claude-code', NULL, NULL, '2026-01-03T00:00:00.000Z');
      INSERT INTO agent_sessions VALUES ('ds:kibo-ui', 'codex', NULL, NULL, '2026-01-04T00:00:00.000Z');

      CREATE TABLE agent_threads (
        id TEXT PRIMARY KEY, asset_key TEXT NOT NULL, bound_draft_id TEXT, title TEXT NOT NULL,
        active_adapter_id TEXT NOT NULL, active_model TEXT, active_effort TEXT,
        is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO agent_threads VALUES ('ds:ds-a8dc16::t-11', 'ds:ds-a8dc16', 'draft-x', 'Design', 'claude-code', NULL, NULL, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_threads VALUES ('p-c9a1c1::t-1', 'p-c9a1c1', 'draft-y', 'Project Design', 'codex', NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_threads VALUES ('ds:kibo-ui::t-orphan', 'ds:kibo-ui', 'draft-z', 'Orphan Thread', 'codex', NULL, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

      CREATE TABLE agent_provider_threads (
        thread_id TEXT NOT NULL, adapter_id TEXT NOT NULL, native_thread_id TEXT NOT NULL,
        last_synced_seq INTEGER NOT NULL DEFAULT 0, cwd TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (thread_id, adapter_id)
      );
      INSERT INTO agent_provider_threads VALUES ('ds:ds-a8dc16::t-11', 'claude-code', 'native-1', 0, '${path.join(homeDir, "design-systems", "ds-a8dc16")}', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_provider_threads VALUES ('ds-a8dc16::t-11', 'claude-code', 'native-old', 1, '/legacy/ds-a8dc16', '2025-12-31T00:00:00.000Z');
      INSERT INTO agent_provider_threads VALUES ('p-c9a1c1::t-1', 'codex', 'native-2', 3, '${path.join(homeDir, "projects", "p-c9a1c1", "main")}', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_provider_threads VALUES ('ds:kibo-ui::t-orphan', 'codex', 'native-orphan', 0, '/legacy/kibo-ui', '2026-01-01T00:00:00.000Z');

      CREATE TABLE agent_messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL,
        adapter_id TEXT, model TEXT, text TEXT NOT NULL, thought_text TEXT, stop_reason TEXT,
        tool_calls_json TEXT, marker_kind TEXT, marker_meta_json TEXT, timestamp TEXT NOT NULL
      );
      INSERT INTO agent_messages (id, thread_id, seq, role, text, timestamp) VALUES ('msg-keep', 'ds:ds-a8dc16::t-11', 1, 'user', 'Keep me', '2026-01-01T00:00:00.000Z');
      INSERT INTO agent_messages (id, thread_id, seq, role, text, timestamp) VALUES ('msg-orphan', 'ds:kibo-ui::t-orphan', 1, 'user', 'Drop me', '2026-01-01T00:00:00.000Z');

      CREATE TABLE comment_threads (
        id TEXT PRIMARY KEY, draft_key TEXT NOT NULL, project_id TEXT NOT NULL, draft_id TEXT NOT NULL,
        route TEXT NOT NULL, anchor_kind TEXT NOT NULL DEFAULT 'element', anchor_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO comment_threads VALUES ('cmt-1', 'ds:ds-a8dc16::main', 'ds:ds-a8dc16', 'main', '/', 'general', '{"kind":"general"}', 'open', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

      CREATE TABLE comment_messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, author_role TEXT NOT NULL, author_name TEXT,
        body TEXT NOT NULL, attachments_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES comment_threads (id) ON DELETE CASCADE
      );
      INSERT INTO comment_messages VALUES ('cm-1', 'cmt-1', 'human', 'Ada', 'Looks great', '[{"id":"att-1","path":"/tmp/mockup.png","mimeType":"image/png"}]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    `);
    legacyDb.close();

    const db = new MurasakiStateDb(homeDir);

    // agent_sessions grouped by workspace_id, latest updated_at, orphan kibo-ui cleaned
    expect(db.getSessionMeta("p-c9a1c1")?.activeModel).toBe("m2");
    expect(db.getSessionMeta("ds-a8dc16")?.activeAdapterId).toBe("claude-code");
    expect(db.getSessionMeta("kibo-ui")).toBeNull();
    const sessionRows = new DatabaseSync(path.join(stateDir, "murasaki.db"))
      .prepare("SELECT workspace_id FROM agent_sessions ORDER BY workspace_id")
      .all() as Array<{ workspace_id?: string }>;
    expect(sessionRows.map((row) => row.workspace_id)).toEqual(["ds-a8dc16", "p-c9a1c1"]);
    expect(sessionRows.every((row) => !String(row.workspace_id).includes("::t-"))).toBe(true);

    // agent_threads: id keeps ::t-* suffix (ds: prefix stripped), workspace_id normalized, no bound_draft_id column
    const cols = new DatabaseSync(path.join(stateDir, "murasaki.db"))
      .prepare("PRAGMA table_info(agent_threads)")
      .all() as Array<{ name?: string }>;
    expect(cols.some((c) => c.name === "bound_draft_id")).toBe(false);
    const migratedThread = db.getThread("ds-a8dc16::t-11");
    expect(migratedThread?.workspaceId).toBe("ds-a8dc16");
    const projectThread = db.getThread("p-c9a1c1::t-1");
    expect(projectThread?.workspaceId).toBe("p-c9a1c1");
    expect(db.getThread("kibo-ui::t-orphan")).toBeNull();

    // agent_provider_threads.cwd rewritten to <homeDir>/workspaces/<id>
    const provider = db.getProviderThread("ds-a8dc16::t-11", "claude-code");
    expect(provider?.cwd).toBe(path.join(homeDir, "workspaces", "ds-a8dc16"));
    expect(provider?.nativeThreadId).toBe("native-1");
    expect(db.listProviderThreads("ds-a8dc16::t-11")).toHaveLength(1);
    const projectProvider = db.getProviderThread("p-c9a1c1::t-1", "codex");
    expect(projectProvider?.cwd).toBe(path.join(homeDir, "workspaces", "p-c9a1c1"));
    expect(db.listProviderThreads("kibo-ui::t-orphan")).toEqual([]);
    const keptMessages = db.listMessages("ds-a8dc16::t-11");
    expect(keptMessages.map((message) => message.text)).toEqual(["Keep me"]);
    expect(db.listMessages("kibo-ui::t-orphan")).toEqual([]);

    // comment_threads single workspace_id key (no draft_key/draft_id columns)
    const commentCols = new DatabaseSync(path.join(stateDir, "murasaki.db"))
      .prepare("PRAGMA table_info(comment_threads)")
      .all() as Array<{ name?: string }>;
    expect(commentCols.some((c) => c.name === "draft_key")).toBe(false);
    expect(commentCols.some((c) => c.name === "draft_id")).toBe(false);
    const commentThreads = db.listCommentThreads("ds-a8dc16");
    expect(commentThreads).toHaveLength(1);
    expect(commentThreads[0]?.id).toBe("cmt-1");
    const commentMessages = db.listCommentMessages("cmt-1");
    expect(commentMessages).toHaveLength(1);
    expect(commentMessages[0]).toMatchObject({
      id: "cm-1",
      threadId: "cmt-1",
      authorRole: "human",
      authorName: "Ada",
      body: "Looks great",
      attachmentsJson: '[{"id":"att-1","path":"/tmp/mockup.png","mimeType":"image/png"}]',
    });
    db.close();
  });
});
