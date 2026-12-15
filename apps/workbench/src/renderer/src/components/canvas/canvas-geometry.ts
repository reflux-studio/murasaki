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
