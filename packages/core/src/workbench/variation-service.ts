import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { DraftService } from "../draft/service.js";
import { GovernanceError, SandboxBoundaryError } from "../errors.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import { HomeStore } from "../registry/home-store.js";

export const VariationOptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  summary: z.string().default(""),
  content: z.string(),
});

export type VariationOption = z.infer<typeof VariationOptionSchema>;

export const VariationSetRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  targetFile: z.string().min(1),
  anchorLabel: z.string().min(1),
  originalContent: z.string(),
  activeVariantId: z.string().min(1),
  variants: z.array(VariationOptionSchema).min(1),
  createdAt: z.string().min(1),
});

export type VariationSetRecord = z.infer<typeof VariationSetRecordSchema>;

export const VariationsLedgerSchema = z.object({
  schemaVersion: z.literal("1"),
  projectId: z.string().min(1),
  draftId: z.string().min(1),
  sets: z.array(VariationSetRecordSchema),
});

export type VariationsLedger = z.infer<typeof VariationsLedgerSchema>;

export interface CreateVariationSetInput {
  targetFile: string;
  anchorLabel: string;
  variants: Array<{
    id: string;
    name: string;
    summary?: string;
    content: string;
  }>;
  activateVariantId?: string;
}

export interface VariationServiceOptions {
  homeDir?: string;
  draftService?: DraftService;
}

export const ORIGINAL_VARIANT_ID = "original";

function resolveSafeWorktreeFile(
  worktreePath: string,
  relPath: string,
): {
  absPath: string;
  posixRelPath: string;
} {
  if (!relPath || path.isAbsolute(relPath)) {
    throw new SandboxBoundaryError(`Variation targetFile "${relPath}" must be relative.`);
  }
  const normalized = path.posix.normalize(relPath.split("\\").join("/"));
  const root = path.resolve(worktreePath);
  const absPath = path.resolve(root, normalized);
  const relative = path.relative(root, absPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new SandboxBoundaryError(
      `Variation targetFile "${relPath}" escapes the Draft worktree boundary.`,
    );
  }
  const firstSegment = normalized.split("/")[0];
  if (firstSegment === ".git" || firstSegment === ".murasaki") {
    throw new SandboxBoundaryError(
      `Variation targetFile "${relPath}" cannot target protected "${firstSegment}" metadata.`,
    );
  }
  return { absPath, posixRelPath: normalized };
}

function emptyLedger(projectId: string, draftId: string): VariationsLedger {
  return {
    schemaVersion: "1",
    projectId,
    draftId,
    sets: [],
  };
}

/**
 * Manages local element/region multi-candidate variations inside an active Draft,
 * keeping Original cleanly snapshotted and committing or discarding atomically.
 */
export class VariationService {
  readonly homeStore: HomeStore;
  readonly draftService: DraftService;

  constructor(options: VariationServiceOptions = {}) {
    this.homeStore = new HomeStore(options.homeDir);
    this.draftService = options.draftService ?? new DraftService({ homeDir: options.homeDir });
  }

  private async resolveActiveWorktree(projectId: string, draftId: string): Promise<string> {
    const draft = await this.draftService.requireActiveDraft(projectId, draftId);
    return draft.worktreePath;
  }

  private async readLedger(projectId: string, draftId: string): Promise<VariationsLedger> {
    await this.resolveActiveWorktree(projectId, draftId);
    const filePath = this.homeStore.getVariationsStatePath(projectId, draftId);
    if (!existsSync(filePath)) {
      return emptyLedger(projectId, draftId);
    }
    const raw = await readJsonFile(filePath);
    return VariationsLedgerSchema.parse(raw);
  }

  private async writeLedger(ledger: VariationsLedger): Promise<void> {
    await writeJsonAtomic(
      this.homeStore.getVariationsStatePath(ledger.projectId, ledger.draftId),
      ledger,
    );
  }

  async list(projectId: string, draftId: string): Promise<VariationSetRecord[]> {
    const ledger = await this.readLedger(projectId, draftId);
    return ledger.sets;
  }

