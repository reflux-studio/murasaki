import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { DesignSystemService, type ReleaseBump } from "../design-system/service.js";
import { DraftService } from "../draft/service.js";
import { GovernanceError } from "../errors.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { commitAll } from "../infra/git-sandbox.js";
import { ProjectService } from "../project/service.js";
import { HomeStore } from "../registry/home-store.js";
import {
  type Ddr,
  DdrIndexSchema,
  type Exemplar,
  ExemplarSchema,
  ExemplarsIndexSchema,
  type Pattern,
  PatternSchema,
  PatternsIndexSchema,
  type ProductComponent,
  ProductComponentSchema,
} from "../schemas/design-system.js";
import {
  ExceptionLedgerSchema,
  type ExceptionRecord,
  type GovernanceProposal,
  GovernanceProposalKindSchema,
  GovernanceProposalScopeSchema,
  ProposalsIndexSchema,
} from "../schemas/project.js";

export interface GovernanceServiceOptions {
  homeDir?: string;
  designSystemService?: DesignSystemService;
  projectService?: ProjectService;
  draftService?: DraftService;
}

export interface ProposeGovernanceInput {
  id?: string;
  draftId?: string;
  kind: GovernanceProposal["kind"];
  scope: GovernanceProposal["scope"];
  title: string;
  supersedesId?: string;
  payload: Record<string, unknown>;
}

export interface PromoteGovernanceInput {
  proposalId: string;
  draftId?: string;
  targetScope?: GovernanceProposal["scope"];
  releaseBump?: ReleaseBump;
  releaseNotes?: string;
}

export interface PromoteGovernanceResult {
  proposal: GovernanceProposal;
  targetScope: GovernanceProposal["scope"];
  promotedEntityId: string;
  supersededDdrId?: string;
  designSystemRelease?: {
    id: string;
    version: string;
    tag: string;
  };
}

export interface RecordExceptionInput {
  draftId?: string;
  id?: string;
  page: string;
  element: string;
  targetRule: string;
  category: ExceptionRecord["category"];
  reason: string;
  approvedBy?: string;
}

export interface ExceptionUpgradeRecommendation {
  category: ExceptionRecord["category"];
  targetRule: string;
  pages: string[];
  occurrenceCount: number;
  recommendation: string;
}

export interface ListExceptionsResult {
  exceptions: ExceptionRecord[];
  upgradeRecommendations: ExceptionUpgradeRecommendation[];
}

function validateProposalPayload(
  kind: GovernanceProposal["kind"],
  scope: GovernanceProposal["scope"],
  title: string,
  supersedesId: string | undefined,
  payload: Record<string, unknown>,
): void {
  if (kind !== "ddr" && scope !== "design-system") {
    throw new GovernanceError(
      "INVALID_PROPOSAL_SCOPE",
      `Governance kind "${kind}" must target "design-system" scope.`,
      { kind, scope },
    );
  }

  switch (kind) {
    case "ddr": {
      const id = typeof payload.id === "string" ? payload.id.trim() : "";
      const rationale = typeof payload.rationale === "string" ? payload.rationale.trim() : "";
      const decision = typeof payload.decision === "string" ? payload.decision.trim() : "";
      const ddrTitle =
        typeof payload.title === "string" && payload.title.trim() ? payload.title : title;
      if (!id || !rationale || !decision || !ddrTitle) {
        throw new GovernanceError(
          "INVALID_PROPOSAL_PAYLOAD",
          "DDR proposal payload must include non-empty id, rationale, and decision.",
          { payload },
        );
      }
      if (supersedesId && supersedesId === id) {
        throw new GovernanceError(
          "INVALID_PROPOSAL_PAYLOAD",
          `DDR "${id}" cannot supersede itself.`,
          { id, supersedesId },
        );
      }
      break;
    }
    case "component": {
      const parsed = ProductComponentSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GovernanceError(
          "INVALID_PROPOSAL_PAYLOAD",
          `Invalid Product Component proposal payload: ${parsed.error.issues[0]?.message ?? "schema error"}`,
          { issues: parsed.error.issues },
        );
      }
      break;
    }
    case "pattern": {
      const parsed = PatternSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GovernanceError(
          "INVALID_PROPOSAL_PAYLOAD",
          `Invalid Pattern proposal payload: ${parsed.error.issues[0]?.message ?? "schema error"}`,
          { issues: parsed.error.issues },
        );
      }
      break;
    }
    case "exemplar": {
      const parsed = ExemplarSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GovernanceError(
          "INVALID_PROPOSAL_PAYLOAD",
          `Invalid Exemplar proposal payload: ${parsed.error.issues[0]?.message ?? "schema error"}`,
          { issues: parsed.error.issues },
        );
      }
      break;
    }
  }
}

