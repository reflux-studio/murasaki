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

export const UiLibraryPresetSchema = z.enum(["base-ui", "shadcn", "antd"]);

export type UiLibraryPreset = z.infer<typeof UiLibraryPresetSchema>;

export const ProjectManifestSchema = z.object({
  schemaVersion: z.literal("1"),
  id: ProjectIdSchema,
  name: z.string().min(1),
  description: z.string(),
  createdAt: z.string().min(1),
  uiLibrary: UiLibraryPresetSchema,
  designSystem: z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    tag: z.string().min(1),
  }),
  activeDraft: z.string().min(1).nullable(),
});

export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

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

export const DraftRecordSchema = z.object({
  id: DraftIdSchema,
  title: z.string().min(1),
  description: z.string(),
  branch: z.string().min(1),
  worktreePath: z.string().min(1),
  baseCommitSha: z.string().min(1),
  createdAt: z.string().min(1),
  status: z.enum(["active", "merged", "discarded"]),
});

export type DraftRecord = z.infer<typeof DraftRecordSchema>;

export const ProjectDraftStateSchema = z.object({
  schemaVersion: z.literal("1"),
  projectId: ProjectIdSchema,
  activeDraftId: z.string().min(1).nullable(),
  drafts: z.record(z.string(), DraftRecordSchema),
});

export type ProjectDraftState = z.infer<typeof ProjectDraftStateSchema>;

export const ProjectDdrIndexSchema = DdrIndexSchema;
