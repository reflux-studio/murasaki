import { z } from "zod";

/**
 * Universal rendering primitive shared by Canvas frames, Design System components,
 * compound demos, Patterns, Exemplars, and Present Mode targets (ADR-0005).
 */
export const RenderTargetSchema = z.object({
  file: z.string().min(1),
  export: z.string().min(1).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});

export type RenderTarget = z.infer<typeof RenderTargetSchema>;

export const RenderModeSchema = z.enum(["canvas", "component", "present", "standalone"]);

export type RenderMode = z.infer<typeof RenderModeSchema>;

export const ComponentDemoSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Demo id must be kebab-case."),
  title: z.string().min(1),
  description: z.string().optional(),
  file: z.string().min(1),
  export: z.string().min(1).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
});

export type ComponentDemo = z.infer<typeof ComponentDemoSchema>;
