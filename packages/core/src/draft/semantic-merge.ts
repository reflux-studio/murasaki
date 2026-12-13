import path from "node:path";
import type { CanvasDocument, CanvasFrame } from "../schemas/canvas.js";

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergePrimitiveOrValue(base: unknown, ours: unknown, theirs: unknown): unknown {
  if (stableEqual(ours, theirs)) return ours;
  if (stableEqual(base, ours)) return theirs;
  if (stableEqual(base, theirs)) return ours;
  return theirs;
}

/**
 * Deterministic 3-way merge of ID-keyed object maps (`Record<string, T>`).
 * Preserves independent additions and edits from both sides without line-level conflicts.
 */
export function mergeRecordMapById<T extends Record<string, unknown>>(
  base: Record<string, T>,
  ours: Record<string, T>,
  theirs: Record<string, T>,
): Record<string, T> {
  const allKeys = new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)]);
  const merged: Record<string, T> = {};

  for (const key of allKeys) {
    const bVal = base[key];
    const oVal = ours[key];
    const tVal = theirs[key];

    if (bVal === undefined) {
      if (oVal !== undefined && tVal !== undefined) {
        merged[key] = mergeObjects(
          {},
          oVal as Record<string, unknown>,
          tVal as Record<string, unknown>,
        ) as T;
      } else if (oVal !== undefined) {
        merged[key] = oVal;
      } else if (tVal !== undefined) {
        merged[key] = tVal;
      }
      continue;
    }

    if (oVal === undefined && tVal === undefined) {
      continue;
    }
    if (oVal === undefined) {
      if (!stableEqual(bVal, tVal)) {
        merged[key] = tVal as T;
      }
      continue;
    }
    if (tVal === undefined) {
      if (!stableEqual(bVal, oVal)) {
        merged[key] = oVal as T;
      }
      continue;
    }

    merged[key] = mergeObjects(
      bVal as Record<string, unknown>,
      oVal as Record<string, unknown>,
      tVal as Record<string, unknown>,
    ) as T;
  }

  return merged;
}

function mergeObjects(
  base: Record<string, unknown>,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>,
): Record<string, unknown> {
  const keys = new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)]);
  const result: Record<string, unknown> = {};

  for (const key of keys) {
    const b = base[key];
    const o = ours[key];
    const t = theirs[key];

    if (o === undefined && t === undefined) {
      continue;
    }
    if (b !== undefined && o === undefined && stableEqual(b, t)) {
      continue;
    }
    if (b !== undefined && t === undefined && stableEqual(b, o)) {
      continue;
    }
    if (o === undefined) {
      result[key] = t;
      continue;
    }
    if (t === undefined) {
      result[key] = o;
      continue;
    }

    if (isPlainObject(o) && isPlainObject(t)) {
      result[key] = mergeObjects(isPlainObject(b) ? b : {}, o, t);
    } else {
      result[key] = mergePrimitiveOrValue(b, o, t);
    }
  }

  return result;
}

/**
 * Deterministic 3-way merge of arrays of entities keyed by `.id` (falls back to JSON equality if no `.id`).
 */
export function mergeArrayById<T>(base: T[], ours: T[], theirs: T[], idKey = "id"): T[] {
  const getKey = (item: T): string => {
    if (isPlainObject(item) && typeof item[idKey] === "string" && item[idKey]) {
      return `id:${item[idKey]}`;
    }
    return `json:${JSON.stringify(item)}`;
  };

  const baseMap = new Map(base.map((item) => [getKey(item), item]));
  const oursMap = new Map(ours.map((item) => [getKey(item), item]));
  const theirsMap = new Map(theirs.map((item) => [getKey(item), item]));

  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const list of [ours, theirs]) {
    for (const item of list) {
      const k = getKey(item);
      if (!seen.has(k)) {
        seen.add(k);
        orderedKeys.push(k);
      }
    }
  }

  const out: T[] = [];
  for (const key of orderedKeys) {
    const b = baseMap.get(key);
    const o = oursMap.get(key);
    const t = theirsMap.get(key);

    if (b === undefined) {
      if (o !== undefined && t !== undefined && isPlainObject(o) && isPlainObject(t)) {
        out.push(mergeObjects({}, o, t) as T);
      } else {
        out.push((t ?? o) as T);
      }
      continue;
    }

    if (o === undefined && t === undefined) continue;
    if (o === undefined) {
      if (!stableEqual(b, t)) out.push(t as T);
      continue;
    }
    if (t === undefined) {
      if (!stableEqual(b, o)) out.push(o as T);
      continue;
    }

    if (isPlainObject(b) && isPlainObject(o) && isPlainObject(t)) {
      out.push(mergeObjects(b, o, t) as T);
    } else {
      out.push(mergePrimitiveOrValue(b, o, t) as T);
    }
  }

  return out;
}

