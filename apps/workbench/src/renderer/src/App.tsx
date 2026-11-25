import {
  AlertCircleIcon,
  ArrowLeftIcon,
  BookOpenIcon,
  BoxIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronsUpDownIcon,
  GitBranchIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AcpSidebar } from "@/components/AcpSidebar";
import { CommandPalette } from "@/components/CommandPalette";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SettingsModal } from "@/components/SettingsModal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { ReviewDiffView } from "@/views/ReviewDiffView";
import { StudioHomeView } from "@/views/StudioHomeView";

export function App() {
  const { t } = useI18n();
  const {
    busy,
    errorMessage,
    statusBanner,
    activeTab,
    sidebarOpen,
    designSystems,
    selectedDsId,
    selectedDsVersion,
    dsVersions,
    projects,
    selectedProjectId,
    drafts,
    activeDraftId,
    servers,
    settings,
    systemInfo,
    clearMessages,
    setActiveTab,
    setSidebarOpen,
    setSettingsOpen,
    setCommandPaletteOpen,
    bootstrapAll,
    refreshDesignSystem,
    openProjectWorkspace,
    initDesignSystem,
    releaseDesignSystem,
    initProject,
    createDraft,
    switchDraft,
    discardDraft,
    handleAcpEvent,
    handleBuildEvent,
  } = useWorkbenchStore();

  const [newDsOpen, setNewDsOpen] = useState(false);
  const [newDsId, setNewDsId] = useState("acme-ds");
  const [newDsName, setNewDsName] = useState("Acme Design System");
  const [autoReleaseInitial, setAutoReleaseInitial] = useState(settings.autoReleaseInitialDs);

  const [releaseOpen, setReleaseOpen] = useState(false);
  const [releaseBump, setReleaseBump] = useState<"patch" | "minor" | "major">("minor");
  const [releaseNotes, setReleaseNotes] = useState("DesignSystem milestone release");

  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjId, setNewProjId] = useState("crm-admin");
  const [newProjName, setNewProjName] = useState("CRM Admin Console");
  const [newProjDsId, setNewProjDsId] = useState<string>("");
  const [newProjDsVersion, setNewProjDsVersion] = useState<string>("");
  const [newProjDsReleases, setNewProjDsReleases] = useState<string[]>([]);

  const [newDraftOpen, setNewDraftOpen] = useState(false);
  const [newDraftId, setNewDraftId] = useState("req-11");
  const [newDraftTitle, setNewDraftTitle] = useState("Requirement 11 Drawer Flow");

  useEffect(() => {
    void bootstrapAll();
    const unsubAcp = window.palladio.acp.onEvent((ev) => {
      handleAcpEvent(ev);
    });
    const unsubBuild = window.palladio.runtime.onBuildEvent((ev) => {
      handleBuildEvent(ev);
    });
    return () => {
      unsubAcp();
      unsubBuild();
    };
  }, [bootstrapAll, handleAcpEvent, handleBuildEvent]);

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

  // Global Studio Keyboard Shortcuts (⌘K, ⌘,, ⌘\, ⌘J, 1/2/3)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(!useWorkbenchStore.getState().commandPaletteOpen);
        return;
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
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "z" &&
        useWorkbenchStore.getState().activeTab === "canvas"
      ) {
        e.preventDefault();
        if (e.shiftKey) {
          void useWorkbenchStore.getState().redoCanvas();
        } else {
          void useWorkbenchStore.getState().undoCanvas();
        }
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "y" &&
        useWorkbenchStore.getState().activeTab === "canvas"
      ) {
        e.preventDefault();
        void useWorkbenchStore.getState().redoCanvas();
        return;
      }
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        useWorkbenchStore.getState().activeTab !== "home"
      ) {
        if (e.key === "1") setActiveTab("canvas");
        else if (e.key === "2") setActiveTab("design-system");
        else if (e.key === "3") setActiveTab("review");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCommandPaletteOpen, setSettingsOpen, setSidebarOpen, setActiveTab]);

  useEffect(() => {
    if (!statusBanner || errorMessage) return;
    const timer = window.setTimeout(() => {
      clearMessages();
    }, 3600);
    return () => window.clearTimeout(timer);
  }, [statusBanner, errorMessage, clearMessages]);

  useEffect(() => {
    if (newDsOpen) {
      setAutoReleaseInitial(settings.autoReleaseInitialDs);
    }
  }, [newDsOpen, settings.autoReleaseInitialDs]);

  useEffect(() => {
    if (!newProjOpen) return;
    const fallbackDsId = selectedDsId ?? designSystems[0]?.id ?? "";
    setNewProjDsId((prev) =>
      prev && designSystems.some((d) => d.id === prev) ? prev : fallbackDsId,
    );
  }, [newProjOpen, selectedDsId, designSystems]);

  useEffect(() => {
    if (!newProjOpen || !newProjDsId) {
      setNewProjDsReleases([]);
      setNewProjDsVersion("");
      return;
    }
    let cancelled = false;
    void window.palladio.ds.listVersions(newProjDsId).then((list) => {
      if (cancelled) return;
      const versions = list.map((item) => item.version);
      setNewProjDsReleases(versions);
      setNewProjDsVersion(versions[versions.length - 1] ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [newProjOpen, newProjDsId]);

  const selectedModalDs = useMemo(
    () => designSystems.find((item) => item.id === newProjDsId),
    [designSystems, newProjDsId],
  );
  const needsInitialRelease = Boolean(
    selectedModalDs && selectedModalDs.currentVersion === null && newProjDsReleases.length === 0,
  );

  const activeProject = projects.find((p) => p.id === selectedProjectId);
  const activeDs = designSystems.find((d) => d.id === selectedDsId);
  const liveCount = servers.filter((s) => s.alive).length;
  const isMac =
    systemInfo?.platform === "darwin" || navigator.platform.toLowerCase().includes("mac");
  const isHome = activeTab === "home";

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
            "app-drag-region relative flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-card pr-3",
            isMac ? "pl-[92px]" : "pl-3",
          )}
        >
          {/* Left: Home / Workspace Breadcrumb */}
          <div className="app-no-drag flex min-w-0 items-center gap-1.5">
            {isHome ? (
              <div className="flex items-center gap-2 text-[13px]">
                <span className="flex size-5 items-center justify-center rounded-[5px] bg-foreground font-mono text-[11px] font-semibold text-background">
                  P
                </span>
                <span className="font-semibold tracking-tight text-foreground">Palladio</span>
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

                {activeTab === "design-system" ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex h-7 max-w-64 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors hover:bg-accent"
                      >
                        <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium text-foreground">
                          {activeDs?.name ?? t("nav.designSystemFallback")}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {selectedDsVersion ? `v${selectedDsVersion}` : t("common.working")}
                        </span>
                        <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-60">
                      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                        {t("nav.designSystems")}
                      </DropdownMenuLabel>
                      {designSystems.map((ds) => (
                        <DropdownMenuItem
                          key={ds.id}
                          onClick={() => void refreshDesignSystem(ds.id, undefined)}
                          className="justify-between"
                        >
                          <span className="truncate">{ds.name}</span>
                          {ds.id === selectedDsId && <CheckIcon className="size-3.5" />}
                        </DropdownMenuItem>
                      ))}
                      {selectedDsId && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                            {t("nav.versionSnapshot")}
                          </DropdownMenuLabel>
                          <DropdownMenuItem
                            onClick={() => void refreshDesignSystem(selectedDsId, undefined)}
                            className="justify-between"
                          >
                            <span>{t("nav.workingTreeLatest")}</span>
                            {!selectedDsVersion && <CheckIcon className="size-3.5" />}
                          </DropdownMenuItem>
                          {dsVersions.map((v) => (
                            <DropdownMenuItem
                              key={v.tag}
                              onClick={() => void refreshDesignSystem(selectedDsId, v.version)}
                              className="justify-between font-mono text-xs"
                            >
                              <span>{v.tag}</span>
                              {selectedDsVersion === v.version && (
                                <CheckIcon className="size-3.5" />
                              )}
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => requestAnimationFrame(() => setReleaseOpen(true))}
                          >
                            <TagIcon className="size-3.5" />
                            {t("nav.releaseSemverTag")}
                          </DropdownMenuItem>
                        </>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => requestAnimationFrame(() => setNewDsOpen(true))}
                      >
                        <PlusIcon className="size-3.5" />
                        {t("nav.newDesignSystemMenu")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="flex h-7 max-w-72 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors hover:bg-accent"
                      >
                        <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium text-foreground">
                          {activeProject?.name ?? t("nav.noProject")}
                        </span>
                        <span className="text-muted-foreground/45">/</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {activeDraftId ?? "main"}
                        </span>
                        <ChevronsUpDownIcon className="size-3 shrink-0 text-muted-foreground" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-64">
                      <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                        {t("nav.projects")}
                      </DropdownMenuLabel>
                      {projects.map((p) => (
                        <DropdownMenuItem
                          key={p.id}
                          onClick={() => void openProjectWorkspace(p.id)}
                          className="justify-between"
                        >
                          <span className="truncate">{p.name}</span>
                          {p.id === selectedProjectId && <CheckIcon className="size-3.5" />}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuItem
                        onSelect={() => requestAnimationFrame(() => setNewProjOpen(true))}
                      >
                        <PlusIcon className="size-3.5" />
                        {t("nav.newProjectMenu")}
                      </DropdownMenuItem>

                      {selectedProjectId && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                            {t("nav.isolatedDrafts", { count: drafts.length })}
                          </DropdownMenuLabel>
                          {drafts.map((d) => (
                            <DropdownMenuItem
                              key={d.id}
                              onClick={() => void switchDraft(d.id)}
                              className="justify-between"
                            >
                              <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-xs">
                                <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">{d.id}</span>
                              </span>
                              {d.id === activeDraftId && <CheckIcon className="size-3.5" />}
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuItem
                            onSelect={() => requestAnimationFrame(() => setNewDraftOpen(true))}
                          >
                            <PlusIcon className="size-3.5" />
                            {t("nav.newDraftMenu")}
                          </DropdownMenuItem>
                          {activeDraftId && (
                            <DropdownMenuItem
                              onClick={() => void discardDraft(activeDraftId)}
                              className="text-destructive focus:text-destructive"
                            >
                              <Trash2Icon className="size-3.5" />
                              {t("nav.discardDraft", { draftId: activeDraftId })}
                            </DropdownMenuItem>
                          )}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
          </div>

          {/* Center: Minimal Segmented Workspace Switcher */}
          {!isHome && (
            <div className="app-no-drag absolute left-1/2 -translate-x-1/2">
              <div className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-muted p-0.5">
                {(
                  [
                    { id: "canvas", label: t("nav.canvas") },
                    { id: "design-system", label: t("nav.designSystem") },
                    { id: "review", label: t("nav.review") },
                  ] as Array<{ id: WorkbenchTab; label: string }>
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        "h-6 rounded-md px-2.5 text-xs transition-colors",
                        active
                          ? "bg-card font-medium text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Right: Quiet Utilities (Live pill on Home, ⌘K, Settings) */}
          <div className="app-no-drag flex shrink-0 items-center gap-1.5">
            {isHome && liveCount > 0 && (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full border bg-background px-2.5 text-[11px] text-muted-foreground">
                <span className="size-1.5 rounded-full bg-live" />
                <span className="tabular-nums">{t("nav.liveCount", { count: liveCount })}</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title={t("nav.commandPalette")}
              className="flex h-7 items-center gap-1.5 rounded-md border bg-background/70 px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <SearchIcon className="size-3" />
              <span className="font-mono text-[10.5px]">⌘K</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label={t("nav.openSettings")}
              title={t("nav.settingsShortcut")}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <SettingsIcon className="size-3.5" />
            </button>
          </div>
        </header>

        {/* Floating Non-Intrusive Toast Banner (bottom-right, never covers header/pills/dock) */}
        {(errorMessage || statusBanner) && (
          <div className="pointer-events-none fixed right-4 bottom-4 z-50">
            <div
              role="status"
              className={cn(
                "pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl border bg-card px-3.5 py-2 text-xs shadow-lg",
                errorMessage ? "border-destructive/40 text-destructive" : "text-foreground",
              )}
            >
              {errorMessage ? (
                <AlertCircleIcon className="size-3.5 shrink-0" />
              ) : (
                <CheckCircle2Icon className="size-3.5 shrink-0 text-live" />
              )}
              <span className="line-clamp-2">{errorMessage ?? statusBanner}</span>
              <button
                type="button"
                onClick={clearMessages}
                className="ml-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          </div>
        )}

        {/* Main Body: Studio Home OR Two-Pane Workspace (Left ACP + Right Stage) */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {isHome ? (
            <ErrorBoundary title={t("nav.studioHome")}>
              <StudioHomeView
                onNewDesignSystem={() => setNewDsOpen(true)}
                onNewProject={() => setNewProjOpen(true)}
              />
            </ErrorBoundary>
          ) : (
            <>
              {sidebarOpen && <AcpSidebar onCreateDraft={() => setNewDraftOpen(true)} />}
              <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
                <ErrorBoundary
                  key={activeTab}
                  resetKey={activeTab}
                  title={t("errorBoundary.viewTitle", { view: viewTitleLabel })}
                >
                  {activeTab === "canvas" && <CanvasPreviewView />}
                  {activeTab === "design-system" && (
                    <DesignSystemView onOpenRelease={() => setReleaseOpen(true)} />
                  )}
                  {activeTab === "review" && <ReviewDiffView />}
                </ErrorBoundary>
              </main>
            </>
          )}
        </div>

        {/* Global Overlays */}
        <CommandPalette />
        <SettingsModal />

        {/* Initialize DesignSystem Modal */}
        <Dialog open={newDsOpen} onOpenChange={setNewDsOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("modals.initDs.title")}</DialogTitle>
              <DialogDescription>{t("modals.initDs.desc")}</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="new-ds-id">{t("modals.initDs.idLabel")}</FieldLabel>
                <Input
                  id="new-ds-id"
                  value={newDsId}
                  onChange={(e) => setNewDsId(e.target.value)}
                  placeholder={t("modals.initDs.idPlaceholder")}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="new-ds-name">{t("modals.initDs.nameLabel")}</FieldLabel>
                <Input
                  id="new-ds-name"
                  value={newDsName}
                  onChange={(e) => setNewDsName(e.target.value)}
                  placeholder={t("modals.initDs.namePlaceholder")}
                />
              </Field>
              <Field orientation="horizontal">
                <Checkbox
                  id="auto-release-ds"
                  checked={autoReleaseInitial}
                  onCheckedChange={(checked) => setAutoReleaseInitial(Boolean(checked))}
                />
                <FieldLabel htmlFor="auto-release-ds" className="text-xs font-normal">
                  {t("modals.initDs.autoRelease")}
                </FieldLabel>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" onClick={() => setNewDsOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={busy || !newDsId.trim() || !newDsName.trim()}
                onClick={async () => {
                  const ok = await initDesignSystem(
                    { id: newDsId.trim(), name: newDsName.trim() },
                    { autoReleaseInitial },
                  );
                  if (ok) setNewDsOpen(false);
                }}
              >
                {t("modals.initDs.submit")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Release DesignSystem SemVer Modal */}
        <Dialog open={releaseOpen} onOpenChange={setReleaseOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("modals.releaseDs.title")}</DialogTitle>
              <DialogDescription>
                {t("modals.releaseDs.desc")}{" "}
                <span className="font-mono text-foreground">{selectedDsId}</span>
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel>{t("modals.releaseDs.bumpLabel")}</FieldLabel>
                <Select
                  value={releaseBump}
                  onValueChange={(v) => setReleaseBump(v as "patch" | "minor" | "major")}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="patch">{t("modals.releaseDs.bumpPatch")}</SelectItem>
                      <SelectItem value="minor">{t("modals.releaseDs.bumpMinor")}</SelectItem>
                      <SelectItem value="major">{t("modals.releaseDs.bumpMajor")}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="release-notes">{t("modals.releaseDs.notesLabel")}</FieldLabel>
                <Input
                  id="release-notes"
                  value={releaseNotes}
                  onChange={(e) => setReleaseNotes(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" onClick={() => setReleaseOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={busy || !selectedDsId}
                onClick={async () => {
                  if (!selectedDsId) return;
                  const ok = await releaseDesignSystem(selectedDsId, releaseBump, releaseNotes);
                  if (ok) setReleaseOpen(false);
                }}
              >
                {t("modals.releaseDs.submit")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Initialize Pure-UI Project Modal */}
        <Dialog open={newProjOpen} onOpenChange={setNewProjOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("modals.newProject.title")}</DialogTitle>
              <DialogDescription>{t("modals.newProject.desc")}</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="new-proj-id">{t("modals.newProject.idLabel")}</FieldLabel>
                <Input
                  id="new-proj-id"
                  value={newProjId}
                  onChange={(e) => setNewProjId(e.target.value)}
                  placeholder="crm-admin"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="new-proj-name">{t("modals.newProject.nameLabel")}</FieldLabel>
                <Input
                  id="new-proj-name"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="CRM Admin Console"
                />
              </Field>
              <Field>
                <FieldLabel>{t("modals.newProject.dsLabel")}</FieldLabel>
                <Select value={newProjDsId} onValueChange={setNewProjDsId}>
                  <SelectTrigger size="sm">
                    <SelectValue placeholder={t("modals.newProject.dsPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {designSystems.map((ds) => (
                        <SelectItem key={ds.id} value={ds.id}>
                          {ds.name} (
                          {ds.currentVersion ? `v${ds.currentVersion}` : t("common.unreleased")})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {needsInitialRelease && (
                  <FieldDescription>
                    {t("modals.newProject.needsReleasePre")}{" "}
                    <span className="font-mono">v0.1.0</span>{" "}
                    {t("modals.newProject.needsReleasePost")}
                  </FieldDescription>
                )}
              </Field>
              {newProjDsReleases.length > 0 && (
                <Field>
                  <FieldLabel>{t("modals.newProject.pinnedVersion")}</FieldLabel>
                  <Select value={newProjDsVersion} onValueChange={setNewProjDsVersion}>
                    <SelectTrigger size="sm" className="font-mono">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {newProjDsReleases.map((ver) => (
                          <SelectItem key={ver} value={ver}>
                            v{ver}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field>
                <FieldLabel>{t("modals.newProject.runtimeLabel")}</FieldLabel>
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  {t("modals.newProject.runtimeBuiltin")}{" "}
                  <span className="font-mono text-foreground">@ui-sdk</span> +{" "}
                  <span className="font-mono text-foreground">esbuild</span> + Tailwind v4 (
                  {t("modals.newProject.runtimeZeroDeps")}{" "}
                  <span className="font-mono">node_modules</span>)
                </div>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" onClick={() => setNewProjOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={busy || !newProjId.trim() || !newProjName.trim() || !newProjDsId}
                onClick={async () => {
                  const ok = await initProject({
                    id: newProjId.trim(),
                    name: newProjName.trim(),
                    designSystemId: newProjDsId,
                    designSystemVersion: needsInitialRelease
                      ? "0.1.0"
                      : newProjDsVersion || selectedModalDs?.currentVersion || "0.1.0",
                    releaseInitialIfNeeded: needsInitialRelease,
                  });
                  if (ok) {
                    setNewProjOpen(false);
                    setActiveTab("canvas");
                  }
                }}
              >
                {needsInitialRelease
                  ? t("modals.newProject.submitReleaseAndCreate")
                  : t("modals.newProject.submitCreate")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* New Draft Worktree Modal */}
        <Dialog open={newDraftOpen} onOpenChange={setNewDraftOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("modals.newDraft.title")}</DialogTitle>
              <DialogDescription>{t("modals.newDraft.desc")}</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="new-draft-id">{t("modals.newDraft.idLabel")}</FieldLabel>
                <Input
                  id="new-draft-id"
                  value={newDraftId}
                  onChange={(e) => setNewDraftId(e.target.value)}
                  placeholder="req-11"
                  className="font-mono"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="new-draft-title">{t("modals.newDraft.titleLabel")}</FieldLabel>
                <Input
                  id="new-draft-title"
                  value={newDraftTitle}
                  onChange={(e) => setNewDraftTitle(e.target.value)}
                  placeholder="Requirement 11 Drawer Flow"
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button variant="outline" onClick={() => setNewDraftOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                disabled={busy || !newDraftId.trim()}
                onClick={async () => {
                  const ok = await createDraft({
                    id: newDraftId.trim(),
                    title: newDraftTitle.trim() || newDraftId.trim(),
                  });
                  if (ok) setNewDraftOpen(false);
                }}
              >
                {t("modals.newDraft.submit")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
