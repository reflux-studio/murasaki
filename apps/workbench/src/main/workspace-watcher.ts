import { existsSync, type FSWatcher, watch } from "node:fs";
import path from "node:path";
import type { AssetKind } from "@murasaki/core";
import type { WorkspaceDeltaBucket, WorkspaceDeltaEvent } from "../shared/ipc-types.js";

const IGNORED_SEGMENTS = new Set([".git", "node_modules", ".DS_Store", ".murasaki-tmp", "dist"]);

const SETTLE_MS_BY_BUCKET: Record<WorkspaceDeltaBucket, number> = {
  css: 120,
  meta: 180,
  code: 260,
};

function classifyPath(relPath: string): WorkspaceDeltaBucket | null {
  const normalized = relPath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  if (segments.some((seg) => IGNORED_SEGMENTS.has(seg) || seg.startsWith(".#"))) {
    return null;
  }
  const base = segments[segments.length - 1]?.toLowerCase() ?? "";
  if (base.endsWith(".css") || base.endsWith(".scss") || base === "tokens.json") {
    return "css";
  }
  if (
    base === "canvas.json" ||
    base === "murasaki.canvas.json" ||
    base === "flows.json" ||
    base === "murasaki.flows.json" ||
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

interface WatchEntry {
  key: string;
  assetKind: AssetKind;
  assetId: string;
  rootDir: string;
  watcher: FSWatcher;
  pending: Record<WorkspaceDeltaBucket, Set<string>>;
  timers: Partial<Record<WorkspaceDeltaBucket, ReturnType<typeof setTimeout>>>;
}

/**
 * Single Electron main-process WorkspaceWatcher.
 * Buckets filesystem changes into `css` / `meta` / `code` with per-bucket settle
 * debounce and serialized emission so the renderer never needs layered polling/debounce.
 */
export class WorkspaceWatcher {
  private readonly entries = new Map<string, WatchEntry>();
  private readonly emitDelta: (event: WorkspaceDeltaEvent) => void;
  private emitChain: Promise<void> = Promise.resolve();

  constructor(emitDelta: (event: WorkspaceDeltaEvent) => void) {
    this.emitDelta = emitDelta;
  }

  private keyFor(assetKind: AssetKind, assetId: string): string {
    return `${assetKind}:${assetId}`;
  }

  start(assetKind: AssetKind, assetId: string, rootDir: string): boolean {
    const key = this.keyFor(assetKind, assetId);
    const existing = this.entries.get(key);
    if (existing) {
      if (existing.rootDir === rootDir) return true;
      this.stop(assetKind, assetId);
    }
    if (!existsSync(rootDir)) {
      return false;
    }

    const entry: WatchEntry = {
      key,
      assetKind,
      assetId,
      rootDir,
      watcher: watch(rootDir, { recursive: true }, (_eventType, filename) => {
        if (!filename) return;
        const rel = typeof filename === "string" ? filename : String(filename);
        const bucket = classifyPath(rel);
        if (!bucket) return;
        this.enqueue(entry, bucket, rel.replace(/\\/g, "/"));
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

    this.entries.set(key, entry);
    return true;
  }

  stop(assetKind: AssetKind, assetId: string): boolean {
    const key = this.keyFor(assetKind, assetId);
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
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
    for (const entry of Array.from(this.entries.values())) {
      this.stop(entry.assetKind, entry.assetId);
    }
  }

  private enqueue(entry: WatchEntry, bucket: WorkspaceDeltaBucket, relPath: string): void {
    const normalized = path.posix.normalize(relPath);
    entry.pending[bucket].add(normalized);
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
        assetKind: entry.assetKind,
        assetId: entry.assetId,
        bucket,
        paths,
        timestamp: Date.now(),
      };
      this.emitChain = this.emitChain.then(() => {
        if (!this.entries.has(entry.key)) return;
        this.emitDelta(payload);
      });
    }, SETTLE_MS_BY_BUCKET[bucket]);
  }
}
