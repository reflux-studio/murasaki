import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomic } from "./atomic-file.js";

export interface PersistedAgentThread {
  id: string;
  draftKey: string;
  projectId: string;
  draftId: string | null;
  boundDraftId: string | null;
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
  draftId?: string | null;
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
  thoughtText?: string;
  stopReason?: string;
  toolCallsJson?: string;
  partsJson?: string;
  markerKind?: string;
  markerMetaJson?: string;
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
 * Owns durable project-scoped agent threads (each carrying its mutable `bound_draft_id` branch
 * pointer), per-harness native thread handles, CoT/tool-call history, provider caches, and comments.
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
        asset_key TEXT PRIMARY KEY,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_threads (
        id TEXT PRIMARY KEY,
        asset_key TEXT NOT NULL,
        bound_draft_id TEXT,
        title TEXT NOT NULL,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_threads_asset
        ON agent_threads (asset_key, updated_at DESC);

      CREATE TABLE IF NOT EXISTS agent_messages (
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
        parts_json TEXT,
        marker_kind TEXT,
        marker_meta_json TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_messages_thread_seq
        ON agent_messages (thread_id, seq);

      CREATE TABLE IF NOT EXISTS agent_provider_threads (
        thread_id TEXT NOT NULL,
        adapter_id TEXT NOT NULL,
        native_thread_id TEXT NOT NULL,
        last_synced_seq INTEGER NOT NULL DEFAULT 0,
        cwd TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (thread_id, adapter_id)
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
    `);
    const columns = db.prepare("PRAGMA table_info(agent_messages)").all() as Array<{
      name?: string;
    }>;
    if (!columns.some((c) => c.name === "parts_json")) {
      db.exec("ALTER TABLE agent_messages ADD COLUMN parts_json TEXT");
    }
    this.db = db;
    return db;
  }

  getSessionMeta(assetKey: string): PersistedSessionMeta | null {
    const row = this.getDb()
      .prepare(
        `SELECT asset_key, active_adapter_id, active_model, active_effort, updated_at
         FROM agent_sessions WHERE asset_key = ?`,
      )
      .get(assetKey) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    const key = String(row.asset_key);
    return {
      draftKey: key,
      projectId: key,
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
        `INSERT INTO agent_sessions (asset_key, active_adapter_id, active_model, active_effort, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (asset_key) DO UPDATE SET
           active_adapter_id = excluded.active_adapter_id,
           active_model = excluded.active_model,
           active_effort = excluded.active_effort,
           updated_at = excluded.updated_at`,
      )
      .run(
        meta.draftKey,
        meta.activeAdapterId,
        meta.activeModel ?? null,
        meta.activeEffort ?? null,
        updatedAt,
      );
  }

  listMessages(threadId: string): PersistedChatMessage[] {
    const rows = this.getDb()
      .prepare(
        `SELECT id, thread_id, seq, role, adapter_id, model, text, thought_text, stop_reason, tool_calls_json, parts_json, marker_kind, marker_meta_json, timestamp
         FROM agent_messages WHERE thread_id = ? ORDER BY seq ASC`,
      )
      .all(threadId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      draftKey: String(row.thread_id),
      seq: Number(row.seq),
      role: row.role as PersistedChatMessage["role"],
      adapterId: typeof row.adapter_id === "string" ? row.adapter_id : undefined,
      model: typeof row.model === "string" ? row.model : undefined,
      text: String(row.text),
      thoughtText: typeof row.thought_text === "string" ? row.thought_text : undefined,
      stopReason: typeof row.stop_reason === "string" ? row.stop_reason : undefined,
      toolCallsJson: typeof row.tool_calls_json === "string" ? row.tool_calls_json : undefined,
      partsJson: typeof row.parts_json === "string" ? row.parts_json : undefined,
      markerKind: typeof row.marker_kind === "string" ? row.marker_kind : undefined,
      markerMetaJson: typeof row.marker_meta_json === "string" ? row.marker_meta_json : undefined,
      timestamp: String(row.timestamp),
    }));
  }

  getNextMessageSeq(threadId: string): number {
    const row = this.getDb()
      .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM agent_messages WHERE thread_id = ?")
      .get(threadId) as Record<string, unknown> | undefined;
    return Number(row?.max_seq ?? 0) + 1;
  }

  insertMessage(msg: PersistedChatMessage): void {
    this.getDb()
      .prepare(
        `INSERT INTO agent_messages (id, thread_id, seq, role, adapter_id, model, text, thought_text, stop_reason, tool_calls_json, parts_json, marker_kind, marker_meta_json, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.id,
        msg.draftKey,
        msg.seq,
        msg.role,
        msg.adapterId ?? null,
        msg.model ?? null,
        msg.text,
        msg.thoughtText ?? null,
        msg.stopReason ?? null,
        msg.toolCallsJson ?? null,
        msg.partsJson ?? null,
        msg.markerKind ?? null,
        msg.markerMetaJson ?? null,
        msg.timestamp,
      );
  }

  updateMessage(
    id: string,
    patch: {
      text?: string;
      thoughtText?: string;
      stopReason?: string;
      toolCallsJson?: string;
      partsJson?: string;
      adapterId?: string;
      model?: string;
      markerKind?: string;
      markerMetaJson?: string;
    },
  ): void {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    if (patch.text !== undefined) {
      sets.push("text = ?");
      params.push(patch.text);
    }
    if (patch.thoughtText !== undefined) {
      sets.push("thought_text = ?");
      params.push(patch.thoughtText);
    }
    if (patch.stopReason !== undefined) {
      sets.push("stop_reason = ?");
      params.push(patch.stopReason);
    }
    if (patch.toolCallsJson !== undefined) {
      sets.push("tool_calls_json = ?");
      params.push(patch.toolCallsJson);
    }
    if (patch.partsJson !== undefined) {
      sets.push("parts_json = ?");
      params.push(patch.partsJson);
    }
    if (patch.adapterId !== undefined) {
      sets.push("adapter_id = ?");
      params.push(patch.adapterId);
    }
    if (patch.model !== undefined) {
      sets.push("model = ?");
      params.push(patch.model);
    }
    if (patch.markerKind !== undefined) {
      sets.push("marker_kind = ?");
      params.push(patch.markerKind);
    }
    if (patch.markerMetaJson !== undefined) {
      sets.push("marker_meta_json = ?");
      params.push(patch.markerMetaJson);
    }
    if (sets.length === 0) {
      return;
    }
    params.push(id);
    this.getDb()
      .prepare(`UPDATE agent_messages SET ${sets.join(", ")} WHERE id = ?`)
      .run(...params);
  }

  deleteMessagesFromSeq(threadId: string, fromSeq: number): number {
    const res = this.getDb()
      .prepare("DELETE FROM agent_messages WHERE thread_id = ? AND seq >= ?")
      .run(threadId, fromSeq);
    return Number(res.changes ?? 0);
  }

  getProviderThread(threadId: string, adapterId: string): PersistedProviderThread | null {
    const row = this.getDb()
      .prepare(
        `SELECT thread_id, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at
         FROM agent_provider_threads WHERE thread_id = ? AND adapter_id = ?`,
      )
      .get(threadId, adapterId) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      draftKey: String(row.thread_id),
      adapterId: String(row.adapter_id),
      nativeThreadId: String(row.native_thread_id),
      lastSyncedSeq: Number(row.last_synced_seq ?? 0),
      cwd: String(row.cwd),
      updatedAt: String(row.updated_at),
    };
  }

  listProviderThreads(threadId: string): PersistedProviderThread[] {
    const rows = this.getDb()
      .prepare(
        `SELECT thread_id, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at
         FROM agent_provider_threads WHERE thread_id = ?`,
      )
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      draftKey: String(row.thread_id),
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
        `INSERT INTO agent_provider_threads (thread_id, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (thread_id, adapter_id) DO UPDATE SET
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

  deleteProviderThread(threadId: string, adapterId: string): void {
    this.getDb()
      .prepare("DELETE FROM agent_provider_threads WHERE thread_id = ? AND adapter_id = ?")
      .run(threadId, adapterId);
  }

  deleteProviderThreadsForDraft(threadId: string): void {
    this.getDb().prepare("DELETE FROM agent_provider_threads WHERE thread_id = ?").run(threadId);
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

  private mapThreadRow(row: Record<string, unknown>): PersistedAgentThread {
    const assetKey = String(row.asset_key);
    const boundDraftId = typeof row.bound_draft_id === "string" ? row.bound_draft_id : null;
    return {
      id: String(row.id),
      draftKey: assetKey,
      projectId: assetKey,
      draftId: boundDraftId,
      boundDraftId,
      title: String(row.title),
      activeAdapterId: String(row.active_adapter_id),
      activeModel: typeof row.active_model === "string" ? row.active_model : undefined,
      activeEffort: typeof row.active_effort === "string" ? row.active_effort : undefined,
      isActive: Number(row.is_active ?? 0) === 1,
      messageCount: Number(row.msg_count ?? 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listThreads(assetKey: string): PersistedAgentThread[] {
    const rows = this.getDb()
      .prepare(
        `SELECT t.id, t.asset_key, t.bound_draft_id, t.title, t.active_adapter_id,
                t.active_model, t.active_effort, t.is_active, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM agent_messages m WHERE m.thread_id = t.id AND m.role != 'system') AS msg_count
         FROM agent_threads t
         WHERE t.asset_key = ?
         ORDER BY t.is_active DESC, t.updated_at DESC, t.created_at DESC`,
      )
      .all(assetKey) as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapThreadRow(row));
  }

  getThread(threadId: string): PersistedAgentThread | null {
    const row = this.getDb()
      .prepare(
        `SELECT t.id, t.asset_key, t.bound_draft_id, t.title, t.active_adapter_id,
                t.active_model, t.active_effort, t.is_active, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM agent_messages m WHERE m.thread_id = t.id AND m.role != 'system') AS msg_count
         FROM agent_threads t
         WHERE t.id = ?`,
      )
      .get(threadId) as Record<string, unknown> | undefined;
    return row ? this.mapThreadRow(row) : null;
  }

  getActiveThread(assetKey: string): PersistedAgentThread | null {
    const threads = this.listThreads(assetKey);
    return threads.find((t) => t.isActive) ?? threads[0] ?? null;
  }

  getActiveThreadStrict(assetKey: string): PersistedAgentThread | null {
    const threads = this.listThreads(assetKey);
    return threads.find((t) => t.isActive) ?? null;
  }

  clearActiveThread(assetKey: string): void {
    this.getDb()
      .prepare("UPDATE agent_threads SET is_active = 0 WHERE asset_key = ?")
      .run(assetKey);
  }

  pruneEmptyThreads(assetKey: string, excludeThreadIds?: string | Set<string>): void {
    const excludeSet =
      typeof excludeThreadIds === "string"
        ? new Set([excludeThreadIds])
        : (excludeThreadIds ?? new Set<string>());
    const emptyIds = this.listThreads(assetKey)
      .filter((t) => t.messageCount === 0 && !excludeSet.has(t.id))
      .map((t) => t.id);
    if (emptyIds.length === 0) return;
    const db = this.getDb();
    for (const id of emptyIds) {
      db.prepare("DELETE FROM agent_messages WHERE thread_id = ?").run(id);
      db.prepare("DELETE FROM agent_provider_threads WHERE thread_id = ?").run(id);
      if (id !== assetKey) {
        db.prepare("DELETE FROM agent_sessions WHERE asset_key = ?").run(id);
      }
      db.prepare("DELETE FROM agent_threads WHERE id = ? AND asset_key = ?").run(id, assetKey);
    }
  }

  createThread(input: {
    draftKey: string;
    projectId: string;
    draftId: string | null;
    title?: string;
    activeAdapterId: string;
    activeModel?: string;
    activeEffort?: string;
  }): PersistedAgentThread {
    const id = `${input.draftKey}::t-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE asset_key = ?").run(input.draftKey);
    db.prepare(
      `INSERT INTO agent_threads (id, asset_key, bound_draft_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      input.draftKey,
      input.draftId ?? null,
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

  setActiveThread(assetKey: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    const row = db
      .prepare("SELECT id FROM agent_threads WHERE id = ? AND asset_key = ?")
      .get(threadId, assetKey) as { id?: string } | undefined;
    if (!row?.id) {
      return null;
    }
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE asset_key = ?").run(assetKey);
    db.prepare("UPDATE agent_threads SET is_active = 1 WHERE id = ?").run(threadId);
    return this.getActiveThread(assetKey);
  }

  updateThreadBoundDraft(threadId: string, boundDraftId: string | null): void {
    const updatedAt = new Date().toISOString();
    this.getDb()
      .prepare("UPDATE agent_threads SET bound_draft_id = ?, updated_at = ? WHERE id = ?")
      .run(boundDraftId, updatedAt, threadId);
  }

  touchThread(
    threadId: string,
    patch?: {
      title?: string;
      boundDraftId?: string | null;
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
    if (patch?.boundDraftId !== undefined) {
      sets.push("bound_draft_id = ?");
      params.push(patch.boundDraftId);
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

  deleteThread(assetKey: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    db.prepare("DELETE FROM agent_messages WHERE thread_id = ?").run(threadId);
    db.prepare("DELETE FROM agent_provider_threads WHERE thread_id = ?").run(threadId);
    db.prepare("DELETE FROM agent_sessions WHERE asset_key = ?").run(threadId);
    db.prepare("DELETE FROM agent_threads WHERE id = ? AND asset_key = ?").run(threadId, assetKey);

    const remaining = this.listThreads(assetKey);
    if (remaining.length > 0 && !remaining.some((t) => t.isActive)) {
      const next = remaining[0];
      if (next) {
        this.setActiveThread(assetKey, next.id);
      }
    }
    return this.getActiveThread(assetKey);
  }

  async writeHandoffFile(key: string, content: string): Promise<string> {
    const handoffPath = path.join(
      this.homeDir,
      "state",
      "handoffs",
      `${sanitizeKeyForFilename(key)}.md`,
    );
    await writeFileAtomic(handoffPath, content);
    return handoffPath;
  }

  deleteProjectData(assetKey: string): void {
    const db = this.getDb();
    const prefix = `${assetKey}::%`;
    db.exec("BEGIN");
    try {
      db.prepare(
        `DELETE FROM agent_messages
         WHERE thread_id IN (SELECT id FROM agent_threads WHERE asset_key = ?)
            OR thread_id LIKE ?`,
      ).run(assetKey, prefix);
      db.prepare(
        `DELETE FROM agent_provider_threads
         WHERE thread_id IN (SELECT id FROM agent_threads WHERE asset_key = ?)
            OR thread_id LIKE ?`,
      ).run(assetKey, prefix);
      db.prepare("DELETE FROM agent_sessions WHERE asset_key = ? OR asset_key LIKE ?").run(
        assetKey,
        prefix,
      );
      db.prepare("DELETE FROM agent_threads WHERE asset_key = ?").run(assetKey);
      db.prepare("DELETE FROM comment_threads WHERE project_id = ?").run(assetKey);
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
