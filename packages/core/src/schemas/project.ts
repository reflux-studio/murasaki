import { z } from "zod";
import { DdrIndexSchema } from "./design-system.js";

export const ProjectIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,62}$/,
    "Project id must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].",
  );

export const DraftIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,62}$/,
    "Draft id must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].",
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
  activeDraft: z.string().min(1).nullable(),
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

export const ExceptionRecordSchema = z.object({
  id: z.string().min(1),
  page: z.string().min(1),
  element: z.string().min(1),
  targetRule: z.string().min(1),
  category: z.enum(["token-drift", "unregistered-component", "ddr-deviation", "other"]),
  reason: z.string().min(1),
  approvedBy: z.string().min(1),
  createdAt: z.string().min(1),
});

export type ExceptionRecord = z.infer<typeof ExceptionRecordSchema>;

export const ExceptionLedgerSchema = z.object({
  exceptions: z.array(ExceptionRecordSchema),
});

export type ExceptionLedger = z.infer<typeof ExceptionLedgerSchema>;

export const GovernanceProposalKindSchema = z.enum(["ddr", "component", "pattern", "exemplar"]);
export const GovernanceProposalScopeSchema = z.enum(["project", "design-system"]);
export const GovernanceProposalStatusSchema = z.enum(["Proposed", "Accepted", "Rejected"]);

export const GovernanceProposalSchema = z.object({
  id: z.string().min(1),
  kind: GovernanceProposalKindSchema,
  scope: GovernanceProposalScopeSchema,
  status: GovernanceProposalStatusSchema,
  title: z.string().min(1),
  draftId: z.string().min(1).nullable(),
  createdAt: z.string().min(1),
  supersedesId: z.string().min(1).optional(),
  payload: z.record(z.string(), z.unknown()),
});

export type GovernanceProposal = z.infer<typeof GovernanceProposalSchema>;

export const ProposalsIndexSchema = z.object({
  proposals: z.array(GovernanceProposalSchema),
});

export type ProposalsIndex = z.infer<typeof ProposalsIndexSchema>;

export const DraftAssetKindSchema = z.enum(["project", "design-system"]);
export type DraftAssetKind = z.infer<typeof DraftAssetKindSchema>;

export const DraftRecordSchema = z.object({
  id: DraftIdSchema,
  assetKind: DraftAssetKindSchema.optional(),
  title: z.string().min(1),
  description: z.string(),
  branch: z.string().min(1),
  worktreePath: z.string().min(1),
  baseCommitSha: z.string().min(1),
  createdAt: z.string().min(1),
  status: z.enum(["active", "merged", "discarded"]),
  versionTag: z.string().min(1).optional(),
  mergeCommitSha: z.string().min(1).optional(),
  finalizedAt: z.string().min(1).optional(),
  conflictFiles: z.array(z.string()).optional(),
});

export type DraftRecord = z.infer<typeof DraftRecordSchema>;

export const ProjectDdrIndexSchema = DdrIndexSchema;
