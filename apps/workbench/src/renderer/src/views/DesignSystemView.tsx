import { ArrowUpCircleIcon, BookOpenIcon, CopyIcon, Loader2Icon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DesignSystemPicker } from "@/components/DesignSystemPicker";
import { DsAssetDetail } from "@/components/design-system/DsAssetDetail";
import { DsAssetIndex } from "@/components/design-system/DsAssetIndex";
import {
  DsFoundationPages,
  flattenAndResolveTokens,
} from "@/components/design-system/DsFoundationPages";
import { DsSidebar } from "@/components/design-system/DsSidebar";
import type { AnyDsAsset, DsNavTarget } from "@/components/design-system/ds-types";
import { SandboxRenderer, type SandboxRendererHandle } from "@/components/SandboxRenderer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { resolveProjectEditId, useWorkbenchStore } from "@/store/workbench-store";
import type {
  DesignSystemSourceMeta,
  ProjectUpgradePreview,
  RenderTarget,
  ResolvedComponentItem,
  ResolvedDdrItem,
  ResolvedExemplarItem,
  ResolvedMotionItem,
  ResolvedPatternItem,
  ResolvedTokenSourceInfo,
  TokenExportFormat,
} from "../../../shared/ipc-types";

interface FullscreenPreviewState {
  title: string;
  subtitle?: string;
  mode: "component" | "present";
  source?: string;
  target: RenderTarget;
  isComponentKind: boolean;
}

