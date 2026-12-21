import { existsSync } from "node:fs";
import path from "node:path";
import { readJsonFile } from "../infra/atomic-file.js";
import { type CanvasDocument, CanvasDocumentSchema } from "../schemas/canvas.js";

export type CanvasLayoutWarningKind =
  | "frame-overlap"
  | "group-overlap"
  | "group-missing-frame"
  | "sticky-overlap-frame";

export interface CanvasLayoutWarning {
  kind: CanvasLayoutWarningKind;
  pageId: string;
  targets: string[];
  message: string;
}

interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

// Group header sits 92px above the topmost member frame; include clearance so stacked groups never crowd.
const GROUP_HEADER_CLEARANCE_TOP = 120;
const GROUP_PADDING_SIDE = 24;
const GROUP_PADDING_BOTTOM = 32;

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/**
 * Deterministic spatial geometry audit for canvas.json.
 * Preserves full free-form (x, y, w, h) placement while surfacing overlaps and
 * tight group-header collisions so the agent can adjust coordinates cleanly.
 */
export function auditCanvasDocumentLayout(canvas: CanvasDocument): CanvasLayoutWarning[] {
  const warnings: CanvasLayoutWarning[] = [];

  const framesByPage = new Map<string, Array<[string, Rect]>>();
  for (const [frameId, frame] of Object.entries(canvas.frames)) {
    const list = framesByPage.get(frame.page) ?? [];
    list.push([
      frameId,
      { minX: frame.x, minY: frame.y, maxX: frame.x + frame.w, maxY: frame.y + frame.h },
    ]);
    framesByPage.set(frame.page, list);
  }

  // 1. Frame-to-frame overlaps on the same page
  for (const [pageId, frames] of framesByPage) {
    for (let i = 0; i < frames.length; i++) {
      const a = frames[i];
      if (!a) continue;
      for (let j = i + 1; j < frames.length; j++) {
        const b = frames[j];
        if (!b) continue;
        if (rectsOverlap(a[1], b[1])) {
          warnings.push({
            kind: "frame-overlap",
            pageId,
            targets: [a[0], b[0]],
            message: `Frames "${a[0]}" and "${b[0]}" overlap on page "${pageId}". Separate their coordinates so frames never collide.`,
          });
        }
      }
    }
  }

  // 2. Group member validation + group-to-group clearance (including group header space)
  const groupBoundsByPage = new Map<string, Array<[string, Rect]>>();
  for (const [groupId, group] of Object.entries(canvas.groups)) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let validCount = 0;

    for (const fid of group.frames) {
      const f = canvas.frames[fid];
      if (!f || f.page !== group.page) {
        warnings.push({
          kind: "group-missing-frame",
          pageId: group.page,
          targets: [groupId, fid],
          message: `Group "${groupId}" references frame "${fid}" which is missing or on a different page.`,
        });
        continue;
      }
      validCount += 1;
      minX = Math.min(minX, f.x);
      minY = Math.min(minY, f.y);
      maxX = Math.max(maxX, f.x + f.w);
      maxY = Math.max(maxY, f.y + f.h);
    }

    if (validCount > 0) {
      const list = groupBoundsByPage.get(group.page) ?? [];
      list.push([
        groupId,
        {
          minX: minX - GROUP_PADDING_SIDE,
          minY: minY - GROUP_HEADER_CLEARANCE_TOP,
          maxX: maxX + GROUP_PADDING_SIDE,
          maxY: maxY + GROUP_PADDING_BOTTOM,
        },
      ]);
      groupBoundsByPage.set(group.page, list);
    }
  }

  for (const [pageId, groups] of groupBoundsByPage) {
    for (let i = 0; i < groups.length; i++) {
      const a = groups[i];
      if (!a) continue;
      for (let j = i + 1; j < groups.length; j++) {
        const b = groups[j];
        if (!b) continue;
        if (rectsOverlap(a[1], b[1])) {
          warnings.push({
            kind: "group-overlap",
            pageId,
            targets: [a[0], b[0]],
            message: `Groups "${a[0]}" and "${b[0]}" are too close or overlapping on page "${pageId}". Leave at least ~240px vertical clearance between stacked groups for group headers and connectors.`,
          });
        }
      }
    }
  }

  // 3. Sticky notes overlapping frames
  for (const [noteId, note] of Object.entries(canvas.notes)) {
    if (note.kind !== "sticky") continue;
    const noteW = note.w ?? 260;
    const lineCount = Math.max(2, note.text.split("\n").length);
    const noteH = Math.max(80, lineCount * 22 + 32);
    const noteRect: Rect = {
      minX: note.x,
      minY: note.y,
      maxX: note.x + noteW,
      maxY: note.y + noteH,
    };
    const frames = framesByPage.get(note.page) ?? [];
    for (const [frameId, frameRect] of frames) {
      if (rectsOverlap(noteRect, frameRect)) {
        warnings.push({
          kind: "sticky-overlap-frame",
          pageId: note.page,
          targets: [noteId, frameId],
          message: `Sticky note "${noteId}" overlaps frame "${frameId}" on page "${note.page}".`,
        });
      }
    }
  }

  return warnings;
}

export async function auditWorkspaceCanvasLayout(
  workspaceDir: string,
): Promise<CanvasLayoutWarning[]> {
  const canvasPath = path.join(workspaceDir, "canvas.json");
  if (!existsSync(canvasPath)) return [];
  try {
    const raw = await readJsonFile(canvasPath);
    const parsed = CanvasDocumentSchema.parse(raw);
    return auditCanvasDocumentLayout(parsed);
  } catch {
    return [];
  }
}
