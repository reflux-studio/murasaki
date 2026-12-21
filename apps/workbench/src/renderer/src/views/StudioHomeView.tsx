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

interface ConfirmWorkspaceTarget {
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
    registryDesignSystems,
    workspaces,
    trashedWorkspaces,
    openWorkspace,
    createFromHomePrompt,
    initWorkspace,
    ensureWorkspacePreview,
    renameWorkspace,
    duplicateWorkspace,
    trashWorkspace,
    trashWorkspacesBatch,
    restoreWorkspace,
    deleteWorkspacePermanently,
    emptyTrash,
    systemInfo,
    busy,
  } = useWorkbenchStore();

  const [query, setQuery] = useState("");
  const [promptText, setPromptText] = useState("");
  const [creatingFromPrompt, setCreatingFromPrompt] = useState(false);
  const [promptDesignSystems, setPromptDesignSystems] = useState<DesignSystemSelectionItem[]>([]);
  const [homeReferenceDirs, setHomeReferenceDirs] = useState<string[]>([]);
  const [homeAttachments, setHomeAttachments] = useState<ChatAttachmentDraft[]>([]);
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [confirmBatchTrash, setConfirmBatchTrash] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ConfirmWorkspaceTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmTrash, setConfirmTrash] = useState<ConfirmWorkspaceTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ConfirmWorkspaceTarget | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);

  const attemptedPreviewIdsRef = useRef<Set<string>>(new Set());

  const totalCount = workspaces.length;
  const trashedCount = trashedWorkspaces.length;
  const isTrashView = homeSection === "trash";

  // Quietly generate clean first-screen covers in series for existing workspaces missing preview.jpg
  useEffect(() => {
    if (isTrashView) return;
    const pending = workspaces.filter(
      (workspace) =>
        ((workspace.frameCount ?? 0) > 0 || workspace.hasLocalDesignSystem) &&
        !workspace.previewDataUrl &&
        !attemptedPreviewIdsRef.current.has(workspace.id),
    );
    if (pending.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const workspace of pending) {
        if (cancelled) break;
        attemptedPreviewIdsRef.current.add(workspace.id);
        await ensureWorkspacePreview(workspace.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isTrashView, workspaces, ensureWorkspacePreview]);

  const sortedWorkspaces = useMemo(
    () =>
      [...workspaces].sort((a, b) =>
        (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
      ),
    [workspaces],
  );

  const filteredWorkspaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedWorkspaces.filter(
      (workspace) =>
        !q ||
        workspace.name.toLowerCase().includes(q) ||
        workspace.id.toLowerCase().includes(q) ||
        workspace.description.toLowerCase().includes(q),
    );
  }, [sortedWorkspaces, query]);

  const isMultiSelectActive = selectionMode || selectedWorkspaceIds.size > 0;

  const toggleWorkspaceSelected = (id: string) => {
    setSelectedWorkspaceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmBatchTrash = async () => {
    const ids = Array.from(selectedWorkspaceIds);
    setConfirmBatchTrash(false);
    if (ids.length === 0) return;
    const ok = await trashWorkspacesBatch(ids);
    if (ok) {
      setSelectedWorkspaceIds(new Set());
      setSelectionMode(false);
    }
  };

  const handleConfirmTrash = async () => {
    if (!confirmTrash) return;
    const target = confirmTrash;
    setConfirmTrash(null);
    await trashWorkspace(target.id);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    await deleteWorkspacePermanently(target.id);
  };

  const handleConfirmEmptyTrash = async () => {
    setConfirmEmptyTrash(false);
    await emptyTrash();
  };

  const isEmpty = workspaces.length === 0;

  const handleConfirmRename = async () => {
    if (!renameTarget || !renameValue.trim()) return;
    const target = renameTarget;
    const nextName = renameValue.trim();
    setRenameTarget(null);
    await renameWorkspace(target.id, nextName);
  };

  const handlePromptCreate = async () => {
    const text = promptText.trim();
    if (!text || busy || creatingFromPrompt) return;
    setCreatingFromPrompt(true);
    try {
      const ok = await createFromHomePrompt({
        prompt: text,
        ...(promptDesignSystems.length > 0 ? { designSystems: promptDesignSystems } : {}),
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
              onClick={() => setHomeSection("overview")}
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
              {t("nav.workspace")}
            </div>

            {sortedWorkspaces.length === 0 ? (
              <p className="px-2.5 py-1 text-xs text-muted-foreground/70">
                {t("home.noProjectsYet")}
              </p>
            ) : (
              sortedWorkspaces.map((workspace) => (
                <div
                  key={workspace.id}
                  className="group relative flex h-8 items-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-foreground"
                >
                  <button
                    type="button"
                    onClick={() => void openWorkspace(workspace.id)}
                    className="flex h-full min-w-0 flex-1 items-center gap-2 px-2.5 pr-7 text-left text-[13px]"
                  >
                    <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={t("home.itemActionsAria", { name: workspace.name })}
                        className="absolute right-1 flex size-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/70 hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem
                        onSelect={() => {
                          setRenameValue(workspace.name);
                          requestAnimationFrame(() =>
                            setRenameTarget({ id: workspace.id, name: workspace.name }),
                          );
                        }}
                      >
                        <PencilIcon className="size-3.5" />
                        <span>{t("home.rename")}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => void duplicateWorkspace(workspace.id)}>
                        <CopyIcon className="size-3.5" />
                        <span>{t("home.duplicate")}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          requestAnimationFrame(() =>
                            setConfirmTrash({ id: workspace.id, name: workspace.name }),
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

      {/* Main Gallery Surface */}
      <div className="studio-panel mb-2 mr-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex max-w-6xl flex-col gap-7 px-8 py-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-baseline gap-3">
                <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-foreground">
                  {isTrashView ? t("home.trash") : t("nav.workspace")}
                </h1>
                <span className="tabular-nums text-[12.5px] text-muted-foreground">
                  {isTrashView
                    ? t("home.trashCountSummary", { count: trashedCount })
                    : `${totalCount} 个工作区`}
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
                  placeholder={t("home.promptPlaceholderProject")}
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
                    <DesignSystemPicker
                      multiple
                      designSystems={registryDesignSystems}
                      value={promptDesignSystems}
                      onChange={setPromptDesignSystems}
                      allowStandalone
                      side="bottom"
                      align="start"
                    />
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
                            ...workspaces.map((w) => w.id),
                            ...trashedWorkspaces.map((w) => w.id),
                          ]);
                          let slug = `${tpl.id}-demo`;
                          let n = 2;
                          while (existingIds.has(slug)) {
                            slug = `${tpl.id}-demo-${n}`;
                            n += 1;
                          }
                          void initWorkspace({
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
                  {trashedWorkspaces.map((workspace) => (
                    <div
                      key={workspace.id}
                      className="studio-spec-row flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                          {workspace.hasLocalDesignSystem ? (
                            <BookOpenIcon className="size-4" />
                          ) : (
                            <BoxIcon className="size-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {workspace.name}
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {workspace.hasLocalDesignSystem
                                ? t("home.badgeDesignSystem")
                                : t("home.badgeProject")}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono">{workspace.id}</span>
                            <span>·</span>
                            <span className="font-mono">
                              {workspace.designSystems
                                .map((r) => `${r.id}@${r.version}`)
                                .join(" + ") ||
                                (workspace.hasLocalDesignSystem
                                  ? t("ds.sourceLocal")
                                  : t("common.standalone"))}
                            </span>
                            <span>·</span>
                            <span>
                              {t("home.trashedAt", {
                                time: formatTrashedTime(workspace.trashedAt ?? workspace.createdAt),
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void restoreWorkspace(workspace.id)}
                        >
                          <RotateCcwIcon data-icon="inline-start" />
                          {t("home.restore")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            setConfirmDelete({ id: workspace.id, name: workspace.name })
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
                {!isEmpty && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <span>全部工作区</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] tabular-nums">
                        {filteredWorkspaces.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant={isMultiSelectActive ? "secondary" : "ghost"}
                        onClick={() => {
                          if (isMultiSelectActive) {
                            setSelectionMode(false);
                            setSelectedWorkspaceIds(new Set());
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

                {!isEmpty && (
                  <div className="grid grid-cols-1 gap-5 pb-14 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredWorkspaces.map((workspace) => {
                      const isSelected = selectedWorkspaceIds.has(workspace.id);
                      const swatches = Array.from(
                        new Set(
                          registryDesignSystems
                            .find((ds) => ds.dsId === workspace.designSystems[0]?.id)
                            ?.previewColors?.slice(0, 4) ?? FALLBACK_DS_SWATCHES,
                        ),
                      );
                      const badgeLabel =
                        workspace.apps.length === 0 && workspace.hasLocalDesignSystem
                          ? t("home.badgeDesignSystem")
                          : t("home.badgeProject");
                      return (
                        <div key={workspace.id} className="group relative flex flex-col">
                          <button
                            type="button"
                            aria-label={isSelected ? "取消选中" : "选中此项"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleWorkspaceSelected(workspace.id);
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
                                  aria-label={t("home.itemActionsAria", { name: workspace.name })}
                                  className="absolute top-2.5 right-2.5 z-10 flex size-7 items-center justify-center rounded-md border bg-card/90 text-muted-foreground opacity-0 shadow-2xs backdrop-blur-xs transition-opacity hover:bg-card hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100"
                                >
                                  <MoreHorizontalIcon className="size-3.5" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-44">
                                <DropdownMenuItem
                                  onSelect={() => {
                                    setRenameValue(workspace.name);
                                    requestAnimationFrame(() =>
                                      setRenameTarget({
                                        id: workspace.id,
                                        name: workspace.name,
                                      }),
                                    );
                                  }}
                                >
                                  <PencilIcon className="size-3.5" />
                                  <span>{t("home.rename")}</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => void duplicateWorkspace(workspace.id)}
                                >
                                  <CopyIcon className="size-3.5" />
                                  <span>{t("home.duplicate")}</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() =>
                                    requestAnimationFrame(() =>
                                      setConfirmTrash({
                                        id: workspace.id,
                                        name: workspace.name,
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
                                toggleWorkspaceSelected(workspace.id);
                              } else {
                                void openWorkspace(workspace.id);
                              }
                            }}
                            className={cn(
                              "studio-stage-card flex flex-1 flex-col text-left",
                              isSelected && "ring-2 ring-ring/50",
                            )}
                          >
                            <div className="studio-stage-well aspect-[16/10] w-full overflow-hidden">
                              {workspace.previewDataUrl ? (
                                <img
                                  src={workspace.previewDataUrl}
                                  alt={workspace.name}
                                  className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.015]"
                                />
                              ) : (
                                <div
                                  style={{
                                    backgroundImage: `linear-gradient(135deg, color-mix(in srgb, ${swatches[0] ?? "#2563eb"} 12%, var(--preview)) 0%, color-mix(in srgb, ${swatches[1] ?? swatches[0] ?? "#0f172a"} 10%, var(--preview)) 100%)`,
                                  }}
                                  className="canvas-dot-grid flex h-full w-full items-center justify-center px-6 py-4"
                                >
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
                                {workspace.name}
                              </span>
                              <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                                <span className="tabular-nums">
                                  {formatShortDate(workspace.updatedAt || workspace.createdAt)}
                                </span>
                                <div className="flex items-center gap-1">
                                  {workspace.designSystems.map((ref) => (
                                    <span
                                      key={ref.id}
                                      className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground"
                                    >
                                      {ref.id}
                                    </span>
                                  ))}
                                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                                    {badgeLabel}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!isEmpty && filteredWorkspaces.length === 0 && (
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
      {!isTrashView && selectedWorkspaceIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2">
          <div className="studio-pill flex items-center gap-3 rounded-full px-4 py-2 text-xs">
            <span className="tabular-nums font-medium text-foreground">
              已选择 {selectedWorkspaceIds.size} 项
            </span>
            <span className="h-3.5 w-px bg-border" />
            <button
              type="button"
              onClick={() => {
                if (selectedWorkspaceIds.size === filteredWorkspaces.length) {
                  setSelectedWorkspaceIds(new Set());
                } else {
                  setSelectedWorkspaceIds(new Set(filteredWorkspaces.map((w) => w.id)));
                }
              }}
              className="text-muted-foreground transition-colors hover:text-foreground"
            >
              {selectedWorkspaceIds.size === filteredWorkspaces.length ? "取消全选" : "全选"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedWorkspaceIds(new Set());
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

      <AlertDialog open={confirmBatchTrash} onOpenChange={setConfirmBatchTrash}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              确认将 {selectedWorkspaceIds.size} 个工作区移入废纸篓？
            </AlertDialogTitle>
            <AlertDialogDescription>
              选中的工作区将被移入废纸篓，之后仍可在废纸篓中恢复或彻底清空。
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
            <AlertDialogDescription>{t("home.confirmTrashWorkspaceDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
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
            <AlertDialogDescription>{t("home.confirmDeleteWorkspaceDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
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
