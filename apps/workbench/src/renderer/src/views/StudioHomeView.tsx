import {
  ArrowUpIcon,
  BookOpenIcon,
  BoxIcon,
  ClockIcon,
  CopyIcon,
  ImageIcon,
  LayoutGridIcon,
  MoreHorizontalIcon,
  PresentationIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import {
  DesignSystemPicker,
  type DesignSystemSelectionItem,
} from "@/components/DesignSystemPicker";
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

type HomeScope = "all" | "projects" | "design-systems";

interface ConfirmAssetTarget {
  kind: "project" | "design-system";
  id: string;
  name: string;
}

const FALLBACK_DS_SWATCHES = ["#2563eb", "#0f172a", "#64748b", "#f8fafc"];

function formatShortDate(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}/${month}/${day}`;
}

function formatTrashedTime(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function StudioHomeView() {
  const { t } = useI18n();
  const {
    homeSection,
    setHomeSection,
    designSystems,
    trashedDesignSystems,
    projects,
    trashedProjects,
    openProjectWorkspace,
    openDesignSystemWorkspace,
    createFromHomePrompt,
    initProject,
    ensureProjectPreview,
    duplicateProject,
    duplicateDesignSystem,
    trashProject,
    restoreProject,
    deleteProjectPermanently,
    trashDesignSystem,
    restoreDesignSystem,
    deleteDesignSystemPermanently,
    emptyTrash,
    busy,
  } = useWorkbenchStore();

  const [scope, setScope] = useState<HomeScope>("all");
  const [query, setQuery] = useState("");
  const [promptKind, setPromptKind] = useState<"project" | "design-system">("project");
  const [promptText, setPromptText] = useState("");
  const [promptDesignSystems, setPromptDesignSystems] = useState<DesignSystemSelectionItem[]>([]);
  const [confirmTrash, setConfirmTrash] = useState<ConfirmAssetTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ConfirmAssetTarget | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  const attemptedPreviewIdsRef = useRef<Set<string>>(new Set());

  const totalCount = projects.length + designSystems.length;
  const trashedCount = trashedProjects.length + trashedDesignSystems.length;
  const isTrashView = homeSection === "trash";

  // Quietly generate clean first-screen covers in series for existing projects missing preview.jpg
  useEffect(() => {
    if (isTrashView) return;
    const pending = projects.filter(
      (p) =>
        (p.frameCount ?? 0) > 0 && !p.previewDataUrl && !attemptedPreviewIdsRef.current.has(p.id),
    );
    if (pending.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const project of pending) {
        if (cancelled) break;
        attemptedPreviewIdsRef.current.add(project.id);
        await ensureProjectPreview(project.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isTrashView, projects, ensureProjectPreview]);

  const filteredProjects = useMemo(() => {
    if (scope === "design-systems") return [];
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (project) => project.name.toLowerCase().includes(q) || project.id.toLowerCase().includes(q),
    );
  }, [projects, scope, query]);

  const filteredDesignSystems = useMemo(() => {
    if (scope === "projects") return [];
    const q = query.trim().toLowerCase();
    if (!q) return designSystems;
    return designSystems.filter(
      (ds) => ds.name.toLowerCase().includes(q) || ds.id.toLowerCase().includes(q),
    );
  }, [designSystems, scope, query]);

  const trashedItems = useMemo(() => {
    const items = [
      ...trashedProjects.map((project) => ({
        kind: "project" as const,
        id: project.id,
        name: project.name,
        subtitle:
          project.designSystems.map((r) => `${r.id}@${r.version}`).join(" + ") ||
          (project.hasLocalDesignSystem ? t("ds.sourceLocal") : t("common.standalone")),
        trashedAt: project.trashedAt ?? project.createdAt,
      })),
      ...trashedDesignSystems.map((ds) => ({
        kind: "design-system" as const,
        id: ds.id,
        name: ds.name,
        subtitle: ds.currentVersion ? `v${ds.currentVersion}` : t("common.unreleased"),
        trashedAt: ds.trashedAt ?? ds.createdAt,
      })),
    ];
    return items.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));
  }, [trashedProjects, trashedDesignSystems, t]);

  const affectedProjectsForConfirm = useMemo(() => {
    const target = confirmTrash ?? confirmDelete;
    if (target?.kind !== "design-system") return [];
    return [...projects, ...trashedProjects].filter((p) =>
      p.designSystems.some((ref) => ref.id === target.id),
    );
  }, [confirmTrash, confirmDelete, projects, trashedProjects]);

  const handleConfirmTrash = async () => {
    if (!confirmTrash) return;
    const target = confirmTrash;
    setConfirmTrash(null);
    if (target.kind === "project") {
      await trashProject(target.id);
    } else {
      await trashDesignSystem(target.id);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    if (target.kind === "project") {
      await deleteProjectPermanently(target.id);
    } else {
      await deleteDesignSystemPermanently(target.id);
    }
  };

  const handleConfirmEmptyTrash = async () => {
    setConfirmEmptyTrash(false);
    await emptyTrash();
  };

  const isEmpty = projects.length === 0 && designSystems.length === 0;

  const handlePromptCreate = async () => {
    const text = promptText.trim();
    if (!text || busy) return;
    const ok = await createFromHomePrompt({
      kind: promptKind,
      prompt: text,
      ...(promptKind === "project" && promptDesignSystems.length > 0
        ? { designSystems: promptDesignSystems }
        : {}),
    });
    if (ok) {
      setPromptText("");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Quiet Studio Index Rail */}
      <aside className="flex w-58 shrink-0 flex-col border-r bg-sidebar px-2.5 py-4">
        <ScrollArea className="min-h-0 flex-1">
          <nav className="flex flex-col gap-0.5" aria-label={t("home.workspaceIndex")}>
            <button
              type="button"
              onClick={() => {
                setHomeSection("overview");
                setScope("all");
              }}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
                !isTrashView
                  ? "bg-sidebar-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
              )}
            >
              <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t("home.overview")}</span>
              <span className="tabular-nums text-[11px] text-muted-foreground">{totalCount}</span>
            </button>

            <div className="mt-5 mb-1.5 px-2.5 text-[11px] font-medium text-muted-foreground">
              {t("home.projects")}
            </div>

            {projects.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground/70">
                {t("home.noProjectsYet")}
              </p>
            ) : (
              projects.map((project) => (
                <div
                  key={project.id}
                  className="group relative flex h-8 items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
                >
                  <button
                    type="button"
                    onClick={() => void openProjectWorkspace(project.id)}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 pr-7 text-left text-[13px]"
                  >
                    <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("home.itemActionsAria", { name: project.name })}
                        className="absolute right-1 flex size-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/70 hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onClick={() => void duplicateProject(project.id)}>
                        <CopyIcon className="size-3.5" />
                        <span>{t("home.duplicate")}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          requestAnimationFrame(() =>
                            setConfirmTrash({
                              kind: "project",
                              id: project.id,
                              name: project.name,
                            }),
                          )
                        }
                        className="text-destructive focus:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                        <span>{t("home.moveToTrash")}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))
            )}

            <div className="mt-5 mb-1.5 px-2.5 text-[11px] font-medium text-muted-foreground">
              {t("home.designSystems")}
            </div>

            {designSystems.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground/70">
                {t("home.noSystemsYet")}
              </p>
            ) : (
              designSystems.map((ds) => (
                <div
                  key={ds.id}
                  className="group relative flex h-8 items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
                >
                  <button
                    type="button"
                    onClick={() => void openDesignSystemWorkspace(ds.id)}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 pr-7 text-left text-[13px]"
                  >
                    <BookOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{ds.name}</span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("home.itemActionsAria", { name: ds.name })}
                        className="absolute right-1 flex size-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/70 hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onClick={() => void duplicateDesignSystem(ds.id)}>
                        <CopyIcon className="size-3.5" />
                        <span>{t("home.duplicate")}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          requestAnimationFrame(() =>
                            setConfirmTrash({
                              kind: "design-system",
                              id: ds.id,
                              name: ds.name,
                            }),
                          )
                        }
                        className="text-destructive focus:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                        <span>{t("home.moveToTrash")}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))
            )}
          </nav>
        </ScrollArea>

        {/* Trash Nav */}
        <div className="mt-2 border-t pt-2">
          <button
            type="button"
            onClick={() => setHomeSection("trash")}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
              isTrashView
                ? "bg-sidebar-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
            )}
          >
            <Trash2Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("home.trash")}</span>
            {trashedCount > 0 && (
              <span className="tabular-nums text-[11px] text-muted-foreground">{trashedCount}</span>
            )}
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
                {isTrashView ? t("home.trash") : t("nav.workspace")}
              </h1>
              <span className="tabular-nums text-xs text-muted-foreground">
                {isTrashView
                  ? t("home.trashCountSummary", { count: trashedCount })
                  : t("home.summaryCounts", {
                      projects: projects.length,
                      projectUnit:
                        projects.length === 1 ? t("home.projectSingular") : t("home.projectPlural"),
                      systems: designSystems.length,
                      systemUnit:
                        designSystems.length === 1
                          ? t("home.systemSingular")
                          : t("home.systemPlural"),
                    })}
              </span>
            </div>

            {isTrashView && (
              <Button
                size="sm"
                variant="outline"
                disabled={trashedCount === 0 || busy}
                onClick={() => setConfirmEmptyTrash(true)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2Icon data-icon="inline-start" />
                {t("home.emptyTrash")}
              </Button>
            )}
          </div>

          {!isTrashView && (
            <section className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                  <SparklesIcon className="size-3.5 text-primary" />
                  <span>{t("home.heroTitle")}</span>
                </div>
                <div className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-muted p-0.5">
                  <button
                    type="button"
                    onClick={() => setPromptKind("project")}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-xs transition-colors",
                      promptKind === "project"
                        ? "bg-card font-medium text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <BoxIcon className="size-3" />
                    <span>{t("home.promptModeProject")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptKind("design-system")}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2.5 text-xs transition-colors",
                      promptKind === "design-system"
                        ? "bg-card font-medium text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <BookOpenIcon className="size-3" />
                    <span>{t("home.promptModeDs")}</span>
                  </button>
                </div>
              </div>

              <Textarea
                rows={3}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  if (!e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                    e.preventDefault();
                    void handlePromptCreate();
                  }
                }}
                placeholder={
                  promptKind === "project"
                    ? t("home.promptPlaceholderProject")
                    : t("home.promptPlaceholderDs")
                }
                className="min-h-20 resize-none border-0 bg-muted/35 p-3 text-[13.5px] shadow-none focus-visible:ring-1"
              />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {promptKind === "project" && (
                    <DesignSystemPicker
                      multiple
                      designSystems={designSystems}
                      value={promptDesignSystems}
                      onChange={setPromptDesignSystems}
                      allowStandalone
                      side="bottom"
                      align="start"
                    />
                  )}
                  <AgentHarnessPicker side="bottom" align="start" />
                </div>
                <Button
                  size="sm"
                  disabled={busy || !promptText.trim()}
                  onClick={() => void handlePromptCreate()}
                >
                  <ArrowUpIcon data-icon="inline-start" />
                  {t("home.promptSubmit")}
                </Button>
              </div>
            </section>
          )}

          {!isTrashView && (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("home.templatesHeading")}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    {
                      id: "pitch-deck" as const,
                      title: t("home.templatePitchDeckTitle"),
                      desc: t("home.templatePitchDeckDesc"),
                      badge: t("home.templatePitchDeckBadge"),
                      icon: PresentationIcon,
                      swatch: "bg-zinc-900 text-indigo-300",
                    },
                    {
                      id: "event-poster" as const,
                      title: t("home.templatePosterTitle"),
                      desc: t("home.templatePosterDesc"),
                      badge: t("home.templatePosterBadge"),
                      icon: ImageIcon,
                      swatch: "bg-[#f5f0e6] text-orange-600",
                    },
                    {
                      id: "saas-app" as const,
                      title: t("home.templateSaasTitle"),
                      desc: t("home.templateSaasDesc"),
                      badge: t("home.templateSaasBadge"),
                      icon: LayoutGridIcon,
                      swatch: "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-300",
                    },
                  ] as const
                ).map((tpl) => {
                  const Icon = tpl.icon;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const existingIds = new Set([
                          ...projects.map((p) => p.id),
                          ...trashedProjects.map((p) => p.id),
                        ]);
                        let slug = `${tpl.id}-demo`;
                        let n = 2;
                        while (existingIds.has(slug)) {
                          slug = `${tpl.id}-demo-${n}`;
                          n += 1;
                        }
                        void initProject({
                          id: slug,
                          name: tpl.title,
                          description: tpl.desc,
                          template: tpl.id,
                        });
                      }}
                      className="group flex items-start gap-3 rounded-xl border bg-card/80 p-3 text-left transition-all hover:border-foreground/25 hover:bg-card hover:shadow-2xs disabled:pointer-events-none disabled:opacity-50"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60",
                          tpl.swatch,
                        )}
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {tpl.title}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {tpl.badge}
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                          {tpl.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {isTrashView ? (
            trashedCount === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-card/40 px-6 py-20 text-center">
                <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Trash2Icon className="size-5" />
                </span>
                <div className="text-sm font-medium text-foreground">
                  {t("home.trashEmptyTitle")}
                </div>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  {t("home.trashEmptyDesc")}
                </p>
              </div>
            ) : (
              <div className="flex flex-col divide-y rounded-xl border bg-card">
                {trashedItems.map((item) => (
                  <div
                    key={`${item.kind}:${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        {item.kind === "project" ? (
                          <BoxIcon className="size-4" />
                        ) : (
                          <BookOpenIcon className="size-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {item.name}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {item.kind === "project"
                              ? t("home.projectFallback")
                              : t("home.dsFallback")}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="font-mono">{item.id}</span>
                          <span>·</span>
                          <span className="font-mono">{item.subtitle}</span>
                          <span>·</span>
                          <span>
                            {t("home.trashedAt", { time: formatTrashedTime(item.trashedAt) })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void (item.kind === "project"
                            ? restoreProject(item.id)
                            : restoreDesignSystem(item.id))
                        }
                      >
                        <RotateCcwIcon data-icon="inline-start" />
                        {t("home.restore")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          setConfirmDelete({
                            kind: item.kind,
                            id: item.id,
                            name: item.name,
                          })
                        }
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2Icon data-icon="inline-start" />
                        {t("home.deletePermanently")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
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
                          setHomeSection("overview");
                          setScope(item.id);
                        }}
                        className={cn(
                          "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
                          scope === item.id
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

              {/* Gallery Grid */}
              {!isEmpty && (
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {/* Project Cards */}
                  {filteredProjects.map((project) => (
                    <div key={project.id} className="group relative flex flex-col">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={t("home.itemActionsAria", { name: project.name })}
                            className="absolute top-2.5 right-2.5 z-10 flex size-7 items-center justify-center rounded-md border bg-card/90 text-muted-foreground opacity-0 shadow-2xs backdrop-blur-xs transition-opacity hover:bg-card hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                          >
                            <MoreHorizontalIcon className="size-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => void duplicateProject(project.id)}>
                            <CopyIcon className="size-3.5" />
                            <span>{t("home.duplicate")}</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() =>
                              requestAnimationFrame(() =>
                                setConfirmTrash({
                                  kind: "project",
                                  id: project.id,
                                  name: project.name,
                                }),
                              )
                            }
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            <span>{t("home.moveToTrash")}</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>

                      <button
                        type="button"
                        onClick={() => void openProjectWorkspace(project.id)}
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="aspect-[16/10] w-full overflow-hidden rounded-xl border bg-muted/25 shadow-2xs transition-all group-hover:border-foreground/20 group-hover:shadow-sm">
                          {project.previewDataUrl ? (
                            <img
                              src={project.previewDataUrl}
                              alt={project.name}
                              className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.015]"
                            />
                          ) : (
                            <div className="canvas-dot-grid flex h-full w-full items-center justify-center px-6 py-4">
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
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col gap-1 px-0.5 pt-2.5">
                          <span className="truncate text-[13.5px] font-medium text-foreground">
                            {project.name}
                          </span>
                          <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                            <span className="tabular-nums">
                              {formatShortDate(project.createdAt)}
                            </span>
                            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                              {t("home.badgeProject")}
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  ))}

                  {/* DesignSystem Cards */}
                  {filteredDesignSystems.map((ds) => {
                    const swatches = Array.from(
                      new Set(
                        ds.previewColors && ds.previewColors.length > 0
                          ? ds.previewColors
                          : FALLBACK_DS_SWATCHES,
                      ),
                    ).slice(0, 4);
                    const primary = swatches[0] ?? "#2563eb";
                    const secondary = swatches[1] ?? swatches[0] ?? "#0f172a";
                    return (
                      <div key={ds.id} className="group relative flex flex-col">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={t("home.itemActionsAria", { name: ds.name })}
                              className="absolute top-2.5 right-2.5 z-10 flex size-7 items-center justify-center rounded-md border bg-card/90 text-muted-foreground opacity-0 shadow-2xs backdrop-blur-xs transition-opacity hover:bg-card hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                            >
                              <MoreHorizontalIcon className="size-3.5" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem onClick={() => void duplicateDesignSystem(ds.id)}>
                              <CopyIcon className="size-3.5" />
                              <span>{t("home.duplicate")}</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                requestAnimationFrame(() =>
                                  setConfirmTrash({
                                    kind: "design-system",
                                    id: ds.id,
                                    name: ds.name,
                                  }),
                                )
                              }
                              className="text-destructive focus:text-destructive"
                            >
                              <Trash2Icon className="size-3.5" />
                              <span>{t("home.moveToTrash")}</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>

                        <button
                          type="button"
                          onClick={() => void openDesignSystemWorkspace(ds.id)}
                          className="flex flex-1 flex-col text-left"
                        >
                          {/* Brand-Book Specimen Cover driven by Real Tokens */}
                          <div
                            style={{
                              backgroundImage: `linear-gradient(135deg, color-mix(in srgb, ${primary} 12%, var(--card)) 0%, color-mix(in srgb, ${secondary} 10%, var(--card)) 100%)`,
                            }}
                            className="relative flex aspect-[16/10] w-full gap-3 overflow-hidden rounded-xl border p-4 shadow-2xs transition-all group-hover:border-foreground/20 group-hover:shadow-sm"
                          >
                            {/* Left: Typography + Micro UI Specimen */}
                            <div className="flex min-w-0 flex-1 flex-col justify-between rounded-lg border border-black/6 bg-card/85 p-3 shadow-2xs backdrop-blur-xs transition-transform duration-200 group-hover:-translate-y-0.5 dark:border-white/10">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex flex-col gap-1">
                                  <span className="text-[26px] font-semibold leading-none tracking-tight text-foreground">
                                    Aa
                                  </span>
                                  <span className="h-1.5 w-16 rounded-full bg-foreground/15" />
                                </div>
                                <span
                                  style={{ backgroundColor: primary }}
                                  className="inline-flex h-4 w-7 items-center justify-end rounded-full p-0.5 opacity-90"
                                >
                                  <span className="size-3 rounded-full bg-white shadow-2xs" />
                                </span>
                              </div>

                              <div className="flex flex-col gap-2">
                                <div className="flex h-6 items-center gap-1.5 rounded-md border bg-background/80 px-2">
                                  <span
                                    style={{ backgroundColor: primary }}
                                    className="size-1.5 rounded-full"
                                  />
                                  <span className="h-1.5 w-14 rounded-full bg-muted-foreground/25" />
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    style={{ backgroundColor: primary }}
                                    className="flex h-6 flex-1 items-center justify-center rounded-md shadow-2xs"
                                  >
                                    <span className="h-1.5 w-8 rounded-full bg-white/85" />
                                  </span>
                                  <span
                                    style={{
                                      backgroundColor: `color-mix(in srgb, ${secondary} 16%, transparent)`,
                                    }}
                                    className="flex h-6 w-12 items-center justify-center rounded-md border border-black/5 dark:border-white/10"
                                  >
                                    <span className="h-1.5 w-6 rounded-full bg-foreground/30" />
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Right: Stacked Palette Strip */}
                            <div className="flex w-[30%] shrink-0 flex-col gap-1.5">
                              {swatches.map((hex) => (
                                <div
                                  key={hex}
                                  title={hex}
                                  style={{ backgroundColor: hex }}
                                  className="flex-1 rounded-md border border-black/10 shadow-2xs dark:border-white/15"
                                />
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-col gap-1 px-0.5 pt-2.5">
                            <span className="truncate text-[13.5px] font-medium text-foreground">
                              {ds.name}
                            </span>
                            <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                              <span className="tabular-nums">{formatShortDate(ds.createdAt)}</span>
                              <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                {t("home.badgeDesignSystem")}
                              </span>
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {!isEmpty && filteredProjects.length === 0 && filteredDesignSystems.length === 0 && (
                <div className="py-16 text-center text-sm text-muted-foreground">
                  {t("home.noMatches", { query })}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      {/* Move to Trash Confirmation */}
      <AlertDialog
        open={Boolean(confirmTrash)}
        onOpenChange={(open) => {
          if (!open) setConfirmTrash(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("home.confirmTrashTitle", { name: confirmTrash?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmTrash?.kind === "project"
                ? t("home.confirmTrashProjectDesc")
                : t("home.confirmTrashDsDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmTrash?.kind === "design-system" && affectedProjectsForConfirm.length > 0 && (
            <div className="rounded-lg border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              {t("home.confirmDeleteDsDetachedHint", {
                count: affectedProjectsForConfirm.length,
                projects: affectedProjectsForConfirm.map((p) => p.name).join(", "),
              })}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmTrash()}
            >
              {t("home.confirmTrashAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Permanent Delete Confirmation */}
      <AlertDialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("home.confirmDeleteTitle", { name: confirmDelete?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete?.kind === "project"
                ? t("home.confirmDeleteProjectDesc")
                : t("home.confirmDeleteDsDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmDelete?.kind === "design-system" && affectedProjectsForConfirm.length > 0 && (
            <div className="rounded-lg border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              {t("home.confirmDeleteDsDetachedHint", {
                count: affectedProjectsForConfirm.length,
                projects: affectedProjectsForConfirm.map((p) => p.name).join(", "),
              })}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmDelete()}
            >
              {t("home.deletePermanently")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Empty Trash Confirmation */}
      <AlertDialog open={confirmEmptyTrash} onOpenChange={setConfirmEmptyTrash}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("home.confirmEmptyTrashTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("home.confirmEmptyTrashDesc", { count: trashedCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmEmptyTrash()}
            >
              {t("home.emptyTrash")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