function applyDdrPromotion(
  ddrs: Ddr[],
  newDdr: Ddr,
  supersedesId?: string,
): { nextDdrs: Ddr[]; supersededId?: string } {
  const updated = [...ddrs];
  if (supersedesId) {
    const idx = updated.findIndex((item) => item.id === supersedesId);
    if (idx === -1) {
      throw new GovernanceError(
        "DDR_NOT_FOUND",
        `Cannot supersede missing DDR "${supersedesId}".`,
        { supersedesId },
      );
    }
    const existing = updated[idx];
    if (!existing) {
      throw new GovernanceError("DDR_NOT_FOUND", `Missing DDR "${supersedesId}".`);
    }
    updated[idx] = {
      ...existing,
      status: "Superseded",
      supersededBy: newDdr.id,
    };
  }

  const existingNewIdx = updated.findIndex((item) => item.id === newDdr.id);
  if (existingNewIdx >= 0) {
    updated[existingNewIdx] = newDdr;
  } else {
    updated.push(newDdr);
  }

  return { nextDdrs: updated, supersededId: supersedesId };
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((existing) => existing.id === item.id);
  if (idx >= 0) {
    const copy = [...list];
    copy[idx] = item;
    return copy;
  }
  return [...list, item];
}

/**
 * Core service governing explicit Promote gates, DDR lifecycle transitions,
 * and the Exception Ledger with cross-page recurrence upgrade alerts.
 */
export class GovernanceService {
  readonly homeStore: HomeStore;
  readonly designSystemService: DesignSystemService;
  readonly projectService: ProjectService;
  readonly draftService: DraftService;

  constructor(options: GovernanceServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.designSystemService =
      options.designSystemService ?? new DesignSystemService({ homeDir: options.homeDir });
    this.projectService =
      options.projectService ??
      new ProjectService({
        homeDir: options.homeDir,
        designSystemService: this.designSystemService,
      });
    this.draftService =
      options.draftService ??
      new DraftService({ homeDir: options.homeDir, projectService: this.projectService });
  }

  private async resolveTargetDir(
    projectId: string,
    draftId?: string,
  ): Promise<{ dir: string; id: string | null }> {
    const resolved = await this.draftService.resolveTargetDir(projectId, draftId);
    return { dir: resolved.dir, id: resolved.draft?.id ?? null };
  }

  private async readProposals(targetDir: string): Promise<GovernanceProposal[]> {
    const filePath = path.join(targetDir, ".murasaki", "proposals.json");
    if (!existsSync(filePath)) {
      return [];
    }
    return ProposalsIndexSchema.parse(await readJsonFile(filePath)).proposals;
  }

  private async writeProposals(targetDir: string, proposals: GovernanceProposal[]): Promise<void> {
    await writeJsonAtomic(path.join(targetDir, ".murasaki", "proposals.json"), { proposals });
  }

  async propose(projectId: string, input: ProposeGovernanceInput): Promise<GovernanceProposal> {
    const kind = GovernanceProposalKindSchema.parse(input.kind);
    const scope = GovernanceProposalScopeSchema.parse(input.scope);
    validateProposalPayload(kind, scope, input.title, input.supersedesId, input.payload);

    const resolved = await this.resolveTargetDir(projectId, input.draftId);
    const proposals = await this.readProposals(resolved.dir);
    const proposalId = input.id?.trim() || `prop-${randomUUID().slice(0, 8)}`;

    if (proposals.some((p) => p.id === proposalId)) {
      throw new GovernanceError("DUPLICATE_PROPOSAL", `Proposal "${proposalId}" already exists.`, {
        proposalId,
      });
    }

    const proposal: GovernanceProposal = {
      id: proposalId,
      kind,
      scope,
      status: "Proposed",
      title: input.title,
      draftId: resolved.id,
      createdAt: new Date().toISOString(),
      ...(input.supersedesId ? { supersedesId: input.supersedesId } : {}),
      payload: input.payload,
    };

    await this.writeProposals(resolved.dir, [...proposals, proposal]);
    return proposal;
  }

  async listProposals(
    projectId: string,
    options: { draftId?: string; status?: GovernanceProposal["status"] } = {},
  ): Promise<GovernanceProposal[]> {
    const resolved = await this.resolveTargetDir(projectId, options.draftId);
    const proposals = await this.readProposals(resolved.dir);
    return options.status ? proposals.filter((p) => p.status === options.status) : proposals;
  }

