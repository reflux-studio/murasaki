import { z } from "zod";
import { ComponentDemoSchema, RenderTargetSchema } from "./render-target.js";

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

export const DesignSystemManifestSchema = z.object({
  schemaVersion: z.literal("1"),
  id: DesignSystemIdSchema,
  name: z.string().min(1),
  description: z.string(),
  createdAt: z.string().min(1),
  currentVersion: z.string().min(1).nullable(),
  releases: z.array(ReleaseRecordSchema),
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
});
export type InteractionStateRule = z.infer<typeof InteractionStateRuleSchema>;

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

export const ProductComponentVariantSchema = z.object({
  values: z.array(z.string().min(1)).min(1),
  default: z.string().min(1),
});

export const ProductComponentInsteadSchema = z.object({
  scenario: z.string().min(1),
  use: z.string().min(1),
});

export const ProductComponentSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Component id must be kebab-case."),
  name: z.string().min(1),
  description: z.string().min(1),
  entry: RenderTargetSchema.optional(),
  demos: z.array(ComponentDemoSchema).optional(),
  variants: z.record(z.string(), ProductComponentVariantSchema),
  usage: z.object({
    whenToUse: z.array(z.string().min(1)).min(1),
    avoid: z.array(z.string().min(1)),
    instead: z.array(ProductComponentInsteadSchema),
  }),
});

export type ProductComponent = z.infer<typeof ProductComponentSchema>;

export const PatternSlotSchema = z.object({
  name: z.string().min(1),
  required: z.boolean(),
  description: z.string().min(1),
});

export const PatternSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Pattern id must be kebab-case."),
  name: z.string().min(1),
  description: z.string().min(1),
  entry: RenderTargetSchema.optional(),
  demos: z.array(ComponentDemoSchema).optional(),
  slots: z.array(PatternSlotSchema).min(1),
  triggers: z.array(z.string().min(1)).min(1),
  components: z.array(z.string().min(1)),
});

export type Pattern = z.infer<typeof PatternSchema>;

export const PatternsIndexSchema = z.object({
  patterns: z.array(PatternSchema),
});

export const ExemplarSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "Exemplar id must be kebab-case."),
  name: z.string().min(1),
  route: z.string().min(1).optional(),
  entry: RenderTargetSchema.optional(),
  description: z.string().min(1),
  patterns: z.array(z.string().min(1)),
  components: z.array(z.string().min(1)),
});

export type Exemplar = z.infer<typeof ExemplarSchema>;

export const ExemplarsIndexSchema = z.object({
  exemplars: z.array(ExemplarSchema),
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

export interface DesignSystemSnapshot {
  manifest: DesignSystemManifest;
  foundation: Foundation & { principlesMarkdown: string };
  perceptual?: PerceptualPatterns;
  tokens: DtcgTokenGroup;
  components: ProductComponent[];
  patterns: Pattern[];
  exemplars: Exemplar[];
  ddrs: Ddr[];
  glossary?: GlossaryTerm[];
  experiments?: ExperimentNote[];
}