function framesOverlap(a: CanvasFrame, b: CanvasFrame): boolean {
  if (a.page !== b.page) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Semantic 3-way merge of `murasaki.canvas.json`, automatically offsetting newly added
 * incoming frames rightward when their coordinates overlap existing frames on the same page.
 */
export function mergeCanvasDocuments(
  base: CanvasDocument,
  ours: CanvasDocument,
  theirs: CanvasDocument,
): CanvasDocument {
  const pages = mergeArrayById(base.pages, ours.pages, theirs.pages);
  const groups = mergeRecordMapById(
    base.groups as Record<string, Record<string, unknown>>,
    ours.groups as Record<string, Record<string, unknown>>,
    theirs.groups as Record<string, Record<string, unknown>>,
  ) as CanvasDocument["groups"];

  const frames = mergeRecordMapById(
    base.frames as Record<string, Record<string, unknown>>,
    ours.frames as Record<string, Record<string, unknown>>,
    theirs.frames as Record<string, Record<string, unknown>>,
  ) as CanvasDocument["frames"];

  // Offset newly added incoming (`theirs` only) frames if they overlap any existing frame on the same page
  const placedFrames: Array<{ id: string; frame: CanvasFrame }> = [];
  const incomingNewIds: string[] = [];

  for (const [id, frame] of Object.entries(frames)) {
    const isIncomingNew =
      base.frames[id] === undefined &&
      ours.frames[id] === undefined &&
      theirs.frames[id] !== undefined;
    if (isIncomingNew) {
      incomingNewIds.push(id);
    } else {
      placedFrames.push({ id, frame });
    }
  }

  for (const id of incomingNewIds) {
    const existing = frames[id];
    if (!existing) continue;
    const candidate = { ...existing };
    const samePagePlaced = placedFrames
      .map((item) => item.frame)
      .filter((f) => f.page === candidate.page);
    if (samePagePlaced.some((f) => framesOverlap(candidate, f))) {
      const maxRight = samePagePlaced.reduce((acc, f) => Math.max(acc, f.x + f.w), 0);
      candidate.x = maxRight + 80;
    }
    frames[id] = candidate;
    placedFrames.push({ id, frame: candidate });
  }

  const edges = mergeArrayById(base.edges, ours.edges, theirs.edges);

  const notes = mergeRecordMapById(
    base.notes as Record<string, Record<string, unknown>>,
    ours.notes as Record<string, Record<string, unknown>>,
    theirs.notes as Record<string, Record<string, unknown>>,
  ) as CanvasDocument["notes"];

  const activePage = mergePrimitiveOrValue(base.activePage, ours.activePage, theirs.activePage) as
    | string
    | undefined;

  return {
    schemaVersion: "1",
    ...(activePage ? { activePage } : {}),
    pages,
    groups,
    frames,
    edges,
    notes,
  };
}

const SEMANTIC_INDEX_ARRAY_KEYS: Record<string, string> = {
  "ddr/index.json": "ddrs",
  ".murasaki/ddr.json": "ddrs",
  "patterns/index.json": "patterns",
  "exemplars/index.json": "exemplars",
  "exceptions.json": "exceptions",
  ".murasaki/exceptions.json": "exceptions",
  ".murasaki/proposals.json": "proposals",
  "murasaki.flows.json": "flows",
};

export function isSemanticMergeablePath(relPath: string): boolean {
  const normalized = relPath.split(path.sep).join("/");
  return normalized === "murasaki.canvas.json" || normalized in SEMANTIC_INDEX_ARRAY_KEYS;
}

/**
 * Attempt deterministic 3-way semantic JSON merge for Murasaki manifest/ledger files.
 * Returns `{ ok: false }` for non-semantic files or invalid JSON so callers can handle cleanly.
 */
export function trySemanticThreeWayMergeFile(
  relPath: string,
  baseText: string | null,
  oursText: string | null,
  theirsText: string | null,
): { ok: true; mergedText: string } | { ok: false } {
  const normalized = relPath.split(path.sep).join("/");
  if (!isSemanticMergeablePath(normalized)) {
    return { ok: false };
  }

  try {
    if (normalized === "murasaki.canvas.json") {
      const emptyCanvas: CanvasDocument = {
        schemaVersion: "1",
        pages: [],
        groups: {},
        frames: {},
        edges: [],
        notes: {},
      };
      const base = baseText ? (JSON.parse(baseText) as CanvasDocument) : emptyCanvas;
      const ours = oursText ? (JSON.parse(oursText) as CanvasDocument) : emptyCanvas;
      const theirs = theirsText ? (JSON.parse(theirsText) as CanvasDocument) : emptyCanvas;
      const merged = mergeCanvasDocuments(base, ours, theirs);
      return { ok: true, mergedText: `${JSON.stringify(merged, null, 2)}\n` };
    }

    const arrayKey = SEMANTIC_INDEX_ARRAY_KEYS[normalized];
    if (!arrayKey) {
      return { ok: false };
    }

    const baseObj = baseText ? (JSON.parse(baseText) as Record<string, unknown>) : {};
    const oursObj = oursText ? (JSON.parse(oursText) as Record<string, unknown>) : {};
    const theirsObj = theirsText ? (JSON.parse(theirsText) as Record<string, unknown>) : {};

    const mergedObj = mergeObjects(baseObj, oursObj, theirsObj);
    const baseArr = Array.isArray(baseObj[arrayKey]) ? (baseObj[arrayKey] as unknown[]) : [];
    const oursArr = Array.isArray(oursObj[arrayKey]) ? (oursObj[arrayKey] as unknown[]) : [];
    const theirsArr = Array.isArray(theirsObj[arrayKey]) ? (theirsObj[arrayKey] as unknown[]) : [];
    mergedObj[arrayKey] = mergeArrayById(baseArr, oursArr, theirsArr);

    return { ok: true, mergedText: `${JSON.stringify(mergedObj, null, 2)}\n` };
  } catch {
    return { ok: false };
  }
}
