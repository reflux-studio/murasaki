import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomic } from "./atomic-file.js";

export interface PersistedAgentThread {
  id: string;
  workspaceId: string;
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
  workspaceId: string;
  activeAdapterId: string;
  activeModel?: string;
  activeEffort?: string;
  updatedAt: string;
}

export interface PersistedChatMessage {
  id: string;
  threadId: string;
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
  threadId: string;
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
  workspaceId: string;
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

function stripDsPrefix(key: string): string {
  return key.startsWith("ds:") ? key.slice(3) : key;
}

function normalizeWorkspaceKey(key: string): string {
  let k = stripDsPrefix(key);
  const idx = k.indexOf("::t-");
  if (idx !== -1) k = k.slice(0, idx);
  return k;
}

function rewriteLegacyCwd(cwd: string, homeDir: string): string {
  const norm = cwd.replace(/\\/g, "/");
  const home = path.resolve(homeDir).replace(/\\/g, "/");
  const dsMatch = /(.*)\/design-systems\/([^/]+)\/?$/.exec(norm);
  if (dsMatch?.[2]) return path.join(home, "workspaces", dsMatch[2]);
  const projMatch = /(.*)\/projects\/([^/]+)(?:\/main)?\/?$/.exec(norm);
  if (projMatch?.[2]) return path.join(home, "workspaces", projMatch[2]);
  const workspaceMainMatch = /(.*)\/workspaces\/([^/]+)\/main\/?$/.exec(norm);
  if (workspaceMainMatch?.[2]) return path.join(home, "workspaces", workspaceMainMatch[2]);
  return cwd;
}

function tableColumnNames(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return new Set(rows.map((r) => r.name).filter((n): n is string => Boolean(n)));
}

function workspaceDirExists(homeDir: string, id: string): boolean {
  if (!id || id === "." || id === ".." || id.includes("/") || id.includes("\\")) {
    return false;
  }
  return (
    existsSync(path.join(homeDir, "workspaces", id)) ||
    existsSync(path.join(homeDir, ".trash", "workspaces", id)) ||
    existsSync(path.join(homeDir, "design-systems", id)) ||
    existsSync(path.join(homeDir, ".trash", "projects", id))
  );
}

/**
 * Smoothly migrate legacy multi-key tables (`asset_key`, `bound_draft_id`, `draft_key`,
 * `project_id`, `draft_id`) to the single-key workspace model.
 */
function migrateLegacySchema(db: DatabaseSync, homeDir: string): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    // Drop stale temp tables left behind by older non-transactional migration attempts.
    db.exec(`
      DROP TABLE IF EXISTS _mig_agent_sessions;
      DROP TABLE IF EXISTS _mig_agent_threads;
      DROP TABLE IF EXISTS _mig_comment_threads;
    `);

