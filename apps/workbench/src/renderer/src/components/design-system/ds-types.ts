import type {
  ResolvedComponentItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
} from "../../../../shared/ipc-types";

export type DsFoundationSection = "overview" | "colors" | "typography" | "spacing" | "motion";

export type DsModuleKind = "components" | "patterns" | "exemplars" | "motions";

export type DsNavTarget =
  | { kind: "foundation"; section: DsFoundationSection }
  | { kind: "module-index"; module: DsModuleKind }
  | { kind: "asset"; module: DsModuleKind; sourceId: string; id: string }
  | { kind: "governance"; section: "ddr" | "experiments" };

export type AnyDsAsset =
  | { module: "components"; item: ResolvedComponentItem }
  | { module: "patterns"; item: ResolvedPatternItem }
  | { module: "exemplars"; item: ResolvedExemplarItem }
  | { module: "motions"; item: ResolvedMotionItem };
