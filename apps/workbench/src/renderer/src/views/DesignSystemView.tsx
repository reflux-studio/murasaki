import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BookOpenIcon,
  CheckIcon,
  Code2Icon,
  CopyIcon,
  Loader2Icon,
  SearchIcon,
  TagIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SandboxRenderer } from "@/components/SandboxRenderer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type {
  Ddr,
  DesignSystemSourceMeta,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedExemplarItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  TokenExportFormat,
} from "../../../shared/ipc-types";

type DsSection =
  | "components"
  | "tokens"
  | "foundation"
  | "patterns"
  | "exemplars"
  | "ddr"
  | "exceptions";

interface FlatTokenItem {
  path: string;
  tier: "primitive" | "semantic" | "component" | "other";
  type: string;
  rawValue: string;
  resolvedValue: string;
}

function flattenAndResolveTokens(tokens: Record<string, unknown>): FlatTokenItem[] {
  const flatMap = new Map<string, { type: string; value: unknown }>();

  function walk(node: Record<string, unknown>, prefix: string) {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$") || typeof v !== "object" || v === null || Array.isArray(v)) {
        continue;
      }
      const rec = v as Record<string, unknown>;
      const nextPath = prefix ? `${prefix}.${k}` : k;
      if ("$value" in rec) {
        flatMap.set(nextPath, { type: String(rec.$type ?? "unknown"), value: rec.$value });
      } else {
        walk(rec, nextPath);
      }
    }
  }

  walk(tokens, "");

  const resolveValue = (val: unknown, depth = 0): string => {
    const str = typeof val === "string" ? val : JSON.stringify(val);
    if (depth > 8) return str;
    const match = /^\{([a-zA-Z0-9_.-]+)\}$/.exec(str.trim());
    if (match?.[1]) {
      const target = flatMap.get(match[1]);
      if (target) return resolveValue(target.value, depth + 1);
    }
    return str;
  };

  return Array.from(flatMap.entries()).map(([tokenPath, entry]) => {
    const tier = tokenPath.startsWith("primitive.")
      ? "primitive"
      : tokenPath.startsWith("semantic.")
        ? "semantic"
        : tokenPath.startsWith("component.")
          ? "component"
          : "other";
    const rawValue = typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value);
    return {
      path: tokenPath,
      tier,
      type: entry.type,
      rawValue,
      resolvedValue: resolveValue(entry.value),
    };
  });
}

interface DesignSystemViewProps {
  onOpenRelease?: () => void;
}

