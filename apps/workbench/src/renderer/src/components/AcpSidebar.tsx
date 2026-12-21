import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FolderOpenIcon,
  HistoryIcon,
  LayersIcon,
  ListPlusIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PaperclipIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { type ClipboardEvent, type DragEvent, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import { AgentPlanCard } from "@/components/AgentPlanCard";
import { ChatTimeline, getIntentCardMeta } from "@/components/ChatTimeline";
import { ComposerAttachmentTray } from "@/components/ComposerAttachmentTray";
import { DecisionCard } from "@/components/DecisionCard";
import { PermissionRequestCard } from "@/components/PermissionRequestCard";
import { ReferenceDirPicker } from "@/components/ReferenceDirPicker";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

interface AcpSidebarProps {
  width?: number;
}

interface SlashCommandItem {
  id: string;
  group: "actions" | "skills";
  command: string;
  label: string;
  description: string;
  promptText?: string;
}

export function AcpSidebar({ width }: AcpSidebarProps) {
  const { t } = useI18n();
  const {
    activeWorkspaceId,
    adapters,
    selectedAdapterId,
    acpSessions,
    acpThreads,
    referenceDirsByWorkspace,
    pendingAttachmentsByWorkspace,
    acpConnecting,
    connectingAdapterId,
    settings,
    selectedElements,
    comments,
    checkedCommentIds,
    lastCapture,
    skills,
    systemInfo,
    removeSelectedElement,
    clearSelectedElements,
    clearCheckedComments,
    setRightDrawer,
    sendAcpPrompt,
    removeQueuedPrompt,
    promoteQueuedPrompt,
    resolveAcpPermission,
    resolveAcpQuestion,
    focusCanvasFrame,
    cancelAcpTurn,
    rollbackAcpToMessage,
    retryAcpTurn,
    createAcpThread,
    switchAcpThread,
    deleteAcpThread,
    addReferenceDir,
    removeReferenceDir,
    addChatAttachments,
    removeChatAttachment,
  } = useWorkbenchStore();

  const [promptInput, setPromptInput] = useState("");
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [dismissedSlashFor, setDismissedSlashFor] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const workspaceId = activeWorkspaceId;
  const session = workspaceId ? acpSessions[workspaceId] : undefined;
  const threads = workspaceId ? (acpThreads[workspaceId] ?? []) : [];
  const activeThread =
    (session?.threadId ? threads.find((th) => th.id === session.threadId) : undefined) ??
    threads.find((th) => th.isActive) ??
    null;
  const activeCheckedCount = comments.filter(
    (c) => checkedCommentIds.includes(c.id) && c.status !== "closed",
  ).length;
  const isTurnBusy = acpConnecting || Boolean(session?.isRunning);
  const isCurrentThreadEmpty =
    !activeThread &&
    (!session || session.messages.length === 0) &&
    (session?.queuedPrompts.length ?? 0) === 0;
  const connectingAdapterName =
    adapters.find((a) => a.id === (connectingAdapterId ?? session?.adapterId ?? selectedAdapterId))
      ?.name ?? t("acp.title");

  const handleNewThread = async () => {
    if (!workspaceId) return;
    if (isCurrentThreadEmpty) {
      textareaRef.current?.focus();
      return;
    }
    await createAcpThread();
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const starterPrompts = [t("acp.starter1"), t("acp.starter2"), t("acp.starter3")];

  const slashMatch = promptInput.startsWith("/") && !/\s/.test(promptInput);
  const slashQuery = slashMatch ? promptInput.slice(1).toLowerCase() : "";
  const showSlashMenu = Boolean(workspaceId) && slashMatch && dismissedSlashFor !== promptInput;

  const slashItems = useMemo<SlashCommandItem[]>(() => {
    const items: SlashCommandItem[] = [];
    for (const skill of skills) {
      items.push({
        id: `skill-${skill.id}`,
        group: "skills",
        command: `/${skill.id}`,
        label: `/${skill.id}`,
        description: skill.description,
      });
    }
    if (!slashQuery) return items;
    return items.filter(
      (item) =>
        item.command.toLowerCase().includes(slashQuery) ||
        item.label.toLowerCase().includes(slashQuery) ||
        item.description.toLowerCase().includes(slashQuery),
    );
  }, [skills, slashQuery]);

  const activeSlashIndex = slashItems.length > 0 ? Math.min(slashIndex, slashItems.length - 1) : 0;

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? promptInput).trim();
    if (!trimmed && !hasAttachments) return;
    if (!overrideText) setPromptInput("");
    setDismissedSlashFor(null);
    await sendAcpPrompt(trimmed);
  };

  const applySlashItem = (item: SlashCommandItem) => {
    setDismissedSlashFor(null);
    setPromptInput(`${item.command} `);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const handleRollback = async (messageId: string) => {
    if (isTurnBusy) return;
    const restored = await rollbackAcpToMessage(messageId);
    if (restored) {
      setPromptInput(restored);
    }
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(msgId);
      setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1600);
    } catch {
      // Clipboard write may be unavailable in restricted contexts
    }
  };

  const pendingAttachments = workspaceId ? (pendingAttachmentsByWorkspace[workspaceId] ?? []) : [];
  const referenceDirs = workspaceId ? (referenceDirsByWorkspace[workspaceId] ?? []) : [];
  const hasAttachments =
    selectedElements.length > 0 ||
    activeCheckedCount > 0 ||
    Boolean(lastCapture) ||
    pendingAttachments.length > 0;
  const slashActionItems = slashItems.filter((i) => i.group === "actions");
  const slashSkillItems = slashItems.filter((i) => i.group === "skills");

  const ingestNativeFiles = async (files: File[]) => {
    if (!workspaceId || files.length === 0) return;
    const saved = await Promise.all(
      files.map(
        (file) =>
          new Promise<Awaited<
            ReturnType<typeof window.murasaki.dialog.savePastedAttachment>
          > | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              const dataUrl = typeof reader.result === "string" ? reader.result : "";
              if (!dataUrl) {
                resolve(null);
                return;
              }
              void window.murasaki.dialog
                .savePastedAttachment({
                  workspaceId,
                  name: file.name || "pasted-file",
                  mimeType: file.type || "application/octet-stream",
                  dataUrl,
                })
                .then(resolve)
                .catch(() => resolve(null));
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
          }),
      ),
    );
    const valid = saved.filter((item): item is NonNullable<typeof item> => item !== null);
    if (valid.length > 0) {
      addChatAttachments(valid);
    }
  };

  const handleComposerPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedFiles = Array.from(e.clipboardData?.files ?? []);
    if (pastedFiles.length === 0) return;
    e.preventDefault();
    void ingestNativeFiles(pastedFiles);
  };

  const handleComposerDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!workspaceId) return;
    if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!isDraggingFiles) setIsDraggingFiles(true);
    }
  };

  const handleComposerDrop = (e: DragEvent<HTMLDivElement>) => {
    setIsDraggingFiles(false);
    if (!workspaceId) return;
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (dropped.length === 0) return;
    e.preventDefault();
    void ingestNativeFiles(dropped);
  };

  return (
    <aside
      data-acp-sidebar
      style={{ width: width ?? 380 }}
      className="flex h-full shrink-0 flex-col overflow-hidden bg-background pl-2 pb-2"
      aria-label={t("acp.ariaLabel")}
    >
      {/* Clean Single-Row Header (40px) with Thread History */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {workspaceId ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-thread-switcher
                  title={t("acp.threadHistoryTooltip")}
                  className="inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <HistoryIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate">
                    {activeThread?.title || t("acp.newThreadBtn")}
                  </span>
                  <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72 p-1">
                <DropdownMenuItem
                  onClick={() => void handleNewThread()}
                  className="gap-2 font-medium text-primary"
                >
                  <PlusIcon className="size-3.5" />
                  <span>{t("acp.newThreadBtn")}</span>
                </DropdownMenuItem>
                {threads.length > 0 && <DropdownMenuSeparator />}
                {threads.length > 0 && (
                  <div className="max-h-64 overflow-x-hidden overflow-y-auto">
                    {threads.map((th) => {
                      const isCurrent = th.id === activeThread?.id;
                      const canDelete = !(isCurrent && isTurnBusy) && !th.isRunning;
                      return (
                        <div
                          key={th.id}
                          className="group flex min-w-0 items-center gap-1 rounded-sm pr-1"
                        >
                          <DropdownMenuItem
                            data-thread-item={th.id}
                            onClick={() => void switchAcpThread(th.id)}
                            className="min-w-0 flex-1 items-center justify-between gap-2 overflow-hidden py-1.5"
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
                              <div className="flex min-w-0 items-center gap-1.5">
                                {th.isRunning && (
                                  <Loader2Icon
                                    className="size-3 shrink-0 animate-spin text-primary"
                                    aria-label={t("acp.threadRunningTooltip")}
                                  />
                                )}
                                {!th.isRunning && (th.pendingPermissionCount ?? 0) > 0 && (
                                  <span
                                    className="size-2 shrink-0 rounded-full bg-amber-500"
                                    aria-hidden="true"
                                  />
                                )}
                                <span
                                  title={th.title}
                                  className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
                                >
                                  {th.title}
                                </span>
                              </div>
                            </div>
                            {isCurrent && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                          </DropdownMenuItem>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void deleteAcpThread(th.id);
                              }}
                              title={t("acp.deleteThreadTooltip")}
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                            >
                              <Trash2Icon className="size-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="text-[13px] font-medium text-foreground">{t("acp.title")}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {workspaceId && (
            <>
              {!isCurrentThreadEmpty && (
                <Button
                  size="xs"
                  variant="ghost"
                  data-new-thread-btn
                  onClick={() => void handleNewThread()}
                  title={t("acp.newThreadBtn")}
                  className="h-7 shrink-0 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <PlusIcon className="size-3.5" />
                </Button>
              )}
              {Boolean(
                session?.threadId || activeThread?.id || session?.nativeThreadId || session?.cwd,
              ) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="xs"
                      variant="ghost"
                      title={t("acp.debugMenuTooltip")}
                      className="h-7 shrink-0 px-1.5 text-muted-foreground hover:text-foreground"
                    >
                      <MoreHorizontalIcon className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {(session?.threadId || activeThread?.id) && (
                      <DropdownMenuItem
                        onClick={() => {
                          const tid = session?.threadId ?? activeThread?.id;
                          if (!tid) return;
                          void navigator.clipboard.writeText(tid).then(() => {
                            toast.success(t("acp.copiedThreadId"));
                          });
                        }}
                      >
                        <CopyIcon />
                        <span className="truncate">{t("acp.copyThreadId")}</span>
                      </DropdownMenuItem>
                    )}
                    {session?.nativeThreadId && (
                      <DropdownMenuItem
                        onClick={() => {
                          const nid = session.nativeThreadId;
                          if (!nid) return;
                          void navigator.clipboard.writeText(nid).then(() => {
                            toast.success(t("acp.copiedNativeSessionId"));
                          });
                        }}
                      >
                        <CopyIcon />
                        <span className="truncate">{t("acp.copyNativeSessionId")}</span>
                      </DropdownMenuItem>
                    )}
                    {session?.cwd && (
                      <>
                        {(session?.threadId || activeThread?.id) && <DropdownMenuSeparator />}
                        <DropdownMenuItem
                          onClick={() => {
                            const targetDir = session.cwd;
                            void window.murasaki.system.openPath(targetDir).then((res) => {
                              if (!res.ok && res.error) {
                                toast.error(res.error);
                              }
                            });
                          }}
                        >
                          <FolderOpenIcon />
                          <span className="truncate">{t("acp.openWorkingDir")}</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => {
                            const targetDir = session.cwd;
                            void navigator.clipboard.writeText(targetDir).then(() => {
                              toast.success(t("acp.copiedWorkingDir"));
                            });
                          }}
                        >
                          <CopyIcon />
                          <span className="truncate">{t("acp.copyWorkingDir")}</span>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )}
        </div>
      </div>

      {/* Conversation Stream */}
      <MessageScrollerProvider autoScroll>
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent className="gap-4 p-3.5">
              {!workspaceId ? (
                <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-4">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <LayersIcon className="size-4" />
                  </div>
                  <div>
                    <div className="text-[13px] font-medium text-foreground">
                      {t("acp.noWorkspaceTitle")}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t("acp.noWorkspaceDesc")}
                    </p>
                  </div>
                </div>
              ) : !session || session.messages.length === 0 ? (
                <div className="flex flex-col gap-3 py-2">
                  <div className="flex flex-col gap-1.5">
                    <div className="line-clamp-2 break-words text-[13px] font-medium text-foreground">
                      {t("acp.title")}
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {t("acp.draftEmptyDesc")}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5 pt-1">
                    {starterPrompts.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => {
                          setPromptInput(starter);
                          textareaRef.current?.focus();
                        }}
                        className="w-full rounded-lg border bg-card/70 px-3 py-2 text-left text-xs leading-relaxed text-foreground/85 transition-colors hover:border-foreground/20 hover:bg-muted/60 hover:text-foreground"
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <ChatTimeline
                  messages={session.messages}
                  adapters={adapters}
                  isTurnBusy={isTurnBusy}
                  acpConnecting={acpConnecting}
                  connectingAdapterName={connectingAdapterName}
                  defaultExpandWorkSteps={settings.defaultExpandWorkSteps}
                  copiedMsgId={copiedMsgId}
                  onCopyMessage={handleCopyMessage}
                  onRollback={handleRollback}
                  onRetry={retryAcpTurn}
                  onFocusFrame={focusCanvasFrame}
                />
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>

      {/* Bottom Composer Area */}
      <div className="relative shrink-0 px-1 pt-2 pb-0.5">
        {/* Slash Command Autocomplete Popup */}
        {showSlashMenu && slashItems.length > 0 && (
          <div className="absolute right-2.5 bottom-full left-2.5 z-30 mb-1.5 overflow-hidden rounded-xl border bg-popover shadow-lg">
            <Command shouldFilter={false}>
              <CommandList className="max-h-56">
                {slashActionItems.length > 0 && (
                  <CommandGroup heading={t("acp.slashHeadingActions")}>
                    {slashActionItems.map((item) => {
                      const idx = slashItems.indexOf(item);
                      return (
                        <CommandItem
                          key={item.id}
                          value={item.id}
                          data-selected={idx === activeSlashIndex || undefined}
                          onSelect={() => applySlashItem(item)}
                          onMouseEnter={() => setSlashIndex(idx)}
                          className="justify-between gap-2 text-xs"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="shrink-0 font-mono text-[11px] font-medium text-primary">
                              {item.command}
                            </span>
                            <span className="truncate font-medium text-foreground">
                              {item.label}
                            </span>
                          </div>
                          <span className="max-w-44 truncate text-[11px] text-muted-foreground">
                            {item.description}
                          </span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                )}
                {slashSkillItems.length > 0 && (
                  <CommandGroup heading={t("acp.slashHeadingSkills")}>
                    {slashSkillItems.map((item) => {
                      const idx = slashItems.indexOf(item);
                      return (
                        <CommandItem
                          key={item.id}
                          value={item.id}
                          data-selected={idx === activeSlashIndex || undefined}
                          onSelect={() => applySlashItem(item)}
                          onMouseEnter={() => setSlashIndex(idx)}
                          className="justify-between gap-2 text-xs"
                        >
                          <span className="shrink-0 font-mono text-[11px] font-medium text-foreground">
                            {item.command}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                            {item.description}
                          </span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </div>
        )}

        {/* Shared Attachments & Selected Canvas Elements Tray */}
        <ComposerAttachmentTray
          attachments={pendingAttachments}
          onRemoveAttachment={removeChatAttachment}
          selectedElements={selectedElements}
          onRemoveElement={removeSelectedElement}
          onClearElements={clearSelectedElements}
          onInspectElement={() => setRightDrawer("inspect")}
          checkedCommentsCount={activeCheckedCount}
          onOpenComments={() => setRightDrawer("comments")}
          onClearComments={clearCheckedComments}
          hasCaptureSnapshot={Boolean(lastCapture)}
        />

        {/* Queued Follow-ups */}
        {session && session.queuedPrompts.length > 0 && (
          <div
            data-queued-prompts
            className="mb-2 flex flex-col gap-1.5 rounded-lg border bg-card/70 p-2"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{t("acp.queuedCount", { count: session.queuedPrompts.length })}</span>
            </div>
            {session.queuedPrompts.map((item) => {
              const intentMeta = getIntentCardMeta(item.intent);
              const isChoiceCard = item.text.startsWith("<!-- murasaki:choice-card ");
              const displaySummary = isChoiceCard
                ? "已确认画布方案选择"
                : item.intent?.type === "fix-issue"
                  ? item.text.replace(/^请修复问题[：:]\s*/u, "")
                  : item.text;
              const isActionItem = Boolean(intentMeta) || isChoiceCard;
              return (
                <div
                  key={item.id}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs",
                    isActionItem
                      ? "border-border/90 bg-muted/50"
                      : "border-border/70 bg-background",
                  )}
                >
                  {isActionItem && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border/70 bg-background px-1.5 py-0.5 text-[10px] font-medium text-foreground/85">
                      {intentMeta ? intentMeta.icon : <CheckIcon className="size-2.5" />}
                      <span>{intentMeta ? intentMeta.label : "方案选择"}</span>
                    </span>
                  )}
                  <span
                    title={displaySummary}
                    className="min-w-0 flex-1 truncate text-foreground/90"
                  >
                    {displaySummary}
                  </span>
                  <button
                    type="button"
                    onClick={() => void promoteQueuedPrompt(item.id)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
                  >
                    {t("acp.promoteQueuedBtn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeQueuedPrompt(item.id)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {t("acp.cancelQueuedBtn")}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Docked Agent Plan, Decision & Permission Cards above Composer */}
        {session?.plan && session.plan.steps.length > 0 && <AgentPlanCard plan={session.plan} />}
        {(session?.pendingQuestions ?? []).map((req) => (
          <DecisionCard
            key={req.requestId}
            request={req}
            onFocusFrame={focusCanvasFrame}
            onSubmit={(answers) => void resolveAcpQuestion(req.requestId, { answers })}
            onCancel={() => void resolveAcpQuestion(req.requestId, { cancelled: true })}
          />
        ))}
        {(session?.pendingPermissions ?? []).map((perm) => (
          <PermissionRequestCard
            key={perm.requestId}
            permission={perm}
            onResolve={(decision) => void resolveAcpPermission(perm.requestId, decision)}
          />
        ))}

        {/* Two-Tier Clean Studio Composer Tray */}
        <section
          aria-label={t("acp.ariaLabel")}
          style={{ viewTransitionName: "murasaki-composer" }}
          onDragOver={handleComposerDragOver}
          onDragLeave={() => setIsDraggingFiles(false)}
          onDrop={handleComposerDrop}
          className={cn(
            "flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-muted/45 p-1 transition-all",
            isDraggingFiles && "border-primary ring-2 ring-primary/25",
          )}
        >
          <div className="studio-card-elevated flex flex-col rounded-[12px] border border-border/75 bg-card px-3 pt-2.5 pb-2 focus-within:border-foreground/25">
            <Textarea
              ref={textareaRef}
              rows={3}
              value={promptInput}
              onPaste={handleComposerPaste}
              onChange={(e) => {
                setDismissedSlashFor(null);
                setSlashIndex(0);
                setPromptInput(e.target.value);
              }}
              onKeyDown={(e) => {
                if (showSlashMenu && slashItems.length > 0) {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setDismissedSlashFor(promptInput);
                    return;
                  }
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSlashIndex((activeSlashIndex + 1) % slashItems.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSlashIndex((activeSlashIndex - 1 + slashItems.length) % slashItems.length);
                    return;
                  }
                  if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) {
                    const selected = slashItems[activeSlashIndex];
                    if (selected) {
                      e.preventDefault();
                      applySlashItem(selected);
                      return;
                    }
                  }
                }
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                const shouldSend =
                  settings.sendShortcut === "cmd-enter"
                    ? e.metaKey || e.ctrlKey
                    : !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
                if (shouldSend) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                !workspaceId ? t("acp.placeholderNoWorkspace") : t("acp.placeholderReady")
              }
              disabled={!workspaceId}
              className="min-h-[60px] max-h-44 resize-none border-0 bg-transparent px-0.5 py-0 text-[13px] leading-relaxed shadow-none focus-visible:ring-0"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <button
                  type="button"
                  disabled={!workspaceId}
                  onClick={() => {
                    if (!workspaceId) return;
                    void window.murasaki.dialog.pickFiles(workspaceId).then((items) => {
                      if (items.length > 0) addChatAttachments(items);
                    });
                  }}
                  title={t("acp.attachFilesAction")}
                  aria-label={t("acp.attachFilesAction")}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-transparent bg-muted/55 text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                >
                  <PaperclipIcon className="size-3.5" />
                </button>
                <AgentHarnessPicker
                  disabled={!workspaceId}
                  triggerClassName="min-w-0 max-w-[240px] h-7 bg-muted/55 hover:bg-muted"
                />
              </div>
              {isTurnBusy ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={!workspaceId || !promptInput.trim()}
                    onClick={() => void handleSend()}
                    title={t("acp.queueBtn")}
                    aria-label={t("acp.queueBtn")}
                    className="inline-flex size-7 items-center justify-center rounded-lg border bg-background text-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-45"
                  >
                    <ListPlusIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelAcpTurn()}
                    title={t("common.stop")}
                    aria-label={t("common.stop")}
                    className="inline-flex size-7 items-center justify-center rounded-lg bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90"
                  >
                    <SquareIcon className="size-3 fill-current" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!workspaceId || (!promptInput.trim() && !hasAttachments)}
                  onClick={() => void handleSend()}
                  aria-label={t("common.send")}
                  title={
                    settings.sendShortcut === "cmd-enter"
                      ? `${t("common.send")} (⌘ / Ctrl + Enter)`
                      : `${t("common.send")} (Enter)`
                  }
                  className="studio-btn-primary inline-flex size-7 shrink-0 items-center justify-center rounded-full transition-all active:scale-[0.95] disabled:pointer-events-none disabled:opacity-40"
                >
                  <ArrowUpIcon className="size-4" />
                </button>
              )}
            </div>
          </div>

          {workspaceId && (
            <div className="flex items-center justify-between gap-2 px-2 pt-1.5 pb-1">
              <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className="truncate opacity-80">
                  <code className="font-mono text-[10px]">/</code> {t("acp.slashShortHint")}
                </span>
              </div>
              <ReferenceDirPicker
                referenceDirs={referenceDirs}
                homeDir={systemInfo?.homeDir}
                disabled={isTurnBusy}
                onAddDir={addReferenceDir}
                onRemoveDir={removeReferenceDir}
              />
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
