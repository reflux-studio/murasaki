import { z } from "zod";
import { RenderTargetSchema } from "./render-target.js";

export const DesignSystemIdSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]{1,62}$/,
    "DesignSystem id must be 2-63 lowercase alphanumeric characters or hyphens, starting with [a-z0-9].",
  );

export const ReleaseRecordSchema = z.object({
  version: z.string().min(1),
  tag: z.string().min(1),
  releasedAt: z.string().min(1),
  notes: z.string(),
});

export type ReleaseRecord = z.infer<typeof ReleaseRecordSchema>;

export const DesignCollectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Collection id must be kebab-case."),
  name: z.string().min(1),
  icon: z.string().min(1).optional(),
  description: z.string().optional(),
  order: z.number().int().optional(),
});
export type DesignCollection = z.infer<typeof DesignCollectionSchema>;

export const DEFAULT_DESIGN_COLLECTIONS: DesignCollection[] = [
  { id: "components", name: "组件", icon: "component", order: 1 },
  { id: "patterns", name: "页面模式", icon: "layout-template", order: 2 },
  { id: "exemplars", name: "参考页", icon: "layout-grid", order: 3 },
  { id: "motions", name: "动效", icon: "sparkles", order: 4 },
];

export const DesignSystemManifestSchema = z.object({
  schemaVersion: z.literal("1"),
  id: DesignSystemIdSchema,
  name: z.string().min(1),
  description: z.string(),
  createdAt: z.string().min(1),
  currentVersion: z.string().min(1).nullable(),
  releases: z.array(ReleaseRecordSchema),
  collections: z.array(DesignCollectionSchema).optional(),
});

export type DesignSystemManifest = z.infer<typeof DesignSystemManifestSchema>;

export const SurfaceModeSchema = z.enum(["operate", "persuade", "read", "experience"]);
export type SurfaceMode = z.infer<typeof SurfaceModeSchema>;

export const StrictnessSchema = z.enum(["strict", "balanced", "loose"]);
export type Strictness = z.infer<typeof StrictnessSchema>;

export const DesignDialsSchema = z.object({
  variance: z.number().int().min(1).max(5).default(3),
  motion: z.number().int().min(1).max(5).default(2),
  density: z.number().int().min(1).max(5).default(3),
});
export type DesignDials = z.infer<typeof DesignDialsSchema>;

export const PrincipleItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  statement: z.string().min(1),
  priority: z.number().int().positive(),
  example: z.string().optional(),
  specimen: RenderTargetSchema.optional(),
});
export type PrincipleItem = z.infer<typeof PrincipleItemSchema>;

export const FoundationSchema = z.object({
  principles: z.array(z.union([z.string().min(1), PrincipleItemSchema])).min(1),
  productGoals: z.array(z.string().min(1)).min(1),
  toneOfVoice: z.string().min(1),
  surfaceMode: SurfaceModeSchema.optional(),
  strictness: StrictnessSchema.optional(),
  dials: DesignDialsSchema.optional(),
  layoutFramework: z.object({
    shell: z.string().min(1),
    gridColumns: z.number().int().positive(),
    density: z.enum(["compact", "comfortable", "spacious"]),
    headerPattern: z.string().min(1),
  }),
});

export type Foundation = z.infer<typeof FoundationSchema>;

export const ColorRatioItemSchema = z.object({
  role: z.string().min(1),
  proportion: z.string().min(1),
  guidance: z.string().min(1),
});
export type ColorRatioItem = z.infer<typeof ColorRatioItemSchema>;

export const InteractionStateRuleSchema = z.object({
  state: z.string().min(1),
  rule: z.string().min(1),
  specimen: RenderTargetSchema.optional(),
});
export type InteractionStateRule = z.infer<typeof InteractionStateRuleSchema>;

export const IconographySizeSpecSchema = z.object({
  size: z.string().min(1),
  usage: z.string().min(1),
  default: z.boolean().optional(),
});
export type IconographySizeSpec = z.infer<typeof IconographySizeSpecSchema>;

