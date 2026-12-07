import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomic } from "./atomic-file.js";

export interface PersistedAgentThread {
  id: string;
  draftKey: string;
  projectId: string;
  draftId: string;
  title: string;
  activeAdapterId: string;
  activeModel?: string;
  activeEffort?: string;
  isActive: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedSessionMeta {
  draftKey: string;
  projectId: string;
  draftId: string;
  activeAdapterId: string;
  activeModel?: string;
  activeEffort?: string;
  updatedAt: string;
}

export interface PersistedChatMessage {
  id: string;
  draftKey: string;
  seq: number;
  role: "user" | "assistant" | "system";
  adapterId?: string;
  model?: string;
  text: string;
  stopReason?: string;
  toolCallsJson?: string;
  handoffNotice?: string;
  timestamp: string;
}

export interface PersistedProviderThread {
  draftKey: string;
  adapterId: string;
  nativeThreadId: string;
  lastSyncedSeq: number;
  cwd: string;
  updatedAt: string;
}

export interface PersistedProviderCacheRow {
  adapterId: string;
  snapshotJson: string;
  updatedAt: string;
}

export interface PersistedCommentThreadRow {
  id: string;
  draftKey: string;
  projectId: string;
  draftId: string;
  route: string;
  anchorKind: string;
  anchorJson: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedCommentMessageRow {
  id: string;
  threadId: string;
  authorRole: "human" | "agent";
  authorName?: string;
  body: string;
  attachmentsJson?: string;
  createdAt: string;
  updatedAt: string;
}

function sanitizeKeyForFilename(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/**
 * WAL-backed SQLite persistence using Node 24 / Electron 45 built-in `node:sqlite`.
 * Owns durable Draft agent chat history, per-harness native thread handles, provider
 * capability/model caches, and schema-ready comment tables.
 */
export class MurasakiStateDb {
  readonly homeDir: string;
  readonly dbPath: string;
  private db: DatabaseSync | null = null;

  constructor(homeDir: string) {
    this.homeDir = path.resolve(homeDir);
    this.dbPath = path.join(this.homeDir, "state", "murasaki.db");
  }

  private getDb(): DatabaseSync {
    if (this.db) {
      return this.db;
    }
    mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const db = new DatabaseSync(this.dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS agent_sessions (
        draft_key TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        draft_id TEXT NOT NULL,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_messages (
        id TEXT PRIMARY KEY,
        draft_key TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        adapter_id TEXT,
        model TEXT,
        text TEXT NOT NULL,
        stop_reason TEXT,
        tool_calls_json TEXT,
        handoff_notice TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_messages_draft_seq
        ON agent_messages (draft_key, seq);

      CREATE TABLE IF NOT EXISTS agent_provider_threads (
        draft_key TEXT NOT NULL,
        adapter_id TEXT NOT NULL,
        native_thread_id TEXT NOT NULL,
        last_synced_seq INTEGER NOT NULL DEFAULT 0,
        cwd TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (draft_key, adapter_id)
      );

      CREATE TABLE IF NOT EXISTS provider_cache (
        adapter_id TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS comment_threads (
        id TEXT PRIMARY KEY,
        draft_key TEXT NOT NULL,
        project_id TEXT NOT NULL,
        draft_id TEXT NOT NULL,
        route TEXT NOT NULL,
        anchor_kind TEXT NOT NULL DEFAULT 'element',
        anchor_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_comment_threads_draft
        ON comment_threads (draft_key, status);

      CREATE TABLE IF NOT EXISTS comment_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        author_role TEXT NOT NULL,
        author_name TEXT,
        body TEXT NOT NULL,
        attachments_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES comment_threads (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_comment_messages_thread
        ON comment_messages (thread_id, created_at);

      CREATE TABLE IF NOT EXISTS agent_threads (
        id TEXT PRIMARY KEY,
        draft_key TEXT NOT NULL,
        project_id TEXT NOT NULL,
        draft_id TEXT NOT NULL,
        title TEXT NOT NULL,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_threads_draft
        ON agent_threads (draft_key, updated_at DESC);
    `);
    this.db = db;
    return db;
  }

  getSessionMeta(draftKey: string): PersistedSessionMeta | null {
    const row = this.getDb()
      .prepare(
        `SELECT draft_key, project_id, draft_id, active_adapter_id, active_model, active_effort, updated_at
         FROM agent_sessions WHERE draft_key = ?`,
      )
      .get(draftKey) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      draftKey: String(row.draft_key),
      projectId: String(row.project_id),
      draftId: String(row.draft_id),
      activeAdapterId: String(row.active_adapter_id),
      activeModel: typeof row.active_model === "string" ? row.active_model : undefined,
      activeEffort: typeof row.active_effort === "string" ? row.active_effort : undefined,
      updatedAt: String(row.updated_at),
    };
  }

  upsertSessionMeta(meta: Omit<PersistedSessionMeta, "updatedAt"> & { updatedAt?: string }): void {
    const updatedAt = meta.updatedAt ?? new Date().toISOString();
    this.getDb()
      .prepare(
        `INSERT INTO agent_sessions (draft_key, project_id, draft_id, active_adapter_id, active_model, active_effort, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (draft_key) DO UPDATE SET
           active_adapter_id = excluded.active_adapter_id,
           active_model = excluded.active_model,
           active_effort = excluded.active_effort,
           updated_at = excluded.updated_at`,
      )
      .run(
        meta.draftKey,
        meta.projectId,
        meta.draftId,
        meta.activeAdapterId,
        meta.activeModel ?? null,
        meta.activeEffort ?? null,
        updatedAt,
      );
  }

  listMessages(draftKey: string): PersistedChatMessage[] {
    const rows = this.getDb()
      .prepare(
        `SELECT id, draft_key, seq, role, adapter_id, model, text, stop_reason, tool_calls_json, handoff_notice, timestamp
         FROM agent_messages WHERE draft_key = ? ORDER BY seq ASC`,
      )
      .all(draftKey) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      draftKey: String(row.draft_key),
      seq: Number(row.seq),
      role: row.role as PersistedChatMessage["role"],
      adapterId: typeof row.adapter_id === "string" ? row.adapter_id : undefined,
      model: typeof row.model === "string" ? row.model : undefined,
      text: String(row.text),
      stopReason: typeof row.stop_reason === "string" ? row.stop_reason : undefined,
      toolCallsJson: typeof row.tool_calls_json === "string" ? row.tool_calls_json : undefined,
      handoffNotice: typeof row.handoff_notice === "string" ? row.handoff_notice : undefined,
      timestamp: String(row.timestamp),
    }));
  }

  getNextMessageSeq(draftKey: string): number {
    const row = this.getDb()
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_messages WHERE draft_key = ?")
      .get(draftKey) as Record<string, unknown> | undefined;
    return Number(row?.max_seq ?? 0) + 1;
  }

  insertMessage(msg: PersistedChatMessage): void {
    this.getDb()
      .prepare(
        `INSERT INTO agent_messages (id, draft_key, seq, role, adapter_id, model, text, stop_reason, tool_calls_json, handoff_notice, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.id,
        msg.draftKey,
        msg.seq,
        msg.role,
        msg.adapterId ?? null,
        msg.model ?? null,
        msg.text,
        msg.stopReason ?? null,
        msg.toolCallsJson ?? null,
        msg.handoffNotice ?? null,
        msg.timestamp,
      );
  }

  updateMessage(
    id: string,
    patch: {
      text?: string;
      stopReason?: string;
      toolCallsJson?: string;
      adapterId?: string;
      model?: string;
      handoffNotice?: string;
    },
  ): void {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    if (patch.text !== undefined) {
      sets.push("text = ?");
      params.push(patch.text);
    }
    if (patch.stopReason !== undefined) {
      sets.push("stop_reason = ?");
      params.push(patch.stopReason);
    }
    if (patch.toolCallsJson !== undefined) {
      sets.push("tool_calls_json = ?");
      params.push(patch.toolCallsJson);
    }
    if (patch.adapterId !== undefined) {
      sets.push("adapter_id = ?");
      params.push(patch.adapterId);
    }
    if (patch.model !== undefined) {
      sets.push("model = ?");
      params.push(patch.model);
    }
    if (patch.handoffNotice !== undefined) {
      sets.push("handoff_notice = ?");
      params.push(patch.handoffNotice);
    }
    if (sets.length === 0) {
      return;
    }
    params.push(id);
    this.getDb()
      .prepare(`UPDATE agent_messages SET ${sets.join(", ")} WHERE id = ?`)
      .run(...params);
  }

  deleteMessagesFromSeq(draftKey: string, fromSeq: number): number {
    const res = this.getDb()
      .prepare("DELETE FROM agent_messages WHERE draft_key = ? AND seq >= ?")
      .run(draftKey, fromSeq);
    return Number(res.changes ?? 0);
  }

  getProviderThread(draftKey: string, adapterId: string): PersistedProviderThread | null {
    const row = this.getDb()
      .prepare(
        `SELECT draft_key, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at
         FROM agent_provider_threads WHERE draft_key = ? AND adapter_id = ?`,
      )
      .get(draftKey, adapterId) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      draftKey: String(row.draft_key),
      adapterId: String(row.adapter_id),
      nativeThreadId: String(row.native_thread_id),
      lastSyncedSeq: Number(row.last_synced_seq ?? 0),
      cwd: String(row.cwd),
      updatedAt: String(row.updated_at),
    };
  }

  listProviderThreads(draftKey: string): PersistedProviderThread[] {
    const rows = this.getDb()
      .prepare(
        `SELECT draft_key, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at
         FROM agent_provider_threads WHERE draft_key = ?`,
      )
      .all(draftKey) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      draftKey: String(row.draft_key),
      adapterId: String(row.adapter_id),
      nativeThreadId: String(row.native_thread_id),
      lastSyncedSeq: Number(row.last_synced_seq ?? 0),
      cwd: String(row.cwd),
      updatedAt: String(row.updated_at),
    }));
  }

  upsertProviderThread(
    thread: Omit<PersistedProviderThread, "updatedAt"> & { updatedAt?: string },
  ): void {
    const updatedAt = thread.updatedAt ?? new Date().toISOString();
    this.getDb()
      .prepare(
        `INSERT INTO agent_provider_threads (draft_key, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (draft_key, adapter_id) DO UPDATE SET
           native_thread_id = excluded.native_thread_id,
           last_synced_seq = excluded.last_synced_seq,
           cwd = excluded.cwd,
           updated_at = excluded.updated_at`,
      )
      .run(
        thread.draftKey,
        thread.adapterId,
        thread.nativeThreadId,
        thread.lastSyncedSeq,
        thread.cwd,
        updatedAt,
      );
  }

  deleteProviderThread(draftKey: string, adapterId: string): void {
    this.getDb()
      .prepare("DELETE FROM agent_provider_threads WHERE draft_key = ? AND adapter_id = ?")
      .run(draftKey, adapterId);
  }

  deleteProviderThreadsForDraft(draftKey: string): void {
    this.getDb().prepare("DELETE FROM agent_provider_threads WHERE draft_key = ?").run(draftKey);
  }

  getProviderCache(adapterId: string): PersistedProviderCacheRow | null {
    const row = this.getDb()
      .prepare(
        "SELECT adapter_id, snapshot_json, updated_at FROM provider_cache WHERE adapter_id = ?",
      )
      .get(adapterId) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      adapterId: String(row.adapter_id),
      snapshotJson: String(row.snapshot_json),
      updatedAt: String(row.updated_at),
    };
  }

  listProviderCache(): PersistedProviderCacheRow[] {
    const rows = this.getDb()
      .prepare("SELECT adapter_id, snapshot_json, updated_at FROM provider_cache")
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      adapterId: String(row.adapter_id),
      snapshotJson: String(row.snapshot_json),
      updatedAt: String(row.updated_at),
    }));
  }

  upsertProviderCache(adapterId: string, snapshotJson: string, updatedAt?: string): void {
    const stamp = updatedAt ?? new Date().toISOString();
    this.getDb()
      .prepare(
        `INSERT INTO provider_cache (adapter_id, snapshot_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (adapter_id) DO UPDATE SET
           snapshot_json = excluded.snapshot_json,
           updated_at = excluded.updated_at`,
      )
      .run(adapterId, snapshotJson, stamp);
  }

  deleteProviderCache(adapterId: string): void {
    this.getDb().prepare("DELETE FROM provider_cache WHERE adapter_id = ?").run(adapterId);
  }

  listCommentThreads(draftKey: string): PersistedCommentThreadRow[] {
    const rows = this.getDb()
      .prepare(
        `SELECT id, draft_key, project_id, draft_id, route, anchor_kind, anchor_json, status, created_at, updated_at
         FROM comment_threads WHERE draft_key = ? ORDER BY created_at ASC`,
      )
      .all(draftKey) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      draftKey: String(row.draft_key),
      projectId: String(row.project_id),
      draftId: String(row.draft_id),
      route: String(row.route),
      anchorKind: String(row.anchor_kind),
      anchorJson: String(row.anchor_json),
      status: String(row.status),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  getCommentThread(id: string): PersistedCommentThreadRow | null {
    const row = this.getDb()
      .prepare(
        `SELECT id, draft_key, project_id, draft_id, route, anchor_kind, anchor_json, status, created_at, updated_at
         FROM comment_threads WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      id: String(row.id),
      draftKey: String(row.draft_key),
      projectId: String(row.project_id),
      draftId: String(row.draft_id),
      route: String(row.route),
      anchorKind: String(row.anchor_kind),
      anchorJson: String(row.anchor_json),
      status: String(row.status),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  insertCommentThread(row: PersistedCommentThreadRow): void {
    this.getDb()
      .prepare(
        `INSERT INTO comment_threads (id, draft_key, project_id, draft_id, route, anchor_kind, anchor_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.draftKey,
        row.projectId,
        row.draftId,
        row.route,
        row.anchorKind,
        row.anchorJson,
        row.status,
        row.createdAt,
        row.updatedAt,
      );
  }

  updateCommentThreadStatus(id: string, status: string, updatedAt: string): void {
    this.getDb()
      .prepare("UPDATE comment_threads SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, updatedAt, id);
  }

  updateCommentThreadAnchor(
    id: string,
    anchorKind: string,
    anchorJson: string,
    updatedAt: string,
  ): void {
    this.getDb()
      .prepare(
        "UPDATE comment_threads SET anchor_kind = ?, anchor_json = ?, updated_at = ? WHERE id = ?",
      )
      .run(anchorKind, anchorJson, updatedAt, id);
  }

  deleteCommentThread(id: string): boolean {
    const res = this.getDb().prepare("DELETE FROM comment_threads WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  listCommentMessages(threadId: string): PersistedCommentMessageRow[] {
    const rows = this.getDb()
      .prepare(
        `SELECT id, thread_id, author_role, author_name, body, attachments_json, created_at, updated_at
         FROM comment_messages WHERE thread_id = ? ORDER BY created_at ASC`,
      )
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      threadId: String(row.thread_id),
      authorRole: (row.author_role === "agent" ? "agent" : "human") as "human" | "agent",
      authorName: typeof row.author_name === "string" ? row.author_name : undefined,
      body: String(row.body),
      attachmentsJson: typeof row.attachments_json === "string" ? row.attachments_json : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  insertCommentMessage(row: PersistedCommentMessageRow): void {
    this.getDb()
      .prepare(
        `INSERT INTO comment_messages (id, thread_id, author_role, author_name, body, attachments_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.threadId,
        row.authorRole,
        row.authorName ?? null,
        row.body,
        row.attachmentsJson ?? null,
        row.createdAt,
        row.updatedAt,
      );
  }

  updateCommentMessageBody(id: string, body: string, updatedAt: string): void {
    this.getDb()
      .prepare("UPDATE comment_messages SET body = ?, updated_at = ? WHERE id = ?")
      .run(body, updatedAt, id);
  }

  listThreads(draftKey: string): PersistedAgentThread[] {
    const rows = this.getDb()
      .prepare(
        `SELECT t.id, t.draft_key, t.project_id, t.draft_id, t.title, t.active_adapter_id,
                t.active_model, t.active_effort, t.is_active, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM agent_messages m WHERE m.draft_key = t.id AND m.role != 'system') AS msg_count
         FROM agent_threads t
         WHERE t.draft_key = ?
         ORDER BY t.is_active DESC, t.updated_at DESC, t.created_at DESC`,
      )
      .all(draftKey) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      draftKey: String(row.draft_key),
      projectId: String(row.project_id),
      draftId: String(row.draft_id),
      title: String(row.title),
      activeAdapterId: String(row.active_adapter_id),
      activeModel: typeof row.active_model === "string" ? row.active_model : undefined,
      activeEffort: typeof row.active_effort === "string" ? row.active_effort : undefined,
      isActive: Number(row.is_active ?? 0) === 1,
      messageCount: Number(row.msg_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  getActiveThread(draftKey: string): PersistedAgentThread | null {
    const threads = this.listThreads(draftKey);
    return threads.find((t) => t.isActive) ?? threads[0] ?? null;
  }

  getActiveThreadStrict(draftKey: string): PersistedAgentThread | null {
    const threads = this.listThreads(draftKey);
    return threads.find((t) => t.isActive) ?? null;
  }

  clearActiveThread(draftKey: string): void {
    this.getDb()
      .prepare("UPDATE agent_threads SET is_active = 0 WHERE draft_key = ?")
      .run(draftKey);
  }

  migrateLegacyMessagesToThreadIfNeeded(input: {
    draftKey: string;
    projectId: string;
    draftId: string;
    defaultAdapterId?: string;
  }): PersistedAgentThread | null {
    const existing = this.listThreads(input.draftKey);
    if (existing.length > 0) {
      return existing.find((t) => t.isActive) ?? null;
    }
    const legacyMsgs = this.listMessages(input.draftKey).filter((m) => m.role !== "system");
    if (legacyMsgs.length === 0) {
      return null;
    }
    const legacyMeta = this.getSessionMeta(input.draftKey);
    const now =
      legacyMeta?.updatedAt ??
      legacyMsgs[legacyMsgs.length - 1]?.timestamp ??
      new Date().toISOString();
    const firstMsg = legacyMsgs.find((m) => m.role === "user");
    const derivedTitle = firstMsg?.text
      ? firstMsg.text.replace(/\s+/g, " ").trim().slice(0, 48)
      : "新对话";
    const adapterId = legacyMeta?.activeAdapterId ?? input.defaultAdapterId ?? "codex";

    this.getDb()
      .prepare(
        `INSERT INTO agent_threads (id, draft_key, project_id, draft_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        input.draftKey,
        input.draftKey,
        input.projectId,
        input.draftId,
        derivedTitle || "新对话",
        adapterId,
        legacyMeta?.activeModel ?? null,
        legacyMeta?.activeEffort ?? null,
        now,
        now,
      );
    return this.getActiveThreadStrict(input.draftKey);
  }

  pruneEmptyThreads(draftKey: string, excludeThreadId?: string): void {
    const emptyIds = this.listThreads(draftKey)
      .filter((t) => t.messageCount === 0 && t.id !== excludeThreadId)
      .map((t) => t.id);
    if (emptyIds.length === 0) return;
    const db = this.getDb();
    for (const id of emptyIds) {
      db.prepare("DELETE FROM agent_messages WHERE draft_key = ?").run(id);
      db.prepare("DELETE FROM agent_provider_threads WHERE draft_key = ?").run(id);
      if (id !== draftKey) {
        db.prepare("DELETE FROM agent_sessions WHERE draft_key = ?").run(id);
      }
      db.prepare("DELETE FROM agent_threads WHERE id = ? AND draft_key = ?").run(id, draftKey);
    }
  }

  ensureDefaultThread(input: {
    draftKey: string;
    projectId: string;
    draftId: string;
    defaultAdapterId?: string;
    defaultTitle?: string;
  }): PersistedAgentThread {
    const existing = this.listThreads(input.draftKey);
    const active = existing.find((t) => t.isActive) ?? existing[0];
    if (active) {
      if (!active.isActive) {
        this.setActiveThread(input.draftKey, active.id);
        return { ...active, isActive: true };
      }
      return active;
    }

    const legacyMeta = this.getSessionMeta(input.draftKey);
    const now = legacyMeta?.updatedAt ?? new Date().toISOString();
    const firstMsg = this.listMessages(input.draftKey).find((m) => m.role === "user");
    const derivedTitle = firstMsg?.text
      ? firstMsg.text.replace(/\s+/g, " ").trim().slice(0, 42)
      : (input.defaultTitle ?? "默认会话");
    const adapterId = legacyMeta?.activeAdapterId ?? input.defaultAdapterId ?? "codex";

    this.getDb()
      .prepare(
        `INSERT INTO agent_threads (id, draft_key, project_id, draft_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        input.draftKey,
        input.draftKey,
        input.projectId,
        input.draftId,
        derivedTitle || "默认会话",
        adapterId,
        legacyMeta?.activeModel ?? null,
        legacyMeta?.activeEffort ?? null,
        now,
        now,
      );

    return this.getActiveThread(input.draftKey) as PersistedAgentThread;
  }

  createThread(input: {
    draftKey: string;
    projectId: string;
    draftId: string;
    title?: string;
    activeAdapterId: string;
    activeModel?: string;
    activeEffort?: string;
  }): PersistedAgentThread {
    const id = `${input.draftKey}::t-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE draft_key = ?").run(input.draftKey);
    db.prepare(
      `INSERT INTO agent_threads (id, draft_key, project_id, draft_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      input.draftKey,
      input.projectId,
      input.draftId,
      input.title?.trim() || "新对话",
      input.activeAdapterId,
      input.activeModel ?? null,
      input.activeEffort ?? null,
      now,
      now,
    );
    this.upsertSessionMeta({
      draftKey: id,
      projectId: input.projectId,
      draftId: input.draftId,
      activeAdapterId: input.activeAdapterId,
      activeModel: input.activeModel,
      activeEffort: input.activeEffort,
      updatedAt: now,
    });
    return this.getActiveThread(input.draftKey) as PersistedAgentThread;
  }

  setActiveThread(draftKey: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    const row = db
      .prepare("SELECT id FROM agent_threads WHERE id = ? AND draft_key = ?")
      .get(threadId, draftKey) as { id?: string } | undefined;
    if (!row?.id) {
      return null;
    }
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE draft_key = ?").run(draftKey);
    db.prepare("UPDATE agent_threads SET is_active = 1 WHERE id = ?").run(threadId);
    return this.getActiveThread(draftKey);
  }

  touchThread(
    threadId: string,
    patch?: {
      title?: string;
      activeAdapterId?: string;
      activeModel?: string;
      activeEffort?: string;
      updatedAt?: string;
    },
  ): void {
    const updatedAt = patch?.updatedAt ?? new Date().toISOString();
    const sets = ["updated_at = ?"];
    const params: Array<string | number | null> = [updatedAt];
    if (patch?.title !== undefined) {
      sets.push("title = ?");
      params.push(patch.title);
    }
    if (patch?.activeAdapterId !== undefined) {
      sets.push("active_adapter_id = ?");
      params.push(patch.activeAdapterId);
    }
    if (patch?.activeModel !== undefined) {
      sets.push("active_model = ?");
      params.push(patch.activeModel);
    }
    if (patch?.activeEffort !== undefined) {
      sets.push("active_effort = ?");
      params.push(patch.activeEffort);
    }
    params.push(threadId);
    this.getDb()
      .prepare(`UPDATE agent_threads SET ${sets.join(", ")} WHERE id = ?`)
      .run(...params);
  }

  updateThreadTitleIfDefault(threadId: string, newTitle: string): void {
    const clean = newTitle.replace(/\s+/g, " ").trim().slice(0, 48);
    if (!clean) return;
    const row = this.getDb()
      .prepare("SELECT title FROM agent_threads WHERE id = ?")
      .get(threadId) as { title?: string } | undefined;
    if (!row?.title) return;
    const isDefault =
      row.title === "新对话" ||
      row.title === "默认会话" ||
      row.title === "New chat" ||
      row.title === "Default thread";
    if (isDefault) {
      this.touchThread(threadId, { title: clean });
    }
  }

  deleteThread(draftKey: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    db.prepare("DELETE FROM agent_messages WHERE draft_key = ?").run(threadId);
    db.prepare("DELETE FROM agent_provider_threads WHERE draft_key = ?").run(threadId);
    db.prepare("DELETE FROM agent_sessions WHERE draft_key = ?").run(threadId);
    db.prepare("DELETE FROM agent_threads WHERE id = ? AND draft_key = ?").run(threadId, draftKey);

    const remaining = this.listThreads(draftKey);
    if (remaining.length > 0 && !remaining.some((t) => t.isActive)) {
      const next = remaining[0];
      if (next) {
        this.setActiveThread(draftKey, next.id);
      }
    }
    return this.getActiveThread(draftKey);
  }

  async writeHandoffFile(draftKey: string, content: string): Promise<string> {
    const handoffPath = path.join(
      this.homeDir,
      "state",
      "handoffs",
      `${sanitizeKeyForFilename(draftKey)}.md`,
    );
    await writeFileAtomic(handoffPath, content);
    return handoffPath;
  }

  deleteProjectData(projectId: string): void {
    const db = this.getDb();
    const prefix = `${projectId}::%`;
    db.exec("BEGIN");
    try {
      db.prepare(
        `DELETE FROM agent_messages
         WHERE draft_key IN (SELECT id FROM agent_threads WHERE project_id = ?)
            OR draft_key LIKE ?`,
      ).run(projectId, prefix);
      db.prepare(
        `DELETE FROM agent_provider_threads
         WHERE draft_key IN (SELECT id FROM agent_threads WHERE project_id = ?)
            OR draft_key LIKE ?`,
      ).run(projectId, prefix);
      db.prepare("DELETE FROM agent_sessions WHERE project_id = ? OR draft_key LIKE ?").run(
        projectId,
        prefix,
      );
      db.prepare("DELETE FROM agent_threads WHERE project_id = ?").run(projectId);
      db.prepare("DELETE FROM comment_threads WHERE project_id = ?").run(projectId);
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw error;
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore already-closed db handles
      }
      this.db = null;
    }
  }
}