export function DesignSystemView({ onOpenRelease }: DesignSystemViewProps) {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    activeDraftId,
    projects,
    dsInspection,
    projectResolvedDs,
    exceptionsResult,
    exportTokens,
    exportProjectTokens,
    ensureDesignSystemServerRunning,
    ensureServerRunning,
    servers,
  } = useWorkbenchStore();

  const isProjectMode = workspaceMode === "project";
  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  // Resolve the active preview server URL (either the project sandbox or standalone DS sandbox)
  const dsId = !isProjectMode ? (dsInspection?.id ?? null) : null;
  const dsServer = useMemo(
    () => (dsId ? (servers.find((s) => s.alive && s.key === `ds::${dsId}`) ?? null) : null),
    [servers, dsId],
  );
  const projectServer = useMemo(
    () =>
      isProjectMode && selectedProjectId
        ? (servers.find(
            (s) =>
              s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
          ) ?? null)
        : null,
    [isProjectMode, servers, selectedProjectId, activeDraftId],
  );

  useEffect(() => {
    if (!isProjectMode && dsId && !dsServer) {
      void ensureDesignSystemServerRunning(dsId);
    }
  }, [isProjectMode, dsId, dsServer, ensureDesignSystemServerRunning]);

  useEffect(() => {
    if (isProjectMode && selectedProjectId && !projectServer) {
      void ensureServerRunning(undefined, { silent: true });
    }
  }, [isProjectMode, selectedProjectId, projectServer, ensureServerRunning]);

  const activeServerUrl = isProjectMode ? (projectServer?.url ?? null) : (dsServer?.url ?? null);

  // Unified data view across standalone DS vs merged Project DS (local + upstreams)
  const snapshot = isProjectMode
    ? (projectResolvedDs?.snapshot ?? null)
    : (dsInspection?.snapshot ?? null);
  const sources: DesignSystemSourceMeta[] = useMemo(
    () => (isProjectMode ? (projectResolvedDs?.sources ?? []) : []),
    [isProjectMode, projectResolvedDs],
  );
  const showSourceFilter = isProjectMode && sources.length > 0;
  const showSourceBadges =
    isProjectMode && (sources.length > 1 || sources.some((s) => s.kind === "upstream"));

  const allComponents: ResolvedComponentItem[] = useMemo(() => {
    if (isProjectMode) {
      return projectResolvedDs?.components ?? [];
    }
    if (!dsInspection) return [];
    return dsInspection.snapshot.components.map((c) => ({
      ...c,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allPatterns: ResolvedPatternItem[] = useMemo(() => {
    if (isProjectMode) {
      return projectResolvedDs?.patterns ?? [];
    }
    if (!dsInspection) return [];
    return dsInspection.snapshot.patterns.map((p) => ({
      ...p,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allExemplars: ResolvedExemplarItem[] = useMemo(() => {
    if (isProjectMode) {
      return projectResolvedDs?.exemplars ?? [];
    }
    if (!dsInspection) return [];
    return dsInspection.snapshot.exemplars.map((ex) => ({
      ...ex,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allDdrs: ResolvedDdrItem[] = useMemo(() => {
    if (isProjectMode) {
      return projectResolvedDs?.ddrs ?? [];
    }
    if (!dsInspection) return [];
    return dsInspection.snapshot.ddrs.map((d) => ({
      ...d,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const tokenSources: Record<string, ResolvedTokenSourceInfo> = useMemo(
    () => (isProjectMode ? (projectResolvedDs?.tokenSources ?? {}) : {}),
    [isProjectMode, projectResolvedDs],
  );

  const [activeSection, setActiveSection] = useState<DsSection>("components");
  const [sourceFilter, setSourceFilter] = useState<string>("ALL");
  const [selectedComponentKey, setSelectedComponentKey] = useState("");
  const [variantState, setVariantState] = useState<Record<string, string>>({});
  const [componentSearch, setComponentSearch] = useState("");

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<TokenExportFormat>("css");
  const [exportedCode, setExportedCode] = useState("");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [ddrStatusFilter, setDdrStatusFilter] = useState<"ALL" | Ddr["status"]>("ALL");

  // Reset source filter when switching workspace or when selected source disappears
  useEffect(() => {
    if (sourceFilter !== "ALL" && !sources.some((s) => s.id === sourceFilter)) {
      setSourceFilter("ALL");
    }
  }, [sources, sourceFilter]);

  const filteredComponents = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    return allComponents.filter((c) => {
      if (sourceFilter !== "ALL" && c.sourceId !== sourceFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [allComponents, sourceFilter, componentSearch]);

  useEffect(() => {
    const first = filteredComponents[0];
    if (
      first &&
      !filteredComponents.some((c) => `${c.sourceId}::${c.id}` === selectedComponentKey)
    ) {
      setSelectedComponentKey(`${first.sourceId}::${first.id}`);
    }
  }, [filteredComponents, selectedComponentKey]);

  const activeComponent = useMemo(
    () =>
      filteredComponents.find((c) => `${c.sourceId}::${c.id}` === selectedComponentKey) ??
      filteredComponents[0] ??
      null,
    [filteredComponents, selectedComponentKey],
  );

  useEffect(() => {
    if (!activeComponent) return;
    setVariantState(
      Object.fromEntries(Object.entries(activeComponent.variants).map(([k, v]) => [k, v.default])),
    );
  }, [activeComponent]);

  const flatTokens = useMemo(() => {
    if (!snapshot) return [];
    const list = flattenAndResolveTokens(snapshot.tokens as Record<string, unknown>);
    if (sourceFilter === "ALL") return list;
    return list.filter((tk) => tokenSources[tk.path]?.sourceId === sourceFilter);
  }, [snapshot, sourceFilter, tokenSources]);

  const filteredPatterns = useMemo(
    () =>
      sourceFilter === "ALL" ? allPatterns : allPatterns.filter((p) => p.sourceId === sourceFilter),
    [allPatterns, sourceFilter],
  );

  const filteredExemplars = useMemo(
    () =>
      sourceFilter === "ALL"
        ? allExemplars
        : allExemplars.filter((e) => e.sourceId === sourceFilter),
    [allExemplars, sourceFilter],
  );

  const filteredDdrs = useMemo(() => {
    return allDdrs.filter((d) => {
      if (sourceFilter !== "ALL" && d.sourceId !== sourceFilter) return false;
      if (ddrStatusFilter !== "ALL" && d.status !== ddrStatusFilter) return false;
      return true;
    });
  }, [allDdrs, sourceFilter, ddrStatusFilter]);

  useEffect(() => {
    if (!exportOpen) return;
    const runExport = isProjectMode ? exportProjectTokens : exportTokens;
    void runExport(exportFormat).then((code) => setExportedCode(code));
  }, [exportOpen, exportFormat, isProjectMode, exportProjectTokens, exportTokens]);

  // Loading & Empty states
  if (isProjectMode && !projectResolvedDs && selectedProjectId) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
          <Loader2Icon className="size-3.5 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      </div>
    );
  }

  if (isProjectMode && (!projectResolvedDs || projectResolvedDs.sources.length === 0)) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <div className="flex max-w-sm flex-col items-center gap-2">
          <BookOpenIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("ds.noBoundDsTitle")}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("ds.noBoundDsDesc")}</p>
        </div>
      </div>
    );
  }

  if (!isProjectMode && !dsInspection && dsId) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
          <Loader2Icon className="size-3.5 animate-spin" />
          <span>{t("common.loading")}</span>
        </div>
      </div>
    );
  }

  if (!snapshot || (!isProjectMode && !dsInspection)) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <div className="flex max-w-sm flex-col items-center gap-2">
          <BookOpenIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("ds.noDsTitle")}</div>
          <p className="text-xs text-muted-foreground">{t("ds.noDsDesc")}</p>
        </div>
      </div>
    );
  }

  const isTagSnapshot = !isProjectMode && dsInspection?.source === "tag";

  const copyTokenVar = (tokenPath: string) => {
    const cssVar = `var(--${tokenPath.replace(/\./g, "-")})`;
    void navigator.clipboard.writeText(cssVar).catch(() => undefined);
    setCopiedToken(tokenPath);
    setTimeout(() => setCopiedToken(null), 1400);
  };

  const renderSourceBadge = (item: { sourceId: string; sourceKind: "local" | "upstream" }) => {
    if (!showSourceBadges) return null;
    if (item.sourceKind === "local") {
      return (
        <span className="shrink-0 rounded bg-foreground/8 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
          {t("ds.sourceLocal")}
        </span>
      );
    }
    return (
      <span className="max-w-[84px] shrink-0 truncate font-mono text-[10px] text-muted-foreground">
        {item.sourceId}
      </span>
    );
  };

  const assetNav: Array<{ id: DsSection; label: string; count?: number }> = [
    { id: "components", label: t("ds.navComponents"), count: allComponents.length },
    { id: "tokens", label: t("ds.navTokens"), count: flatTokens.length },
    { id: "foundation", label: t("ds.navFoundation") },
    { id: "patterns", label: t("ds.navPatterns"), count: allPatterns.length },
    { id: "exemplars", label: t("ds.navExemplars"), count: allExemplars.length },
  ];

  const governanceNav: Array<{ id: DsSection; label: string; count?: number }> = [
    { id: "ddr", label: t("ds.navDdr"), count: allDdrs.length },
    ...(isProjectMode
      ? [
          {
            id: "exceptions" as const,
            label: t("ds.navExceptions"),
            count: exceptionsResult?.exceptions.length ?? 0,
          },
        ]
      : []),
  ];

  const tierTitle = (tier: "semantic" | "component" | "primitive") =>
    tier === "semantic"
      ? t("ds.tierSemantic")
      : tier === "component"
        ? t("ds.tierComponent")
        : t("ds.tierPrimitive");

  const ddrStatusLabel = (status: "ALL" | Ddr["status"]) =>
    status === "ALL"
      ? t("ds.ddrAll")
      : status === "Accepted"
        ? t("ds.ddrAccepted")
        : status === "Proposed"
          ? t("ds.ddrProposed")
          : t("ds.ddrSuperseded");

  const headerTitle = isProjectMode
    ? (activeProject?.name ?? snapshot.manifest.name)
    : snapshot.manifest.name;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Slim Editorial Contents Rail */}
      <aside className="flex w-48 shrink-0 flex-col justify-between px-4 py-6">
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 px-2 text-[11px] font-medium text-muted-foreground">
              {t("ds.livingSystemGroup")}
            </div>
            <nav className="flex flex-col gap-0.5">
              {assetNav.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={cn(
                      "flex h-7 items-center justify-between border-l-2 pl-2.5 pr-1 text-left text-[13px] transition-colors",
                      active
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="tabular-nums font-mono text-[11px] text-muted-foreground">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-t pt-4">
            <div className="mb-2 px-2 text-[11px] font-medium text-muted-foreground">
              {t("ds.governanceGroup")}
            </div>
            <nav className="flex flex-col gap-0.5">
              {governanceNav.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={cn(
                      "flex h-7 items-center justify-between border-l-2 pl-2.5 pr-1 text-left text-[13px] transition-colors",
                      active
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="tabular-nums font-mono text-[11px] text-muted-foreground">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 border-t pt-4">
          {!isProjectMode && onOpenRelease && !isTagSnapshot && (
            <Button size="xs" variant="outline" className="justify-start" onClick={onOpenRelease}>
              <TagIcon data-icon="inline-start" /> {t("ds.releaseTag")}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="justify-start text-muted-foreground"
            onClick={() => setExportOpen(true)}
          >
            <Code2Icon data-icon="inline-start" /> {t("ds.exportTokens")}
          </Button>
        </div>
      </aside>

      {/* Main Editorial Read-Only Showcase & Interactive Sandbox */}
      <ScrollArea className="min-h-0 flex-1 border-l bg-card">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-8 py-7">
          {/* Header + Progressive Source Scope Filter (for multi-DS project workspaces) */}
          <div className="flex flex-col gap-3 border-b pb-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
                  {headerTitle}
                </h1>
                {!isProjectMode && dsInspection && (
                  <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                    {dsInspection.source === "working"
                      ? t("common.workingTree")
                      : (dsInspection.tag ?? `v${dsInspection.version}`)}
                  </span>
                )}
              </div>
              {isTagSnapshot && (
                <span className="text-xs text-amber-600 dark:text-amber-400">
                  {t("ds.readOnlyNotice")}
                </span>
              )}
            </div>

            {showSourceFilter && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSourceFilter("ALL")}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
                    sourceFilter === "ALL"
                      ? "border-foreground/20 bg-foreground font-medium text-background"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{t("ds.sourceAll")}</span>
                  <span className="font-mono text-[11px] opacity-75">{allComponents.length}</span>
                </button>
                {sources.map((src) => {
                  const active = sourceFilter === src.id;
                  const label = src.kind === "local" ? t("ds.sourceLocal") : src.label;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => setSourceFilter(src.id)}
                      className={cn(
                        "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
                        active
                          ? "border-foreground/20 bg-foreground font-medium text-background"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className={src.kind === "upstream" ? "font-mono text-[11.5px]" : ""}>
                        {label}
                      </span>
                      <span className="font-mono text-[11px] opacity-75">{src.componentCount}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* SECTION: Components (100% Read-Only & Config-Driven) */}
          {activeSection === "components" && (
            <div className="flex flex-col gap-6">
              <div className="relative w-60">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={componentSearch}
                  onChange={(e) => setComponentSearch(e.target.value)}
                  placeholder={t("ds.filterComponents")}
                  className="h-8 pl-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[200px_1fr]">
                {/* Component Index List (clean — no 2v/3v noise; source/override badge when merged) */}
                <div className="flex flex-col gap-0.5">
                  {filteredComponents.map((comp) => {
                    const compKey = `${comp.sourceId}::${comp.id}`;
                    const active =
                      activeComponent &&
                      `${activeComponent.sourceId}::${activeComponent.id}` === compKey;
                    return (
                      <button
                        key={compKey}
                        type="button"
                        onClick={() => setSelectedComponentKey(compKey)}
                        className={cn(
                          "flex h-8 items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors",
                          active
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        )}
                      >
                        <span className="truncate">{comp.name}</span>
                        {renderSourceBadge(comp)}
                      </button>
                    );
                  })}
                </div>

                {/* Component Specimen & Live Isolated Sandbox */}
                {activeComponent && (
                  <div className="flex min-w-0 flex-col gap-6">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold tracking-tight text-foreground">
                          {activeComponent.name}
                        </h2>
                        <span className="font-mono text-xs text-muted-foreground">
                          {activeComponent.id}
                        </span>
                        {renderSourceBadge(activeComponent)}
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {activeComponent.description}
                      </p>
                    </div>

                    {/* Primary Interactive Component Sandbox */}
                    <div className="overflow-hidden rounded-xl border bg-background">
                      {activeComponent.entry && activeServerUrl ? (
                        <div className="h-[260px] w-full">
                          <SandboxRenderer
                            key={`${isProjectMode ? (selectedProjectId ?? "proj") : (dsId ?? "ds")}:${activeComponent.sourceId}:${activeComponent.id}:${activeComponent.entry.file}:${activeComponent.entry.export ?? ""}`}
                            serverUrl={activeServerUrl}
                            source={isProjectMode ? activeComponent.sourceId : undefined}
                            target={{
                              file: activeComponent.entry.file,
                              export: activeComponent.entry.export,
                              props: {
                                ...(activeComponent.entry.props ?? {}),
                                ...variantState,
                              },
                            }}
                            mode="component"
                            label={activeComponent.name}
                            title={`${activeComponent.name} sandbox`}
                            interactive
                            className="h-full w-full border-0"
                          />
                        </div>
                      ) : (
                        <div className="flex h-[200px] flex-col items-center justify-center gap-2 px-6 text-center">
                          <div className="text-xs font-medium text-foreground">
                            {t("ds.noEntryConfigured", { id: activeComponent.id })}
                          </div>
                          <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground">
                            {t("ds.noEntryConfiguredDesc")}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Interactive Variant Props Switcher */}
                    {Object.keys(activeComponent.variants).length > 0 && (
                      <div className="flex flex-wrap items-center gap-4">
                        {Object.entries(activeComponent.variants).map(([dimKey, dim]) => (
                          <div key={dimKey} className="flex items-center gap-2">
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {dimKey}
                            </span>
                            <ToggleGroup
                              type="single"
                              variant="outline"
                              size="sm"
                              spacing={0}
                              value={variantState[dimKey] ?? dim.default}
                              onValueChange={(v) => {
                                if (v) setVariantState((prev) => ({ ...prev, [dimKey]: v }));
                              }}
                            >
                              {dim.values.map((val) => (
                                <ToggleGroupItem key={val} value={val} className="h-6 px-2 text-xs">
                                  {val}
                                </ToggleGroupItem>
                              ))}
                            </ToggleGroup>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Config-Driven Composite Demos */}
                    {activeComponent.demos &&
                      activeComponent.demos.length > 0 &&
                      activeServerUrl && (
                        <div className="flex flex-col gap-3 border-t pt-5">
                          <div className="text-xs font-medium text-foreground">
                            {t("ds.demosHeading")}
                          </div>
                          <div className="flex flex-col gap-4">
                            {activeComponent.demos.map((demo) => (
                              <div
                                key={demo.id}
                                className="overflow-hidden rounded-xl border bg-background"
                              >
                                <div className="border-b bg-card px-4 py-2.5">
                                  <div className="text-xs font-medium text-foreground">
                                    {demo.title}
                                  </div>
                                  {demo.description && (
                                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                                      {demo.description}
                                    </p>
                                  )}
                                </div>
                                <div className="h-[220px] w-full">
                                  <SandboxRenderer
                                    key={`${isProjectMode ? (selectedProjectId ?? "proj") : (dsId ?? "ds")}:${activeComponent.sourceId}:demo:${demo.id}:${demo.file}:${demo.export ?? ""}`}
                                    serverUrl={activeServerUrl}
                                    source={isProjectMode ? activeComponent.sourceId : undefined}
                                    target={{
                                      file: demo.file,
                                      export: demo.export,
                                      props: demo.props,
                                    }}
                                    mode="component"
                                    label={demo.title}
                                    title={demo.title}
                                    interactive
                                    className="h-full w-full border-0"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Usage Boundaries (Read-Only) */}
                    <div className="grid grid-cols-1 gap-6 border-t pt-5 sm:grid-cols-2">
                      <div>
                        <div className="mb-2 text-xs font-medium text-foreground">
                          {t("ds.whenToUse")}
                        </div>
                        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                          {activeComponent.usage.whenToUse.map((line) => (
                            <li key={line} className="flex gap-2">
                              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-live" />
                              <span>{line}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="mb-2 text-xs font-medium text-foreground">
                          {t("ds.avoidInstead")}
                        </div>
                        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                          {activeComponent.usage.avoid.map((line) => (
                            <li key={line} className="flex gap-2">
                              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-destructive" />
                              <span>{line}</span>
                            </li>
                          ))}
                          {activeComponent.usage.instead.map((rule) => (
                            <li key={rule.scenario} className="flex gap-2">
                              <ArrowRightIcon className="mt-0.5 size-3 shrink-0 text-primary" />
                              <span>
                                {t("ds.insteadLinePre")}{" "}
                                <strong className="font-medium text-foreground">
                                  {rule.scenario}
                                </strong>
                                {t("ds.insteadLineMid")}{" "}
                                <strong className="font-medium text-foreground">{rule.use}</strong>.
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION: Design Tokens */}
          {activeSection === "tokens" && (
            <div className="flex flex-col gap-6">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">{t("ds.tokensIntro")}</p>
                <Button size="xs" variant="outline" onClick={() => setExportOpen(true)}>
                  <Code2Icon data-icon="inline-start" /> {t("ds.exportMultiPlatform")}
                </Button>
              </div>

              {(["semantic", "component", "primitive"] as const).map((tier) => {
                const items = flatTokens.filter((tk) => tk.tier === tier);
                if (items.length === 0) return null;
                return (
                  <div key={tier} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-medium text-foreground">{tierTitle(tier)}</h3>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {items.length}
                      </span>
                    </div>
                    <div className="divide-y rounded-xl border">
                      {items.map((item) => {
                        const isColor = item.type === "color";
                        const copied = copiedToken === item.path;
                        const srcInfo = tokenSources[item.path];
                        return (
                          <button
                            key={item.path}
                            type="button"
                            onClick={() => copyTokenVar(item.path)}
                            className="flex w-full items-center justify-between gap-4 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-muted/40"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              {isColor ? (
                                <span
                                  className="size-4 shrink-0 rounded-[4px] border"
                                  style={{ backgroundColor: item.resolvedValue }}
                                />
                              ) : (
                                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-muted font-mono text-[9px] text-muted-foreground">
                                  T
                                </span>
                              )}
                              <span className="truncate font-mono text-foreground">
                                {item.path}
                              </span>
                              {showSourceBadges && srcInfo?.overrides && (
                                <span className="shrink-0 rounded bg-primary/12 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                  {t("ds.localOverride")}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-muted-foreground">
                              {srcInfo?.overrides && (
                                <span className="hidden line-through opacity-60 sm:inline">
                                  {srcInfo.overrides.previousValue}
                                </span>
                              )}
                              {item.rawValue !== item.resolvedValue && (
                                <span className="hidden opacity-60 sm:inline">{item.rawValue}</span>
                              )}
                              <span className="text-foreground">{item.resolvedValue}</span>
                              {copied ? (
                                <CheckIcon className="size-3.5 text-live" />
                              ) : (
                                <CopyIcon className="size-3 opacity-40" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SECTION: Foundation (Read-Only) */}
          {activeSection === "foundation" && (
            <div className="flex flex-col gap-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border p-4">
                  <div className="text-xs font-medium text-foreground">{t("ds.navShell")}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{t("ds.navShellDesc")}</p>
                  <div className="mt-3 font-mono text-xs text-foreground">
                    {snapshot.foundation.layoutFramework.shell} ·{" "}
                    {snapshot.foundation.layoutFramework.gridColumns} cols
                  </div>
                </div>
                <div className="rounded-xl border p-4">
                  <div className="text-xs font-medium text-foreground">
                    {t("ds.defaultDensity")}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{t("ds.defaultDensityDesc")}</p>
                  <div className="mt-3 font-mono text-xs text-foreground">
                    {snapshot.foundation.layoutFramework.density}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border p-4">
                <div className="mb-2 text-xs font-medium text-foreground">
                  {t("ds.voicePhilosophy")}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {snapshot.foundation.toneOfVoice}
                </p>
                {snapshot.foundation.principles.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1.5 border-t pt-3 text-xs text-muted-foreground">
                    {snapshot.foundation.principles.map((p) => (
                      <li key={p} className="flex gap-2">
                        <span className="mt-1.5 size-1 shrink-0 rounded-full bg-foreground/40" />
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* SECTION: Patterns */}
          {activeSection === "patterns" && (
            <div className="flex flex-col gap-4">
              {filteredPatterns.length === 0 ? (
                <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
                  {t("ds.noPatterns")}
                </div>
              ) : (
                filteredPatterns.map((pat) => (
                  <div
                    key={`${pat.sourceId}::${pat.id}`}
                    className="overflow-hidden rounded-xl border"
                  >
                    <div className="flex flex-col gap-2 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{pat.name}</span>
                          {renderSourceBadge(pat)}
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {pat.id}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {pat.description}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {pat.components.map((c) => (
                          <Badge key={c} variant="secondary" className="font-mono text-[10.5px]">
                            {c}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    {pat.entry && activeServerUrl && (
                      <div className="h-[240px] w-full border-t bg-background">
                        <SandboxRenderer
                          key={`pattern:${pat.sourceId}:${pat.id}:${pat.entry.file}`}
                          serverUrl={activeServerUrl}
                          source={isProjectMode ? pat.sourceId : undefined}
                          target={pat.entry}
                          mode="component"
                          label={pat.name}
                          title={pat.name}
                          interactive
                          className="h-full w-full border-0"
                        />
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* SECTION: Exemplars */}
          {activeSection === "exemplars" && (
            <div className="flex flex-col gap-4">
              {filteredExemplars.length === 0 ? (
                <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
                  {t("ds.noExemplars")}
                </div>
              ) : (
                filteredExemplars.map((ex) => (
                  <div
                    key={`${ex.sourceId}::${ex.id}`}
                    className="overflow-hidden rounded-xl border"
                  >
                    <div className="flex flex-col gap-1.5 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{ex.name}</span>
                          {renderSourceBadge(ex)}
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">{ex.id}</span>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {ex.description}
                      </p>
                    </div>
                    {ex.entry && activeServerUrl && (
                      <div className="h-[260px] w-full border-t bg-background">
                        <SandboxRenderer
                          key={`exemplar:${ex.sourceId}:${ex.id}:${ex.entry.file}`}
                          serverUrl={activeServerUrl}
                          source={isProjectMode ? ex.sourceId : undefined}
                          target={ex.entry}
                          mode="component"
                          label={ex.name}
                          title={ex.name}
                          interactive
                          className="h-full w-full border-0"
                        />
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* SECTION: DDR */}
          {activeSection === "ddr" && (
            <div className="flex flex-col gap-4">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={ddrStatusFilter}
                onValueChange={(v) => {
                  if (v) setDdrStatusFilter(v as "ALL" | Ddr["status"]);
                }}
              >
                {(["ALL", "Accepted", "Proposed", "Superseded"] as const).map((status) => (
                  <ToggleGroupItem key={status} value={status} className="h-7 px-2.5 text-xs">
                    {ddrStatusLabel(status)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              <div className="flex flex-col divide-y rounded-xl border">
                {filteredDdrs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    {t("ds.noDdrsMatch")}
                  </div>
                ) : (
                  filteredDdrs.map((ddr) => (
                    <div key={`${ddr.sourceId}:${ddr.id}`} className="flex flex-col gap-1.5 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{ddr.id}</span>
                          <span className="text-sm font-medium text-foreground">{ddr.title}</span>
                          {renderSourceBadge(ddr)}
                        </div>
                        <Badge
                          variant={ddr.status === "Accepted" ? "secondary" : "outline"}
                          className="text-[11px]"
                        >
                          {ddrStatusLabel(ddr.status)}
                        </Badge>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {ddr.decision}
                      </p>
                      <p className="text-[11px] text-muted-foreground/80">{ddr.rationale}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* SECTION: Exceptions */}
          {activeSection === "exceptions" && (
            <div className="flex flex-col gap-4">
              {exceptionsResult && exceptionsResult.upgradeRecommendations.length > 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangleIcon className="size-4 shrink-0" />
                  <span>
                    {t("ds.exceptionUpgradeAlert", {
                      count: exceptionsResult.upgradeRecommendations.length,
                      unit:
                        exceptionsResult.upgradeRecommendations.length === 1
                          ? t("ds.patternSingular")
                          : t("ds.patternPlural"),
                    })}
                  </span>
                </div>
              )}

              <div className="flex flex-col divide-y rounded-xl border">
                {!exceptionsResult || exceptionsResult.exceptions.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    {t("ds.noExceptions")}
                  </div>
                ) : (
                  exceptionsResult.exceptions.map((ex) => (
                    <div key={ex.id} className="flex flex-col gap-1 p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-foreground">
                          {ex.targetRule}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {ex.page} · {ex.element}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{ex.reason}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Multi-Platform Token Export Modal (Fixed Horizontal/Vertical Overflow) */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-2xl overflow-hidden">
          <DialogHeader>
            <DialogTitle>{t("ds.exportModalTitle")}</DialogTitle>
            <DialogDescription>{t("ds.exportModalDesc")}</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              value={exportFormat}
              onValueChange={(v) => {
                if (v) setExportFormat(v as TokenExportFormat);
              }}
            >
              {(["css", "tailwind", "dtcg-json", "swiftui", "compose"] as TokenExportFormat[]).map(
                (fmt) => (
                  <ToggleGroupItem key={fmt} value={fmt}>
                    {fmt}
                  </ToggleGroupItem>
                ),
              )}
            </ToggleGroup>
            <Button
              size="xs"
              variant="outline"
              onClick={() => void navigator.clipboard.writeText(exportedCode)}
            >
              <CopyIcon data-icon="inline-start" /> {t("common.copy")}
            </Button>
          </div>
          <div className="min-w-0 w-full max-h-[48vh] overflow-auto rounded-lg border bg-muted/40 p-3">
            <pre className="w-max min-w-full font-mono text-[11px] leading-relaxed">
              {exportedCode}
            </pre>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