  async createSet(
    projectId: string,
    draftId: string,
    input: CreateVariationSetInput,
  ): Promise<VariationSetRecord> {
    const worktreePath = await this.resolveActiveWorktree(projectId, draftId);
    const { absPath, posixRelPath } = resolveSafeWorktreeFile(worktreePath, input.targetFile);
    if (!existsSync(absPath)) {
      throw new GovernanceError(
        "VARIATION_TARGET_MISSING",
        `Target file "${posixRelPath}" does not exist in Draft "${draftId}".`,
      );
    }

    if (input.variants.length === 0) {
      throw new GovernanceError(
        "INVALID_VARIATION_SET",
        "Variation set must define at least one candidate variant.",
      );
    }

    const seenIds = new Set<string>();
    const normalizedVariants: VariationOption[] = input.variants.map((variant) => {
      if (variant.id === ORIGINAL_VARIANT_ID) {
        throw new GovernanceError(
          "INVALID_VARIATION_ID",
          `Variant id "${ORIGINAL_VARIANT_ID}" is reserved for the baseline snapshot.`,
        );
      }
      if (seenIds.has(variant.id)) {
        throw new GovernanceError(
          "DUPLICATE_VARIATION_ID",
          `Duplicate variation id "${variant.id}".`,
        );
      }
      seenIds.add(variant.id);
      return {
        id: variant.id,
        name: variant.name,
        summary: variant.summary ?? "",
        content: variant.content,
      };
    });

    const originalContent = await readFile(absPath, "utf8");
    const ledger = await this.readLedger(projectId, draftId);
    const setId = `var-${randomUUID().slice(0, 8)}`;

    const initialVariantId =
      input.activateVariantId ?? normalizedVariants[0]?.id ?? ORIGINAL_VARIANT_ID;
    if (initialVariantId !== ORIGINAL_VARIANT_ID && !seenIds.has(initialVariantId)) {
      throw new GovernanceError(
        "VARIATION_NOT_FOUND",
        `Unknown initial variation "${initialVariantId}".`,
      );
    }

    const targetVariant =
      initialVariantId === ORIGINAL_VARIANT_ID
        ? originalContent
        : normalizedVariants.find((v) => v.id === initialVariantId)?.content;

    if (targetVariant !== undefined) {
      await writeFileAtomic(absPath, targetVariant);
    }

    const record: VariationSetRecord = {
      id: setId,
      projectId,
      draftId,
      targetFile: posixRelPath,
      anchorLabel: input.anchorLabel.trim() || posixRelPath,
      originalContent,
      activeVariantId: initialVariantId,
      variants: normalizedVariants,
      createdAt: new Date().toISOString(),
    };

    await this.writeLedger({
      ...ledger,
      sets: [...ledger.sets, record],
    });
    return record;
  }

  async activate(
    projectId: string,
    draftId: string,
    setId: string,
    variantId: string,
  ): Promise<VariationSetRecord> {
    const worktreePath = await this.resolveActiveWorktree(projectId, draftId);
    const ledger = await this.readLedger(projectId, draftId);
    const idx = ledger.sets.findIndex((s) => s.id === setId);
    if (idx === -1) {
      throw new GovernanceError("VARIATION_SET_NOT_FOUND", `Variation set "${setId}" not found.`);
    }

    const setRecord = ledger.sets[idx];
    if (!setRecord) {
      throw new GovernanceError("VARIATION_SET_NOT_FOUND", `Variation set "${setId}" not found.`);
    }

    const { absPath } = resolveSafeWorktreeFile(worktreePath, setRecord.targetFile);
    const nextContent =
      variantId === ORIGINAL_VARIANT_ID
        ? setRecord.originalContent
        : setRecord.variants.find((v) => v.id === variantId)?.content;

    if (nextContent === undefined) {
      throw new GovernanceError(
        "VARIATION_NOT_FOUND",
        `Variant "${variantId}" was not found in set "${setId}".`,
      );
    }

    await writeFileAtomic(absPath, nextContent);

    const updated: VariationSetRecord = {
      ...setRecord,
      activeVariantId: variantId,
    };
    const nextSets = [...ledger.sets];
    nextSets[idx] = updated;
    await this.writeLedger({ ...ledger, sets: nextSets });
    return updated;
  }

  /**
   * Commit the chosen variant atomically into the Draft worktree and remove all candidate state.
   */
  async keep(
    projectId: string,
    draftId: string,
    setId: string,
    variantId?: string,
  ): Promise<{ keptVariantId: string; targetFile: string }> {
    const worktreePath = await this.resolveActiveWorktree(projectId, draftId);
    const ledger = await this.readLedger(projectId, draftId);
    const setRecord = ledger.sets.find((s) => s.id === setId);
    if (!setRecord) {
      throw new GovernanceError("VARIATION_SET_NOT_FOUND", `Variation set "${setId}" not found.`);
    }

    const chosenId = variantId ?? setRecord.activeVariantId;
    const { absPath } = resolveSafeWorktreeFile(worktreePath, setRecord.targetFile);
    const chosenContent =
      chosenId === ORIGINAL_VARIANT_ID
        ? setRecord.originalContent
        : setRecord.variants.find((v) => v.id === chosenId)?.content;

    if (chosenContent === undefined) {
      throw new GovernanceError(
        "VARIATION_NOT_FOUND",
        `Variant "${chosenId}" was not found in set "${setId}".`,
      );
    }

    await writeFileAtomic(absPath, chosenContent);
    await this.writeLedger({
      ...ledger,
      sets: ledger.sets.filter((s) => s.id !== setId),
    });

    return {
      keptVariantId: chosenId,
      targetFile: setRecord.targetFile,
    };
  }

  /**
   * Discard the entire candidate set and atomically restore Original content.
   */
  async discard(
    projectId: string,
    draftId: string,
    setId: string,
  ): Promise<{ restoredTargetFile: string }> {
    const worktreePath = await this.resolveActiveWorktree(projectId, draftId);
    const ledger = await this.readLedger(projectId, draftId);
    const setRecord = ledger.sets.find((s) => s.id === setId);
    if (!setRecord) {
      throw new GovernanceError("VARIATION_SET_NOT_FOUND", `Variation set "${setId}" not found.`);
    }

    const { absPath } = resolveSafeWorktreeFile(worktreePath, setRecord.targetFile);
    await writeFileAtomic(absPath, setRecord.originalContent);
    await this.writeLedger({
      ...ledger,
      sets: ledger.sets.filter((s) => s.id !== setId),
    });

    return { restoredTargetFile: setRecord.targetFile };
  }
}