  async promote(
    projectId: string,
    input: PromoteGovernanceInput,
  ): Promise<PromoteGovernanceResult> {
    const resolved = await this.resolveTargetDir(projectId, input.draftId);
    const proposals = await this.readProposals(resolved.dir);
    const propIdx = proposals.findIndex((p) => p.id === input.proposalId);
    if (propIdx === -1) {
      throw new GovernanceError(
        "PROPOSAL_NOT_FOUND",
        `Proposal "${input.proposalId}" was not found.`,
        { proposalId: input.proposalId },
      );
    }

    const proposal = proposals[propIdx];
    if (proposal?.status !== "Proposed") {
      throw new GovernanceError(
        "PROPOSAL_NOT_PENDING",
        `Proposal "${input.proposalId}" is not in Proposed status.`,
        { proposalId: input.proposalId, status: proposal?.status },
      );
    }

    const targetScope = input.targetScope ?? proposal.scope;
    if (proposal.kind !== "ddr" && targetScope !== "design-system") {
      throw new GovernanceError(
        "INVALID_PROMOTE_SCOPE",
        `Only "ddr" proposals can be promoted to "project" local scope; "${proposal.kind}" requires "design-system".`,
      );
    }

    if (targetScope === "project") {
      const ddrPath = path.join(resolved.dir, ".murasaki", "ddr.json");
      const currentDdrs = existsSync(ddrPath)
        ? DdrIndexSchema.parse(await readJsonFile(ddrPath)).ddrs
        : [];
      const newDdr = this.buildAcceptedDdrFromProposal(proposal);
      const { nextDdrs, supersededId } = applyDdrPromotion(
        currentDdrs,
        newDdr,
        proposal.supersedesId,
      );

      await writeJsonAtomic(ddrPath, { ddrs: nextDdrs });
      const acceptedProposal: GovernanceProposal = { ...proposal, status: "Accepted" };
      const nextProposals = [...proposals];
      nextProposals[propIdx] = acceptedProposal;
      await this.writeProposals(resolved.dir, nextProposals);

      if (!resolved.id) {
        await commitAll(resolved.dir, `governance: promote project DDR ${newDdr.id}`);
      }

      return {
        proposal: acceptedProposal,
        targetScope,
        promotedEntityId: newDdr.id,
        ...(supersededId ? { supersededDdrId: supersededId } : {}),
      };
    }

    // Target scope is upstream DesignSystem (atomic write + SemVer release)
    const manifest = await this.projectService.readManifest(resolved.dir);
    const primaryDs = manifest.designSystems?.[0] ?? manifest.designSystem;
    if (!primaryDs) {
      throw new GovernanceError(
        "DESIGN_SYSTEM_NOT_FOUND",
        `Project "${projectId}" does not reference any upstream DesignSystem.`,
      );
    }
    const dsId = primaryDs.id;
    const dsEntry = await this.homeStore.getDesignSystemEntry(dsId);
    if (!dsEntry) {
      throw new GovernanceError("DESIGN_SYSTEM_NOT_FOUND", `DesignSystem "${dsId}" not found.`);
    }

    const result = await this.applyUpstreamPromotion(
      dsId,
      dsEntry.sandboxPath,
      proposal,
      input.releaseBump ?? "minor",
      input.releaseNotes ?? `Promote ${proposal.kind}: ${proposal.title}`,
    );

    const acceptedProposal: GovernanceProposal = { ...proposal, status: "Accepted" };
    const nextProposals = [...proposals];
    nextProposals[propIdx] = acceptedProposal;
    await this.writeProposals(resolved.dir, nextProposals);

    return {
      proposal: acceptedProposal,
      targetScope,
      promotedEntityId: result.promotedEntityId,
      ...(result.supersededDdrId ? { supersededDdrId: result.supersededDdrId } : {}),
      designSystemRelease: result.release,
    };
  }

  private buildAcceptedDdrFromProposal(proposal: GovernanceProposal): Ddr {
    const p = proposal.payload;
    return {
      id: String(p.id),
      title: typeof p.title === "string" && p.title.trim() ? p.title : proposal.title,
      status: "Accepted",
      rationale: String(p.rationale),
      decision: String(p.decision),
      createdAt: new Date().toISOString(),
    };
  }

