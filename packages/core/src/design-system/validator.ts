import type { z } from "zod";
import type { ValidationIssue } from "../errors.js";
import {
  DdrIndexSchema,
  DEFAULT_DESIGN_COLLECTIONS,
  type DesignAsset,
  DesignAssetSchema,
  DesignSystemManifestSchema,
  type DesignSystemSnapshot,
  DtcgTokenTreeSchema,
  ExemplarsIndexSchema,
  ExperimentsIndexSchema,
  FoundationSchema,
  GlossaryIndexSchema,
  type MotionAsset,
  MotionsIndexSchema,
  PatternsIndexSchema,
  PerceptualPatternsSchema,
  ProductComponentSchema,
  validateDtcgAliases,
} from "../schemas/design-system.js";

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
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

/**
 * Validate a full in-memory DesignSystem snapshot across all layers, dynamic collections, DDR ledger, and cross-references.
 */
export function validateDesignSystemSnapshot(raw: {
  manifest: unknown;
  foundation: unknown;
  perceptual?: unknown;
  principlesMarkdown: unknown;
  tokens: unknown;
  components: Array<{ file: string; data: unknown }>;
  patterns: unknown;
  exemplars: unknown;
  motions?: unknown;
  collectionAssets?: Array<{ file: string; collectionId: string; data: unknown }>;
  ddrs: unknown;
  glossary?: unknown;
  experiments?: unknown;
}): { valid: boolean; issues: ValidationIssue[]; snapshot?: DesignSystemSnapshot } {
  const issues: ValidationIssue[] = [];

  const manifestRes = DesignSystemManifestSchema.safeParse(raw.manifest);
  if (!manifestRes.success) {
    collectZodIssues("manifest", manifestRes.error, issues);
  }

  const foundationRes = FoundationSchema.safeParse(raw.foundation);
  if (!foundationRes.success) {
    collectZodIssues("foundation", foundationRes.error, issues);
  }

  if (typeof raw.principlesMarkdown !== "string" || raw.principlesMarkdown.trim().length === 0) {
    issues.push({
      layer: "foundation",
      path: "principles.md",
      message: "Foundation principles.md must be a non-empty markdown document.",
    });
  }

  const tokensRes = DtcgTokenTreeSchema.safeParse(raw.tokens);
  if (!tokensRes.success) {
    collectZodIssues("tokens", tokensRes.error, issues);
  } else {
    for (const aliasError of validateDtcgAliases(tokensRes.data)) {
      issues.push({
        layer: "tokens",
        path: aliasError.path,
        message: aliasError.message,
      });
    }
  }

  const parsedComponents = [];
  const componentIds = new Set<string>();
  for (const entry of raw.components) {
    const compRes = ProductComponentSchema.safeParse(entry.data);
    if (!compRes.success) {
      collectZodIssues(`components:${entry.file}`, compRes.error, issues);
      continue;
    }

    const comp = compRes.data;
    if (componentIds.has(comp.id)) {
      issues.push({
        layer: "components",
        path: `${entry.file}#${comp.id}`,
        message: `Duplicate Product Component id "${comp.id}".`,
      });
    }
    componentIds.add(comp.id);

    const propNames = new Set<string>();
    for (const prop of comp.props ?? []) {
      if (propNames.has(prop.name)) {
        issues.push({
          layer: "components",
          path: `${comp.id}.props.${prop.name}`,
          message: `Duplicate prop "${prop.name}" on component "${comp.id}".`,
        });
      }
      propNames.add(prop.name);
    }

    parsedComponents.push(comp);
  }

  const patternsRes = PatternsIndexSchema.safeParse(raw.patterns);
  if (!patternsRes.success) {
    collectZodIssues("patterns", patternsRes.error, issues);
  } else {
    const patternIds = new Set<string>();
    for (const pattern of patternsRes.data.patterns) {
      if (patternIds.has(pattern.id)) {
        issues.push({
          layer: "patterns",
          path: pattern.id,
          message: `Duplicate Pattern id "${pattern.id}".`,
        });
      }
      patternIds.add(pattern.id);
    }
  }

  const exemplarsRes = ExemplarsIndexSchema.safeParse(raw.exemplars);
  if (!exemplarsRes.success) {
    collectZodIssues("exemplars", exemplarsRes.error, issues);
  } else {
    const exemplarIds = new Set<string>();
    for (const exemplar of exemplarsRes.data.exemplars) {
      if (exemplarIds.has(exemplar.id)) {
        issues.push({
          layer: "exemplars",
          path: exemplar.id,
          message: `Duplicate Exemplar id "${exemplar.id}".`,
        });
      }
      exemplarIds.add(exemplar.id);
    }
  }

  const motionsRes = raw.motions !== undefined ? MotionsIndexSchema.safeParse(raw.motions) : null;
  let parsedMotions: MotionAsset[] = [];
  if (motionsRes) {
    if (!motionsRes.success) {
      collectZodIssues("motions", motionsRes.error, issues);
    } else {
      const motionIds = new Set<string>();
      for (const motion of motionsRes.data.motions) {
        if (motionIds.has(motion.id)) {
          issues.push({
            layer: "motions",
            path: motion.id,
            message: `Duplicate Motion id "${motion.id}".`,
          });
        }
        motionIds.add(motion.id);

        const propNames = new Set<string>();
        for (const prop of motion.props ?? []) {
          if (propNames.has(prop.name)) {
            issues.push({
              layer: "motions",
              path: `${motion.id}.props.${prop.name}`,
              message: `Duplicate prop "${prop.name}" on motion "${motion.id}".`,
            });
          }
          propNames.add(prop.name);
        }
      }
      parsedMotions = motionsRes.data.motions;
    }
  }

  const ddrsRes = DdrIndexSchema.safeParse(raw.ddrs);
  if (!ddrsRes.success) {
    collectZodIssues("ddr", ddrsRes.error, issues);
  } else {
    const ddrIds = new Set<string>();
    for (const ddr of ddrsRes.data.ddrs) {
      if (ddrIds.has(ddr.id)) {
        issues.push({
          layer: "ddr",
          path: ddr.id,
          message: `Duplicate DDR id "${ddr.id}".`,
        });
      }
      ddrIds.add(ddr.id);
    }

    for (const ddr of ddrsRes.data.ddrs) {
      if (ddr.status === "Superseded") {
        if (!ddr.supersededBy) {
          issues.push({
            layer: "ddr",
            path: `${ddr.id}.supersededBy`,
            message: `Superseded DDR "${ddr.id}" must declare supersededBy.`,
          });
        } else if (ddr.supersededBy === ddr.id) {
          issues.push({
            layer: "ddr",
            path: `${ddr.id}.supersededBy`,
            message: `DDR "${ddr.id}" cannot supersede itself.`,
          });
        } else if (!ddrIds.has(ddr.supersededBy)) {
          issues.push({
            layer: "ddr",
            path: `${ddr.id}.supersededBy`,
            message: `Superseded DDR "${ddr.id}" references missing successor "${ddr.supersededBy}".`,
          });
        }
      }
    }
  }

  const perceptualRes =
    raw.perceptual !== undefined ? PerceptualPatternsSchema.safeParse(raw.perceptual) : null;
  if (perceptualRes && !perceptualRes.success) {
    collectZodIssues("perceptual", perceptualRes.error, issues);
  }

  const glossaryRes =
    raw.glossary !== undefined ? GlossaryIndexSchema.safeParse(raw.glossary) : null;
  if (glossaryRes && !glossaryRes.success) {
    collectZodIssues("glossary", glossaryRes.error, issues);
  }

  const experimentsRes =
    raw.experiments !== undefined ? ExperimentsIndexSchema.safeParse(raw.experiments) : null;
  if (experimentsRes && !experimentsRes.success) {
    collectZodIssues("experiments", experimentsRes.error, issues);
  }

  const parsedCollectionAssets: DesignAsset[] = [];
  const collectionAssetKeys = new Set<string>();
  for (const entry of raw.collectionAssets ?? []) {
    const rawObj =
      typeof entry.data === "object" && entry.data !== null && !Array.isArray(entry.data)
        ? { collectionId: entry.collectionId, ...(entry.data as Record<string, unknown>) }
        : entry.data;
    const assetRes = DesignAssetSchema.safeParse(rawObj);
    if (!assetRes.success) {
      collectZodIssues(`collections:${entry.collectionId}:${entry.file}`, assetRes.error, issues);
      continue;
    }
    const key = `${assetRes.data.collectionId}:${assetRes.data.id}`;
    if (collectionAssetKeys.has(key)) {
      issues.push({
        layer: `collections:${assetRes.data.collectionId}`,
        path: `${entry.file}#${assetRes.data.id}`,
        message: `Duplicate asset id "${assetRes.data.id}" in collection "${assetRes.data.collectionId}".`,
      });
    }
    collectionAssetKeys.add(key);
    parsedCollectionAssets.push(assetRes.data);
  }

  if (
    issues.length > 0 ||
    !manifestRes.success ||
    !foundationRes.success ||
    !tokensRes.success ||
    !patternsRes.success ||
    !exemplarsRes.success ||
    !ddrsRes.success ||
    typeof raw.principlesMarkdown !== "string"
  ) {
    return { valid: false, issues };
  }

  const effectiveCollections =
    manifestRes.data.collections && manifestRes.data.collections.length > 0
      ? manifestRes.data.collections
      : DEFAULT_DESIGN_COLLECTIONS;

  const unifiedAssets: DesignAsset[] = [
    ...parsedComponents.map((c) => ({
      id: c.id,
      collectionId: "components",
      name: c.name,
      category: c.category,
      description: c.description,
      specimen: c.specimen,
      sourceFile: c.sourceFile,
      usage: c.usage,
      related: c.related,
    })),
    ...patternsRes.data.patterns.map((p) => ({
      id: p.id,
      collectionId: "patterns",
      name: p.name,
      category: p.category,
      description: p.description,
      specimen: p.specimen,
      usage: p.usage,
      related: p.related,
    })),
    ...exemplarsRes.data.exemplars.map((e) => ({
      id: e.id,
      collectionId: "exemplars",
      name: e.name,
      category: e.category,
      description: e.description,
      specimen: e.specimen,
      usage: e.usage,
      related: e.related,
    })),
    ...parsedMotions.map((m) => ({
      id: m.id,
      collectionId: "motions",
      name: m.name,
      category: m.category,
      description: m.description,
      specimen: m.specimen,
      usage: m.usage,
      related: m.related,
    })),
    ...parsedCollectionAssets.filter(
      (a) => !["components", "patterns", "exemplars", "motions"].includes(a.collectionId),
    ),
  ];

  return {
    valid: true,
    issues: [],
    snapshot: {
      manifest: manifestRes.data,
      collections: effectiveCollections,
      foundation: {
        ...foundationRes.data,
        principlesMarkdown: raw.principlesMarkdown,
      },
      ...(perceptualRes?.success ? { perceptual: perceptualRes.data } : {}),
      tokens: tokensRes.data,
      components: parsedComponents.sort((a, b) => a.id.localeCompare(b.id)),
      patterns: patternsRes.data.patterns,
      exemplars: exemplarsRes.data.exemplars,
      motions: parsedMotions,
      assets: unifiedAssets,
      ddrs: ddrsRes.data.ddrs,
      ...(glossaryRes?.success ? { glossary: glossaryRes.data.terms } : {}),
      ...(experimentsRes?.success ? { experiments: experimentsRes.data.experiments } : {}),
    },
  };
}