export const IconographyColorRuleSchema = z.object({
  state: z.string().min(1),
  token: z.string().min(1),
  guidance: z.string().min(1),
});
export type IconographyColorRule = z.infer<typeof IconographyColorRuleSchema>;

export const IconographySpecSchema = z.object({
  library: z.string().min(1).optional(),
  strokeWidth: z.string().min(1).optional(),
  sizes: z.array(IconographySizeSpecSchema).default([]),
  colorRules: z.array(IconographyColorRuleSchema).default([]),
});
export type IconographySpec = z.infer<typeof IconographySpecSchema>;

export const ControlHeightSpecSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
  usage: z.string().min(1),
});
export type ControlHeightSpec = z.infer<typeof ControlHeightSpecSchema>;

export const LayerSpecSchema = z.object({
  name: z.string().min(1),
  level: z.number().int().min(0),
  mechanism: z.string().min(1),
  usage: z.string().min(1),
});
export type LayerSpec = z.infer<typeof LayerSpecSchema>;

export const FocusSpecSchema = z.object({
  ringWidth: z.string().min(1).optional(),
  offset: z.string().min(1).optional(),
  insideOffset: z.string().min(1).optional(),
  colorToken: z.string().min(1).optional(),
  textFieldRule: z.string().min(1).optional(),
});
export type FocusSpec = z.infer<typeof FocusSpecSchema>;

export const MotionEasingSpecSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
  usage: z.string().min(1),
  curve: z.string().min(1).optional(),
});
export type MotionEasingSpec = z.infer<typeof MotionEasingSpecSchema>;

export const MotionDurationSpecSchema = z.object({
  name: z.string().min(1),
  ms: z.number().int().nonnegative(),
  usage: z.string().min(1),
});
export type MotionDurationSpec = z.infer<typeof MotionDurationSpecSchema>;

export const MotionPatternKindSchema = z.enum(["rise", "pop", "glide", "sheen", "pulse"]);
export type MotionPatternKind = z.infer<typeof MotionPatternKindSchema>;

export const MotionPatternSpecSchema = z.object({
  name: z.string().min(1),
  kind: MotionPatternKindSchema,
  property: z.string().min(1),
  usage: z.string().min(1),
  specimen: RenderTargetSchema.optional(),
});
export type MotionPatternSpec = z.infer<typeof MotionPatternSpecSchema>;

export const MotionSpecSchema = z.object({
  easings: z.array(MotionEasingSpecSchema).default([]),
  durations: z.array(MotionDurationSpecSchema).default([]),
  patterns: z.array(MotionPatternSpecSchema).default([]),
  reducedMotionRule: z.string().min(1).optional(),
});
export type MotionSpec = z.infer<typeof MotionSpecSchema>;

export const PerceptualPatternsSchema = z.object({
  signaturePatterns: z.array(z.string().min(1)).default([]),
  antiPatterns: z.array(z.string().min(1)).default([]),
  colorRatio: z.array(ColorRatioItemSchema).default([]),
  densityTiers: z
    .object({
      spacious: z.string().min(1),
      regular: z.string().min(1),
      compact: z.string().min(1),
    })
    .optional(),
  interactionStates: z.array(InteractionStateRuleSchema).default([]),
  motionFeel: z.string().optional(),
  signatureMoments: z.array(z.string().min(1)).default([]),
  iconography: IconographySpecSchema.optional(),
  controlHeights: z.array(ControlHeightSpecSchema).optional(),
  layers: z.array(LayerSpecSchema).optional(),
  focus: FocusSpecSchema.optional(),
  motionSpec: MotionSpecSchema.optional(),
});
export type PerceptualPatterns = z.infer<typeof PerceptualPatternsSchema>;

export const GlossaryTermSchema = z.object({
  term: z.string().min(1),
  meaning: z.string().min(1),
  avoid: z.array(z.string().min(1)).default([]),
});
export type GlossaryTerm = z.infer<typeof GlossaryTermSchema>;

export const GlossaryIndexSchema = z.object({
  terms: z.array(GlossaryTermSchema).default([]),
});

