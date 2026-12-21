import { z } from "zod";

export const TargetPlatformSchema = z.enum([
  "macos-desktop",
  "win11-desktop",
  "ubuntu-desktop",
  "web-desktop",
  "ios-mobile",
  "ipados-tablet",
  "android-mobile",
  "harmony-mobile",
  "watchos",
  "responsive",
]);

export type TargetPlatform = z.infer<typeof TargetPlatformSchema>;

export const FrameShellSchema = z.enum([
  "macos-window",
  "macos-inset",
  "win11",
  "ubuntu",
  "ios-iphone",
  "ipados",
  "android",
  "harmony",
  "watchos",
  "web-safari",
  "none",
]);

export type FrameShell = z.infer<typeof FrameShellSchema>;

export const CanvasPageKindSchema = z.enum(["page", "ds-language", "ds-collection"]);

export type CanvasPageKind = z.infer<typeof CanvasPageKindSchema>;

export const CanvasPageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** Optional parent page/group id for 2-3 level Cascader / tree navigation. */
  parentId: z.string().min(1).optional(),
  /** Optional page-tree group header; omitted means a flat level-1 page entry. */
  group: z.string().min(1).optional(),
  kind: CanvasPageKindSchema.optional(),
  /** Optional owning App id; omitted means a cross-app flow page. */
  appId: z.string().min(1).optional(),
  /** Optional DesignSystem collection id when kind is "ds-collection". */
  collectionId: z.string().min(1).optional(),
});

export type CanvasPage = z.infer<typeof CanvasPageSchema>;

/**
 * A Canvas frame directly maps a workspace React module (`file` + optional `export`)
 * and its input `props` (UI = f(props)) to a spatial artboard on the infinite canvas.
 */
export const CanvasFrameSchema = z.object({
  page: z.string().min(1),
  title: z.string().min(1),
  /** Optional owning App id; defaults to its parent page's appId, explicit on cross-app pages. */
  appId: z.string().min(1).optional(),
  stateTag: z.string().min(1).optional(),
  /** Optional platform shell chrome rendered by the host frame wrapper (zero contamination of app code). */
  shell: FrameShellSchema.optional(),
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
  pages: z.array(CanvasPageSchema).default([]),
  groups: z.record(z.string(), CanvasGroupSchema).default({}),
  frames: z.record(z.string(), CanvasFrameSchema).default({}),
  edges: z.array(CanvasEdgeSchema).default([]),
  notes: z.record(z.string(), CanvasNoteSchema).default({}),
});

export type CanvasDocument = z.infer<typeof CanvasDocumentSchema>;

export interface DiscoveredModule {
  file: string;
  label: string;
  appId?: string;
  exports: string[];
  hasDefault: boolean;
}
