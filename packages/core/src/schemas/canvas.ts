import { z } from "zod";

export const CanvasPageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

export type CanvasPage = z.infer<typeof CanvasPageSchema>;

/**
 * A Canvas frame directly maps a workspace React module (`file` + optional `export`)
 * and its input `props` (UI = f(props)) to a spatial artboard on the infinite canvas.
 */
export const CanvasFrameSchema = z.object({
  page: z.string().min(1),
  title: z.string().min(1),
  stateTag: z.string().min(1).optional(),
  file: z.string().min(1),
  export: z.string().min(1).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});

export type CanvasFrame = z.infer<typeof CanvasFrameSchema>;

export const CanvasGroupKindSchema = z.enum(["flow", "states", "variants", "responsive", "verify"]);

export type CanvasGroupKind = z.infer<typeof CanvasGroupKindSchema>;

export const CanvasGroupSchema = z.object({
  page: z.string().min(1),
  title: z.string().min(1),
  kind: CanvasGroupKindSchema.default("flow"),
  frames: z.array(z.string().min(1)),
  choose: z.boolean().optional(),
  recommend: z.string().min(1).optional(),
});

export type CanvasGroup = z.infer<typeof CanvasGroupSchema>;

export const CanvasEdgeSchema = z.object({
  id: z.string().min(1),
  page: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
});

export type CanvasEdge = z.infer<typeof CanvasEdgeSchema>;

export const CanvasNoteSchema = z.object({
  page: z.string().min(1),
  kind: z.enum(["title", "sticky"]).default("sticky"),
  x: z.number(),
  y: z.number(),
  w: z.number().positive().optional(),
  text: z.string(),
  color: z.string().optional(),
});

export type CanvasNote = z.infer<typeof CanvasNoteSchema>;

export const CanvasDocumentSchema = z.object({
  schemaVersion: z.literal("1").default("1"),
  activePage: z.string().min(1).optional(),
  pages: z.array(CanvasPageSchema).min(1),
  groups: z.record(z.string(), CanvasGroupSchema).default({}),
  frames: z.record(z.string(), CanvasFrameSchema).default({}),
  edges: z.array(CanvasEdgeSchema).default([]),
  notes: z.record(z.string(), CanvasNoteSchema).default({}),
});

export type CanvasDocument = z.infer<typeof CanvasDocumentSchema>;

export interface DiscoveredModule {
  file: string;
  label: string;
  exports: string[];
  hasDefault: boolean;
}
