import {
  ArrowUpIcon,
  BookOpenIcon,
  BoxIcon,
  CheckIcon,
  CheckSquareIcon,
  ClockIcon,
  CopyIcon,
  FileIcon,
  ImageIcon,
  LayoutGridIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PaperclipIcon,
  PencilIcon,
  PresentationIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import {
  DesignSystemPicker,
  type DesignSystemSelectionItem,
} from "@/components/DesignSystemPicker";
import { ReferenceDirPicker } from "@/components/ReferenceDirPicker";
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
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { ChatAttachmentDraft } from "../../../shared/ipc-types";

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
    renameProject,
    renameDesignSystem,
    duplicateProject,
    duplicateDesignSystem,
    trashProject,
    trashAssetsBatch,
    restoreProject,
    deleteProjectPermanently,
    trashDesignSystem,
    restoreDesignSystem,
    deleteDesignSystemPermanently,
    emptyTrash,
    systemInfo,
    busy,
  } = useWorkbenchStore();

  const [scope, setScope] = useState<HomeScope>("all");
  const [query, setQuery] = useState("");
  const [promptKind, setPromptKind] = useState<"project" | "design-system">("project");
  const [promptText, setPromptText] = useState("");
  const [creatingFromPrompt, setCreatingFromPrompt] = useState(false);
  const [promptDesignSystems, setPromptDesignSystems] = useState<DesignSystemSelectionItem[]>([]);
  const [homeReferenceDirs, setHomeReferenceDirs] = useState<string[]>([]);
  const [homeAttachments, setHomeAttachments] = useState<ChatAttachmentDraft[]>([]);
  const [selectedAssetKeys, setSelectedAssetKeys] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [confirmBatchTrash, setConfirmBatchTrash] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ConfirmAssetTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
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

  const filteredGalleryItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const projectItems =
      scope === "design-systems"
        ? []
        : projects
            .filter(
              (project) =>
                !q ||
                project.name.toLowerCase().includes(q) ||
                project.id.toLowerCase().includes(q),
            )
            .map((project) => ({
              kind: "project" as const,
              key: `project:${project.id}`,
              updatedAt: project.updatedAt || project.createdAt,
              project,
            }));
    const dsItems =
      scope === "projects"
        ? []
        : designSystems
            .filter(
              (ds) => !q || ds.name.toLowerCase().includes(q) || ds.id.toLowerCase().includes(q),
            )
            .map((ds) => ({
              kind: "design-system" as const,
              key: `design-system:${ds.id}`,
              updatedAt: ds.updatedAt || ds.createdAt,
              ds,
            }));
    return [...projectItems, ...dsItems].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [projects, designSystems, scope, query]);

  const isMultiSelectActive = selectionMode || selectedAssetKeys.size > 0;

  const toggleAssetSelected = (key: string) => {
    setSelectedAssetKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleConfirmBatchTrash = async () => {
    const targets: Array<{ kind: "project" | "design-system"; id: string }> = [];
    for (const key of selectedAssetKeys) {
      const sep = key.indexOf(":");
      if (sep <= 0) continue;
      const kind = key.slice(0, sep) as "project" | "design-system";
      const id = key.slice(sep + 1);
      if (id) targets.push({ kind, id });
    }
    setConfirmBatchTrash(false);
    if (targets.length === 0) return;
    const ok = await trashAssetsBatch(targets);
    if (ok) {
      setSelectedAssetKeys(new Set());
      setSelectionMode(false);
    }
  };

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

  const handleConfirmRename = async () => {
    if (!renameTarget || !renameValue.trim()) return;
    const target = renameTarget;
    const nextName = renameValue.trim();
    setRenameTarget(null);
    if (target.kind === "project") {
      await renameProject(target.id, nextName);
    } else {
      await renameDesignSystem(target.id, nextName);
    }
  };

  const handlePromptCreate = async () => {
    const text = promptText.trim();
    if (!text || busy || creatingFromPrompt) return;
    setCreatingFromPrompt(true);
    try {
      const ok = await createFromHomePrompt({
        kind: promptKind,
        prompt: text,
        ...(promptKind === "project" && promptDesignSystems.length > 0
          ? { designSystems: promptDesignSystems }
          : {}),
        ...(homeReferenceDirs.length > 0 ? { referenceDirs: homeReferenceDirs } : {}),
        ...(homeAttachments.length > 0 ? { attachments: homeAttachments } : {}),
      });
      if (ok) {
        setPromptText("");
        setHomeReferenceDirs([]);
        setHomeAttachments([]);
      }
    } finally {
      setCreatingFromPrompt(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Quiet Studio Index Rail */}
      <aside className="flex w-60 shrink-0 flex-col bg-background px-2.5 pt-2 pb-3">
        <ScrollArea className="studio-scroll-fade min-h-0 flex-1">
          <nav className="flex flex-col gap-0.5 pb-6" aria-label={t("home.workspaceIndex")}>
            <button
              type="button"
              onClick={() => {
                setHomeSection("overview");
                setScope("all");
              }}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors",
                !isTrashView
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t("home.overview")}</span>
              <span className="tabular-nums text-[11px] text-muted-foreground/75">
                {totalCount}
              </span>
            </button>

            <div className="mt-5 mb-1.5 px-2.5 text-[11.5px] font-medium text-muted-foreground/80">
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
                      <DropdownMenuItem
                        onSelect={() => {
                          setRenameValue(project.name);
                          requestAnimationFrame(() =>
                            setRenameTarget({
                              kind: "project",
                              id: project.id,
                              name: project.name,
                            }),
                          );
                        }}
                      >
                        <PencilIcon className="size-3.5" />
                        <span>{t("home.rename")}</span>
                      </DropdownMenuItem>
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
                      <DropdownMenuItem
                        onSelect={() => {
                          setRenameValue(ds.name);
                          requestAnimationFrame(() =>
                            setRenameTarget({
                              kind: "design-system",
                              id: ds.id,
                              name: ds.name,
                            }),
                          );
                        }}
                      >
                        <PencilIcon className="size-3.5" />
                        <span>{t("home.rename")}</span>
                      </DropdownMenuItem>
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
        <div className="mt-2 pt-2">
          <button
            type="button"
            onClick={() => setHomeSection("trash")}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors",
              isTrashView
                ? "bg-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Trash2Icon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("home.trash")}</span>
            {trashedCount > 0 && (
              <span className="tabular-nums text-[11px] text-muted-foreground/75">
                {trashedCount}
              </span>
            )}
          </button>
        </div>
      </aside>

      {/* Main Gallery Surface (Framed Studio Panel) */}
      <div className="studio-panel mb-2 mr-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex max-w-6xl flex-col gap-7 px-8 py-8">
            {/* Header */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-baseline gap-3">
                <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-foreground">
                  {isTrashView ? t("home.trash") : t("nav.workspace")}
                </h1>
                <span className="tabular-nums text-[12.5px] text-muted-foreground">
                  {isTrashView
                    ? t("home.trashCountSummary", { count: trashedCount })
                    : t("home.summaryCounts", {
                        projects: projects.length,
                        projectUnit:
                          projects.length === 1
                            ? t("home.projectSingular")
                            : t("home.projectPlural"),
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
              <section
                style={{ viewTransitionName: "murasaki-composer" }}
                className={cn(
                  "studio-card-elevated rounded-2xl p-4 transition-all focus-within:ring-2 focus-within:ring-ring/20",
                  creatingFromPrompt && "ring-2 ring-ring/20",
                )}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                    {creatingFromPrompt ? (
                      <Loader2Icon className="size-3.5 animate-spin text-foreground" />
                    ) : (
                      <SparklesIcon className="size-3.5 text-muted-foreground" />
                    )}
                    <span>{creatingFromPrompt ? "正在准备工作区…" : t("home.heroTitle")}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <ReferenceDirPicker
                      referenceDirs={homeReferenceDirs}
                      homeDir={systemInfo?.homeDir}
                      disabled={busy || creatingFromPrompt}
                      onAddDir={(dir) =>
                        setHomeReferenceDirs((prev) => (prev.includes(dir) ? prev : [...prev, dir]))
                      }
                      onRemoveDir={(dir) =>
                        setHomeReferenceDirs((prev) => prev.filter((d) => d !== dir))
                      }
                    />
                    <div className="studio-segmented text-xs">
                      <button
                        type="button"
                        disabled={creatingFromPrompt}
                        data-active={promptKind === "project"}
                        onClick={() => setPromptKind("project")}
                        className="studio-segmented-item inline-flex h-6 items-center gap-1.5 px-2.5 text-[12px]"
                      >
                        <BoxIcon className="size-3" />
                        <span>{t("home.promptModeProject")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={creatingFromPrompt}
                        data-active={promptKind === "design-system"}
                        onClick={() => setPromptKind("design-system")}
                        className="studio-segmented-item inline-flex h-6 items-center gap-1.5 px-2.5 text-[12px]"
                      >
                        <BookOpenIcon className="size-3" />
                        <span>{t("home.promptModeDs")}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {homeAttachments.length > 0 && (
                  <AttachmentGroup className="mb-2 gap-1.5">
                    {homeAttachments.map((att) => (
                      <Attachment key={att.id} size="xs" title={att.name} className="min-w-0">
                        <AttachmentMedia variant={att.previewDataUrl ? "image" : "icon"}>
                          {att.previewDataUrl ? (
                            <img
                              src={att.previewDataUrl}
                              alt={att.name}
                              className="size-full object-cover"
                            />
                          ) : (
                            <FileIcon />
                          )}
                        </AttachmentMedia>
                        <AttachmentContent>
                          <AttachmentTitle className="max-w-36 text-[10.5px]">
                            {att.name}
                          </AttachmentTitle>
                        </AttachmentContent>
                        <AttachmentActions>
                          <AttachmentAction
                            onClick={() =>
                              setHomeAttachments((prev) =>
                                prev.filter((item) => item.id !== att.id),
                              )
                            }
                            title={t("acp.removeAttachmentTooltip")}
                          >
                            <XIcon className="size-3" />
                          </AttachmentAction>
                        </AttachmentActions>
                      </Attachment>
                    ))}
                  </AttachmentGroup>
                )}

                <Textarea
                  rows={3}
                  value={promptText}
                  disabled={creatingFromPrompt}
                  onChange={(e) => setPromptText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    if (!e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                      e.preventDefault();
                      void handlePromptCreate();
                    }
                  }}
                  placeholder={
                    promptKind === "design-system"
                      ? t("home.promptPlaceholderDs")
                      : t("home.promptPlaceholderProject")
                  }
                  className="min-h-20 resize-none rounded-xl border-0 bg-preview p-3.5 text-[13.5px] shadow-[inset_0_0_0_1px_var(--card-stroke)] focus-visible:ring-1"
                />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={creatingFromPrompt}
                      onClick={() => {
                        void window.murasaki.dialog.pickFiles("__home__").then((items) => {
                          if (items.length > 0) {
                            setHomeAttachments((prev) => [...prev, ...items]);
                          }
                        });
                      }}
                      title={t("acp.attachFilesAction")}
                      aria-label={t("acp.attachFilesAction")}
                      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-transparent bg-muted/55 text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                    >
                      <PaperclipIcon className="size-3.5" />
                    </button>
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
                    disabled={busy || creatingFromPrompt || !promptText.trim()}
                    onClick={() => void handlePromptCreate()}
                    className="min-w-[96px]"
                  >
                    {creatingFromPrompt ? (
                      <>
                        <Loader2Icon data-icon="inline-start" className="animate-spin" />
                        <span>创建中…</span>
                      </>
                    ) : (
                      <>
                        <ArrowUpIcon data-icon="inline-start" />
                        {t("home.promptSubmit")}
                      </>
                    )}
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
                        className="studio-card-elevated group flex items-start gap-3 rounded-xl p-3 text-left transition-all hover:shadow-(--shadow-lift) disabled:pointer-events-none disabled:opacity-50"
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
                <div className="studio-spec-list flex flex-col">
                  {trashedItems.map((item) => (
                    <div
                      key={`${item.kind}:${item.id}`}
                      className="studio-spec-row flex flex-wrap items-center justify-between gap-3 px-4 py-3"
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
                    <div className="studio-segmented">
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
                          data-active={scope === item.id}
                          onClick={() => {
                            setHomeSection("overview");
                            setScope(item.id);
                          }}
                          className="studio-segmented-item inline-flex h-7 items-center gap-1.5 px-3 text-[12.5px]"
                        >
                          <span>{item.label}</span>
                          <span className="tabular-nums text-[11px] text-muted-foreground/75">
                            {item.count}
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={isMultiSelectActive ? "secondary" : "ghost"}
                        onClick={() => {
                          if (isMultiSelectActive) {
                            setSelectionMode(false);
                            setSelectedAssetKeys(new Set());
                          } else {
                            setSelectionMode(true);
                          }
                        }}
                        className="h-8 gap-1.5 rounded-full px-3 text-[12.5px] text-muted-foreground hover:text-foreground"
                      >
                        <CheckSquareIcon className="size-3.5" />
                        <span>{isMultiSelectActive ? "完成选择" : "多选"}</span>
                      </Button>
                      <div className="relative w-56">
                        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder={t("home.filterPlaceholder")}
                          className="h-8 rounded-full bg-card pl-8.5 text-[12.5px]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Gallery Grid (Sorted by updatedAt DESC) */}
                {!isEmpty && (
                  <div className="grid grid-cols-1 gap-5 pb-14 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredGalleryItems.map((entry) => {
                      const isSelected = selectedAssetKeys.has(entry.key);
                      if (entry.kind === "project") {
                        const project = entry.project;
                        return (
                          <div key={entry.key} className="group relative flex flex-col">
                            <button
                              type="button"
                              aria-label={isSelected ? "取消选中" : "选中此项"}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleAssetSelected(entry.key);
                              }}
                              className={cn(
                                "absolute top-2.5 left-2.5 z-10 flex size-6 items-center justify-center rounded-md border transition-all",
                                isSelected
                                  ? "border-primary bg-primary text-primary-foreground opacity-100 shadow-xs"
                                  : isMultiSelectActive
                                    ? "border-border/90 bg-card/90 text-transparent opacity-100 backdrop-blur-xs hover:border-foreground/40"
                                    : "border-border/90 bg-card/90 text-transparent opacity-0 backdrop-blur-xs hover:border-foreground/40 group-hover:opacity-100",
                              )}
                            >
                              <CheckIcon className="size-3.5 stroke-[2.5]" />
                            </button>

                            {!isMultiSelectActive && (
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
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      setRenameValue(project.name);
                                      requestAnimationFrame(() =>
                                        setRenameTarget({
                                          kind: "project",
                                          id: project.id,
                                          name: project.name,
                                        }),
                                      );
                                    }}
                                  >
                                    <PencilIcon className="size-3.5" />
                                    <span>{t("home.rename")}</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() => void duplicateProject(project.id)}
                                  >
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
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                if (isMultiSelectActive) {
                                  toggleAssetSelected(entry.key);
                                } else {
                                  void openProjectWorkspace(project.id);
                                }
                              }}
                              className={cn(
                                "studio-stage-card flex flex-1 flex-col text-left",
                                isSelected && "ring-2 ring-ring/50",
                              )}
                            >
                              <div className="studio-stage-well aspect-[16/10] w-full overflow-hidden">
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

                              <div className="flex flex-col gap-0.5 px-2 py-2.5">
                                <span className="truncate text-[13px] font-medium text-foreground">
                                  {project.name}
                                </span>
                                <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                                  <span className="tabular-nums">
                                    {formatShortDate(entry.updatedAt)}
                                  </span>
                                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                    {t("home.badgeProject")}
                                  </span>
                                </div>
                              </div>
                            </button>
                          </div>
                        );
                      }

                      const ds = entry.ds;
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
                        <div key={entry.key} className="group relative flex flex-col">
                          <button
                            type="button"
                            aria-label={isSelected ? "取消选中" : "选中此项"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleAssetSelected(entry.key);
                            }}
                            className={cn(
                              "absolute top-2.5 left-2.5 z-10 flex size-6 items-center justify-center rounded-md border transition-all",
                              isSelected
                                ? "border-primary bg-primary text-primary-foreground opacity-100 shadow-xs"
                                : isMultiSelectActive
                                  ? "border-border/90 bg-card/90 text-transparent opacity-100 backdrop-blur-xs hover:border-foreground/40"
                                  : "border-border/90 bg-card/90 text-transparent opacity-0 backdrop-blur-xs hover:border-foreground/40 group-hover:opacity-100",
                            )}
                          >
                            <CheckIcon className="size-3.5 stroke-[2.5]" />
                          </button>

                          {!isMultiSelectActive && (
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
                                <DropdownMenuItem
                                  onSelect={() => {
                                    setRenameValue(ds.name);
                                    requestAnimationFrame(() =>
                                      setRenameTarget({
                                        kind: "design-system",
                                        id: ds.id,
                                        name: ds.name,
                                      }),
                                    );
                                  }}
                                >
                                  <PencilIcon className="size-3.5" />
                                  <span>{t("home.rename")}</span>
                                </DropdownMenuItem>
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
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              if (isMultiSelectActive) {
                                toggleAssetSelected(entry.key);
                              } else {
                                void openDesignSystemWorkspace(ds.id);
                              }
                            }}
                            className={cn(
                              "studio-stage-card flex flex-1 flex-col text-left",
                              isSelected && "ring-2 ring-ring/50",
                            )}
                          >
                            <div
                              style={{
                                backgroundImage: `linear-gradient(135deg, color-mix(in srgb, ${primary} 12%, var(--preview)) 0%, color-mix(in srgb, ${secondary} 10%, var(--preview)) 100%)`,
                              }}
                              className="studio-stage-well relative flex aspect-[16/10] w-full gap-3 overflow-hidden p-4"
                            >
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

                            <div className="flex flex-col gap-0.5 px-2 py-2.5">
                              <span className="truncate text-[13px] font-medium text-foreground">
                                {ds.name}
                              </span>
                              <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                                <span className="tabular-nums">
                                  {formatShortDate(entry.updatedAt)}
                                </span>
                                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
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

                {!isEmpty && filteredGalleryItems.length === 0 && (
                  <div className="py-16 text-center text-sm text-muted-foreground">
                    {t("home.noMatches", { query })}
                  </div>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </div>

      {/* Floating Multi-Select Batch Action Bar */}
      {!isTrashView && selectedAssetKeys.size > 0 && (
        <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2">
          <div className="studio-pill flex items-center gap-3 rounded-full px-4 py-2 text-xs">
            <span className="tabular-nums font-medium text-foreground">
              已选择 {selectedAssetKeys.size} 项
            </span>
            <span className="h-3.5 w-px bg-border" />
            <button
              type="button"
              onClick={() => {
                if (selectedAssetKeys.size === filteredGalleryItems.length) {
                  setSelectedAssetKeys(new Set());
                } else {
                  setSelectedAssetKeys(new Set(filteredGalleryItems.map((i) => i.key)));
                }
              }}
              className="text-muted-foreground transition-colors hover:text-foreground"
            >
              {selectedAssetKeys.size === filteredGalleryItems.length ? "取消全选" : "全选"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedAssetKeys(new Set());
                setSelectionMode(false);
              }}
              className="text-muted-foreground transition-colors hover:text-foreground"
            >
              取消
            </button>
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => setConfirmBatchTrash(true)}
              className="h-7 gap-1 rounded-full px-3 text-xs"
            >
              <Trash2Icon className="size-3" />
              <span>移入废纸篓</span>
            </Button>
          </div>
        </div>
      )}

      {/* Batch Move to Trash Confirmation */}
      <AlertDialog open={confirmBatchTrash} onOpenChange={setConfirmBatchTrash}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>确认将 {selectedAssetKeys.size} 项移入废纸篓？</AlertDialogTitle>
            <AlertDialogDescription>
              选中的项目与设计体系将被移入废纸篓，之后仍可在废纸篓中恢复或彻底清空。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmBatchTrash()}
            >
              {t("home.confirmTrashAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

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

      {/* Rename Project / DesignSystem Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("home.renameTitle", { name: renameTarget?.name ?? "" })}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            placeholder={t("home.renamePlaceholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && renameValue.trim()) {
                e.preventDefault();
                void handleConfirmRename();
              }
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={busy || !renameValue.trim()}
              onClick={() => void handleConfirmRename()}
            >
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