export function DesignSystemView() {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    activeDraftId,
    projects,
    designSystems,
    dsInspection,
    projectResolvedDs,
    busy,
    exportTokens,
    exportProjectTokens,
    refreshDesignSystem,
    refreshProjectResolvedDs,
    bindProjectDesignSystem,
    unbindProjectDesignSystem,
    previewProjectDsUpgrade,
    upgradeProjectDesignSystem,
    ensureDesignSystemServerRunning,
    ensureServerRunning,
    servers,
  } = useWorkbenchStore();

  const isProjectMode = workspaceMode === "project";
  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const dsId = !isProjectMode ? (dsInspection?.id ?? null) : null;
  const dsServerKey = dsId ? `ds::${dsId}` : null;
  const dsServer = useMemo(
    () => (dsServerKey ? (servers.find((s) => s.alive && s.key === dsServerKey) ?? null) : null),
    [servers, dsServerKey],
  );
  const projectEditId = useMemo(
    () => resolveProjectEditId({ workspaceMode, activeDraftId }),
    [workspaceMode, activeDraftId],
  );
  const projectServer = useMemo(
    () =>
      isProjectMode && selectedProjectId
        ? (servers.find(
            (s) =>
              s.alive && s.projectId === selectedProjectId && s.draftId === (projectEditId ?? null),
          ) ?? null)
        : null,
    [isProjectMode, servers, selectedProjectId, projectEditId],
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
    if (isProjectMode) return projectResolvedDs?.components ?? [];
    if (!dsInspection) return [];
    return dsInspection.snapshot.components.map((c) => ({
      ...c,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allPatterns: ResolvedPatternItem[] = useMemo(() => {
    if (isProjectMode) return projectResolvedDs?.patterns ?? [];
    if (!dsInspection) return [];
    return dsInspection.snapshot.patterns.map((p) => ({
      ...p,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allExemplars: ResolvedExemplarItem[] = useMemo(() => {
    if (isProjectMode) return projectResolvedDs?.exemplars ?? [];
    if (!dsInspection) return [];
    return dsInspection.snapshot.exemplars.map((ex) => ({
      ...ex,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allMotions: ResolvedMotionItem[] = useMemo(() => {
    if (isProjectMode) return projectResolvedDs?.motions ?? [];
    if (!dsInspection) return [];
    return (dsInspection.snapshot.motions ?? []).map((m) => ({
      ...m,
      sourceId: dsInspection.id,
      sourceLabel: dsInspection.id,
      sourceKind: "local" as const,
    }));
  }, [isProjectMode, projectResolvedDs, dsInspection]);

  const allDdrs: ResolvedDdrItem[] = useMemo(() => {
    if (isProjectMode) return projectResolvedDs?.ddrs ?? [];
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

  const [navTarget, setNavTarget] = useState<DsNavTarget>({
    kind: "foundation",
    section: "overview",
  });
  const [sourceFilter, setSourceFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<TokenExportFormat>("css");
  const [exportedCode, setExportedCode] = useState("");

  const [upgradeDialog, setUpgradeDialog] = useState<{
    dsId: string;
    dsName: string;
    currentVersion: string;
    targetVersion: string;
    availableVersions: string[];
  } | null>(null);
  const [upgradePreview, setUpgradePreview] = useState<ProjectUpgradePreview | null>(null);
  const [upgradePreviewLoading, setUpgradePreviewLoading] = useState(false);
  const [upgradePreviewError, setUpgradePreviewError] = useState<string | null>(null);
  const [confirmUnbindDs, setConfirmUnbindDs] = useState<{ id: string; name: string } | null>(null);
  const [fullscreenPreview, setFullscreenPreview] = useState<FullscreenPreviewState | null>(null);
  const [fullscreenViewport, setFullscreenViewport] = useState<"fluid" | "1440" | "1280" | "390">(
    "fluid",
  );

  const sandboxRefs = useRef<Map<string, SandboxRendererHandle>>(new Map());
  const contentScrollRef = useRef<HTMLDivElement | null>(null);

  const registerSandboxRef = useCallback(
    (key: string) => (handle: SandboxRendererHandle | null) => {
      if (handle) sandboxRefs.current.set(key, handle);
      else sandboxRefs.current.delete(key);
    },
    [],
  );

  const handleSelectNav = useCallback((next: DsNavTarget) => {
    setNavTarget(next);
    const vp = contentScrollRef.current?.querySelector("[data-slot='scroll-area-viewport']");
    if (vp) vp.scrollTop = 0;
  }, []);

  // Live SSE auto-refresh when AI edits DS assets
  useEffect(() => {
    const isTagReadOnly = !isProjectMode && dsInspection?.source === "tag";
    if (!activeServerUrl || isTagReadOnly || typeof EventSource === "undefined") {
      return;
    }
    let timer: number | null = null;
    let cssOnlyPending = true;
    const es = new EventSource(`${activeServerUrl}/__murasaki/events`);
    const onChange = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data || "{}")) as { kind?: unknown };
        if (parsed.kind !== "css") cssOnlyPending = false;
      } catch {
        cssOnlyPending = false;
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        const reloadCssOnly = cssOnlyPending;
        cssOnlyPending = true;
        if (isProjectMode) void refreshProjectResolvedDs();
        else void refreshDesignSystem();
        for (const handle of sandboxRefs.current.values()) {
          if (reloadCssOnly) handle.reloadCss();
          else handle.reload();
        }
      }, 250);
    };
    es.addEventListener("change", onChange);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      es.removeEventListener("change", onChange);
      es.close();
    };
  }, [
    activeServerUrl,
    isProjectMode,
    dsInspection?.source,
    refreshDesignSystem,
    refreshProjectResolvedDs,
  ]);

  useEffect(() => {
    if (!upgradeDialog || !selectedProjectId || !upgradeDialog.targetVersion) {
      setUpgradePreview(null);
      setUpgradePreviewError(null);
      return;
    }
    let cancelled = false;
    setUpgradePreviewLoading(true);
    setUpgradePreviewError(null);
    void previewProjectDsUpgrade(selectedProjectId, upgradeDialog.targetVersion, upgradeDialog.dsId)
      .then((res) => {
        if (!cancelled) setUpgradePreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setUpgradePreview(null);
          setUpgradePreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setUpgradePreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [upgradeDialog, selectedProjectId, previewProjectDsUpgrade]);

  useEffect(() => {
    if (sourceFilter !== "ALL" && !sources.some((s) => s.id === sourceFilter)) {
      setSourceFilter("ALL");
    }
  }, [sources, sourceFilter]);

  const filteredComponents = useMemo(
    () =>
      sourceFilter === "ALL"
        ? allComponents
        : allComponents.filter((c) => c.sourceId === sourceFilter),
    [allComponents, sourceFilter],
  );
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
  const filteredMotions = useMemo(
    () =>
      sourceFilter === "ALL" ? allMotions : allMotions.filter((m) => m.sourceId === sourceFilter),
    [allMotions, sourceFilter],
  );

  const flatTokens = useMemo(() => {
    if (!snapshot) return [];
    const list = flattenAndResolveTokens(snapshot.tokens as Record<string, unknown>);
    if (sourceFilter === "ALL") return list;
    return list.filter((tk) => tokenSources[tk.path]?.sourceId === sourceFilter);
  }, [snapshot, sourceFilter, tokenSources]);

  useEffect(() => {
    if (!exportOpen) return;
    const runExport = isProjectMode ? exportProjectTokens : exportTokens;
    void runExport(exportFormat).then((code) => setExportedCode(code));
  }, [exportOpen, exportFormat, isProjectMode, exportProjectTokens, exportTokens]);

  const activeAsset: AnyDsAsset | null = useMemo(() => {
    if (navTarget.kind !== "asset") return null;
    if (navTarget.module === "components") {
      const found = allComponents.find(
        (c) => c.sourceId === navTarget.sourceId && c.id === navTarget.id,
      );
      return found ? { module: "components", item: found } : null;
    }
    if (navTarget.module === "patterns") {
      const found = allPatterns.find(
        (p) => p.sourceId === navTarget.sourceId && p.id === navTarget.id,
      );
      return found ? { module: "patterns", item: found } : null;
    }
    if (navTarget.module === "exemplars") {
      const found = allExemplars.find(
        (e) => e.sourceId === navTarget.sourceId && e.id === navTarget.id,
      );
      return found ? { module: "exemplars", item: found } : null;
    }
    const found = allMotions.find(
      (m) => m.sourceId === navTarget.sourceId && m.id === navTarget.id,
    );
    return found ? { module: "motions", item: found } : null;
  }, [navTarget, allComponents, allPatterns, allExemplars, allMotions]);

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
        <div className="flex max-w-sm flex-col items-center gap-3">
          <BookOpenIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("ds.noBoundDsTitle")}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("ds.noBoundDsDesc")}</p>
          {selectedProjectId &&
            designSystems.some((d) => (d.versions?.length ?? 0) > 0 || d.currentVersion) && (
              <div className="pt-1">
                <DesignSystemPicker
                  designSystems={designSystems}
                  value={null}
                  onChange={(next) => {
                    if (next) {
                      void bindProjectDesignSystem(selectedProjectId, next.id, next.version);
                    }
                  }}
                  placeholder={t("ds.bindDsAction")}
                  side="bottom"
                  align="start"
                  disabled={busy}
                />
              </div>
            )}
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
  const headerTitle = isProjectMode
    ? (activeProject?.name ?? snapshot.manifest.name)
    : snapshot.manifest.name;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Unified Collapsible Tree Sidebar */}
      <DsSidebar
        target={navTarget}
        onSelect={handleSelectNav}
        search={searchQuery}
        onSearchChange={setSearchQuery}
        components={filteredComponents}
        patterns={filteredPatterns}
        exemplars={filteredExemplars}
        motions={filteredMotions}
        ddrs={allDdrs}
        experimentsCount={snapshot.experiments?.length ?? 0}
        showSourceBadges={showSourceBadges}
        onOpenExport={() => setExportOpen(true)}
      />

      {/* Main Content Stage */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel">
        {/* Quiet Compact Context Bar */}
        <div className="shrink-0 border-b border-border/45 px-7 py-2.5">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                  {headerTitle}
                </h1>
                {!isProjectMode && dsInspection && (
                  <span className="max-w-[240px] truncate rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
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

            {isProjectMode && selectedProjectId && (
              <div className="flex flex-wrap items-center gap-2">
                {(activeProject?.designSystems ?? []).map((ref) => {
                  const upstream = designSystems.find((d) => d.id === ref.id);
                  const versions =
                    upstream?.versions && upstream.versions.length > 0
                      ? upstream.versions
                      : upstream?.currentVersion
                        ? [upstream.currentVersion]
                        : [];
                  const latestVersion = versions[0];
                  const hasUpgrade = Boolean(latestVersion && latestVersion !== ref.version);
                  const otherVersions = versions.filter((v) => v !== ref.version);
                  const swatch = upstream?.previewColors?.[0];

                  return (
                    <div
                      key={ref.id}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border bg-background px-2 text-xs"
                    >
                      {swatch && (
                        <span
                          style={{ backgroundColor: swatch }}
                          className="size-2 shrink-0 rounded-full ring-1 ring-border"
                        />
                      )}
                      <span className="font-medium text-foreground">
                        {upstream?.name ?? ref.id}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        v{ref.version}
                      </span>
                      {otherVersions.length > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setUpgradeDialog({
                              dsId: ref.id,
                              dsName: upstream?.name ?? ref.id,
                              currentVersion: ref.version,
                              targetVersion:
                                hasUpgrade && latestVersion
                                  ? latestVersion
                                  : (otherVersions[0] ?? ref.version),
                              availableVersions: otherVersions,
                            })
                          }
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors",
                            hasUpgrade
                              ? "bg-primary/10 text-primary hover:bg-primary/20"
                              : "text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          {hasUpgrade && <ArrowUpCircleIcon className="size-3" />}
                          <span>
                            {hasUpgrade && latestVersion
                              ? t("ds.upgradeToVersion", { version: latestVersion })
                              : t("ds.switchVersionAction")}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        title={t("project.unbindDsAction")}
                        onClick={() =>
                          setConfirmUnbindDs({
                            id: ref.id,
                            name: upstream?.name ?? ref.id,
                          })
                        }
                        className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                  );
                })}
                {designSystems.some(
                  (ds) =>
                    !(activeProject?.designSystems ?? []).some((ref) => ref.id === ds.id) &&
                    ((ds.versions?.length ?? 0) > 0 || Boolean(ds.currentVersion)),
                ) && (
                  <DesignSystemPicker
                    designSystems={designSystems}
                    excludeIds={(activeProject?.designSystems ?? []).map((r) => r.id)}
                    value={null}
                    onChange={(next) => {
                      if (next) {
                        void bindProjectDesignSystem(selectedProjectId, next.id, next.version);
                      }
                    }}
                    placeholder={t("ds.bindDsAction")}
                    triggerClassName="h-7 min-w-0"
                    disabled={busy}
                  />
                )}
              </div>
            )}

            {showSourceFilter && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSourceFilter("ALL")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11.5px] transition-colors",
                    sourceFilter === "ALL"
                      ? "border-foreground/20 bg-foreground font-medium text-background"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{t("ds.sourceAll")}</span>
                  <span className="font-mono text-[10.5px] opacity-75">{allComponents.length}</span>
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
                        "inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11.5px] transition-colors",
                        active
                          ? "border-foreground/20 bg-foreground font-medium text-background"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className={src.kind === "upstream" ? "font-mono text-[11px]" : ""}>
                        {label}
                      </span>
                      <span className="font-mono text-[10.5px] opacity-75">
                        {src.componentCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <ScrollArea ref={contentScrollRef} className="min-h-0 flex-1">
          <div className="flex flex-col px-8 py-6">
            {navTarget.kind === "foundation" && (
              <DsFoundationPages
                section={navTarget.section}
                snapshot={snapshot}
                flatTokens={flatTokens}
                tokenSources={tokenSources}
                showSourceBadges={showSourceBadges}
                components={filteredComponents}
                onNavigate={handleSelectNav}
                onOpenExport={() => setExportOpen(true)}
              />
            )}

            {navTarget.kind === "module-index" && (
              <DsAssetIndex
                module={navTarget.module}
                components={filteredComponents}
                patterns={filteredPatterns}
                exemplars={filteredExemplars}
                motions={filteredMotions}
                activeServerUrl={activeServerUrl}
                isProjectMode={isProjectMode}
                showSourceBadges={showSourceBadges}
                onSelect={handleSelectNav}
              />
            )}

            {navTarget.kind === "asset" && activeAsset && (
              <DsAssetDetail
                asset={activeAsset}
                activeServerUrl={activeServerUrl}
                isProjectMode={isProjectMode}
                projectId={selectedProjectId}
                dsId={dsId}
                dsVersion={dsInspection?.version ?? undefined}
                showSourceBadges={showSourceBadges}
                allComponents={allComponents}
                allPatterns={allPatterns}
                allExemplars={allExemplars}
                allMotions={allMotions}
                registerSandboxRef={registerSandboxRef}
                onNavigate={handleSelectNav}
                onOpenFullscreen={(payload) => {
                  setFullscreenViewport("fluid");
                  setFullscreenPreview(payload);
                }}
              />
            )}

            {navTarget.kind === "governance" && navTarget.section === "ddr" && (
              <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5 pt-4 pb-16">
                <div>
                  <h2 className="text-[24px] leading-8 font-semibold tracking-[-0.025em] text-foreground">
                    {t("ds.navDdr")}
                  </h2>
                  <p className="mt-1 text-[14px] text-muted-foreground">
                    Agent 沉淀的设计决策记忆，可随时移除过时条目。
                  </p>
                </div>

                <div className="studio-spec-list">
                  {allDdrs.length === 0 ? (
                    <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">
                      {t("ds.noDdrsMatch")}
                    </div>
                  ) : (
                    allDdrs.map((ddr) => (
                      <div
                        key={`${ddr.sourceId}:${ddr.id}`}
                        className="studio-spec-row group flex flex-col gap-1.5 px-4 py-3.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-baseline gap-2">
                            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
                              {ddr.id}
                            </span>
                            <span className="text-[13.5px] font-medium text-foreground">
                              {ddr.title}
                            </span>
                          </div>
                          {!isProjectMode && !isTagSnapshot && dsId && (
                            <button
                              type="button"
                              aria-label={`Delete ${ddr.id}`}
                              onClick={() => {
                                void window.murasaki.ds
                                  .deleteDdr(dsId, ddr.id)
                                  .then(() => refreshDesignSystem(dsId, undefined));
                              }}
                              className="shrink-0 rounded-md px-2 py-0.5 text-[11.5px] text-muted-foreground opacity-0 transition-all hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              删除
                            </button>
                          )}
                        </div>
                        <p className="text-[13px] leading-relaxed text-foreground/90">
                          {ddr.decision}
                        </p>
                        {ddr.rationale && (
                          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                            {ddr.rationale}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {navTarget.kind === "governance" && navTarget.section === "experiments" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col divide-y rounded-xl border bg-background">
                  {!snapshot.experiments || snapshot.experiments.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      {t("ds.noExperiments")}
                    </div>
                  ) : (
                    snapshot.experiments.map((ex) => (
                      <div key={ex.id} className="flex flex-col gap-1 p-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{ex.title}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {ex.page} · {ex.reuseCount}x
                          </Badge>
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
      </div>

      {/* Fullscreen Sandbox Preview Modal */}
      <Dialog
        open={Boolean(fullscreenPreview)}
        onOpenChange={(open) => {
          if (!open) setFullscreenPreview(null);
        }}
      >
        <DialogContent className="flex h-[90vh] w-[94vw] max-w-[94vw] flex-col gap-0 overflow-hidden p-0">
          {fullscreenPreview && (
            <>
              <div className="flex shrink-0 items-center justify-between gap-3 border-b bg-card px-5 py-3 pr-12">
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <DialogTitle className="truncate text-sm font-semibold text-foreground">
                    {fullscreenPreview.title}
                  </DialogTitle>
                  {fullscreenPreview.subtitle && (
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {fullscreenPreview.subtitle}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {!fullscreenPreview.isComponentKind && (
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      spacing={0}
                      value={fullscreenViewport}
                      onValueChange={(v) => {
                        if (v) {
                          setFullscreenViewport(v as "fluid" | "1440" | "1280" | "390");
                        }
                      }}
                    >
                      <ToggleGroupItem value="fluid" className="h-7 px-2.5 text-xs">
                        {t("ds.viewportFluid")}
                      </ToggleGroupItem>
                      <ToggleGroupItem value="1440" className="h-7 px-2 font-mono text-xs">
                        1440
                      </ToggleGroupItem>
                      <ToggleGroupItem value="1280" className="h-7 px-2 font-mono text-xs">
                        1280
                      </ToggleGroupItem>
                      <ToggleGroupItem value="390" className="h-7 px-2 font-mono text-xs">
                        390
                      </ToggleGroupItem>
                    </ToggleGroup>
                  )}
                </div>
              </div>
              <div
                className={cn(
                  "flex min-h-0 flex-1 overflow-auto",
                  !fullscreenPreview.isComponentKind && fullscreenViewport !== "fluid"
                    ? "justify-center bg-muted/40 p-4"
                    : "bg-background",
                )}
              >
                {activeServerUrl && (
                  <div
                    style={
                      !fullscreenPreview.isComponentKind && fullscreenViewport !== "fluid"
                        ? { width: Number(fullscreenViewport), maxWidth: "100%" }
                        : undefined
                    }
                    className={cn(
                      "h-full",
                      !fullscreenPreview.isComponentKind && fullscreenViewport !== "fluid"
                        ? "overflow-hidden rounded-xl border bg-background shadow-sm"
                        : "w-full",
                    )}
                  >
                    <SandboxRenderer
                      ref={registerSandboxRef("fullscreen")}
                      key={`fullscreen:${fullscreenPreview.source ?? "ds"}:${fullscreenPreview.target.file}:${fullscreenPreview.target.export ?? ""}`}
                      serverUrl={activeServerUrl}
                      source={fullscreenPreview.source}
                      target={fullscreenPreview.target}
                      mode={fullscreenPreview.mode}
                      label={fullscreenPreview.title}
                      title={fullscreenPreview.title}
                      interactive
                      className="h-full w-full border-0"
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Upgrade / Switch Bound Design System Version Modal */}
      <Dialog
        open={Boolean(upgradeDialog)}
        onOpenChange={(open) => !open && setUpgradeDialog(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t("ds.upgradeModalTitle", { name: upgradeDialog?.dsName ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("ds.upgradeModalDesc", {
                current: upgradeDialog?.currentVersion ?? "",
                target: upgradeDialog?.targetVersion ?? "",
              })}
            </DialogDescription>
          </DialogHeader>

          {upgradeDialog && (
            <div className="flex flex-col gap-4 text-xs">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2">
                <span className="text-muted-foreground">{t("ds.upgradeTargetLabel")}</span>
                <Select
                  value={upgradeDialog.targetVersion}
                  onValueChange={(nextVer) =>
                    setUpgradeDialog((prev) => (prev ? { ...prev, targetVersion: nextVer } : null))
                  }
                >
                  <SelectTrigger size="sm" className="h-7 w-36 font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {upgradeDialog.availableVersions.map((ver) => (
                        <SelectItem key={ver} value={ver} className="font-mono text-xs">
                          v{ver}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              {upgradePreviewLoading ? (
                <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>{t("common.loading")}</span>
                </div>
              ) : upgradePreviewError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-destructive">
                  {upgradePreviewError}
                </div>
              ) : upgradePreview ? (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg border bg-card p-2.5">
                      <div className="text-[11px] text-muted-foreground">{t("ds.navTokens")}</div>
                      <div className="mt-1 font-mono text-xs font-medium text-foreground">
                        +{upgradePreview.diff.tokens.added.length} / ~
                        {upgradePreview.diff.tokens.changed.length} / -
                        {upgradePreview.diff.tokens.removed.length}
                      </div>
                    </div>
                    <div className="rounded-lg border bg-card p-2.5">
                      <div className="text-[11px] text-muted-foreground">
                        {t("ds.navComponents")}
                      </div>
                      <div className="mt-1 font-mono text-xs font-medium text-foreground">
                        +{upgradePreview.diff.components.added.length} / ~
                        {upgradePreview.diff.components.changed.length} / -
                        {upgradePreview.diff.components.removed.length}
                      </div>
                    </div>
                    <div className="rounded-lg border bg-card p-2.5">
                      <div className="text-[11px] text-muted-foreground">{t("ds.navPatterns")}</div>
                      <div className="mt-1 font-mono text-xs font-medium text-foreground">
                        +{upgradePreview.diff.patterns.added.length} / ~
                        {upgradePreview.diff.patterns.changed.length} / -
                        {upgradePreview.diff.patterns.removed.length}
                      </div>
                    </div>
                  </div>

                  {upgradePreview.affectedPages.length > 0 ? (
                    <div className="rounded-lg border bg-amber-500/10 p-3">
                      <div className="font-medium text-foreground">
                        {t("ds.upgradeAffectedPages", {
                          count: upgradePreview.affectedPages.length,
                        })}
                      </div>
                      <ul className="mt-1.5 flex max-h-32 flex-col gap-1 overflow-y-auto text-[11px] text-muted-foreground">
                        {upgradePreview.affectedPages.map((pg) => (
                          <li key={pg.page} className="font-mono">
                            {pg.page} — {pg.reasons.join("; ")}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="rounded-lg border bg-muted/30 px-3 py-2 text-muted-foreground">
                      {t("ds.upgradeNoAffectedPages")}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setUpgradeDialog(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={busy || !upgradeDialog || !selectedProjectId || upgradePreviewLoading}
              onClick={async () => {
                if (!upgradeDialog || !selectedProjectId) return;
                const res = await upgradeProjectDesignSystem(
                  selectedProjectId,
                  upgradeDialog.targetVersion,
                  upgradeDialog.dsId,
                );
                if (res) setUpgradeDialog(null);
              }}
            >
              {t("ds.upgradeConfirmBtn")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Multi-Platform Token Export Modal */}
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
          <div className="max-h-[48vh] w-full min-w-0 overflow-auto rounded-lg border bg-muted/40 p-3">
            <pre
              data-selectable="true"
              className="w-max min-w-full font-mono text-[11px] leading-relaxed select-text"
            >
              {exportedCode}
            </pre>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(confirmUnbindDs)}
        onOpenChange={(open) => {
          if (!open) setConfirmUnbindDs(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("ds.confirmUnbindTitle", { name: confirmUnbindDs?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("ds.confirmUnbindDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!confirmUnbindDs) return;
                const targetId = confirmUnbindDs.id;
                setConfirmUnbindDs(null);
                void unbindProjectDesignSystem(targetId);
              }}
            >
              {t("ds.confirmUnbindAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
