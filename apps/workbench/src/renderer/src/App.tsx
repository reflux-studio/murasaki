import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BookOpenIcon,
  BoxIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  HistoryIcon,
  PanelLeftIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AcpSidebar } from "@/components/AcpSidebar";
import { MurasakiLogo } from "@/components/BrandIcons";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { TimelineDrawer } from "@/components/TimelineDrawer";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  applyThemePreference,
  useWorkbenchStore,
  type WorkbenchTab,
} from "@/store/workbench-store";
import { CanvasPreviewView } from "@/views/CanvasPreviewView";
import { DesignSystemView } from "@/views/DesignSystemView";
import { SettingsView } from "@/views/SettingsView";
import { StudioHomeView } from "@/views/StudioHomeView";

export function App() {
  const { t } = useI18n();
  const {
    busy,
    errorMessage,
    statusBanner,
    activeTab,
    workspaceMode,
    sidebarOpen,
    settingsOpen,
    designSystems,
    selectedDsId,
    selectedDsVersion,
    dsVersions,
    projects,
    selectedProjectId,
    projectResolvedDs,
    activeDraftId,
    assetVersions,
    timeline,
    timelineOpen,
    timelineBusy,
    acpSessions,
    settings,
    systemInfo,
    clearMessages,
    setActiveTab,
    setSidebarOpen,
    setSettingsOpen,
    setTimelineOpen,
    refreshTimeline,
    restoreTimelineSnapshot,
    forkTimelineSnapshot,
    bootstrapAll,
    refreshDesignSystem,
    openProjectWorkspace,
    openDesignSystemWorkspace,
    trashDesignSystem,
    restoreDesignSystem,
    trashProject,
    unbindProjectDesignSystem,
    rebindProjectDesignSystem,
    handleTimelineChangedEvent,
    handleAcpEvent,
  } = useWorkbenchStore();

  const [dismissedDetachedKey, setDismissedDetachedKey] = useState<string | null>(null);
  const [confirmTrashAsset, setConfirmTrashAsset] = useState<{
    kind: "project" | "design-system";
    id: string;
    name: string;
  } | null>(null);
  const [confirmUnbindRefs, setConfirmUnbindRefs] = useState<string[] | null>(null);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage?.getItem("murasaki.sidebarWidth"));
      if (Number.isFinite(saved) && saved >= 300 && saved <= 680) return saved;
    } catch {
      // ignore storage errors
    }
    return 380;
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const startSidebarResize = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.detail >= 2) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    let moved = false;

    const onMove = (moveEv: PointerEvent) => {
      if (!moved && Math.abs(moveEv.clientX - startX) < 3) return;
      if (!moved) {
        moved = true;
        setResizingSidebar(true);
      }
      const next = Math.max(300, Math.min(680, Math.round(startWidth + (moveEv.clientX - startX))));
      setSidebarWidth(next);
    };
    const onUp = (upEv: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (moved) {
        setResizingSidebar(false);
        const finalWidth = Math.max(
          300,
          Math.min(680, Math.round(startWidth + (upEv.clientX - startX))),
        );
        setSidebarWidth(finalWidth);
        try {
          window.localStorage?.setItem("murasaki.sidebarWidth", String(finalWidth));
        } catch {
          // ignore storage errors
        }
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  useEffect(() => {
    void bootstrapAll();
    const unsubAcp = window.murasaki.acp.onEvent((ev) => {
      handleAcpEvent(ev);
    });
    const unsubComments =
      typeof window.murasaki.comments.onChanged === "function"
        ? window.murasaki.comments.onChanged((ev) => {
            void useWorkbenchStore.getState().refreshComments(ev.projectId, ev.draftId);
          })
        : () => undefined;
    const unsubTimelineChanged =
      typeof window.murasaki.timeline?.onChanged === "function"
        ? window.murasaki.timeline.onChanged((ev) => {
            void handleTimelineChangedEvent(ev);
          })
        : () => undefined;
    return () => {
      unsubAcp();
      unsubComments();
      unsubTimelineChanged();
    };
  }, [bootstrapAll, handleAcpEvent, handleTimelineChangedEvent]);

  useEffect(() => {
    applyThemePreference(settings.theme);
    if (settings.theme !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyThemePreference("system");
    mq.addEventListener("change", listener);
    return () => {
      mq.removeEventListener("change", listener);
    };
  }, [settings.theme]);

  // Global Studio Keyboard Shortcuts (⌘,, ⌘\, ⌘J, 1/2/3)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && useWorkbenchStore.getState().settingsOpen) {
        if (!document.querySelector("[role='dialog']")) {
          e.preventDefault();
          setSettingsOpen(false);
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(!useWorkbenchStore.getState().settingsOpen);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "\\" || e.key.toLowerCase() === "j")) {
        e.preventDefault();
        setSidebarOpen(!useWorkbenchStore.getState().sidebarOpen);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      const st = useWorkbenchStore.getState();
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (st.workspaceMode === "project") {
          if (e.key === "1") setActiveTab("canvas");
          else if (e.key === "2") setActiveTab("design-system");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setSettingsOpen, setSidebarOpen, setActiveTab]);

  useEffect(() => {
    if (errorMessage) {
      toast.error(errorMessage);
      clearMessages();
      return;
    }
    if (statusBanner) {
      toast.success(statusBanner);
      clearMessages();
    }
  }, [errorMessage, statusBanner, clearMessages]);

  const activeProject = projects.find((p) => p.id === selectedProjectId);
  const activeDs = designSystems.find((d) => d.id === selectedDsId);
  const resolvedTheme: "light" | "dark" =
    settings.theme === "dark"
      ? "dark"
      : settings.theme === "light"
        ? "light"
        : typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
  const isMac =
    systemInfo?.platform === "darwin" || navigator.platform.toLowerCase().includes("mac");
  const isHome = activeTab === "home" || workspaceMode === "home";
  const isStandaloneDs = workspaceMode === "design-system";

  const viewTitleLabel =
    activeTab === "canvas"
      ? t("nav.canvas")
      : activeTab === "design-system"
        ? t("nav.designSystem")
        : t("nav.review");

  return (
    <TooltipProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        {/* Integrated 44px Studio Top Bar (macOS hiddenInset drag region) */}
        <header
          className={cn(
            "app-drag-region relative flex h-11 shrink-0 items-center justify-between gap-3 bg-background pr-3",
            isMac ? "pl-[92px]" : "pl-3",
          )}
        >
          {/* Left: Home / Workspace / Settings Breadcrumb */}
          <div className="app-no-drag flex min-w-0 items-center gap-1.5">
            {settingsOpen ? (
              <div className="flex items-center gap-2 text-[13px]">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  title={t("settings.backToWorkbench")}
                  className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeftIcon className="size-3.5" />
                  <span>{t("settings.backToWorkbench")}</span>
                </button>
                <span className="text-muted-foreground/45">/</span>
                <span className="font-medium text-foreground">{t("settings.title")}</span>
              </div>
            ) : isHome ? (
              <div className="flex items-center gap-2 text-[13px]">
                <MurasakiLogo data-murasaki-logo className="size-5 shrink-0" />
                <span className="font-semibold tracking-tight text-foreground">Murasaki</span>
                <span className="text-muted-foreground/45">/</span>
                <span className="text-muted-foreground">{t("nav.workspace")}</span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(!sidebarOpen)}
                  title={sidebarOpen ? t("nav.hideAgentPanel") : t("nav.showAgentPanel")}
                  aria-pressed={sidebarOpen}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-md transition-colors",
                    sidebarOpen
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <PanelLeftIcon className="size-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("home")}
                  title={t("nav.backToHome")}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeftIcon className="size-3.5" />
                </button>

                {isStandaloneDs ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex h-7 max-w-80 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors hover:bg-accent"
                      >
                        <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium text-foreground">
                          {activeDs?.name ?? t("nav.designSystemFallback")}
                        </span>
                        {selectedDsVersion && (
                          <>
                            <span className="text-muted-foreground/45">/</span>
                            <span className="truncate text-[13px] text-muted-foreground">
                              v{selectedDsVersion}
                            </span>
                          </>
                        )}
                        <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-68">
                      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                        {t("nav.designSystems")}
                      </DropdownMenuLabel>
                      {designSystems.map((ds) => (
                        <DropdownMenuItem
                          key={ds.id}
                          onClick={() => void openDesignSystemWorkspace(ds.id)}
                          className="justify-between text-[13px]"
                        >
                          <span className="truncate">{ds.name}</span>
                          {ds.id === selectedDsId && <CheckIcon className="size-3.5" />}
                        </DropdownMenuItem>
                      ))}
                      {selectedDsId && (
                        <>
                          {dsVersions.length > 0 && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                                {t("nav.versionHistory")}
                              </DropdownMenuLabel>
                              {dsVersions.map((v) => (
                                <DropdownMenuItem
                                  key={v.tag}
                                  onClick={() => void refreshDesignSystem(selectedDsId, v.version)}
                                  className="justify-between font-mono text-[13px]"
                                >
                                  <span>{v.tag}</span>
                                  {!activeDraftId && selectedDsVersion === v.version && (
                                    <CheckIcon className="size-3.5" />
                                  )}
                                </DropdownMenuItem>
                              ))}
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() =>
                              requestAnimationFrame(() =>
                                setConfirmTrashAsset({
                                  kind: "design-system",
                                  id: selectedDsId,
                                  name: activeDs?.name ?? selectedDsId,
                                }),
                              )
                            }
                            className="text-[13px] text-destructive focus:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            {t("nav.trashCurrentDs")}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex h-7 max-w-80 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors hover:bg-accent"
                      >
                        <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium text-foreground">
                          {activeProject?.name ?? t("nav.noProject")}
                        </span>
                        <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-68">
                      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                        {t("nav.projects")}
                      </DropdownMenuLabel>
                      {projects.map((p) => (
                        <DropdownMenuItem
                          key={p.id}
                          onClick={() => void openProjectWorkspace(p.id)}
                          className="justify-between text-[13px]"
                        >
                          <span className="truncate">{p.name}</span>
                          {p.id === selectedProjectId && <CheckIcon className="size-3.5" />}
                        </DropdownMenuItem>
                      ))}

                      {selectedProjectId && (
                        <>
                          {assetVersions.length > 0 && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                                {t("nav.versionHistory")}
                              </DropdownMenuLabel>
                              {assetVersions
                                .slice(-6)
                                .reverse()
                                .map((v) => (
                                  <DropdownMenuItem
                                    key={v.tag}
                                    disabled
                                    className="justify-between font-mono text-[13px] opacity-70"
                                  >
                                    <span>{v.tag}</span>
                                    {v.notes && (
                                      <span className="max-w-32 truncate font-sans text-[11px]">
                                        {v.notes}
                                      </span>
                                    )}
                                  </DropdownMenuItem>
                                ))}
                            </>
                          )}

                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() =>
                              requestAnimationFrame(() =>
                                setConfirmTrashAsset({
                                  kind: "project",
                                  id: selectedProjectId,
                                  name: activeProject?.name ?? selectedProjectId,
                                }),
                              )
                            }
                            className="text-[13px] text-destructive focus:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            {t("nav.trashCurrentProject")}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
          </div>

          {/* Center: Minimal Segmented Workspace Switcher */}
          {!settingsOpen && !isHome && !isStandaloneDs && (
            <div className="app-no-drag absolute left-1/2 -translate-x-1/2">
              <div className="studio-segmented h-7">
                {(
                  [
                    { id: "canvas", label: t("nav.canvas") },
                    { id: "design-system", label: t("nav.designSystem") },
                  ] as Array<{ id: WorkbenchTab; label: string; badgeCount?: number }>
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-active={active}
                      onClick={() => setActiveTab(tab.id)}
                      className="studio-segmented-item inline-flex h-[22px] items-center gap-1 px-3 text-[12.5px]"
                    >
                      <span>{tab.label}</span>
                      {tab.badgeCount && tab.badgeCount > 0 ? (
                        <span className="inline-flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-medium text-primary-foreground">
                          {tab.badgeCount}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Right: Quiet Utilities (Timeline + Settings) */}
          <div className="app-no-drag flex shrink-0 items-center gap-1.5">
            {!isHome && !settingsOpen && (
              <button
                type="button"
                onClick={() => {
                  const next = !timelineOpen;
                  setTimelineOpen(next);
                  if (next) void refreshTimeline();
                }}
                aria-label="时间轴"
                title="线性时间轴与历史快照"
                className={cn(
                  "relative flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                  timelineOpen
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <HistoryIcon className="size-3.5" />
                <span>时间轴</span>
                {timeline?.hasUncommittedChanges && (
                  <span className="size-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen(!settingsOpen)}
              aria-label={t("nav.openSettings")}
              aria-pressed={settingsOpen}
              title={t("nav.settingsShortcut")}
              className={cn(
                "flex size-7 items-center justify-center rounded-md transition-colors",
                settingsOpen
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <SettingsIcon className="size-3.5" />
            </button>
          </div>
        </header>

        {/* Main Body: Dedicated Settings Page OR Studio Home OR Two-Pane Workspace */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary title={t("settings.title")}>
              <SettingsView />
            </ErrorBoundary>
          ) : isHome ? (
            <ErrorBoundary title={t("nav.studioHome")}>
              <StudioHomeView />
            </ErrorBoundary>
          ) : (
            <>
              {sidebarOpen && (
                <>
                  <AcpSidebar width={sidebarWidth} />
                  <hr
                    aria-orientation="vertical"
                    aria-valuenow={sidebarWidth}
                    aria-valuemin={300}
                    aria-valuemax={680}
                    tabIndex={0}
                    data-sidebar-resize-handle
                    title={t("acp.resizeSidebarTooltip")}
                    onPointerDown={startSidebarResize}
                    onDoubleClick={() => {
                      setSidebarWidth(380);
                      try {
                        window.localStorage?.setItem("murasaki.sidebarWidth", "380");
                      } catch {
                        // ignore
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowLeft") {
                        setSidebarWidth((w) => Math.max(300, w - 20));
                      } else if (e.key === "ArrowRight") {
                        setSidebarWidth((w) => Math.min(680, w + 20));
                      }
                    }}
                    className={cn(
                      "group relative z-20 m-0 h-full w-2 shrink-0 cursor-col-resize border-0 bg-transparent transition-colors after:absolute after:inset-y-3 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-transparent after:transition-colors hover:after:bg-foreground/20 focus-visible:outline-none focus-visible:after:bg-ring",
                      resizingSidebar && "after:bg-ring",
                    )}
                  />
                </>
              )}
              {resizingSidebar && (
                <div className="fixed inset-0 z-50 cursor-col-resize select-none" />
              )}
              <main
                className={cn(
                  "studio-panel mb-2 mr-2 flex min-w-0 flex-1 flex-col overflow-hidden",
                  !sidebarOpen && "ml-2",
                )}
              >
                {workspaceMode === "project" &&
                  projectResolvedDs &&
                  (() => {
                    const missing = projectResolvedDs.missingUpstreams ?? [];
                    const trashed = projectResolvedDs.trashedUpstreams ?? [];
                    const detached = projectResolvedDs.detachedUpstreams ?? [];
                    const releasedSystems = designSystems.filter((d) => d.currentVersion !== null);

                    if (missing.length > 0) {
                      const refsText = missing.map((r) => `${r.id}@${r.version}`).join(", ");
                      const primaryRef = missing[0];
                      return (
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-destructive/25 bg-destructive/10 px-4 py-1.5 text-xs text-foreground">
                          <div className="flex items-center gap-2">
                            <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" />
                            <span>{t("project.dsMissingBanner", { refs: refsText })}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {primaryRef && releasedSystems.length > 0 && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="xs" variant="outline" disabled={busy}>
                                    {t("project.rebindDsAction")}
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-56">
                                  {releasedSystems.map((ds) => (
                                    <DropdownMenuItem
                                      key={ds.id}
                                      onClick={() =>
                                        void rebindProjectDesignSystem(primaryRef.id, ds.id)
                                      }
                                      className="justify-between"
                                    >
                                      <span className="truncate">{ds.name}</span>
                                      <span className="font-mono text-[11px] text-muted-foreground">
                                        v{ds.currentVersion}
                                      </span>
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setConfirmUnbindRefs(missing.map((r) => r.id))}
                            >
                              {t("project.unbindDsAction")}
                            </Button>
                          </div>
                        </div>
                      );
                    }

                    if (trashed.length > 0) {
                      const refsText = trashed.map((r) => `${r.id}@${r.version}`).join(", ");
                      const primaryRef = trashed[0];
                      return (
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5 text-xs text-foreground">
                          <div className="flex items-center gap-2">
                            <AlertCircleIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>{t("project.dsTrashedBanner", { refs: refsText })}</span>
                          </div>
                          {primaryRef && (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void restoreDesignSystem(primaryRef.id)}
                            >
                              {t("project.restoreDsAction")}
                            </Button>
                          )}
                        </div>
                      );
                    }

                    const detachedKey = `${selectedProjectId ?? ""}:${detached
                      .map((r) => `${r.id}@${r.version}`)
                      .join(",")}`;
                    if (detached.length > 0 && dismissedDetachedKey !== detachedKey) {
                      const refsText = detached.map((r) => `${r.id}@${r.version}`).join(", ");
                      const primaryRef = detached[0];
                      return (
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/60 px-4 py-1.5 text-xs text-muted-foreground">
                          <div className="flex items-center gap-2">
                            <AlertCircleIcon className="size-3.5 shrink-0" />
                            <span>{t("project.dsDetachedBanner", { refs: refsText })}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {primaryRef && releasedSystems.length > 0 && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="xs" variant="outline" disabled={busy}>
                                    {t("project.rebindDsAction")}
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-56">
                                  {releasedSystems.map((ds) => (
                                    <DropdownMenuItem
                                      key={ds.id}
                                      onClick={() =>
                                        void rebindProjectDesignSystem(primaryRef.id, ds.id)
                                      }
                                      className="justify-between"
                                    >
                                      <span className="truncate">{ds.name}</span>
                                      <span className="font-mono text-[11px] text-muted-foreground">
                                        v{ds.currentVersion}
                                      </span>
                                    </DropdownMenuItem>
                                  ))}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                            {primaryRef && (
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setConfirmUnbindRefs([primaryRef.id])}
                              >
                                {t("project.unbindDsAction")}
                              </Button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDismissedDetachedKey(detachedKey)}
                              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                            >
                              <XIcon className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return null;
                  })()}
                <ErrorBoundary
                  key={activeTab}
                  resetKey={activeTab}
                  title={t("errorBoundary.viewTitle", { view: viewTitleLabel })}
                >
                  {activeTab === "canvas" && <CanvasPreviewView />}
                  {activeTab === "design-system" && <DesignSystemView />}
                </ErrorBoundary>
                <TimelineDrawer
                  open={timelineOpen}
                  onOpenChange={setTimelineOpen}
                  timeline={timeline}
                  loading={timelineBusy}
                  isTurnBusy={Object.values(acpSessions).some((s) => s.isRunning)}
                  onRestore={async (entry) => {
                    await restoreTimelineSnapshot(entry.ref);
                  }}
                  onFork={async (entry) => {
                    await forkTimelineSnapshot(entry.ref);
                  }}
                />
              </main>
            </>
          )}
        </div>

        {/* Confirm Trash Project / DesignSystem */}
        <AlertDialog
          open={Boolean(confirmTrashAsset)}
          onOpenChange={(open) => {
            if (!open) setConfirmTrashAsset(null);
          }}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("home.confirmTrashTitle", { name: confirmTrashAsset?.name ?? "" })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {confirmTrashAsset?.kind === "project"
                  ? t("home.confirmTrashProjectDesc")
                  : t("home.confirmTrashDsDesc")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  if (!confirmTrashAsset) return;
                  const target = confirmTrashAsset;
                  setConfirmTrashAsset(null);
                  if (target.kind === "project") {
                    void trashProject(target.id);
                  } else {
                    void trashDesignSystem(target.id);
                  }
                }}
              >
                {t("home.confirmTrashAction")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Confirm Unbind DesignSystem from Banner */}
        <AlertDialog
          open={Boolean(confirmUnbindRefs && confirmUnbindRefs.length > 0)}
          onOpenChange={(open) => {
            if (!open) setConfirmUnbindRefs(null);
          }}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("ds.confirmUnbindTitle", { name: (confirmUnbindRefs ?? []).join(", ") })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t("ds.confirmUnbindDesc")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  const refs = confirmUnbindRefs ?? [];
                  setConfirmUnbindRefs(null);
                  void (async () => {
                    for (const refId of refs) {
                      await unbindProjectDesignSystem(refId);
                    }
                  })();
                }}
              >
                {t("ds.confirmUnbindAction")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <Toaster position="bottom-right" closeButton richColors theme={resolvedTheme} />
    </TooltipProvider>
  );
}
