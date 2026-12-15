import { z } from "zod";
import { DdrIndexSchema } from "./design-system.js";

export const ProjectIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,62}$/,
    "Project id must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].",
  );

export const DesignSystemRefSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  tag: z.string().min(1),
});

export type DesignSystemRef = z.infer<typeof DesignSystemRefSchema>;

export const ProjectManifestSchema = z.object({
  schemaVersion: z.literal("1"),
  id: ProjectIdSchema,
  name: z.string().min(1),
  description: z.string(),
  createdAt: z.string().min(1),
  runtime: z.literal("murasaki-ui-sdk").optional(),
  /** Ordered list of pinned external DesignSystem packages (npm-style read-only refs, last wins). */
  designSystems: z.array(DesignSystemRefSchema).optional(),
  /** Primary DesignSystem reference (mirrors `designSystems[0]` for single-DS compatibility). */
  designSystem: DesignSystemRefSchema.optional(),
});

export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

export function getProjectDesignSystemRefs(manifest: ProjectManifest): DesignSystemRef[] {
  if (Array.isArray(manifest.designSystems)) {
    return manifest.designSystems;
  }
  return manifest.designSystem ? [manifest.designSystem] : [];
}

export const PresentationFlowStepSchema = z.object({
  ref: z.string().min(1).optional(),
  action: z.string().min(1).optional(),
  args: z.array(z.unknown()).optional(),
  navigate: z.string().min(1).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  narrate: z.string().optional(),
  delayMs: z.number().int().nonnegative().optional(),
  assertText: z.string().optional(),
});

export type PresentationFlowStep = z.infer<typeof PresentationFlowStepSchema>;

export const PresentationFlowSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  startFrameId: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  export: z.string().min(1).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  steps: z.array(PresentationFlowStepSchema).min(1),
});

export type PresentationFlow = z.infer<typeof PresentationFlowSchema>;

export const PresentationFlowsDocumentSchema = z.object({
  schemaVersion: z.literal("1").default("1"),
  flows: z.array(PresentationFlowSchema).default([]),
});

export type PresentationFlowsDocument = z.infer<typeof PresentationFlowsDocumentSchema>;

export const ProjectDdrIndexSchema = DdrIndexSchema;