export const ExperimentNoteSchema = z.object({
  id: z.string().min(1),
  page: z.string().min(1),
  title: z.string().min(1),
  reason: z.string().min(1),
  reuseCount: z.number().int().positive().default(1),
  createdAt: z.string().min(1),
});
export type ExperimentNote = z.infer<typeof ExperimentNoteSchema>;

export const ExperimentsIndexSchema = z.object({
  experiments: z.array(ExperimentNoteSchema).default([]),
});

export const DTCG_TOKEN_TYPES = [
  "color",
  "dimension",
  "fontFamily",
  "fontWeight",
  "duration",
  "cubicBezier",
  "number",
  "shadow",
  "borderRadius",
  "typography",
  "strokeStyle",
  "transition",
  "gradient",
] as const;

export type DtcgTokenType = (typeof DTCG_TOKEN_TYPES)[number];

const DtcgTokenValueSchema = z.union([
  z.string().min(1),
  z.number(),
  z.boolean(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

export const DtcgTokenLeafSchema = z
  .object({
    $value: DtcgTokenValueSchema,
    $type: z.enum(DTCG_TOKEN_TYPES),
    $description: z.string().optional(),
  })
  .strict();

export type DtcgTokenLeaf = z.infer<typeof DtcgTokenLeafSchema>;

export interface DtcgTokenGroup {
  $description?: string;
  [key: string]: DtcgTokenLeaf | DtcgTokenGroup | string | undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isDtcgLeafCandidate(value: Record<string, unknown>): boolean {
  return "$value" in value || "$type" in value;
}

export const DtcgTokenTreeSchema: z.ZodType<DtcgTokenGroup> = z.lazy(() =>
  z.unknown().transform((raw, ctx): DtcgTokenGroup => {
    if (!isPlainObject(raw)) {
      ctx.addIssue({
        code: "custom",
        message: "Token tree node must be a plain object.",
      });
      return z.NEVER;
    }

    for (const [key, value] of Object.entries(raw)) {
      if (key === "$description") {
        if (typeof value !== "string") {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "$description must be a string.",
          });
        }
        continue;
      }

      if (key.startsWith("$") || key.includes(".")) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Invalid token group key "${key}". Keys must not start with "$" or contain ".".`,
        });
        continue;
      }

      if (!isPlainObject(value)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Token entry "${key}" must be a token leaf or nested group object.`,
        });
        continue;
      }

      if (isDtcgLeafCandidate(value)) {
        const parsedLeaf = DtcgTokenLeafSchema.safeParse(value);
        if (!parsedLeaf.success) {
          for (const issue of parsedLeaf.error.issues) {
            ctx.addIssue({
              code: "custom",
              path: [key, ...issue.path],
              message: issue.message,
            });
          }
        }
      } else {
        const parsedGroup = DtcgTokenTreeSchema.safeParse(value);
        if (!parsedGroup.success) {
          for (const issue of parsedGroup.error.issues) {
            ctx.addIssue({
              code: "custom",
              path: [key, ...issue.path],
              message: issue.message,
            });
          }
        }
      }
    }

    return raw as DtcgTokenGroup;
  }),
);

/**
 * Flatten a W3C DTCG token tree into dot-separated token paths mapped to their leaves.
 */
export function flattenDtcgTokens(tree: DtcgTokenGroup, prefix = ""): Map<string, DtcgTokenLeaf> {
  const result = new Map<string, DtcgTokenLeaf>();

  for (const [key, value] of Object.entries(tree)) {
    if (key.startsWith("$") || !isPlainObject(value)) {
      continue;
    }
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (isDtcgLeafCandidate(value)) {
      result.set(nextPath, value as DtcgTokenLeaf);
    } else {
      for (const [nestedPath, nestedLeaf] of flattenDtcgTokens(value as DtcgTokenGroup, nextPath)) {
        result.set(nestedPath, nestedLeaf);
      }
    }
  }

  return result;
}

