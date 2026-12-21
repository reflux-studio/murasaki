import semver from "semver";
import { z } from "zod";
import { TargetPlatformSchema } from "./canvas.js";
import { DdrIndexSchema, DesignSystemIdSchema } from "./design-system.js";

export const WorkspaceIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,62}$/,
    "Workspace id must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].",
  );

export const ExternalDsRefSchema = z.object({
  id: DesignSystemIdSchema,
  version: z
    .string()
    .min(1)
    .refine((value) => semver.valid(value) !== null, {
      message: "External DesignSystem version must be a valid SemVer string.",
    }),
});

export type ExternalDsRef = z.infer<typeof ExternalDsRefSchema>;

export const AppConfigSchema = z.object({
  id: WorkspaceIdSchema,
  name: z.string().min(1),
  targets: z.array(TargetPlatformSchema).default([]),
  /** Explicitly bound DesignSystem IDs (external registry or local `design-systems/<id>`). Empty means none. */
  designSystems: z.array(z.string().min(1)).default([]),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

export const WorkspaceManifestSchema = z.object({
  schemaVersion: z.literal("1"),
  id: WorkspaceIdSchema,
  name: z.string().min(1),
  description: z.string(),
  createdAt: z.string().min(1),
  runtime: z.literal("murasaki-ui-sdk").optional(),
  /** Apps inside this workspace (`apps/<appId>/`), each owning its own targets and explicit DS bindings. */
  apps: z.array(AppConfigSchema).default([]),
  /** Ordered list of pinned external DesignSystem packages (global SemVer Registry). */
  designSystems: z.array(ExternalDsRefSchema).default([]),
});

export type WorkspaceManifest = z.infer<typeof WorkspaceManifestSchema>;

export function getWorkspaceDesignSystemRefs(manifest: WorkspaceManifest): ExternalDsRef[] {
  return manifest.designSystems ?? [];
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

export const WorkspaceDdrIndexSchema = DdrIndexSchema;
