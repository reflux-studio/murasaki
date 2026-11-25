import {
  ArrowUpRightIcon,
  BookOpenIcon,
  BoxIcon,
  ClockIcon,
  GitBranchIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

type HomeScope = "all" | "projects" | "design-systems";
type HomeSidebarSelection = "overview" | `project:${string}` | `ds:${string}`;

interface StudioHomeViewProps {
  onNewDesignSystem: () => void;
  onNewProject: () => void;
}

export function StudioHomeView({ onNewDesignSystem, onNewProject }: StudioHomeViewProps) {
  const { t } = useI18n();
  const {
    designSystems,
    projects,
    servers,
    openProjectWorkspace,
    openDesignSystemWorkspace,
    setCommandPaletteOpen,
  } = useWorkbenchStore();

  const [selection, setSelection] = useState<HomeSidebarSelection>("overview");
  const [scope, setScope] = useState<HomeScope>("all");
  const [query, setQuery] = useState("");

  const liveServerCount = servers.filter((s) => s.alive).length;
  const totalCount = projects.length + designSystems.length;

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((project) => {
      if (selection.startsWith("ds:")) {
        return project.designSystem.id === selection.slice(3);
      }
      if (selection.startsWith("project:")) {
        return project.id === selection.slice(8);
      }
      if (scope === "design-systems") return false;
      if (!q) return true;
      return (
        project.name.toLowerCase().includes(q) ||
        project.id.toLowerCase().includes(q) ||
        project.designSystem.id.toLowerCase().includes(q)
      );
    });
  }, [projects, selection, scope, query]);

  const filteredDesignSystems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return designSystems.filter((ds) => {
      if (selection.startsWith("project:")) return false;
      if (selection.startsWith("ds:")) {
        return ds.id === selection.slice(3);
      }
      if (scope === "projects") return false;
      if (!q) return true;
      return ds.name.toLowerCase().includes(q) || ds.id.toLowerCase().includes(q);
    });
  }, [designSystems, selection, scope, query]);

  const headingTitle = useMemo(() => {
    if (selection.startsWith("project:")) {
      return projects.find((p) => p.id === selection.slice(8))?.name ?? t("home.projectFallback");
    }
    if (selection.startsWith("ds:")) {
      return designSystems.find((d) => d.id === selection.slice(3))?.name ?? t("home.dsFallback");
    }
    return t("nav.workspace");
  }, [selection, projects, designSystems, t]);

  const isEmpty = projects.length === 0 && designSystems.length === 0;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Quiet Studio Index Rail */}
      <aside className="flex w-58 shrink-0 flex-col border-r bg-sidebar px-2.5 py-4">
        <ScrollArea className="min-h-0 flex-1">
          <nav className="flex flex-col gap-0.5" aria-label={t("home.workspaceIndex")}>
            <button
              type="button"
              onClick={() => {
                setSelection("overview");
                setScope("all");
              }}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
                selection === "overview"
                  ? "bg-sidebar-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
              )}
            >
              <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t("home.overview")}</span>
              <span className="tabular-nums text-[11px] text-muted-foreground">{totalCount}</span>
            </button>

            <div className="mt-5 mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("home.projects")}
              </span>
              <button
                type="button"
                onClick={onNewProject}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                title={t("home.newProjectTooltip")}
              >
                <PlusIcon className="size-3.5" />
              </button>
            </div>

            {projects.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground/70">
                {t("home.noProjectsYet")}
              </p>
            ) : (
              projects.map((project) => {
                const key: HomeSidebarSelection = `project:${project.id}`;
                const hasLiveServer = servers.some((s) => s.alive && s.projectId === project.id);
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => setSelection(key)}
                    onDoubleClick={() => void openProjectWorkspace(project.id)}
                    className={cn(
                      "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
                      selection === key
                        ? "bg-sidebar-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                    )}
                  >
                    <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{project.name}</span>
                    {hasLiveServer && (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-live"
                        title={t("home.devServerRunning")}
                      />
                    )}
                  </button>
                );
              })
            )}

            <div className="mt-5 mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("home.designSystems")}
              </span>
              <button
                type="button"
                onClick={onNewDesignSystem}
                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                title={t("home.newDsTooltip")}
              >
                <PlusIcon className="size-3.5" />
              </button>
            </div>

            {designSystems.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground/70">
                {t("home.noSystemsYet")}
              </p>
            ) : (
              designSystems.map((ds) => {
                const key: HomeSidebarSelection = `ds:${ds.id}`;
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => setSelection(key)}
                    onDoubleClick={() => void openDesignSystemWorkspace(ds.id)}
                    className={cn(
                      "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
                      selection === key
                        ? "bg-sidebar-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                    )}
                  >
                    <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{ds.name}</span>
                    <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
                      {ds.currentVersion ? `v${ds.currentVersion}` : t("common.draft")}
                    </span>
                  </button>
                );
              })
            )}
          </nav>
        </ScrollArea>

        {/* Quiet status footer */}
        <div className="mt-3 flex items-center justify-between border-t pt-3 px-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-1.5 rounded-full",
                liveServerCount > 0 ? "bg-live" : "bg-muted-foreground/40",
              )}
            />
            <span className="tabular-nums">
              {liveServerCount > 0
                ? t("home.livePreviewCount", { count: liveServerCount })
                : t("home.noLivePreviews")}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="rounded border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            ⌘K
          </button>
        </div>
      </aside>

      {/* Main Gallery Surface */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-7">
          {/* Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-baseline gap-3">
              <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
                {headingTitle}
              </h1>
              <span className="tabular-nums text-xs text-muted-foreground">
                {t("home.summaryCounts", {
                  projects: projects.length,
                  projectUnit:
                    projects.length === 1 ? t("home.projectSingular") : t("home.projectPlural"),
                  systems: designSystems.length,
                  systemUnit:
                    designSystems.length === 1 ? t("home.systemSingular") : t("home.systemPlural"),
                })}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm">
                    <PlusIcon data-icon="inline-start" />
                    {t("home.newBtn")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={onNewProject}>
                    <BoxIcon className="size-3.5" />
                    {t("home.newPureUiProject")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onNewDesignSystem}>
                    <BookOpenIcon className="size-3.5" />
                    {t("home.newDesignSystem")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Filter & Search Bar */}
          {!isEmpty && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
                {(
                  [
                    { id: "all", label: t("home.tabAll"), count: totalCount },
                    { id: "projects", label: t("home.tabProjects"), count: projects.length },
                    {
                      id: "design-systems",
                      label: t("home.tabDesignSystems"),
                      count: designSystems.length,
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelection("overview");
                      setScope(item.id);
                    }}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
                      scope === item.id && selection === "overview"
                        ? "bg-card font-medium text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{item.label}</span>
                    <span className="tabular-nums text-[11px] text-muted-foreground">
                      {item.count}
                    </span>
                  </button>
                ))}
              </div>

              <div className="relative w-60">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("home.filterPlaceholder")}
                  className="h-8 bg-card pl-8 text-xs"
                />
              </div>
            </div>
          )}

          {/* First-Run Onboarding */}
          {isEmpty ? (
            <div className="mt-8 grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={onNewDesignSystem}
                className="group flex flex-col gap-3 rounded-xl border bg-card p-5 text-left transition-colors hover:border-foreground/20"
              >
                <div className="flex items-center justify-between">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-foreground">
                    <BookOpenIcon className="size-4" />
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {t("home.step1")}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-medium text-foreground">
                    {t("home.onboardDsTitle")}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {t("home.onboardDsDesc")}
                  </p>
                </div>
                <span className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-primary">
                  {t("home.onboardDsAction")} <ArrowUpRightIcon className="size-3.5" />
                </span>
              </button>

              <button
                type="button"
                onClick={onNewProject}
                className="group flex flex-col gap-3 rounded-xl border bg-card p-5 text-left transition-colors hover:border-foreground/20"
              >
                <div className="flex items-center justify-between">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-foreground">
                    <BoxIcon className="size-4" />
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {t("home.step2")}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-medium text-foreground">
                    {t("home.onboardProjTitle")}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {t("home.onboardProjDesc")}
                  </p>
                </div>
                <span className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-primary">
                  {t("home.onboardProjAction")} <ArrowUpRightIcon className="size-3.5" />
                </span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {/* Project Cards */}
              {filteredProjects.map((project) => {
                const running = servers.find(
                  (s) => s.alive && s.projectId === project.id && s.draftId === project.activeDraft,
                );
                const anyRunning =
                  running ?? servers.find((s) => s.alive && s.projectId === project.id);
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => void openProjectWorkspace(project.id)}
                    className="group flex flex-col overflow-hidden rounded-xl border bg-card text-left transition-all hover:border-foreground/20 hover:shadow-xs"
                  >
                    {/* Miniature Studio Canvas Preview */}
                    <div className="canvas-dot-grid relative flex h-40 w-full items-center justify-center overflow-hidden border-b px-5 py-4">
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-24 w-32 flex-col gap-1.5 rounded-md border bg-card p-2 shadow-2xs transition-transform duration-200 group-hover:-translate-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="h-1.5 w-12 rounded-full bg-foreground/20" />
                            <span className="h-2.5 w-6 rounded-xs bg-primary/80" />
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 pt-1">
                            <div className="h-8 rounded-xs border bg-muted/60" />
                            <div className="h-8 rounded-xs border bg-muted/60" />
                          </div>
                          <div className="mt-auto h-3 rounded-xs bg-muted/50" />
                        </div>
                        <div className="h-px w-4 bg-foreground/20" />
                        <div className="flex h-24 w-20 flex-col gap-1.5 rounded-md border bg-card p-2 shadow-2xs transition-transform duration-200 group-hover:-translate-y-0.5">
                          <span className="h-1.5 w-10 rounded-full bg-foreground/15" />
                          <div className="mt-1 flex-1 rounded-xs border border-dashed bg-muted/40" />
                        </div>
                      </div>

                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 rounded-md border bg-card/95 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            anyRunning ? "bg-live" : "bg-muted-foreground/40",
                          )}
                        />
                        <span className="font-mono tabular-nums">
                          {anyRunning ? `:${anyRunning.port}` : t("common.idle")}
                        </span>
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="flex flex-col gap-1.5 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {project.name}
                        </span>
                        <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                          <LayersIcon className="size-3 shrink-0" />
                          <span className="truncate">
                            {project.designSystem.id}@{project.designSystem.version}
                          </span>
                        </span>
                        {project.activeDraft ? (
                          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-foreground/80">
                            <GitBranchIcon className="size-3" />
                            {project.activeDraft}
                          </span>
                        ) : (
                          <span className="shrink-0 font-mono">main</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}

              {/* DesignSystem Cards */}
              {filteredDesignSystems.map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  onClick={() => void openDesignSystemWorkspace(ds.id)}
                  className="group flex flex-col overflow-hidden rounded-xl border bg-card text-left transition-all hover:border-foreground/20 hover:shadow-xs"
                >
                  {/* Miniature Specimen Preview */}
                  <div className="relative flex h-40 w-full flex-col justify-between border-b bg-muted/40 p-5">
                    <div className="flex items-center gap-2">
                      <span className="size-6 rounded-md bg-foreground" />
                      <span className="size-6 rounded-md bg-primary" />
                      <span className="size-6 rounded-md border bg-card" />
                      <span className="size-6 rounded-md bg-muted-foreground/30" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {t("home.livingSystemSubtitle")}
                      </span>
                      <span className="text-base font-medium tracking-tight text-foreground">
                        {ds.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="rounded bg-card px-1.5 py-0.5 font-mono border">
                        {ds.currentVersion ? `v${ds.currentVersion}` : t("common.unreleased")}
                      </span>
                      <span className="tabular-nums">
                        {t("home.releaseCount", { count: ds.releaseCount })}
                      </span>
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="flex flex-col gap-1.5 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {ds.name}
                      </span>
                      <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                        <BookOpenIcon className="size-3 shrink-0" />
                        <span className="truncate">{ds.id}</span>
                      </span>
                      <span className="shrink-0 font-mono">
                        {ds.currentVersion ? `v${ds.currentVersion}` : t("common.workingTree")}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {!isEmpty && filteredProjects.length === 0 && filteredDesignSystems.length === 0 && (
            <div className="py-16 text-center text-sm text-muted-foreground">
              {t("home.noMatches", { query })}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
