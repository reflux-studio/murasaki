import type { Dirent } from "node:fs";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import type { ValidationIssue } from "../errors.js";
import { isEnoentError } from "../infra/fs-errors.js";
import {
  DdrIndexSchema,
  DEFAULT_DESIGN_COLLECTIONS,
  DEFAULT_DESIGN_SYSTEM_FOUNDATION,
  type DesignAsset,
  DesignAssetSchema,
  type DesignCollection,
  DesignSystemManifestSchema,
  type DesignSystemSnapshot,
  DtcgTokenTreeSchema,
  ExperimentsIndexSchema,
  type Foundation,
  FoundationSchema,
  GlossaryIndexSchema,
  PerceptualPatternsSchema,
  validateDtcgAliases,
} from "../schemas/design-system.js";

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  snapshot?: DesignSystemSnapshot;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectZodIssues(layer: string, error: z.ZodError, issues: ValidationIssue[]): void {
  for (const issue of error.issues) {
    issues.push({
      layer,
      path: issue.path.join(".") || "<root>",
      message: issue.message,
    });
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readDirectoryOrIssue(
  absDir: string,
  relDir: string,
  layer: string,
  issues: ValidationIssue[],
): Promise<Dirent[]> {
  try {
    return await readdir(absDir, { withFileTypes: true });
  } catch (error) {
    if (isEnoentError(error)) return [];
    issues.push({
      layer,
      path: relDir,
      message: `Failed to read directory "${relDir}": ${errorMessage(error)}`,
    });
    return [];
  }
}

async function readJsonIfExists(
  rootDir: string,
  relPath: string,
  layer: string,
  issues: ValidationIssue[],
): Promise<unknown> {
  const abs = path.join(rootDir, relPath);
  if (!existsSync(abs)) return undefined;
  try {
    return JSON.parse(await readFile(abs, "utf8")) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    issues.push({ layer, path: relPath, message: `Invalid JSON in "${relPath}": ${message}` });
    return undefined;
  }
}

function verifyReferencedFile(
  rootDir: string,
  layer: string,
  itemPath: string,
  relFile: string,
  issues: ValidationIssue[],
): void {
  const clean = relFile.replace(/^\/+/, "").replace(/\\/g, "/");
  const rootAbs = path.resolve(rootDir);
  const abs = path.resolve(rootAbs, clean);
  const rel = path.relative(rootAbs, abs);
  if (!clean || rel.startsWith("..") || path.isAbsolute(rel)) {
    issues.push({
      layer,
      path: itemPath,
      message: `Referenced file "${relFile}" escapes the DesignSystem directory.`,
    });
    return;
  }
  if (!existsSync(abs)) {
    issues.push({
      layer,
      path: itemPath,
      message: `Referenced file "${relFile}" does not exist in the DesignSystem directory.`,
    });
  }
}

interface ScannedAsset {
  asset: DesignAsset;
  file: string;
  source: "builtin" | "collection";
}

async function scanJsonFilesAsAssets(
  rootDir: string,
  relDir: string,
  collectionId: string,
  source: "builtin" | "collection",
  issues: ValidationIssue[],
  seenKeys: Set<string>,
): Promise<ScannedAsset[]> {
  const absDir = path.join(rootDir, relDir);
  if (!existsSync(absDir)) return [];
  const entries = await readDirectoryOrIssue(absDir, relDir, `collections:${collectionId}`, issues);
  const results: ScannedAsset[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    // `index.json` uses the `{ assets: [...] }` aggregate format and is scanned separately.
    if (source === "collection" && entry.name === "index.json") continue;
    const relFile = `${relDir}/${entry.name}`;
    const raw = await readJsonIfExists(rootDir, relFile, `collections:${collectionId}`, issues);
    if (raw === undefined) continue;
    const parsed = DesignAssetSchema.safeParse(isPlainObject(raw) ? { collectionId, ...raw } : raw);
    if (!parsed.success) {
      collectZodIssues(`collections:${collectionId}:${entry.name}`, parsed.error, issues);
      continue;
    }
    const key = `${parsed.data.collectionId}:${parsed.data.id}`;
    if (seenKeys.has(key)) {
      issues.push({
        layer: `collections:${collectionId}`,
        path: `${entry.name}#${parsed.data.id}`,
        message: `Duplicate asset id "${parsed.data.id}" in collection "${collectionId}".`,
      });
    }
    seenKeys.add(key);
    results.push({ asset: parsed.data, file: relFile, source });
  }
  return results;
}

async function scanIndexAssets(
  rootDir: string,
  relFile: string,
  arrayKey: string,
  collectionId: string,
  source: "builtin" | "collection",
  issues: ValidationIssue[],
  seenKeys: Set<string>,
): Promise<ScannedAsset[]> {
  const raw = await readJsonIfExists(rootDir, relFile, `collections:${collectionId}`, issues);
  if (raw === undefined) return [];
  const list = isPlainObject(raw) && Array.isArray(raw[arrayKey]) ? raw[arrayKey] : [];
  const results: ScannedAsset[] = [];
  for (const item of list) {
    const parsed = DesignAssetSchema.safeParse(
      isPlainObject(item) ? { collectionId, ...item } : item,
    );
    if (!parsed.success) {
      collectZodIssues(`collections:${collectionId}:${relFile}`, parsed.error, issues);
      continue;
    }
    const key = `${parsed.data.collectionId}:${parsed.data.id}`;
    if (seenKeys.has(key)) {
      issues.push({
        layer: `collections:${collectionId}`,
        path: `${relFile}#${parsed.data.id}`,
        message: `Duplicate asset id "${parsed.data.id}" in collection "${collectionId}".`,
      });
    }
    seenKeys.add(key);
    results.push({ asset: parsed.data, file: relFile, source });
  }
  return results;
}

async function scanCollectionAssets(
  rootDir: string,
  declaredCollections: DesignCollection[],
  issues: ValidationIssue[],
): Promise<ScannedAsset[]> {
  const results: ScannedAsset[] = [];
  const builtinSeenKeys = new Set<string>();
  const collectionSeenKeys = new Set<string>();

  // Built-in four directories (component-level shorthand).
  results.push(
    ...(await scanJsonFilesAsAssets(
      rootDir,
      "components",
      "components",
      "builtin",
      issues,
      builtinSeenKeys,
    )),
  );
  results.push(
    ...(await scanIndexAssets(
      rootDir,
      "patterns/index.json",
      "patterns",
      "patterns",
      "builtin",
      issues,
      builtinSeenKeys,
    )),
  );
  results.push(
    ...(await scanIndexAssets(
      rootDir,
      "exemplars/index.json",
      "exemplars",
      "exemplars",
      "builtin",
      issues,
      builtinSeenKeys,
    )),
  );
  results.push(
    ...(await scanIndexAssets(
      rootDir,
      "motions/index.json",
      "motions",
      "motions",
      "builtin",
      issues,
      builtinSeenKeys,
    )),
  );

  // Custom `collections/<colId>/` (takes priority over the built-in dirs on dedup).
  const collectionsRoot = path.join(rootDir, "collections");
  const colIds = new Set<string>(declaredCollections.map((c) => c.id));
  if (existsSync(collectionsRoot)) {
    const diskDirs = await readDirectoryOrIssue(
      collectionsRoot,
      "collections",
      "collections",
      issues,
    );
    for (const entry of diskDirs) {
      if (entry.isDirectory()) colIds.add(entry.name);
    }
  }

  for (const colId of Array.from(colIds).sort()) {
    const colDir = path.join(collectionsRoot, colId);
    if (!existsSync(colDir)) continue;
    const entries = await readDirectoryOrIssue(
      colDir,
      `collections/${colId}`,
      `collections:${colId}`,
      issues,
    );
    // `collections/<colId>/<id>.json`
    results.push(
      ...(await scanJsonFilesAsAssets(
        rootDir,
        `collections/${colId}`,
        colId,
        "collection",
        issues,
        collectionSeenKeys,
      )),
    );
    // `collections/<colId>/index.json` (assets array)
    const indexRaw = await readJsonIfExists(
      rootDir,
      `collections/${colId}/index.json`,
      `collections:${colId}`,
      issues,
    );
    if (indexRaw !== undefined && isPlainObject(indexRaw) && Array.isArray(indexRaw.assets)) {
      for (const item of indexRaw.assets) {
        const parsed = DesignAssetSchema.safeParse(
          isPlainObject(item) ? { collectionId: colId, ...item } : item,
        );
        if (!parsed.success) {
          collectZodIssues(`collections:${colId}:index.json`, parsed.error, issues);
          continue;
        }
        const key = `${parsed.data.collectionId}:${parsed.data.id}`;
        if (collectionSeenKeys.has(key)) {
          issues.push({
            layer: `collections:${colId}`,
            path: `index.json#${parsed.data.id}`,
            message: `Duplicate asset id "${parsed.data.id}" in collection "${colId}".`,
          });
        } else {
          collectionSeenKeys.add(key);
          results.push({
            asset: parsed.data,
            file: `collections/${colId}/index.json`,
            source: "collection",
          });
        }
      }
    }
    // `collections/<colId>/<id>/spec.json`
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const specPath = path.join(colDir, entry.name, "spec.json");
      if (!existsSync(specPath)) continue;
      const specRaw = await readJsonIfExists(
        rootDir,
        `collections/${colId}/${entry.name}/spec.json`,
        `collections:${colId}`,
        issues,
      );
      if (specRaw === undefined) continue;
      const parsed = DesignAssetSchema.safeParse(
        isPlainObject(specRaw) ? { id: entry.name, collectionId: colId, ...specRaw } : specRaw,
      );
      if (!parsed.success) {
        collectZodIssues(`collections:${colId}:${entry.name}/spec.json`, parsed.error, issues);
        continue;
      }
      const key = `${parsed.data.collectionId}:${parsed.data.id}`;
      if (collectionSeenKeys.has(key)) {
        issues.push({
          layer: `collections:${colId}`,
          path: `${entry.name}/spec.json#${parsed.data.id}`,
          message: `Duplicate asset id "${parsed.data.id}" in collection "${colId}".`,
        });
      } else {
        collectionSeenKeys.add(key);
        results.push({
          asset: parsed.data,
          file: `collections/${colId}/${entry.name}/spec.json`,
          source: "collection",
        });
      }
    }
  }

  // Final dedup across built-in + collection sources: `${collectionId}:${id}` with collections priority.
  const byKey = new Map<string, ScannedAsset>();
  for (const item of results) {
    const key = `${item.asset.collectionId}:${item.asset.id}`;
    const existing = byKey.get(key);
    if (!existing || (item.source === "collection" && existing.source === "builtin")) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Validate a DesignSystem directory. Only `ds.json` is strictly required; every other layer
 * (`tokens`, `foundation`, `perceptual`, `principles.md`, `ddr`, `shared-language`) is validated
 * strictly only when it exists, supporting progressive in-workspace design systems.
 */
export async function validateDesignSystemDir(dsDir: string): Promise<ValidationResult> {
  const issues: ValidationIssue[] = [];

  const manifestRaw = await readJsonIfExists(dsDir, "ds.json", "manifest", issues);
  if (manifestRaw === undefined) {
    issues.push({
      layer: "manifest",
      path: "ds.json",
      message: 'Missing required "ds.json" manifest file.',
    });
    return { valid: false, issues };
  }
  const manifestRes = DesignSystemManifestSchema.safeParse(manifestRaw);
  if (!manifestRes.success) {
    collectZodIssues("manifest", manifestRes.error, issues);
    return { valid: false, issues };
  }

  const tokensPath = existsSync(path.join(dsDir, "tokens", "tokens.dtcg.json"))
    ? "tokens/tokens.dtcg.json"
    : "tokens.json";
  const tokensRaw = await readJsonIfExists(dsDir, tokensPath, "tokens", issues);
  let tokens: DesignSystemSnapshot["tokens"] | undefined;
  if (tokensRaw !== undefined) {
    const tokensRes = DtcgTokenTreeSchema.safeParse(tokensRaw);
    if (!tokensRes.success) {
      collectZodIssues("tokens", tokensRes.error, issues);
    } else {
      tokens = tokensRes.data;
      for (const aliasError of validateDtcgAliases(tokensRes.data)) {
        issues.push({ layer: "tokens", path: aliasError.path, message: aliasError.message });
      }
    }
  }

  const foundationRaw = await readJsonIfExists(
    dsDir,
    "foundation/foundation.json",
    "foundation",
    issues,
  );
  let foundation: (Foundation & { principlesMarkdown: string }) | undefined;
  if (foundationRaw !== undefined) {
    const foundationRes = FoundationSchema.safeParse(foundationRaw);
    if (!foundationRes.success) {
      collectZodIssues("foundation", foundationRes.error, issues);
    } else {
      let principlesMarkdown = "";
      const principlesPath = path.join(dsDir, "foundation", "principles.md");
      try {
        principlesMarkdown = await readFile(principlesPath, "utf8");
      } catch (error) {
        if (!isEnoentError(error)) {
          issues.push({
            layer: "foundation",
            path: "foundation/principles.md",
            message: `Failed to read "foundation/principles.md": ${errorMessage(error)}`,
          });
        }
      }
      foundation = { ...foundationRes.data, principlesMarkdown };
    }
  }

  const perceptualRaw = await readJsonIfExists(
    dsDir,
    "foundation/perceptual.json",
    "perceptual",
    issues,
  );
  let perceptual: DesignSystemSnapshot["perceptual"];
  if (perceptualRaw !== undefined) {
    const perceptualRes = PerceptualPatternsSchema.safeParse(perceptualRaw);
    if (!perceptualRes.success) {
      collectZodIssues("perceptual", perceptualRes.error, issues);
    } else {
      perceptual = perceptualRes.data;
    }
  }

  const ddrRaw = await readJsonIfExists(dsDir, "ddr/index.json", "ddr", issues);
  let ddrs: DesignSystemSnapshot["ddrs"] = [];
  if (ddrRaw !== undefined) {
    const ddrRes = DdrIndexSchema.safeParse(ddrRaw);
    if (!ddrRes.success) {
      collectZodIssues("ddr", ddrRes.error, issues);
    } else {
      ddrs = ddrRes.data.ddrs;
    }
  }

  const glossaryRaw = await readJsonIfExists(
    dsDir,
    "shared-language/glossary.json",
    "glossary",
    issues,
  );
  let glossary: DesignSystemSnapshot["glossary"];
  if (glossaryRaw !== undefined) {
    const glossaryRes = GlossaryIndexSchema.safeParse(glossaryRaw);
    if (!glossaryRes.success) {
      collectZodIssues("glossary", glossaryRes.error, issues);
    } else {
      glossary = glossaryRes.data.terms;
    }
  }

  const experimentsRaw = await readJsonIfExists(
    dsDir,
    "shared-language/experiments.json",
    "experiments",
    issues,
  );
  let experiments: DesignSystemSnapshot["experiments"];
  if (experimentsRaw !== undefined) {
    const experimentsRes = ExperimentsIndexSchema.safeParse(experimentsRaw);
    if (!experimentsRes.success) {
      collectZodIssues("experiments", experimentsRes.error, issues);
    } else {
      experiments = experimentsRes.data.experiments;
    }
  }

  const declaredCollections =
    manifestRes.data.collections && manifestRes.data.collections.length > 0
      ? manifestRes.data.collections
      : DEFAULT_DESIGN_COLLECTIONS;
  const scanned = await scanCollectionAssets(dsDir, declaredCollections, issues);
  const assets = scanned.map((s) => s.asset);

  // Cross-reference specimen.file / sourceFile must stay inside the DS dir and physically exist.
  for (const item of scanned) {
    const a = item.asset;
    if (a.specimen?.file) {
      verifyReferencedFile(
        dsDir,
        `collections:${a.collectionId}`,
        `${a.id}.specimen.file`,
        a.specimen.file,
        issues,
      );
    }
    if (a.sourceFile) {
      verifyReferencedFile(
        dsDir,
        `collections:${a.collectionId}`,
        `${a.id}.sourceFile`,
        a.sourceFile,
        issues,
      );
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  const snapshot: DesignSystemSnapshot = {
    manifest: manifestRes.data,
    collections: declaredCollections,
    foundation: foundation ?? DEFAULT_DESIGN_SYSTEM_FOUNDATION,
    ...(perceptual ? { perceptual } : {}),
    tokens: tokens ?? {},
    assets,
    ddrs,
    ...(glossary ? { glossary } : {}),
    ...(experiments ? { experiments } : {}),
  };

  return { valid: true, issues: [], snapshot };
}
