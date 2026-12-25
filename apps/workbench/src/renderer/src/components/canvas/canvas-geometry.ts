import type { CanvasBounds } from "@/hooks/usePanZoomCanvas";
import type { CanvasFrame, CommentAnchor, DesignCommentStatus } from "../../../../shared/ipc-types";

export interface PresentHistoryEntry {
  frameId: string;
  propsOverride?: Record<string, unknown>;
}

export interface InlineDraftPopover {
  frameId?: string;
  anchor: CommentAnchor;
  leftPercent?: number;
  topPercent?: number;
  worldX?: number;
  worldY?: number;
  attachment?: { label: string; path?: string; dataUrl?: string; mimeType?: string };
}

export interface WorldRegionDragState {
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  currentWorldX: number;
  currentWorldY: number;
}

export function commentPinColorClass(status: DesignCommentStatus): string {
  switch (status) {
    case "in_progress":
      return "bg-sky-600 text-white";
    case "waiting_review":
      return "bg-emerald-600 text-white";
    case "closed":
      return "bg-muted-foreground/60 text-white";
    default:
      return "bg-amber-600 text-white";
  }
}

export function commentRegionColorClass(status: DesignCommentStatus): string {
  switch (status) {
    case "in_progress":
      return "border-sky-500/80 bg-sky-500/10";
    case "waiting_review":
      return "border-emerald-500/80 bg-emerald-500/10";
    case "closed":
      return "border-muted-foreground/40 bg-muted/10";
    default:
      return "border-amber-500/80 bg-amber-500/10";
  }
}

export interface EdgeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ComputedEdgePath {
  d: string;
  labelX: number;
  labelY: number;
}

/**
 * Compute a smooth cubic Bezier connector between two freely placed frames,
 * choosing the natural anchor sides (horizontal or vertical) from their relative geometry.
 */
export function computeSmartEdgePath(r1: EdgeRect, r2: EdgeRect): ComputedEdgePath {
  const cx1 = r1.x + r1.w / 2;
  const cy1 = r1.y + r1.h / 2;
  const cx2 = r2.x + r2.w / 2;
  const cy2 = r2.y + r2.h / 2;

  const dx = cx2 - cx1;
  const dy = cy2 - cy1;

  // Check whether frames are primarily separated horizontally or vertically
  const horizGap =
    r2.x >= r1.x + r1.w ? r2.x - (r1.x + r1.w) : r1.x >= r2.x + r2.w ? r1.x - (r2.x + r2.w) : -1;
  const vertGap =
    r2.y >= r1.y + r1.h ? r2.y - (r1.y + r1.h) : r1.y >= r2.y + r2.h ? r1.y - (r2.y + r2.h) : -1;

  const useVertical =
    vertGap >= 0 &&
    (horizGap < 0 || Math.abs(dy) / Math.max(1, r1.h) > Math.abs(dx) / Math.max(1, r1.w));

  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  if (useVertical) {
    if (dy >= 0) {
      x1 = cx1;
      y1 = r1.y + r1.h;
      x2 = cx2;
      y2 = r2.y;
    } else {
      x1 = cx1;
      y1 = r1.y;
      x2 = cx2;
      y2 = r2.y + r2.h;
    }
    const offset = Math.max(48, Math.min(220, Math.abs(y2 - y1) * 0.45));
    const dir = dy >= 0 ? 1 : -1;
    c1x = x1;
    c1y = y1 + dir * offset;
    c2x = x2;
    c2y = y2 - dir * offset;
  } else {
    if (dx >= 0) {
      x1 = r1.x + r1.w;
      y1 = cy1;
      x2 = r2.x;
      y2 = cy2;
    } else {
      x1 = r1.x;
      y1 = cy1;
      x2 = r2.x + r2.w;
      y2 = cy2;
    }
    const offset = Math.max(48, Math.min(220, Math.abs(x2 - x1) * 0.45));
    const dir = dx >= 0 ? 1 : -1;
    c1x = x1 + dir * offset;
    c1y = y1;
    c2x = x2 - dir * offset;
    c2y = y2;
  }

  // Exact cubic Bezier midpoint at t = 0.5
  const labelX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
  const labelY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;

  return {
    d: `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`,
    labelX,
    labelY,
  };
}

export function computePageBounds(
  frames: Array<[string, CanvasFrame]>,
  notes: Array<[string, { x: number; y: number; w?: number }]>,
): CanvasBounds | null {
  if (frames.length === 0 && notes.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const [, f] of frames) {
    minX = Math.min(minX, f.x);
    minY = Math.min(minY, f.y - 170);
    maxX = Math.max(maxX, f.x + f.w);
    maxY = Math.max(maxY, f.y + f.h);
  }
  for (const [, n] of notes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + (n.w ?? 360));
    maxY = Math.max(maxY, n.y + 120);
  }
  return { minX, minY, maxX, maxY };
}