  private async applyUpstreamPromotion(
    dsId: string,
    dsSandboxPath: string,
    proposal: GovernanceProposal,
    releaseBump: ReleaseBump,
    releaseNotes: string,
  ): Promise<{
    promotedEntityId: string;
    supersededDdrId?: string;
    release: { id: string; version: string; tag: string };
  }> {
    let backupPath: string | null = null;
    let backupRaw: string | null = null;
    let createdNewFile = false;
    let promotedEntityId = "";
    let supersededDdrId: string | undefined;

    try {
      if (proposal.kind === "component") {
        const comp: ProductComponent = ProductComponentSchema.parse(proposal.payload);
        promotedEntityId = comp.id;
        backupPath = path.join(dsSandboxPath, "components", `${comp.id}.component.json`);
        if (existsSync(backupPath)) {
          backupRaw = await readFile(backupPath, "utf8");
        } else {
          createdNewFile = true;
        }
        await writeJsonAtomic(backupPath, comp);
      } else if (proposal.kind === "pattern") {
        const pattern: Pattern = PatternSchema.parse(proposal.payload);
        promotedEntityId = pattern.id;
        backupPath = path.join(dsSandboxPath, "patterns", "index.json");
        backupRaw = await readFile(backupPath, "utf8");
        const existing = PatternsIndexSchema.parse(JSON.parse(backupRaw)).patterns;
        await writeJsonAtomic(backupPath, { patterns: upsertById(existing, pattern) });
      } else if (proposal.kind === "exemplar") {
        const exemplar: Exemplar = ExemplarSchema.parse(proposal.payload);
        promotedEntityId = exemplar.id;
        backupPath = path.join(dsSandboxPath, "exemplars", "index.json");
        backupRaw = await readFile(backupPath, "utf8");
        const existing = ExemplarsIndexSchema.parse(JSON.parse(backupRaw)).exemplars;
        await writeJsonAtomic(backupPath, { exemplars: upsertById(existing, exemplar) });
      } else {
        const newDdr = this.buildAcceptedDdrFromProposal(proposal);
        promotedEntityId = newDdr.id;
        backupPath = path.join(dsSandboxPath, "ddr", "index.json");
        backupRaw = await readFile(backupPath, "utf8");
        const existing = DdrIndexSchema.parse(JSON.parse(backupRaw)).ddrs;
        const applied = applyDdrPromotion(existing, newDdr, proposal.supersedesId);
        supersededDdrId = applied.supersededId;
        await writeJsonAtomic(backupPath, { ddrs: applied.nextDdrs });
      }

      const rel = await this.designSystemService.release(dsId, {
        bump: releaseBump,
        notes: releaseNotes,
      });

      return {
        promotedEntityId,
        ...(supersededDdrId ? { supersededDdrId } : {}),
        release: {
          id: rel.id,
          version: rel.version,
          tag: rel.tag,
        },
      };
    } catch (error) {
      if (backupPath) {
        if (createdNewFile) {
          await rm(backupPath, { force: true }).catch(() => undefined);
        } else if (backupRaw !== null) {
          await writeFileAtomic(backupPath, backupRaw).catch(() => undefined);
        }
      }
      throw error;
    }
  }

  async recordException(projectId: string, input: RecordExceptionInput): Promise<ExceptionRecord> {
    const resolved = await this.resolveTargetDir(projectId, input.draftId);
    const ledgerPath = path.join(resolved.dir, ".murasaki", "exceptions.json");
    const ledger = existsSync(ledgerPath)
      ? ExceptionLedgerSchema.parse(await readJsonFile(ledgerPath))
      : { exceptions: [] };

    const record: ExceptionRecord = {
      id: input.id?.trim() || `exc-${randomUUID().slice(0, 8)}`,
      page: input.page,
      element: input.element,
      targetRule: input.targetRule,
      category: input.category,
      reason: input.reason,
      approvedBy: input.approvedBy?.trim() || "human-reviewer",
      createdAt: new Date().toISOString(),
    };

    await writeJsonAtomic(ledgerPath, {
      exceptions: [...ledger.exceptions, record],
    });
    return record;
  }

  async listExceptions(
    projectId: string,
    options: { draftId?: string; recurrenceThreshold?: number } = {},
  ): Promise<ListExceptionsResult> {
    const resolved = await this.resolveTargetDir(projectId, options.draftId);
    const ledgerPath = path.join(resolved.dir, ".murasaki", "exceptions.json");
    const exceptions = existsSync(ledgerPath)
      ? ExceptionLedgerSchema.parse(await readJsonFile(ledgerPath)).exceptions
      : [];

    const threshold = options.recurrenceThreshold ?? 2;
    const grouped = new Map<
      string,
      { category: ExceptionRecord["category"]; targetRule: string; pages: Set<string> }
    >();

    for (const ex of exceptions) {
      const key = `${ex.category}::${ex.targetRule}`;
      const bucket = grouped.get(key) ?? {
        category: ex.category,
        targetRule: ex.targetRule,
        pages: new Set<string>(),
      };
      bucket.pages.add(ex.page);
      grouped.set(key, bucket);
    }

    const upgradeRecommendations: ExceptionUpgradeRecommendation[] = [];
    for (const bucket of grouped.values()) {
      const pages = [...bucket.pages].sort();
      if (pages.length >= threshold) {
        upgradeRecommendations.push({
          category: bucket.category,
          targetRule: bucket.targetRule,
          pages,
          occurrenceCount: pages.length,
          recommendation: `Exception (${bucket.category}:${bucket.targetRule}) recurred across ${pages.length} distinct pages; consider promoting it into an official Product Component variant or Pattern.`,
        });
      }
    }

    return {
      exceptions,
      upgradeRecommendations: upgradeRecommendations.sort((a, b) =>
        a.targetRule.localeCompare(b.targetRule),
      ),
    };
  }
}
