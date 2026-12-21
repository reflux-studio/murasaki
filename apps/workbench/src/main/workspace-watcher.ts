import { existsSync, type FSWatcher, watch } from "node:fs";
import path from "node:path";
import type { WorkspaceDeltaBucket, WorkspaceDeltaEvent } from "../shared/ipc-types.js";

const IGNORED_SEGMENTS = new Set([".git", "node_modules", ".DS_Store", ".murasaki-tmp", "dist"]);

const SETTLE_MS_BY_BUCKET: Record<WorkspaceDeltaBucket, number> = {
  css: 120,
  meta: 180,
  code: 260,
};

/**
 * Classify a workspace-relative file path into the renderer delta bucket.
 * - `tokens.dtcg.json`, `tokens.json`, `*.css`, `*.scss` all invalidate preview CSS (`css`).
 * - Workspace/canvas/flow/manifest JSON files are `meta`.
 * - JS/TS/JSX/TSX/HTML source files are `code`.
 * - Legacy prefixed `murasaki.*` manifests are ignored.
 */
export function classifyWorkspacePath(relPath: string): WorkspaceDeltaBucket | null {
  const normalized = relPath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  if (segments.some((seg) => IGNORED_SEGMENTS.has(seg) || seg.startsWith(".#"))) {
    return null;
  }
  const base = segments[segments.length - 1]?.toLowerCase() ?? "";
  if (!base) return null;
  // Deprecated pre-convergence manifest names are no longer watched.
  if (base.startsWith("murasaki.")) return null;
  if (
    base === "tokens.dtcg.json" ||
    base === "tokens.json" ||
    base.endsWith(".css") ||
    base.endsWith(".scss")
  ) {
    return "css";
  }
  if (
    base === "canvas.json" ||
    base === "flows.json" ||
    base === "workspace.json" ||
    base === "ds.json" ||
    base === "spec.json" ||
    base.endsWith(".json")
  ) {
    return "meta";
  }
  if (
    base.endsWith(".tsx") ||
    base.endsWith(".ts") ||
    base.endsWith(".jsx") ||
    base.endsWith(".js") ||
    base.endsWith(".html")
  ) {
    return "code";
  }
  return null;
}

export interface WorkspacePathInvalidator {
  invalidateWorkspacePaths(workspaceId: string, relPaths: string[]): void;
}

interface WatchEntry {
  workspaceId: string;
  rootDir: string;
  watcher: FSWatcher;
  pending: Record<WorkspaceDeltaBucket, Set<string>>;
  timers: Partial<Record<WorkspaceDeltaBucket, ReturnType<typeof setTimeout>>>;
}

/**
 * Single Electron main-process WorkspaceWatcher.
 * Buckets filesystem changes into `css` / `meta` / `code` with per-bucket settle
 * debounce, synchronously invalidates preview runtime caches on every observed path,
 * and serializes `murasaki:workspace:delta` emission.
 */
export class WorkspaceWatcher {
  private readonly entries = new Map<string, WatchEntry>();
  private readonly emitDelta: (event: WorkspaceDeltaEvent) => void;
  private readonly invalidator?: WorkspacePathInvalidator;
  private emitChain: Promise<void> = Promise.resolve();

  constructor(
    emitDelta: (event: WorkspaceDeltaEvent) => void,
    invalidator?: WorkspacePathInvalidator,
  ) {
    this.emitDelta = emitDelta;
    this.invalidator = invalidator;
  }

  start(workspaceId: string, rootDir: string): boolean {
    const existing = this.entries.get(workspaceId);
    if (existing) {
      if (existing.rootDir === rootDir) return true;
      this.stop(workspaceId);
    }
    if (!existsSync(rootDir)) {
      return false;
    }

    const entry: WatchEntry = {
      workspaceId,
      rootDir,
      watcher: watch(rootDir, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = typeof filename === "string" ? filename : String(filename);
        const bucket = classifyWorkspacePath(rel);
        if (!bucket) return;
        const normalized = path.posix.normalize(rel.replace(/\\/g, "/"));
        // Invalidate preview runtime caches synchronously BEFORE any settle timer fires.
        this.invalidator?.invalidateWorkspacePaths(workspaceId, [normalized]);
        this.enqueue(entry, bucket, normalized);
      }),
      pending: {
        meta: new Set<string>(),
        css: new Set<string>(),
        code: new Set<string>(),
      },
      timers: {},
    };

    entry.watcher.on("error", () => {
      // Ignore transient watcher errors on deleted/moved temp directories.
    });

    this.entries.set(workspaceId, entry);
    return true;
  }

  stop(workspaceId: string): boolean {
    const entry = this.entries.get(workspaceId);
    if (!entry) return false;
    this.entries.delete(workspaceId);
    for (const timer of Object.values(entry.timers)) {
      if (timer) clearTimeout(timer);
    }
    try {
      entry.watcher.close();
    } catch {
      // ignore
    }
    return true;
  }

  stopAll(): void {
    for (const workspaceId of Array.from(this.entries.keys())) {
      this.stop(workspaceId);
    }
  }

  private enqueue(entry: WatchEntry, bucket: WorkspaceDeltaBucket, relPath: string): void {
    entry.pending[bucket].add(relPath);
    const prevTimer = entry.timers[bucket];
    if (prevTimer) {
      clearTimeout(prevTimer);
    }
    entry.timers[bucket] = setTimeout(() => {
      delete entry.timers[bucket];
      const paths = Array.from(entry.pending[bucket]);
      entry.pending[bucket].clear();
      if (paths.length === 0) return;
      const payload: WorkspaceDeltaEvent = {
        workspaceId: entry.workspaceId,
        bucket,
        paths,
        timestamp: Date.now(),
      };
      this.emitChain = this.emitChain.then(() => {
        if (!this.entries.has(entry.workspaceId)) return;
        this.emitDelta(payload);
      });
    }, SETTLE_MS_BY_BUCKET[bucket]);
  }
}
