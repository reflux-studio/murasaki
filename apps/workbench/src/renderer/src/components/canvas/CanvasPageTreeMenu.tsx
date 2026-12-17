import {
  BookOpenIcon,
  CheckIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  LayersIcon,
  SearchIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { AppConfig, CanvasPageKind } from "../../../../shared/ipc-types";

export interface CanvasTreeChildItem {
  id: string;
  name: string;
  subtitle?: string;
}

export interface CanvasTreePageItem {
  id: string;
  name: string;
  kind: CanvasPageKind;
  /** Optional App id this page belongs to; omitted for cross-app flow pages */
  appId?: string;
  subtitle?: string;
  sourceLabel?: string;
  frameCount?: number;
  /** Optional nested items (e.g. frames under a page in Focused Preview mode) */
  children?: CanvasTreeChildItem[];
  /** Extensible collection id & display name (D-MA-5) */
  collectionId?: string;
  collectionName?: string;
}

interface CanvasPageTreeMenuProps {
  pages: CanvasTreePageItem[];
  apps?: AppConfig[];
  currentPageId: string | null;
  onSelectPage: (pageId: string) => void;
  onMenuOpenChange?: (open: boolean) => void;
  fallbackLabel?: string;
}

function isDesignSystemKind(kind: CanvasPageKind | undefined): boolean {
  return kind === "ds-language" || kind === "ds-collection";
}

function resolveCollectionMeta(page: CanvasTreePageItem): {
  id: string;
  name: string;
  order: number;
} {
  const id = page.collectionId || "other";
  const defaultLabels: Record<string, { name: string; order: number }> = {
    components: { name: "组件", order: 1 },
    patterns: { name: "页面模式", order: 2 },
    exemplars: { name: "参考页", order: 3 },
    motions: { name: "动效", order: 4 },
  };
  const builtin = defaultLabels[id];
  return {
    id,
    name: page.collectionName || builtin?.name || id,
    order: builtin?.order ?? 10,
  };
}

export function CanvasPageTreeMenu({
  pages,
  apps = [],
  currentPageId,
  onSelectPage,
  onMenuOpenChange,
  fallbackLabel = "概览",
}: CanvasPageTreeMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    language: true,
    components: true,
  });

  const regularPages = useMemo(() => pages.filter((p) => !p.kind || p.kind === "page"), [pages]);
  const dsLanguagePages = useMemo(() => pages.filter((p) => p.kind === "ds-language"), [pages]);
  const dsAssetPages = useMemo(() => pages.filter((p) => p.kind === "ds-collection"), [pages]);

  // Hide sourceLabel badge when all DS assets come from <= 1 source
  const showSourceBadges = useMemo(() => {
    const distinct = new Set(
      dsAssetPages.map((p) => p.sourceLabel).filter((s): s is string => Boolean(s)),
    );
    return distinct.size > 1;
  }, [dsAssetPages]);

  // Dynamic extensible collections (D-MA-5)
  const assetCollections = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        order: number;
        items: CanvasTreePageItem[];
      }
    >();
    if (dsLanguagePages.length > 0 || dsAssetPages.length > 0) {
      map.set("components", { id: "components", name: "组件", order: 1, items: [] });
      map.set("patterns", { id: "patterns", name: "页面模式", order: 2, items: [] });
      map.set("exemplars", { id: "exemplars", name: "参考页", order: 3, items: [] });
    }
    for (const page of dsAssetPages) {
      const meta = resolveCollectionMeta(page);
      const existing = map.get(meta.id);
      if (existing) {
        existing.items.push(page);
      } else {
        map.set(meta.id, { ...meta, items: [page] });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => a.order - b.order || a.name.localeCompare(b.name),
    );
  }, [dsLanguagePages.length, dsAssetPages]);

  const hasDesignSystemSection = dsLanguagePages.length > 0 || dsAssetPages.length > 0;
  const hasAnyChildren = useMemo(() => pages.some((p) => (p.children?.length ?? 0) > 0), [pages]);

  const q = query.trim().toLowerCase();
  const matchesQuery = useCallback(
    (p: CanvasTreePageItem) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      Boolean(p.subtitle?.toLowerCase().includes(q)) ||
      Boolean(p.sourceLabel?.toLowerCase().includes(q)),
    [q],
  );

  const filteredRegular = useMemo(() => {
    if (!q) return regularPages;
    const result: CanvasTreePageItem[] = [];
    for (const page of regularPages) {
      const pageMatches = matchesQuery(page);
      if (page.children && page.children.length > 0) {
        if (pageMatches) {
          result.push(page);
        } else {
          const matchingChildren = page.children.filter(
            (child) =>
              child.name.toLowerCase().includes(q) ||
              Boolean(child.subtitle?.toLowerCase().includes(q)),
          );
          if (matchingChildren.length > 0) {
            result.push({ ...page, children: matchingChildren });
          }
        }
      } else if (pageMatches) {
        result.push(page);
      }
    }
    return result;
  }, [regularPages, q, matchesQuery]);

  // Group pages by App only when there are multiple Apps (auto-flatten for <= 1 App)
  const useMultiAppGrouping = apps.length > 1;
  const { crossAppPages, appPageGroups } = useMemo(() => {
    if (!useMultiAppGrouping) {
      return {
        crossAppPages: filteredRegular,
        appPageGroups: [] as Array<{ app: AppConfig; pages: CanvasTreePageItem[] }>,
      };
    }
    const knownAppIds = new Set(apps.map((a) => a.id));
    const cross: CanvasTreePageItem[] = [];
    const byApp = new Map<string, CanvasTreePageItem[]>();
    for (const app of apps) {
      byApp.set(app.id, []);
    }
    for (const page of filteredRegular) {
      if (page.appId && knownAppIds.has(page.appId)) {
        byApp.get(page.appId)?.push(page);
      } else {
        cross.push(page);
      }
    }
    return {
      crossAppPages: cross,
      appPageGroups: apps
        .map((app) => ({ app, pages: byApp.get(app.id) ?? [] }))
        .filter((g) => !q || g.pages.length > 0),
    };
  }, [useMultiAppGrouping, apps, filteredRegular, q]);

  const filteredLang = useMemo(
    () => dsLanguagePages.filter(matchesQuery),
    [dsLanguagePages, matchesQuery],
  );
  const filteredCollections = useMemo(
    () =>
      assetCollections.map((col) => ({
        ...col,
        filteredItems: col.items.filter(matchesQuery),
      })),
    [assetCollections, matchesQuery],
  );

  const activeSelection = useMemo(() => {
    if (currentPageId) {
      const direct = pages.find((p) => p.id === currentPageId);
      if (direct) {
        return {
          id: direct.id,
          label: isDesignSystemKind(direct.kind) ? `设计体系 / ${direct.name}` : direct.name,
          isDs: isDesignSystemKind(direct.kind),
        };
      }
      for (const page of pages) {
        const child = page.children?.find((c) => c.id === currentPageId);
        if (child) {
          return {
            id: child.id,
            label: child.name,
            isDs: false,
          };
        }
      }
    }
    const first = pages[0];
    if (!first) {
      return { id: null, label: fallbackLabel, isDs: false };
    }
    return {
      id: first.id,
      label: isDesignSystemKind(first.kind) ? `设计体系 / ${first.name}` : first.name,
      isDs: isDesignSystemKind(first.kind),
    };
  }, [pages, currentPageId, fallbackLabel]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
    onMenuOpenChange?.(next);
  };

  const handlePick = (pageId: string) => {
    onSelectPage(pageId);
    handleOpenChange(false);
  };

  const toggleGroup = (groupId: string, defaultExpanded = false) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupId]: !(prev[groupId] ?? defaultExpanded),
    }));
  };

  const renderPageNode = (page: CanvasTreePageItem) => {
    if (page.children && page.children.length > 0) {
      const groupId = `page:${page.id}`;
      const expanded = expandedGroups[groupId] ?? true;
      const isOpen = expanded || Boolean(q);
      return (
        <div key={page.id} className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => toggleGroup(groupId, true)}
            className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
          >
            <ChevronRightIcon
              className={cn("size-3 shrink-0 transition-transform", isOpen && "rotate-90")}
            />
            <span className="min-w-0 flex-1 truncate">{page.name}</span>
            <span className="font-mono text-[10.5px] opacity-75 tabular-nums">
              {page.children.length}
            </span>
          </button>
          {isOpen && (
            <div className="ml-3.5 flex flex-col gap-0.5 border-l border-border/60 pl-2">
              {page.children.map((child) => {
                const active = child.id === activeSelection.id;
                return (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => handlePick(child.id)}
                    className={cn(
                      "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors",
                      active
                        ? "bg-accent font-medium text-foreground"
                        : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{child.name}</span>
                    {active && <CheckIcon className="size-3 shrink-0 text-foreground" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }
    const active = page.id === activeSelection.id;
    return (
      <button
        key={page.id}
        type="button"
        onClick={() => handlePick(page.id)}
        className={cn(
          "flex h-7.5 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors",
          active
            ? "bg-accent font-medium text-foreground"
            : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{page.name}</span>
        {typeof page.frameCount === "number" && page.frameCount > 0 && (
          <span className="font-mono text-[10.5px] text-muted-foreground/75 tabular-nums">
            {page.frameCount}
          </span>
        )}
        {active && <CheckIcon className="size-3.5 shrink-0 text-foreground" />}
      </button>
    );
  };

  const renderCollapsibleGroup = ({
    groupId,
    label,
    items,
    totalCount,
    showWhenEmpty = false,
  }: {
    groupId: string;
    label: string;
    items: CanvasTreePageItem[];
    totalCount: number;
    showWhenEmpty?: boolean;
  }) => {
    if (q && items.length === 0) return null;
    if (!q && totalCount === 0 && !showWhenEmpty) return null;
    const expanded = Boolean(expandedGroups[groupId]);
    const isOpen = (expanded || Boolean(q)) && items.length > 0;
    const hasItems = items.length > 0;
    return (
      <div key={groupId} className="flex flex-col gap-0.5">
        <button
          type="button"
          disabled={!hasItems}
          onClick={() => toggleGroup(groupId)}
          className={cn(
            "flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] font-medium transition-colors",
            hasItems
              ? "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
              : "cursor-default text-muted-foreground/50",
          )}
        >
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform",
              isOpen && "rotate-90",
              !hasItems && "opacity-40",
            )}
          />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="font-mono text-[10.5px] opacity-75 tabular-nums">{items.length}</span>
        </button>

        {isOpen && (
          <div className="ml-3.5 flex flex-col gap-0.5 border-l border-border/60 pl-2">
            {items.map((page) => {
              const active = page.id === activeSelection.id;
              return (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => handlePick(page.id)}
                  className={cn(
                    "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors",
                    active
                      ? "bg-accent font-medium text-foreground"
                      : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{page.name}</span>
                  {showSourceBadges && page.sourceLabel && (
                    <span className="max-w-20 truncate rounded bg-muted px-1 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                      {page.sourceLabel}
                    </span>
                  )}
                  {active && <CheckIcon className="size-3 shrink-0 text-foreground" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const hasAnyDsMatch =
    filteredLang.length > 0 || filteredCollections.some((c) => c.filteredItems.length > 0);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-canvas-page-tree-trigger
          className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
        >
          {activeSelection.isDs ? (
            <BookOpenIcon className="size-3.5 shrink-0 text-primary" />
          ) : (
            <LayersIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="max-w-56 truncate">{activeSelection.label}</span>
          <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={8}
        data-canvas-chrome
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="w-72 overflow-hidden p-0"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {(pages.length > 6 || hasAnyChildren) && (
          <div className="border-b border-border/60 p-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索页面、组件、模式、资产…"
                className="h-7 bg-muted/40 pl-8 text-xs shadow-none"
              />
            </div>
          </div>
        )}

        <div className="max-h-[480px] overflow-y-auto overscroll-contain">
          <div className="flex flex-col gap-1 p-1.5">
            {/* Level 1 Group: Business Pages (flat when <=1 App; cross-app + collapsible per-App groups when >1 App) */}
            {filteredRegular.length > 0 && (
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  <LayersIcon className="size-3 shrink-0" />
                  <span>页面 ({filteredRegular.length})</span>
                </div>

                {!useMultiAppGrouping ? (
                  filteredRegular.map((page) => renderPageNode(page))
                ) : (
                  <>
                    {crossAppPages.map((page) => renderPageNode(page))}
                    {appPageGroups.map(({ app, pages: appPages }) => {
                      const groupId = `app:${app.id}`;
                      const expanded = expandedGroups[groupId] ?? true;
                      const isOpen = (expanded || Boolean(q)) && appPages.length > 0;
                      return (
                        <div key={app.id} className="flex flex-col gap-0.5">
                          <button
                            type="button"
                            disabled={appPages.length === 0}
                            onClick={() => toggleGroup(groupId, true)}
                            className={cn(
                              "flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] font-medium transition-colors",
                              appPages.length > 0
                                ? "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                                : "cursor-default text-muted-foreground/50",
                            )}
                          >
                            <ChevronRightIcon
                              className={cn(
                                "size-3 shrink-0 transition-transform",
                                isOpen && "rotate-90",
                                appPages.length === 0 && "opacity-40",
                              )}
                            />
                            <span className="min-w-0 flex-1 truncate">{app.name}</span>
                            <span className="font-mono text-[10.5px] opacity-75 tabular-nums">
                              {appPages.length}
                            </span>
                          </button>
                          {isOpen && (
                            <div className="ml-3.5 flex flex-col gap-0.5 border-l border-border/60 pl-2">
                              {appPages.map((page) => renderPageNode(page))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}

            {/* Level 1 Group: Design System (Unified BookOpenIcon, dynamic collections) */}
            {hasDesignSystemSection && (!q || hasAnyDsMatch) && (
              <div
                className={cn(
                  "flex flex-col gap-0.5",
                  filteredRegular.length > 0 && "mt-1 border-t border-border/60 pt-1.5",
                )}
              >
                <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  <BookOpenIcon className="size-3 shrink-0" />
                  <span>设计体系</span>
                </div>

                {renderCollapsibleGroup({
                  groupId: "language",
                  label: "设计语言",
                  items: filteredLang,
                  totalCount: dsLanguagePages.length,
                })}

                {filteredCollections.map((col) =>
                  renderCollapsibleGroup({
                    groupId: col.id,
                    label: col.name,
                    items: col.filteredItems,
                    totalCount: col.items.length,
                    showWhenEmpty:
                      col.id === "components" || col.id === "patterns" || col.id === "exemplars",
                  }),
                )}
              </div>
            )}

            {filteredRegular.length === 0 && !hasAnyDsMatch && (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                没有匹配的页面或设计资产
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