const ALIAS_PATTERN = /\{([a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*)\}/g;

function extractAliasTargets(value: unknown): string[] {
  if (typeof value === "string") {
    const matches: string[] = [];
    for (const match of value.matchAll(ALIAS_PATTERN)) {
      const target = match[1];
      if (target) {
        matches.push(target);
      }
    }
    return matches;
  }
  if (Array.isArray(value)) {
    return value.flatMap(extractAliasTargets);
  }
  if (isPlainObject(value)) {
    return Object.values(value).flatMap(extractAliasTargets);
  }
  return [];
}

/**
 * Validate that every `{a.b.c}` alias in a DTCG tree resolves to an existing token with no cycles.
 */
export function validateDtcgAliases(
  tree: DtcgTokenGroup,
): Array<{ path: string; message: string }> {
  const flat = flattenDtcgTokens(tree);
  const errors: Array<{ path: string; message: string }> = [];
  const adjacency = new Map<string, string[]>();

  for (const [tokenPath, leaf] of flat.entries()) {
    const targets = extractAliasTargets(leaf.$value);
    adjacency.set(tokenPath, targets);
    for (const target of targets) {
      if (!flat.has(target)) {
        errors.push({
          path: tokenPath,
          message: `Broken DTCG token alias "{${target}}": target token does not exist.`,
        });
      }
    }
  }

  const visitState = new Map<string, "visiting" | "visited">();
  const stack: string[] = [];

  function dfs(node: string): void {
    const state = visitState.get(node);
    if (state === "visited") {
      return;
    }
    if (state === "visiting") {
      const cycleStart = stack.indexOf(node);
      const cycle = [...stack.slice(cycleStart), node].join(" -> ");
      errors.push({
        path: node,
        message: `Circular DTCG token alias detected: ${cycle}.`,
      });
      return;
    }

    visitState.set(node, "visiting");
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      if (flat.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    visitState.set(node, "visited");
  }

  for (const tokenPath of flat.keys()) {
    dfs(tokenPath);
  }

  return errors;
}

export const AssetPropSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  default: z.string().optional(),
  required: z.boolean().optional(),
  description: z.string().min(1),
});
export type AssetProp = z.infer<typeof AssetPropSchema>;

export const AssetInsteadRuleSchema = z.object({
  scenario: z.string().min(1),
  use: z.string().min(1),
  targetId: z.string().min(1).optional(),
});
export type AssetInsteadRule = z.infer<typeof AssetInsteadRuleSchema>;

function normalizeUsageInput(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  if ("whenNotToUse" in raw || !("avoid" in raw)) return raw;
  const { avoid, ...rest } = raw;
  return { ...rest, whenNotToUse: avoid };
}

function normalizeLegacyEntryInput(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  const out: Record<string, unknown> = { ...raw };
  if (!("specimen" in out) && "entry" in out) {
    out.specimen = out.entry;
  }
  delete out.entry;
  delete out.variants;
  delete out.demos;
  if ("usage" in out) {
    out.usage = normalizeUsageInput(out.usage);
  }
  return out;
}

const AssetUsageObjectSchema = z.object({
  whenToUse: z.array(z.string().min(1)).default([]),
  whenNotToUse: z.array(z.string().min(1)).default([]),
  instead: z.array(AssetInsteadRuleSchema).default([]),
});

export const AssetUsageSchema = z.preprocess(normalizeUsageInput, AssetUsageObjectSchema);
export type AssetUsage = z.infer<typeof AssetUsageObjectSchema>;

const ProductComponentUsageSchema = z.preprocess(
  normalizeUsageInput,
  AssetUsageObjectSchema.extend({
    whenToUse: z.array(z.string().min(1)).min(1),
  }),
);

const ProductComponentBaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Component id must be kebab-case."),
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  description: z.string().min(1),
  sourceFile: z.string().min(1).optional(),
  specimen: RenderTargetSchema.optional(),
  props: z.array(AssetPropSchema).default([]),
  usage: ProductComponentUsageSchema,
  motion: z.array(z.string().min(1)).default([]),
  responsive: z.array(z.string().min(1)).default([]),
  keyboard: z.array(z.string().min(1)).default([]),
  a11y: z.array(z.string().min(1)).default([]),
  related: z.array(z.string().min(1)).default([]),
});

export const ProductComponentSchema = z.preprocess(
  normalizeLegacyEntryInput,
  ProductComponentBaseSchema,
);

