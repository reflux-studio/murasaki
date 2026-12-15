import {
  ChevronRightIcon,
  ComponentIcon,
  DownloadIcon,
  FlaskConicalIcon,
  LayoutTemplateIcon,
  PaletteIcon,
  ScaleIcon,
  SearchIcon,
  SparklesIcon,
  SquareStackIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type {
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
} from "../../../../shared/ipc-types";
import type { DsFoundationSection, DsModuleKind, DsNavTarget } from "./ds-types";

interface DsSidebarProps {
  target: DsNavTarget;
  onSelect: (next: DsNavTarget) => void;
  search: string;
  onSearchChange: (value: string) => void;
  components: ResolvedComponentItem[];
  patterns: ResolvedPatternItem[];
  exemplars: ResolvedExemplarItem[];
  motions: ResolvedMotionItem[];
  ddrs: ResolvedDdrItem[];
  experimentsCount: number;
  showSourceBadges: boolean;
  onOpenExport: () => void;
}

export function DsSidebar({
  target,
  onSelect,
  search,
  onSearchChange,
  components,
  patterns,
  exemplars,
  motions,
  ddrs,
  experimentsCount,
  showSourceBadges,
  onOpenExport,
}: DsSidebarProps) {
  const { t } = useI18n();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    ds: true,
    components: true,
    patterns: false,
    exemplars: false,
    motions: false,
    governance: false,
  });

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const q = search.trim().toLowerCase();

  const filterList = useCallback(
    <T extends { id: string; name: string; description: string }>(list: T[]) => {
      if (!q) return list;
      return list.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q),
      );
    },
    [q],
  );

  const filteredComponents = useMemo(() => filterList(components), [components, filterList]);
  const filteredPatterns = useMemo(() => filterList(patterns), [patterns, filterList]);
  const filteredExemplars = useMemo(() => filterList(exemplars), [exemplars, filterList]);
  const filteredMotions = useMemo(() => filterList(motions), [motions, filterList]);

  const foundationItems: Array<{
    id: DsFoundationSection;
    label: string;
    count?: number;
  }> = [
    { id: "overview", label: t("ds.navOverview") },
    { id: "colors", label: t("ds.navColors") },
    { id: "typography", label: t("ds.navTypography") },
    { id: "spacing", label: t("ds.navSpacingShape") },
    { id: "motion", label: t("ds.navMotionInteraction") },
  ];

  const moduleIcon = (module: DsModuleKind) => {
    if (module === "components")
      return <ComponentIcon className="size-3.5 text-muted-foreground" />;
    if (module === "patterns")
      return <SquareStackIcon className="size-3.5 text-muted-foreground" />;
    if (module === "exemplars") {
      return <LayoutTemplateIcon className="size-3.5 text-muted-foreground" />;
    }
    return <SparklesIcon className="size-3.5 text-muted-foreground" />;
  };

  const renderAssetGroup = <
    T extends { id: string; name: string; sourceId: string; sourceKind: "local" | "upstream" },
  >(
    module: DsModuleKind,
    label: string,
    items: T[],
    totalCount: number,
  ) => {
    const isExpanded = Boolean(q) || openGroups[module];
    const isModuleActive = target.kind === "module-index" && target.module === module;

    return (
      <div key={module} className="flex flex-col">
        <div
          className={cn(
            "group flex h-[30px] items-center gap-1 rounded-lg px-2 transition-colors",
            isModuleActive ? "bg-accent text-foreground" : "text-foreground hover:bg-accent",
          )}
        >
          <button
            type="button"
            onClick={() => onSelect({ kind: "module-index", module })}
            className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px] font-medium"
          >
            {moduleIcon(module)}
            <span className="truncate">{label}</span>
            <span className="ml-0.5 text-[12px] font-normal text-muted-foreground/75 tabular-nums">
              {totalCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => toggleGroup(module)}
            aria-label={label}
            aria-expanded={isExpanded}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:text-foreground"
          >
            <ChevronRightIcon
              className={cn(
                "size-3.5 transition-transform duration-200 ease-out",
                isExpanded && "rotate-90",
              )}
            />
          </button>
        </div>

        {isExpanded && (
          <div className="mt-0.5 mb-2 flex flex-col gap-0.5">
            {items.length === 0 ? (
              <div className="py-1 pl-7 text-[12px] text-muted-foreground/70">
                {q ? t("ds.noSearchMatch") : t("ds.emptyShort")}
              </div>
            ) : (
              items.map((item) => {
                const active =
                  target.kind === "asset" &&
                  target.module === module &&
                  target.id === item.id &&
                  target.sourceId === item.sourceId;
                return (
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
                    className={cn(
                      "flex h-[29px] items-center justify-between gap-2 rounded-lg pr-2.5 pl-7 text-left text-[13px] transition-colors",
                      active
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{item.name}</span>
                    {showSourceBadges && item.sourceKind === "local" && (
                      <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {t("ds.sourceLocal")}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-border/50 bg-background/45">
      {/* Search Pill */}
      <div className="px-3 pt-3.5 pb-2">
        <div className="studio-card-elevated relative flex h-8 items-center rounded-lg px-2.5">
          <SearchIcon className="mr-2 size-3.5 shrink-0 text-muted-foreground/80" />
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t("ds.searchPlaceholder")}
            className="w-full min-w-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
        </div>
      </div>

      {/* Navigation Tree */}
      <ScrollArea className="studio-scroll-fade min-h-0 flex-1">
        <nav className="flex flex-col gap-0.5 px-2.5 pt-2 pb-10">
          {/* Design System Section */}
          <div className="flex flex-col">
            <div className="flex h-[30px] items-center gap-1 rounded-lg px-2 transition-colors hover:bg-accent">
              <button
                type="button"
                onClick={() => onSelect({ kind: "foundation", section: "overview" })}
                className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px] font-medium text-foreground"
              >
                <PaletteIcon className="size-3.5 text-muted-foreground" />
                <span className="truncate">{t("ds.designSystemGroup")}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleGroup("ds")}
                aria-label={t("ds.designSystemGroup")}
                aria-expanded={openGroups.ds}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:text-foreground"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3.5 transition-transform duration-200 ease-out",
                    openGroups.ds && "rotate-90",
                  )}
                />
              </button>
            </div>

            {openGroups.ds && (
              <div className="mt-0.5 mb-3 flex flex-col gap-0.5">
                {foundationItems.map((item) => {
                  const active = target.kind === "foundation" && target.section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelect({ kind: "foundation", section: item.id })}
                      className={cn(
                        "flex h-[29px] items-center justify-between gap-2 rounded-lg pr-2.5 pl-7 text-left text-[13px] transition-colors",
                        active
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <span className="truncate">{item.label}</span>
                      {typeof item.count === "number" && (
                        <span className="text-[11.5px] text-muted-foreground/70 tabular-nums">
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Asset Modules */}
          <div className="mt-2 flex flex-col gap-0.5">
            {renderAssetGroup(
              "components",
              t("ds.navComponents"),
              filteredComponents,
              components.length,
            )}
            {renderAssetGroup("patterns", t("ds.navPatterns"), filteredPatterns, patterns.length)}
            {renderAssetGroup(
              "exemplars",
              t("ds.navExemplars"),
              filteredExemplars,
              exemplars.length,
            )}
            {renderAssetGroup("motions", t("ds.navMotions"), filteredMotions, motions.length)}
          </div>

          {/* Governance */}
          {(ddrs.length > 0 || experimentsCount > 0) && (
            <div className="mt-4 flex flex-col gap-0.5">
              <div className="px-2 pb-1 text-[11.5px] font-medium text-muted-foreground/75">
                {t("ds.governanceGroup")}
              </div>
              {ddrs.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSelect({ kind: "governance", section: "ddr" })}
                  className={cn(
                    "flex h-[29px] items-center justify-between gap-2 rounded-lg px-2 text-left text-[13px] transition-colors",
                    target.kind === "governance" && target.section === "ddr"
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span className="flex items-center gap-2 truncate">
                    <ScaleIcon className="size-3.5 text-muted-foreground" />
                    <span className="truncate">{t("ds.navDdr")}</span>
                  </span>
                  <span className="text-[11.5px] text-muted-foreground/70 tabular-nums">
                    {ddrs.length}
                  </span>
                </button>
              )}
              {experimentsCount > 0 && (
                <button
                  type="button"
                  onClick={() => onSelect({ kind: "governance", section: "experiments" })}
                  className={cn(
                    "flex h-[29px] items-center justify-between gap-2 rounded-lg px-2 text-left text-[13px] transition-colors",
                    target.kind === "governance" && target.section === "experiments"
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span className="flex items-center gap-2 truncate">
                    <FlaskConicalIcon className="size-3.5 text-muted-foreground" />
                    <span className="truncate">{t("ds.navExperiments")}</span>
                  </span>
                  <span className="text-[11.5px] text-muted-foreground/70 tabular-nums">
                    {experimentsCount}
                  </span>
                </button>
              )}
            </div>
          )}
        </nav>
      </ScrollArea>

      {/* Quiet Footer Action */}
      <div className="p-2.5">
        <button
          type="button"
          onClick={onOpenExport}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-muted/80 px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-accent"
        >
          <DownloadIcon className="size-3.5 text-muted-foreground" />
          <span>{t("ds.exportTokens")}</span>
        </button>
      </div>
    </aside>
  );
}
