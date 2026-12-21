import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BoxIcon,
  PanelLeftIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AcpSidebar } from "@/components/AcpSidebar";
import { MurasakiLogo } from "@/components/BrandIcons";
import { ErrorBoundary } from "@/components/ErrorBoundary";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { applyThemePreference, useWorkbenchStore } from "@/store/workbench-store";
import { CanvasPreviewView } from "@/views/CanvasPreviewView";
import { SettingsView } from "@/views/SettingsView";
import { StudioHomeView } from "@/views/StudioHomeView";
import { WorkspaceSettingsView } from "@/views/WorkspaceSettingsView";

export function App() {
  const { t } = useI18n();
  const {
    errorMessage,
    statusBanner,
    activeTab,
    presentationMode,
    sidebarOpen,
    settingsOpen,
    workspaceSettingsOpen,
    workspaceResolvedDs,
    registryDesignSystems,
    activeWorkspaceId,
    workspaces,
    workspaceInspection,
    timeline,
    settings,
    systemInfo,
    clearMessages,
    setActiveTab,
    setSidebarOpen,
    setSettingsOpen,
    setWorkspaceSettingsOpen,
    refreshTimeline,
    bootstrapAll,
    unbindDesignSystem,
    rebindDesignSystem,
    handleTimelineChangedEvent,
    handleAcpEvent,
  } = useWorkbenchStore();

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
            const st = useWorkbenchStore.getState();
            if (st.activeWorkspaceId === ev.workspaceId) {
              void st.refreshComments(ev.workspaceId);
            }
          })
        : () => undefined;
    const unsubTimelineChanged =
      typeof window.murasaki.timeline?.onChanged === "function"
        ? window.murasaki.timeline.onChanged((ev) => {
            void handleTimelineChangedEvent(ev);
          })
        : () => undefined;
    const unsubWorkspaceDelta =
      typeof window.murasaki.workspace?.onDelta === "function"
        ? window.murasaki.workspace.onDelta((ev) => {
            const st = useWorkbenchStore.getState();
            if (st.activeWorkspaceId !== ev.workspaceId) return;
            if (ev.bucket === "meta") {
              // Keep Home cards and topbar metadata fresh after workspace.json writes.
              void st.refreshTrash();
            }
          })
        : () => undefined;
    return () => {
      unsubAcp();
      unsubComments();
      unsubTimelineChanged();
      unsubWorkspaceDelta();
    };
  }, [bootstrapAll, handleAcpEvent, handleTimelineChangedEvent]);

  // Single main-process WorkspaceWatcher subscription for active workspace
  useEffect(() => {
    if (typeof window.murasaki.workspace?.watchStart !== "function") return;
    if (activeTab !== "canvas" || !activeWorkspaceId) return;
    const workspaceId = activeWorkspaceId;
    void window.murasaki.workspace.watchStart(workspaceId);
    return () => {
      void window.murasaki.workspace.watchStop(workspaceId);
    };
  }, [activeTab, activeWorkspaceId]);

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

  // Global Studio Keyboard Shortcuts (⌘,, ⌘\, etc.)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const state = useWorkbenchStore.getState();
        if (state.settingsOpen) {
          if (!document.querySelector("[role='dialog']")) {
            e.preventDefault();
            setSettingsOpen(false);
            return;
          }
        } else if (state.workspaceSettingsOpen) {
          if (!document.querySelector("[role='dialog']")) {
            e.preventDefault();
            setWorkspaceSettingsOpen(false);
            return;
          }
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
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setSettingsOpen, setSidebarOpen, setWorkspaceSettingsOpen]);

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

  const activeWorkspace =
    workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null;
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
  const isHome = activeTab === "home" || !activeWorkspaceId;
  const workspaceTitle =
    workspaceInspection?.manifest.name ?? activeWorkspace?.name ?? t("nav.noProject");

  const viewTitleLabel = activeTab === "canvas" ? t("nav.canvas") : t("nav.review");
  const missingUpstreams = workspaceResolvedDs?.missingUpstreams ?? [];
  const releasedSystems = registryDesignSystems.filter((ds) => Boolean(ds.latestVersion));

  return (
    <TooltipProvider>
      <div
        data-presentation-mode={presentationMode}
        className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground"
      >
        <header
          className={cn(
            "app-drag-region relative flex h-11 shrink-0 items-center justify-between gap-3 bg-background pr-3",
            isMac ? "pl-[92px]" : "pl-3",
          )}
        >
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
            ) : workspaceSettingsOpen ? (
              <div className="flex items-center gap-2 text-[13px]">
                <button
                  type="button"
                  onClick={() => setWorkspaceSettingsOpen(false)}
                  title={t("settings.backToWorkbench")}
                  className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ArrowLeftIcon className="size-3.5" />
                  <span>{t("settings.backToWorkbench")}</span>
                </button>
                <span className="text-muted-foreground/45">/</span>
                <span className="font-medium text-foreground">{t("workspaceSettings.title")}</span>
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

                <div className="flex h-7 max-w-80 items-center gap-1.5 rounded-md px-2 text-[13px]">
                  <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-foreground">{workspaceTitle}</span>
                </div>
              </>
            )}
          </div>

          <div className="app-no-drag flex shrink-0 items-center gap-1.5">
            {!isHome && !settingsOpen && (
              <button
                type="button"
                onClick={() => {
                  const next = !workspaceSettingsOpen;
                  setWorkspaceSettingsOpen(next);
                  if (next) void refreshTimeline();
                }}
                aria-label={t("workspaceSettings.title")}
                aria-pressed={workspaceSettingsOpen}
                title={t("workspaceSettings.desc")}
                className={cn(
                  "relative flex h-7 items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                  workspaceSettingsOpen
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <SlidersHorizontalIcon className="size-3.5" />
                <span>{t("workspaceSettings.title")}</span>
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

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {settingsOpen ? (
            <ErrorBoundary title={t("settings.title")}>
              <SettingsView />
            </ErrorBoundary>
          ) : workspaceSettingsOpen ? (
            <ErrorBoundary title={t("workspaceSettings.title")}>
              <WorkspaceSettingsView />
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
                {missingUpstreams.length > 0 && (
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-destructive/25 bg-destructive/10 px-4 py-1.5 text-xs text-foreground">
                    <div className="flex items-center gap-2">
                      <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" />
                      <span>
                        {t("project.dsMissingBanner", {
                          refs: missingUpstreams.map((r) => `${r.id}@${r.version}`).join(", "),
                        })}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {releasedSystems.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="xs" variant="outline">
                              {t("project.rebindDsAction")}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56">
                            {releasedSystems.map((ds) => (
                              <DropdownMenuItem
                                key={ds.dsId}
                                onClick={() =>
                                  void rebindDesignSystem(
                                    missingUpstreams[0]?.id ?? "",
                                    ds.dsId,
                                    ds.latestVersion ?? undefined,
                                  )
                                }
                                className="justify-between"
                              >
                                <span className="truncate">{ds.name}</span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  v{ds.latestVersion}
                                </span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setConfirmUnbindRefs(missingUpstreams.map((r) => r.id))}
                      >
                        {t("project.unbindDsAction")}
                      </Button>
                    </div>
                  </div>
                )}
                <ErrorBoundary
                  resetKey={`${activeWorkspaceId ?? ""}:${activeTab}`}
                  title={t("errorBoundary.viewTitle", { view: viewTitleLabel })}
                >
                  <CanvasPreviewView />
                </ErrorBoundary>
              </main>
            </>
          )}
        </div>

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
                      await unbindDesignSystem(refId);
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
