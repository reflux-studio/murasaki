import {
  AlertCircleIcon,
  BookOpenIcon,
  BotIcon,
  BoxIcon,
  CheckCircle2Icon,
  GitBranchIcon,
  GitCompareIcon,
  LayersIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SquareIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AcpSidebar } from "@/components/AcpSidebar";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  applyThemePreference,
  useWorkbenchStore,
  type WorkbenchTab,
} from "@/store/workbench-store";
import { CanvasPreviewView } from "@/views/CanvasPreviewView";
import { DesignSystemView } from "@/views/DesignSystemView";
import { ReviewDiffView } from "@/views/ReviewDiffView";
import { SettingsView } from "@/views/SettingsView";
import type { UiLibraryPreset } from "../../shared/ipc-types";

const WORKING_TREE_VALUE = "__working__";

export function App() {
  const {
    initialized,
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
    auditReport,
    settings,
    clearMessages,
    setActiveTab,
    setSidebarOpen,
    bootstrapAll,
    refreshDesignSystem,
    refreshProjectAndDrafts,
    initDesignSystem,
    releaseDesignSystem,
    initProject,
    createDraft,
    switchDraft,
    discardDraft,
    startServer,
    stopServer,
    runBaselineAudit,
    handleAcpEvent,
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
  const [newProjUiLibrary, setNewProjUiLibrary] = useState<UiLibraryPreset>(
    settings.defaultUiLibrary,
  );

  const [newDraftOpen, setNewDraftOpen] = useState(false);
  const [newDraftId, setNewDraftId] = useState("req-11");
  const [newDraftTitle, setNewDraftTitle] = useState("Requirement 11 Drawer Flow");

  const [logsDrawerOpen, setLogsDrawerOpen] = useState(false);
  const [serverLogs, setServerLogs] = useState("");
  const [activeLogKey, setActiveLogKey] = useState("");

  useEffect(() => {
    void bootstrapAll();
    const unsub = window.palladio.acp.onEvent((ev) => {
      handleAcpEvent(ev);
    });
    return () => {
      unsub();
    };
  }, [bootstrapAll, handleAcpEvent]);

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

  useEffect(() => {
    if (newDsOpen) {
      setAutoReleaseInitial(settings.autoReleaseInitialDs);
    }
  }, [newDsOpen, settings.autoReleaseInitialDs]);

  useEffect(() => {
    if (!newProjOpen) return;
    setNewProjUiLibrary(settings.defaultUiLibrary);
    const fallbackDsId = selectedDsId ?? designSystems[0]?.id ?? "";
    setNewProjDsId((prev) =>
      prev && designSystems.some((d) => d.id === prev) ? prev : fallbackDsId,
    );
  }, [newProjOpen, selectedDsId, designSystems, settings.defaultUiLibrary]);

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

  const currentServer = servers.find(
    (s) => s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
  );

  const openLogsFor = async (key: string) => {
    const content = await window.palladio.runtime.readLogs({ key, tailLines: 60 });
    setActiveLogKey(key);
    setServerLogs(content || "(No log output yet)");
    setLogsDrawerOpen(true);
  };

  return (
    <TooltipProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        {/* Top Bar powered by official shadcn Tabs & Buttons */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-card px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-md bg-foreground text-xs font-bold text-background">
                P
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-sm font-semibold tracking-tight">Palladio</span>
                <span className="font-mono text-[10px] text-muted-foreground">WORKBENCH</span>
              </div>
            </div>

            <Tabs
              value={activeTab === "settings" ? "" : activeTab}
              onValueChange={(value) => {
                if (value) setActiveTab(value as WorkbenchTab);
              }}
            >
              <TabsList>
                <TabsTrigger value="canvas">
                  <LayersIcon data-icon="inline-start" /> Canvas
                </TabsTrigger>
                <TabsTrigger value="design-system">
                  <BookOpenIcon data-icon="inline-start" /> Design System
                </TabsTrigger>
                <TabsTrigger value="review">
                  <GitCompareIcon data-icon="inline-start" /> Review & Diff
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {auditReport && (
              <Badge variant={auditReport.passed ? "secondary" : "destructive"}>
                {auditReport.passed
                  ? "Audit Passed"
                  : `${auditReport.blockingIssues.length} Blocking`}
              </Badge>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !selectedProjectId}
              onClick={runBaselineAudit}
            >
              <ShieldCheckIcon data-icon="inline-start" /> Baseline Audit
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={busy}
              onClick={bootstrapAll}
              title="Refresh sandboxes"
            >
              <RefreshCwIcon className={cn(busy && "animate-spin")} />
            </Button>
            <Button
              size="icon-sm"
              variant={activeTab === "settings" ? "default" : "outline"}
              onClick={() => setActiveTab(activeTab === "settings" ? "canvas" : "settings")}
              aria-label="Open Settings"
              title="Workbench Settings"
            >
              <SettingsIcon />
            </Button>
            <Button
              size="sm"
              variant={sidebarOpen ? "default" : "outline"}
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              <BotIcon data-icon="inline-start" /> Agent
            </Button>
          </div>
        </header>

        {/* Alert / Status Banner */}
        {(errorMessage || statusBanner) && (
          <div className="shrink-0 border-b bg-background px-4 py-2">
            <Alert variant={errorMessage ? "destructive" : "default"}>
              {errorMessage ? <AlertCircleIcon /> : <CheckCircle2Icon />}
              <AlertTitle>{errorMessage ? "Action Blocked" : "Workspace Status"}</AlertTitle>
              <AlertDescription className="flex items-center justify-between gap-3">
                <span>{errorMessage ?? statusBanner}</span>
                <Button size="icon-xs" variant="ghost" onClick={clearMessages}>
                  <XIcon />
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        )}

        {/* Workspace Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Navigation & Manual Dev Server Rail */}
          <aside className="flex w-72 shrink-0 flex-col overflow-hidden border-r bg-sidebar">
            <ScrollArea className="min-h-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 flex-col gap-4 p-3">
                {/* DesignSystem Switcher */}
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <BookOpenIcon className="size-3.5 shrink-0" />
                      <span className="truncate">DesignSystem</span>
                    </span>
                    <Dialog open={newDsOpen} onOpenChange={setNewDsOpen}>
                      <DialogTrigger asChild>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="shrink-0"
                          title="Create DesignSystem"
                        >
                          <PlusIcon />
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Initialize DesignSystem Sandbox</DialogTitle>
                          <DialogDescription>
                            Create an isolated 5-layer living DesignSystem repository.
                          </DialogDescription>
                        </DialogHeader>
                        <FieldGroup>
                          <Field>
                            <FieldLabel htmlFor="new-ds-id">Identifier</FieldLabel>
                            <Input
                              id="new-ds-id"
                              value={newDsId}
                              onChange={(e) => setNewDsId(e.target.value)}
                              placeholder="kebab-case id (e.g. acme-ds)"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="new-ds-name">Display Name</FieldLabel>
                            <Input
                              id="new-ds-name"
                              value={newDsName}
                              onChange={(e) => setNewDsName(e.target.value)}
                              placeholder="Acme Design System"
                            />
                          </Field>
                          <Field orientation="horizontal">
                            <Checkbox
                              id="auto-release-ds"
                              checked={autoReleaseInitial}
                              onCheckedChange={(checked) => setAutoReleaseInitial(Boolean(checked))}
                            />
                            <FieldLabel htmlFor="auto-release-ds" className="text-xs font-normal">
                              Publish initial SemVer tag (v0.1.0) immediately so Projects can bind
                            </FieldLabel>
                          </Field>
                        </FieldGroup>
                        <DialogFooter>
                          <Button variant="outline" onClick={() => setNewDsOpen(false)}>
                            Cancel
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
                            Initialize
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  </div>

                  <Select
                    value={selectedDsId ?? undefined}
                    onValueChange={(value) => void refreshDesignSystem(value, undefined)}
                    disabled={designSystems.length === 0}
                  >
                    <SelectTrigger className="w-full min-w-0 overflow-hidden" size="sm">
                      <SelectValue placeholder="No DesignSystem yet" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {designSystems.map((ds) => (
                          <SelectItem key={ds.id} value={ds.id}>
                            {ds.name} ({ds.currentVersion ? `v${ds.currentVersion}` : "unreleased"})
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>

                  {selectedDsId && (
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Select
                        value={selectedDsVersion ?? WORKING_TREE_VALUE}
                        onValueChange={(value) =>
                          void refreshDesignSystem(
                            selectedDsId,
                            value === WORKING_TREE_VALUE ? undefined : value,
                          )
                        }
                      >
                        <SelectTrigger
                          className="min-w-0 flex-1 overflow-hidden font-mono"
                          size="sm"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value={WORKING_TREE_VALUE}>
                              Working Tree (latest)
                            </SelectItem>
                            {dsVersions.map((v) => (
                              <SelectItem key={v.tag} value={v.version}>
                                {v.tag}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>

                      <Dialog open={releaseOpen} onOpenChange={setReleaseOpen}>
                        <DialogTrigger asChild>
                          <Button size="sm" variant="outline" className="shrink-0">
                            Release
                          </Button>
                        </DialogTrigger>
                        <DialogContent>
                          <DialogHeader>
                            <DialogTitle>Release SemVer ({selectedDsId})</DialogTitle>
                            <DialogDescription>
                              Create an immutable version tag for downstream Projects to pin.
                            </DialogDescription>
                          </DialogHeader>
                          <FieldGroup>
                            <Field>
                              <FieldLabel>Version Bump</FieldLabel>
                              <Select
                                value={releaseBump}
                                onValueChange={(v) =>
                                  setReleaseBump(v as "patch" | "minor" | "major")
                                }
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectGroup>
                                    <SelectItem value="patch">patch</SelectItem>
                                    <SelectItem value="minor">minor</SelectItem>
                                    <SelectItem value="major">major</SelectItem>
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="release-notes">Release Notes</FieldLabel>
                              <Input
                                id="release-notes"
                                value={releaseNotes}
                                onChange={(e) => setReleaseNotes(e.target.value)}
                                placeholder="Release notes..."
                              />
                            </Field>
                          </FieldGroup>
                          <DialogFooter>
                            <Button variant="outline" onClick={() => setReleaseOpen(false)}>
                              Cancel
                            </Button>
                            <Button
                              disabled={busy}
                              onClick={async () => {
                                if (selectedDsId) {
                                  const ok = await releaseDesignSystem(
                                    selectedDsId,
                                    releaseBump,
                                    releaseNotes,
                                  );
                                  if (ok) setReleaseOpen(false);
                                }
                              }}
                            >
                              Tag Release
                            </Button>
                          </DialogFooter>
                        </DialogContent>
                      </Dialog>
                    </div>
                  )}
                </div>

                <Separator />

                {/* Project Switcher */}
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <BoxIcon className="size-3.5 shrink-0" />
                      <span className="truncate">Project Sandbox</span>
                    </span>
                    <Dialog open={newProjOpen} onOpenChange={setNewProjOpen}>
                      <DialogTrigger asChild>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="shrink-0"
                          disabled={designSystems.length === 0}
                          title="Create pure-UI Project"
                        >
                          <PlusIcon />
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Initialize Pure-UI Project</DialogTitle>
                          <DialogDescription>
                            Create an isolated preview sandbox pinned to a released DesignSystem.
                          </DialogDescription>
                        </DialogHeader>
                        <FieldGroup>
                          <Field>
                            <FieldLabel htmlFor="new-proj-id">Project Identifier</FieldLabel>
                            <Input
                              id="new-proj-id"
                              value={newProjId}
                              onChange={(e) => setNewProjId(e.target.value)}
                              placeholder="project-id"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="new-proj-name">Project Name</FieldLabel>
                            <Input
                              id="new-proj-name"
                              value={newProjName}
                              onChange={(e) => setNewProjName(e.target.value)}
                              placeholder="Project Name"
                            />
                          </Field>
                          <Field>
                            <FieldLabel>DesignSystem</FieldLabel>
                            <Select value={newProjDsId} onValueChange={setNewProjDsId}>
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Choose DesignSystem" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  {designSystems.map((ds) => (
                                    <SelectItem key={ds.id} value={ds.id}>
                                      {ds.name} (
                                      {ds.currentVersion ? `v${ds.currentVersion}` : "unreleased"})
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </Field>
                          <div className="grid grid-cols-2 gap-3">
                            <Field>
                              <FieldLabel>Pinned SemVer</FieldLabel>
                              <Select
                                value={newProjDsVersion || "v0.1.0-pending"}
                                onValueChange={setNewProjDsVersion}
                                disabled={newProjDsReleases.length === 0}
                              >
                                <SelectTrigger className="w-full font-mono">
                                  <SelectValue placeholder="v0.1.0" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectGroup>
                                    {newProjDsReleases.length === 0 ? (
                                      <SelectItem value="v0.1.0-pending">
                                        v0.1.0 (will release)
                                      </SelectItem>
                                    ) : (
                                      newProjDsReleases.map((ver) => (
                                        <SelectItem key={ver} value={ver}>
                                          v{ver}
                                        </SelectItem>
                                      ))
                                    )}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                            <Field>
                              <FieldLabel>UI Library</FieldLabel>
                              <Select
                                value={newProjUiLibrary}
                                onValueChange={(v) => setNewProjUiLibrary(v as UiLibraryPreset)}
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectGroup>
                                    <SelectItem value="shadcn">shadcn</SelectItem>
                                    <SelectItem value="base-ui">base-ui</SelectItem>
                                    <SelectItem value="antd">antd</SelectItem>
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                            </Field>
                          </div>
                          {needsInitialRelease && (
                            <Alert>
                              <AlertCircleIcon />
                              <AlertTitle>Initial SemVer Release Required</AlertTitle>
                              <AlertDescription>
                                DesignSystem &ldquo;{newProjDsId}&rdquo; has no published SemVer tag
                                yet. Confirm below to publish{" "}
                                <span className="font-mono">v0.1.0</span> and bind this Project
                                atomically.
                              </AlertDescription>
                            </Alert>
                          )}
                        </FieldGroup>
                        <DialogFooter>
                          <Button variant="outline" onClick={() => setNewProjOpen(false)}>
                            Cancel
                          </Button>
                          <Button
                            disabled={
                              busy || !newProjDsId || !newProjId.trim() || !newProjName.trim()
                            }
                            onClick={async () => {
                              const ok = await initProject({
                                id: newProjId.trim(),
                                name: newProjName.trim(),
                                designSystemId: newProjDsId,
                                designSystemVersion: needsInitialRelease
                                  ? undefined
                                  : newProjDsVersion || undefined,
                                uiLibrary: newProjUiLibrary,
                                releaseInitialIfNeeded: true,
                              });
                              if (ok) setNewProjOpen(false);
                            }}
                          >
                            {needsInitialRelease
                              ? "Release v0.1.0 & Create Project"
                              : "Create Project"}
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  </div>

                  <Select
                    value={selectedProjectId ?? undefined}
                    onValueChange={(value) => void refreshProjectAndDrafts(value)}
                    disabled={projects.length === 0}
                  >
                    <SelectTrigger className="w-full min-w-0 overflow-hidden" size="sm">
                      <SelectValue placeholder="No Project yet" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {projects.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name} (@{p.designSystem.version})
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>

                <Separator />

                {/* Draft Switcher */}
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      <GitBranchIcon className="size-3.5 shrink-0" />
                      <span className="truncate">Isolated Drafts ({drafts.length})</span>
                    </span>
                    <Dialog open={newDraftOpen} onOpenChange={setNewDraftOpen}>
                      <DialogTrigger asChild>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="shrink-0"
                          disabled={!selectedProjectId}
                          title="Create isolated Draft"
                        >
                          <PlusIcon />
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Create Isolated Draft</DialogTitle>
                          <DialogDescription>
                            Spawn a clean worktree on Project &ldquo;{selectedProjectId}&rdquo;.
                          </DialogDescription>
                        </DialogHeader>
                        <FieldGroup>
                          <Field>
                            <FieldLabel htmlFor="new-draft-id">Draft Identifier</FieldLabel>
                            <Input
                              id="new-draft-id"
                              value={newDraftId}
                              onChange={(e) => setNewDraftId(e.target.value)}
                              placeholder="draft-id (e.g. req-11)"
                            />
                            <FieldDescription>
                              Lowercase letters, numbers, and hyphens only.
                            </FieldDescription>
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="new-draft-title">Requirement Title</FieldLabel>
                            <Input
                              id="new-draft-title"
                              value={newDraftTitle}
                              onChange={(e) => setNewDraftTitle(e.target.value)}
                              placeholder="Requirement title"
                            />
                          </Field>
                        </FieldGroup>
                        <DialogFooter>
                          <Button variant="outline" onClick={() => setNewDraftOpen(false)}>
                            Cancel
                          </Button>
                          <Button
                            disabled={busy || !newDraftId.trim() || !newDraftTitle.trim()}
                            onClick={async () => {
                              const ok = await createDraft({
                                id: newDraftId.trim(),
                                title: newDraftTitle.trim(),
                              });
                              if (ok) setNewDraftOpen(false);
                            }}
                          >
                            Create Draft
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5">
                    {drafts.length === 0 ? (
                      <div className="rounded-lg border border-dashed p-2.5 text-xs wrap-break-word text-muted-foreground">
                        No active Drafts. Create one for isolated edits.
                      </div>
                    ) : (
                      drafts.map((draft) => {
                        const isActive = draft.id === activeDraftId;
                        return (
                          <div
                            key={draft.id}
                            className={cn(
                              "flex min-w-0 items-center justify-between gap-1 rounded-lg border px-2 py-1 text-xs",
                              isActive
                                ? "border-primary/40 bg-primary/8 text-primary"
                                : "bg-card text-card-foreground",
                            )}
                          >
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => void switchDraft(draft.id)}
                              className="min-w-0 flex-1 justify-start overflow-hidden font-medium"
                            >
                              <span className="truncate">{draft.id}</span>
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              className="shrink-0"
                              onClick={() => void discardDraft(draft.id)}
                              title="Discard Draft worktree"
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </ScrollArea>

            {/* Manual Dev Server Control Panel (Ticket 09 AC #4) + Rail Settings Footer */}
            <div className="flex shrink-0 flex-col gap-2 border-t p-3">
              <Card size="sm" className="min-w-0">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="flex min-w-0 items-center gap-1.5 text-xs">
                    <ServerIcon className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate">Dev Server</span>
                  </CardTitle>
                  <Badge variant={currentServer ? "secondary" : "outline"} className="shrink-0">
                    {currentServer ? `:${currentServer.port}` : "Stopped"}
                  </Badge>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  {selectedProjectId && (
                    <div className="flex items-center gap-1.5">
                      {currentServer ? (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            className="flex-1"
                            disabled={busy}
                            onClick={() => stopServer(activeDraftId ?? undefined)}
                          >
                            <SquareIcon data-icon="inline-start" /> Stop
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => openLogsFor(currentServer.key)}
                          >
                            <TerminalIcon data-icon="inline-start" /> Logs
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="xs"
                          className="w-full"
                          disabled={busy}
                          onClick={() => startServer(activeDraftId ?? undefined)}
                        >
                          <PlayIcon data-icon="inline-start" /> Start Preview
                        </Button>
                      )}
                    </div>
                  )}

                  {servers.length > 0 && (
                    <>
                      <Separator />
                      <div className="flex flex-col gap-1">
                        {servers.map((srv) => (
                          <div
                            key={srv.key}
                            className="flex min-w-0 items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground"
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {srv.alive ? "●" : "○"} {srv.key}
                            </span>
                            <Button
                              size="xs"
                              variant="link"
                              onClick={() => openLogsFor(srv.key)}
                              className="h-auto shrink-0 p-0 font-mono text-[10px]"
                            >
                              :{srv.port}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Button
                size="sm"
                variant={activeTab === "settings" ? "secondary" : "ghost"}
                className="w-full justify-start"
                onClick={() => setActiveTab("settings")}
              >
                <SettingsIcon data-icon="inline-start" /> Workbench Settings
              </Button>
            </div>
          </aside>

          {/* Main Active Workbench Pane */}
          <main className="min-w-0 flex-1 overflow-hidden">
            <ErrorBoundary resetKey={activeTab} title="Workbench View Error">
              {!initialized ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  Initializing Palladio Core...
                </div>
              ) : activeTab === "canvas" ? (
                <CanvasPreviewView />
              ) : activeTab === "design-system" ? (
                <DesignSystemView />
              ) : activeTab === "review" ? (
                <ReviewDiffView />
              ) : (
                <SettingsView />
              )}
            </ErrorBoundary>
          </main>

          {/* Toggleable ACP Local Coding Agent Sidebar */}
          {sidebarOpen && <AcpSidebar />}
        </div>

        {/* Server Logs Modal */}
        <Dialog open={logsDrawerOpen} onOpenChange={setLogsDrawerOpen}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Dev Server Output ({activeLogKey})</DialogTitle>
              <DialogDescription>
                Live stdout/stderr log tail captured from managed Vite child process.
              </DialogDescription>
            </DialogHeader>
            <ScrollArea className="max-h-80 rounded-md bg-foreground p-3 text-background">
              <pre className="overflow-x-auto font-mono text-[11px]">{serverLogs}</pre>
            </ScrollArea>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
