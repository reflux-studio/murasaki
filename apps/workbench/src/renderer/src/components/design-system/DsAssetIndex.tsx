import { useI18n } from "@/i18n";
import type {
  RenderTarget,
  ResolvedComponentItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
} from "../../../../shared/ipc-types";
import { DsAssetThumb } from "./DsAssetThumb";
import type { DsModuleKind, DsNavTarget } from "./ds-types";

interface DsAssetIndexProps {
  module: DsModuleKind;
  components: ResolvedComponentItem[];
  patterns: ResolvedPatternItem[];
  exemplars: ResolvedExemplarItem[];
  motions: ResolvedMotionItem[];
  activeServerUrl: string | null;
  isProjectMode: boolean;
  showSourceBadges: boolean;
  onSelect: (target: DsNavTarget) => void;
}

export function DsAssetIndex({
  module,
  components,
  patterns,
  exemplars,
  motions,
  activeServerUrl,
  isProjectMode,
  showSourceBadges,
  onSelect,
}: DsAssetIndexProps) {
  const { t } = useI18n();

  const items: Array<{
    id: string;
    name: string;
    description: string;
    category?: string;
    sourceId: string;
    sourceKind: "local" | "upstream";
    specimen?: RenderTarget;
    meta?: string;
  }> =
    module === "components"
      ? components.map((c) => ({
          id: c.id,
          name: c.name,
          description: c.description,
          category: c.category,
          sourceId: c.sourceId,
          sourceKind: c.sourceKind,
          specimen: c.specimen,
          meta: c.props?.length ? `${c.props.length} props` : undefined,
        }))
      : module === "patterns"
        ? patterns.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            category: p.category,
            sourceId: p.sourceId,
            sourceKind: p.sourceKind,
            specimen: p.specimen,
            meta: `${p.slots.length} slots`,
          }))
        : module === "exemplars"
          ? exemplars.map((e) => ({
              id: e.id,
              name: e.name,
              description: e.description,
              category: e.category,
              sourceId: e.sourceId,
              sourceKind: e.sourceKind,
              specimen: e.specimen,
              meta: e.route,
            }))
          : motions.map((m) => ({
              id: m.id,
              name: m.name,
              description: m.description,
              category: m.category,
              sourceId: m.sourceId,
              sourceKind: m.sourceKind,
              specimen: m.specimen,
              meta: m.duration,
            }));

  const title =
    module === "components"
      ? t("ds.navComponents")
      : module === "patterns"
        ? t("ds.navPatterns")
        : module === "exemplars"
          ? t("ds.navExemplars")
          : t("ds.navMotions");

  const gridColsClass =
    module === "exemplars"
      ? "grid grid-cols-1 gap-4 sm:grid-cols-2"
      : "grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pt-3 pb-16">
      <div className="flex items-center gap-2.5">
        <h2 className="text-[24px] font-semibold tracking-[-0.025em] text-foreground">{title}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground tabular-nums">
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="studio-spec-list px-6 py-16 text-center text-[13px] text-muted-foreground">
          {module === "patterns"
            ? t("ds.noPatterns")
            : module === "exemplars"
              ? t("ds.noExemplars")
              : module === "motions"
                ? t("ds.noMotions")
                : t("ds.noComponents")}
        </div>
      ) : (
        <div className={gridColsClass}>
          {items.map((item) => (
            <button
              key={`${item.sourceId}::${item.id}`}
              type="button"
              onClick={() =>
                onSelect({
                  kind: "asset",
                  module,
                  sourceId: item.sourceId,
                  id: item.id,
                })
              }
              className="studio-stage-card group flex flex-col text-left active:scale-[0.99]"
            >
              <div className="relative w-full">
                <DsAssetThumb
                  module={module}
                  name={item.name}
                  sourceId={item.sourceId}
                  specimen={item.specimen}
                  activeServerUrl={activeServerUrl}
                  isProjectMode={isProjectMode}
                  meta={item.meta}
                />
                {item.category && (
                  <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-card/90 px-2 py-0.5 text-[11px] font-medium text-muted-foreground shadow-[0_0_0_1px_var(--border-soft)] backdrop-blur-xs">
                    {item.category}
                  </span>
                )}
                {showSourceBadges && item.sourceKind === "local" && (
                  <span className="pointer-events-none absolute top-2.5 right-2.5 rounded-full bg-muted/90 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground backdrop-blur-xs">
                    {t("ds.sourceLocal")}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-0.5 px-2.5 py-2.5">
                <span className="truncate text-[13px] font-medium text-foreground group-hover:underline group-hover:underline-offset-3">
                  {item.name}
                </span>
                <span className="truncate text-[12.5px] text-muted-foreground">
                  {item.description}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