    const sessionCols = tableColumnNames(db, "agent_sessions");
    if (sessionCols.has("asset_key") && !sessionCols.has("workspace_id")) {
      db.exec(`
        CREATE TABLE _mig_agent_sessions (
          workspace_id TEXT PRIMARY KEY,
          active_adapter_id TEXT NOT NULL,
          active_model TEXT,
          active_effort TEXT,
          updated_at TEXT NOT NULL
        );
      `);
      const rows = db
        .prepare(
          "SELECT asset_key, active_adapter_id, active_model, active_effort, updated_at FROM agent_sessions",
        )
        .all() as Array<Record<string, unknown>>;
      const byWorkspace = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const workspaceId = normalizeWorkspaceKey(String(row.asset_key));
        if (!workspaceDirExists(homeDir, workspaceId)) continue;
        const prev = byWorkspace.get(workspaceId);
        if (!prev || String(row.updated_at) >= String(prev.updated_at)) {
          byWorkspace.set(workspaceId, row);
        }
      }
      const insert = db.prepare(
        `INSERT INTO _mig_agent_sessions (workspace_id, active_adapter_id, active_model, active_effort, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const [workspaceId, row] of byWorkspace.entries()) {
        insert.run(
          workspaceId,
          String(row.active_adapter_id),
          typeof row.active_model === "string" ? row.active_model : null,
          typeof row.active_effort === "string" ? row.active_effort : null,
          String(row.updated_at),
        );
      }
      db.exec("DROP TABLE agent_sessions");
      db.exec("ALTER TABLE _mig_agent_sessions RENAME TO agent_sessions");
    }

    let keepThreadIds: Set<string> | null = null;
    const threadCols = tableColumnNames(db, "agent_threads");
    if (threadCols.has("asset_key") && !threadCols.has("workspace_id")) {
      db.exec(`
        CREATE TABLE _mig_agent_threads (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          title TEXT NOT NULL,
          active_adapter_id TEXT NOT NULL,
          active_model TEXT,
          active_effort TEXT,
          is_active INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_agent_threads_workspace
          ON _mig_agent_threads (workspace_id, updated_at DESC);
      `);
      const rows = db
        .prepare(
          "SELECT id, asset_key, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at FROM agent_threads",
        )
        .all() as Array<Record<string, unknown>>;
      const byId = new Map<string, { workspaceId: string; row: Record<string, unknown> }>();
      for (const row of rows) {
        const workspaceId = normalizeWorkspaceKey(String(row.asset_key));
        if (!workspaceDirExists(homeDir, workspaceId)) continue;
        const id = stripDsPrefix(String(row.id));
        const prev = byId.get(id);
        if (!prev || String(row.updated_at) >= String(prev.row.updated_at)) {
          byId.set(id, { workspaceId, row });
        }
      }
      const insert = db.prepare(
        `INSERT INTO _mig_agent_threads (id, workspace_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      keepThreadIds = new Set<string>();
      for (const [id, entry] of byId.entries()) {
        const { row, workspaceId } = entry;
        keepThreadIds.add(id);
        insert.run(
          id,
          workspaceId,
          String(row.title),
          String(row.active_adapter_id),
          typeof row.active_model === "string" ? row.active_model : null,
          typeof row.active_effort === "string" ? row.active_effort : null,
          Number(row.is_active ?? 0) === 1 ? 1 : 0,
          String(row.created_at),
          String(row.updated_at),
        );
      }
      db.exec("DROP TABLE agent_threads");
      db.exec("ALTER TABLE _mig_agent_threads RENAME TO agent_threads");
    }

    const providerCols = tableColumnNames(db, "agent_provider_threads");
    if (providerCols.size > 0) {
      const rows = db
        .prepare(
          "SELECT thread_id, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at FROM agent_provider_threads",
        )
        .all() as Array<Record<string, unknown>>;
      const byKey = new Map<string, Record<string, unknown>>();
      for (const row of rows) {
        const threadId = stripDsPrefix(String(row.thread_id));
        if (keepThreadIds && !keepThreadIds.has(threadId)) continue;
        const key = `${threadId}\u0000${String(row.adapter_id)}`;
        const prev = byKey.get(key);
        if (!prev || String(row.updated_at) >= String(prev.updated_at)) {
          byKey.set(key, { ...row, thread_id: threadId });
        }
      }
      db.exec("DELETE FROM agent_provider_threads");
      const insertProvider = db.prepare(
        `INSERT INTO agent_provider_threads (thread_id, adapter_id, native_thread_id, last_synced_seq, cwd, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const row of byKey.values()) {
        insertProvider.run(
          String(row.thread_id),
          String(row.adapter_id),
          String(row.native_thread_id),
          Number(row.last_synced_seq ?? 0),
          rewriteLegacyCwd(String(row.cwd), homeDir),
          String(row.updated_at),
        );
      }
    }

    if (keepThreadIds && tableColumnNames(db, "agent_messages").size > 0) {
      const messageThreads = db
        .prepare("SELECT DISTINCT thread_id FROM agent_messages")
        .all() as Array<{ thread_id?: unknown }>;
      const deleteMessagesForThread = db.prepare("DELETE FROM agent_messages WHERE thread_id = ?");
      const rewriteMessagesThread = db.prepare(
        "UPDATE agent_messages SET thread_id = ? WHERE thread_id = ?",
      );
      for (const row of messageThreads) {
        const rawThreadId = String(row.thread_id);
        const normalizedThreadId = stripDsPrefix(rawThreadId);
        if (!keepThreadIds.has(normalizedThreadId)) {
          deleteMessagesForThread.run(rawThreadId);
        } else if (normalizedThreadId !== rawThreadId) {
          rewriteMessagesThread.run(normalizedThreadId, rawThreadId);
        }
      }
    }

    const commentCols = tableColumnNames(db, "comment_threads");
    if (commentCols.has("project_id") && !commentCols.has("workspace_id")) {
      db.exec(`
        CREATE TABLE _mig_comment_threads (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          route TEXT NOT NULL,
          anchor_kind TEXT NOT NULL DEFAULT 'element',
          anchor_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_comment_threads_workspace
          ON _mig_comment_threads (workspace_id, status);
      `);
      const rows = db
        .prepare(
          "SELECT id, project_id, route, anchor_kind, anchor_json, status, created_at, updated_at FROM comment_threads",
        )
        .all() as Array<Record<string, unknown>>;
      const insert = db.prepare(
        `INSERT INTO _mig_comment_threads (id, workspace_id, route, anchor_kind, anchor_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of rows) {
        insert.run(
          String(row.id),
          stripDsPrefix(String(row.project_id)),
          String(row.route),
          String(row.anchor_kind),
          String(row.anchor_json),
          String(row.status),
          String(row.created_at),
          String(row.updated_at),
        );
      }
      db.exec("DROP TABLE comment_threads");
      db.exec("ALTER TABLE _mig_comment_threads RENAME TO comment_threads");
    }

    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Preserve the original migration failure when rollback itself fails.
    }
    throw error;
  }
}

/**
 * WAL-backed SQLite persistence using Node 24 / Electron 45 built-in `node:sqlite`.
 * Owns durable workspace-scoped agent threads (each carrying its own Adapter/Model/Effort
 * preference), per-harness native thread handles, CoT/tool-call history, provider caches, and comments.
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
    try {
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = OFF;
      `);

      migrateLegacySchema(db, this.homeDir);

      db.exec("PRAGMA foreign_keys = ON;");
      const fkViolations = db.prepare("PRAGMA foreign_key_check").all() as Array<
        Record<string, unknown>
      >;
      if (fkViolations.length > 0) {
        throw new Error(
          `SQLite foreign key check failed after schema migration: ${JSON.stringify(
            fkViolations.slice(0, 5),
          )}`,
        );
      }

      db.exec(`
      CREATE TABLE IF NOT EXISTS agent_sessions (
        workspace_id TEXT PRIMARY KEY,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_threads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL,
        active_adapter_id TEXT NOT NULL,
        active_model TEXT,
        active_effort TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_threads_workspace
        ON agent_threads (workspace_id, updated_at DESC);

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
        workspace_id TEXT NOT NULL,
        route TEXT NOT NULL,
        anchor_kind TEXT NOT NULL DEFAULT 'element',
        anchor_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_comment_threads_workspace
        ON comment_threads (workspace_id, status);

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
      const columns = tableColumnNames(db, "agent_messages");
      if (!columns.has("parts_json")) {
        db.exec("ALTER TABLE agent_messages ADD COLUMN parts_json TEXT");
      }
      this.db = db;
      return db;
    } catch (error) {
      try {
        db.close();
      } catch {
        // Ignore close failure; surface the initialization error instead.
      }
      throw error;
    }
  }

  getSessionMeta(workspaceId: string): PersistedSessionMeta | null {
    const row = this.getDb()
      .prepare(
        `SELECT workspace_id, active_adapter_id, active_model, active_effort, updated_at
         FROM agent_sessions WHERE workspace_id = ?`,
      )
      .get(workspaceId) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      workspaceId: String(row.workspace_id),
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
        `INSERT INTO agent_sessions (workspace_id, active_adapter_id, active_model, active_effort, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id) DO UPDATE SET
           active_adapter_id = excluded.active_adapter_id,
           active_model = excluded.active_model,
           active_effort = excluded.active_effort,
           updated_at = excluded.updated_at`,
      )
      .run(
        meta.workspaceId,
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
      threadId: String(row.thread_id),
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
        msg.threadId,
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
      threadId: String(row.thread_id),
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
      threadId: String(row.thread_id),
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
        thread.threadId,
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

  deleteProviderThreadsForThread(threadId: string): void {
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

  listCommentThreads(workspaceId: string): PersistedCommentThreadRow[] {
    const rows = this.getDb()
      .prepare(
        `SELECT id, workspace_id, route, anchor_kind, anchor_json, status, created_at, updated_at
         FROM comment_threads WHERE workspace_id = ? ORDER BY created_at ASC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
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
        `SELECT id, workspace_id, route, anchor_kind, anchor_json, status, created_at, updated_at
         FROM comment_threads WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) {
      return null;
    }
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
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
        `INSERT INTO comment_threads (id, workspace_id, route, anchor_kind, anchor_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.workspaceId,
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
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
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

  listThreads(workspaceId: string): PersistedAgentThread[] {
    const rows = this.getDb()
      .prepare(
        `SELECT t.id, t.workspace_id, t.title, t.active_adapter_id,
                t.active_model, t.active_effort, t.is_active, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM agent_messages m WHERE m.thread_id = t.id AND m.role != 'system') AS msg_count
         FROM agent_threads t
         WHERE t.workspace_id = ?
         ORDER BY t.is_active DESC, t.updated_at DESC, t.created_at DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapThreadRow(row));
  }

  getThread(threadId: string): PersistedAgentThread | null {
    const row = this.getDb()
      .prepare(
        `SELECT t.id, t.workspace_id, t.title, t.active_adapter_id,
                t.active_model, t.active_effort, t.is_active, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM agent_messages m WHERE m.thread_id = t.id AND m.role != 'system') AS msg_count
         FROM agent_threads t
         WHERE t.id = ?`,
      )
      .get(threadId) as Record<string, unknown> | undefined;
    return row ? this.mapThreadRow(row) : null;
  }

  getActiveThread(workspaceId: string): PersistedAgentThread | null {
    const threads = this.listThreads(workspaceId);
    return threads.find((t) => t.isActive) ?? threads[0] ?? null;
  }

  getActiveThreadStrict(workspaceId: string): PersistedAgentThread | null {
    const threads = this.listThreads(workspaceId);
    return threads.find((t) => t.isActive) ?? null;
  }

  clearActiveThread(workspaceId: string): void {
    this.getDb()
      .prepare("UPDATE agent_threads SET is_active = 0 WHERE workspace_id = ?")
      .run(workspaceId);
  }

  pruneEmptyThreads(workspaceId: string, excludeThreadIds?: string | Set<string>): void {
    const excludeSet =
      typeof excludeThreadIds === "string"
        ? new Set([excludeThreadIds])
        : (excludeThreadIds ?? new Set<string>());
    const emptyIds = this.listThreads(workspaceId)
      .filter((t) => t.messageCount === 0 && !excludeSet.has(t.id))
      .map((t) => t.id);
    if (emptyIds.length === 0) return;
    const db = this.getDb();
    for (const id of emptyIds) {
      db.prepare("DELETE FROM agent_messages WHERE thread_id = ?").run(id);
      db.prepare("DELETE FROM agent_provider_threads WHERE thread_id = ?").run(id);
      db.prepare("DELETE FROM agent_threads WHERE id = ? AND workspace_id = ?").run(
        id,
        workspaceId,
      );
    }
  }

  createThread(input: {
    workspaceId: string;
    title?: string;
    activeAdapterId: string;
    activeModel?: string;
    activeEffort?: string;
  }): PersistedAgentThread {
    const id = `${input.workspaceId}::t-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const db = this.getDb();
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE workspace_id = ?").run(
      input.workspaceId,
    );
    db.prepare(
      `INSERT INTO agent_threads (id, workspace_id, title, active_adapter_id, active_model, active_effort, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      input.workspaceId,
      input.title?.trim() || "新对话",
      input.activeAdapterId,
      input.activeModel ?? null,
      input.activeEffort ?? null,
      now,
      now,
    );
    return this.getActiveThread(input.workspaceId) as PersistedAgentThread;
  }

  setActiveThread(workspaceId: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    const row = db
      .prepare("SELECT id FROM agent_threads WHERE id = ? AND workspace_id = ?")
      .get(threadId, workspaceId) as { id?: string } | undefined;
    if (!row?.id) {
      return null;
    }
    db.prepare("UPDATE agent_threads SET is_active = 0 WHERE workspace_id = ?").run(workspaceId);
    db.prepare("UPDATE agent_threads SET is_active = 1 WHERE id = ?").run(threadId);
    return this.getActiveThread(workspaceId);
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

  deleteThread(workspaceId: string, threadId: string): PersistedAgentThread | null {
    const db = this.getDb();
    db.prepare("DELETE FROM agent_messages WHERE thread_id = ?").run(threadId);
    db.prepare("DELETE FROM agent_provider_threads WHERE thread_id = ?").run(threadId);
    db.prepare("DELETE FROM agent_threads WHERE id = ? AND workspace_id = ?").run(
      threadId,
      workspaceId,
    );

    const remaining = this.listThreads(workspaceId);
    if (remaining.length > 0 && !remaining.some((t) => t.isActive)) {
      const next = remaining[0];
      if (next) {
        this.setActiveThread(workspaceId, next.id);
      }
    }
    return this.getActiveThread(workspaceId);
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

  deleteWorkspaceData(workspaceId: string): void {
    const db = this.getDb();
    db.exec("BEGIN");
    try {
      db.prepare(
        `DELETE FROM agent_messages
         WHERE thread_id IN (SELECT id FROM agent_threads WHERE workspace_id = ?)`,
      ).run(workspaceId);
      db.prepare(
        `DELETE FROM agent_provider_threads
         WHERE thread_id IN (SELECT id FROM agent_threads WHERE workspace_id = ?)`,
      ).run(workspaceId);
      db.prepare("DELETE FROM agent_sessions WHERE workspace_id = ?").run(workspaceId);
      db.prepare("DELETE FROM agent_threads WHERE workspace_id = ?").run(workspaceId);
      db.prepare("DELETE FROM comment_threads WHERE workspace_id = ?").run(workspaceId);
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