export type ProductComponent = z.infer<typeof ProductComponentBaseSchema>;

export const PatternSlotSchema = z.object({
  name: z.string().min(1),
  required: z.boolean(),
  description: z.string().min(1),
});

const PatternBaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Pattern id must be kebab-case."),
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  description: z.string().min(1),
  specimen: RenderTargetSchema.optional(),
  slots: z.array(PatternSlotSchema).min(1),
  triggers: z.array(z.string().min(1)).min(1),
  components: z.array(z.string().min(1)),
  usage: AssetUsageSchema.optional(),
  motion: z.array(z.string().min(1)).default([]),
  responsive: z.array(z.string().min(1)).default([]),
  keyboard: z.array(z.string().min(1)).default([]),
  a11y: z.array(z.string().min(1)).default([]),
  related: z.array(z.string().min(1)).default([]),
});

export const PatternSchema = z.preprocess(normalizeLegacyEntryInput, PatternBaseSchema);

export type Pattern = z.infer<typeof PatternBaseSchema>;

export const PatternsIndexSchema = z.object({
  patterns: z.array(PatternSchema),
});

const ExemplarBaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Exemplar id must be kebab-case."),
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  route: z.string().min(1).optional(),
  specimen: RenderTargetSchema.optional(),
  description: z.string().min(1),
  patterns: z.array(z.string().min(1)),
  components: z.array(z.string().min(1)),
  usage: AssetUsageSchema.optional(),
  motion: z.array(z.string().min(1)).default([]),
  responsive: z.array(z.string().min(1)).default([]),
  keyboard: z.array(z.string().min(1)).default([]),
  a11y: z.array(z.string().min(1)).default([]),
  related: z.array(z.string().min(1)).default([]),
});

export const ExemplarSchema = z.preprocess(normalizeLegacyEntryInput, ExemplarBaseSchema);

export type Exemplar = z.infer<typeof ExemplarBaseSchema>;

export const ExemplarsIndexSchema = z.object({
  exemplars: z.array(ExemplarSchema),
});

export const MotionAssetSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Motion id must be kebab-case."),
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  description: z.string().min(1),
  specimen: RenderTargetSchema.optional(),
  duration: z.string().min(1).optional(),
  easing: z.string().min(1).optional(),
  reducedMotion: z.string().min(1).optional(),
  props: z.array(AssetPropSchema).default([]),
  usage: AssetUsageSchema.optional(),
  related: z.array(z.string().min(1)).default([]),
});

export type MotionAsset = z.infer<typeof MotionAssetSchema>;

export const MotionsIndexSchema = z.object({
  motions: z.array(MotionAssetSchema),
});

export const DdrStatusSchema = z.enum(["Proposed", "Accepted", "Superseded"]);

export const DdrSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: DdrStatusSchema,
  rationale: z.string().min(1),
  decision: z.string().min(1),
  createdAt: z.string().min(1),
  supersededBy: z.string().min(1).optional(),
});

export type Ddr = z.infer<typeof DdrSchema>;

export const DdrIndexSchema = z.object({
  ddrs: z.array(DdrSchema),
});

export const DesignAssetSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Asset id must be kebab-case."),
  collectionId: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  category: z.string().min(1).optional(),
  description: z.string().min(1),
  specimen: RenderTargetSchema.optional(),
  sourceFile: z.string().min(1).optional(),
  usage: AssetUsageSchema.optional(),
  related: z.array(z.string().min(1)).default([]),
});
export type DesignAsset = z.infer<typeof DesignAssetSchema>;

export interface DesignSystemSnapshot {
  manifest: DesignSystemManifest;
  collections?: DesignCollection[];
  foundation: Foundation & { principlesMarkdown: string };
  perceptual?: PerceptualPatterns;
  tokens: DtcgTokenGroup;
  components: ProductComponent[];
  patterns: Pattern[];
  exemplars: Exemplar[];
  motions: MotionAsset[];
  assets?: DesignAsset[];
  ddrs: Ddr[];
  glossary?: GlossaryTerm[];
  experiments?: ExperimentNote[];
}
