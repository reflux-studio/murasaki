import {
  AlertCircleIcon,
  CameraIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  CrosshairIcon,
  GitBranchIcon,
  HistoryIcon,
  ListPlusIcon,
  Loader2Icon,
  MessageSquareIcon,
  OctagonXIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendIcon,
  ShieldAlertIcon,
  Trash2Icon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import { ProviderIcon } from "@/components/BrandIcons";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type { AcpChatMessage, DiscoveredAgentAdapter } from "../../../shared/ipc-types";

interface AcpSidebarProps {
  onCreateDraft?: () => void;
  width?: number;
}

function formatModelDisplayName(
  rawModel: string | null | undefined,
  adapter?: DiscoveredAgentAdapter,
): string | null {
  if (!rawModel) return null;
  const trimmed = rawModel.trim();
  if (!trimmed) return null;

  const directMatch = adapter?.models.find((m) => m.value === trimmed)?.name;
  if (directMatch) return directMatch;

  if (trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const parts = parsed.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        );
        const last = parts[parts.length - 1];
        if (last) {
          return adapter?.models.find((m) => m.value === last)?.name ?? last;
        }
      }
    } catch {
      // Fallback to raw trimmed string below
    }
  }
  return trimmed;
}

function WorkStepsBlock({
  toolCalls,
  defaultExpanded,
}: {
  toolCalls: NonNullable<AcpChatMessage["toolCalls"]>;
  defaultExpanded: boolean;
}) {
  const { t } = useI18n();
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [expandedToolIds, setExpandedToolIds] = useState<Record<string, boolean>>({});

  const runningTool = toolCalls.find(
    (tc) => tc.status === "running" || tc.status === "pending" || tc.status === "in_progress",
  );
  const hasRunning = Boolean(runningTool);
  const isOpen = manualOpen ?? (defaultExpanded || hasRunning);

  const summaryLabel = runningTool
    ? t("acp.workStepsRunning", { title: runningTool.title, count: toolCalls.length })
    : toolCalls.length === 1
      ? t("acp.workStepsSingleCompleted")
      : t("acp.workStepsCompleted", { count: toolCalls.length });

  return (
    <div
      data-work-steps
      className="my-1 overflow-hidden rounded-lg border border-border/70 bg-muted/35 text-xs"
    >
      <button
        type="button"
        onClick={() => setManualOpen((prev) => !(prev ?? isOpen))}
        className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
      >
        <ChevronRightIcon
          className={cn("size-3 shrink-0 transition-transform", isOpen && "rotate-90")}
        />
        {hasRunning ? (
          <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
        ) : (
          <WrenchIcon className="size-3 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">{summaryLabel}</span>
      </button>
      {isOpen && (
        <div className="flex flex-col divide-y divide-border/50 border-t border-border/60 bg-background/40">
          {toolCalls.map((tool) => {
            const stepOpen = Boolean(expandedToolIds[tool.toolCallId]);
            const isStepRunning =
              tool.status === "running" ||
              tool.status === "pending" ||
              tool.status === "in_progress";
            const isStepFailed = tool.status === "failed" || tool.status === "error";
            return (
              <div key={tool.toolCallId} className="flex flex-col">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedToolIds((prev) => ({
                      ...prev,
                      [tool.toolCallId]: !prev[tool.toolCallId],
                    }))
                  }
                  className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
                >
                  <ChevronRightIcon
                    className={cn(
                      "size-2.5 shrink-0 transition-transform",
                      stepOpen && "rotate-90",
                    )}
                  />
                  {isStepRunning ? (
                    <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
                  ) : isStepFailed ? (
                    <AlertCircleIcon className="size-3 shrink-0 text-destructive" />
                  ) : (
                    <CheckCircle2Icon className="size-3 shrink-0 text-live" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/90">
                    {tool.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {tool.status}
                  </span>
                </button>
                {stepOpen && (
                  <pre className="max-h-36 overflow-auto border-t border-border/50 bg-muted/40 p-2 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                    {JSON.stringify(
                      { kind: tool.kind, status: tool.status, input: tool.rawInput },
                      null,
                      2,
                    )}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AcpSidebar({ onCreateDraft, width }: AcpSidebarProps) {
  const { t } = useI18n();
  const {
    selectedProjectId,
    activeDraftId,
    adapters,
    selectedAdapterId,
    acpSessions,
    acpThreads,
    acpConnecting,
    connectingAdapterId,
    settings,
    selectedElements,
    comments,
    checkedCommentIds,
    lastCapture,
    removeSelectedElement,
    clearSelectedElements,
    clearCheckedComments,
    setRightDrawer,
    sendAcpPrompt,
    removeQueuedPrompt,
    promoteQueuedPrompt,
    resolveAcpPermission,
    cancelAcpTurn,
    rollbackAcpToMessage,
    retryAcpTurn,
    createAcpThread,
    switchAcpThread,
    deleteAcpThread,
  } = useWorkbenchStore();

  const [promptInput, setPromptInput] = useState("");
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const draftKey =
    selectedProjectId && activeDraftId ? `${selectedProjectId}::${activeDraftId}` : null;
  const session = draftKey ? acpSessions[draftKey] : undefined;
  const threads = draftKey ? (acpThreads[draftKey] ?? []) : [];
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
    if (!activeDraftId) return;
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

  const messageCount = session?.messages.length ?? 0;
  useEffect(() => {
    if (messageCount > 0) {
      scrollAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messageCount]);

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? promptInput).trim();
    if (!trimmed) return;
    if (!overrideText) setPromptInput("");
    await sendAcpPrompt(trimmed);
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

  return (
    <aside
      data-acp-sidebar
      style={{ width: width ?? 380 }}
      className="flex h-full shrink-0 flex-col overflow-hidden border-r bg-sidebar"
      aria-label={t("acp.ariaLabel")}
    >
      {/* Clean Single-Row Header (44px) with Thread History */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {activeDraftId ? (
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
              <DropdownMenuContent align="start" className="w-64 p-1">
                <DropdownMenuItem
                  onClick={() => void handleNewThread()}
                  className="gap-2 font-medium text-primary"
                >
                  <PlusIcon className="size-3.5" />
                  <span>{t("acp.newThreadBtn")}</span>
                </DropdownMenuItem>
                {threads.length > 0 && <DropdownMenuSeparator />}
                {threads.length > 0 && (
                  <div className="max-h-64 overflow-y-auto">
                    {threads.map((th) => {
                      const isCurrent = th.id === activeThread?.id;
                      const canDelete = !(isCurrent && isTurnBusy);
                      return (
                        <div key={th.id} className="group flex items-center gap-1 rounded-sm pr-1">
                          <DropdownMenuItem
                            data-thread-item={th.id}
                            onClick={() => void switchAcpThread(th.id)}
                            className="min-w-0 flex-1 justify-between gap-2"
                          >
                            <span className="min-w-0 flex-1 truncate">{th.title}</span>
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
          {activeDraftId && (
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
        </div>
      </div>

      {/* Conversation Stream */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-w-0 flex-col gap-3.5 p-3.5">
          {!activeDraftId ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-4">
              <div className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <GitBranchIcon className="size-4" />
              </div>
              <div>
                <div className="text-[13px] font-medium text-foreground">
                  {t("acp.noDraftTitle")}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {t("acp.noDraftDesc")}
                </p>
              </div>
              {onCreateDraft && selectedProjectId && (
                <Button size="sm" onClick={onCreateDraft}>
                  {t("acp.newDraftBtn")}
                </Button>
              )}
            </div>
          ) : !session || session.messages.length === 0 ? (
            <div className="flex flex-col gap-4 py-2">
              <div className="flex flex-col gap-1">
                <div className="text-[13px] font-medium text-foreground">
                  {t("acp.draftHeading")}{" "}
                  <span className="font-mono text-xs text-muted-foreground">{activeDraftId}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("acp.draftEmptyDesc")}
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                {starterPrompts.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setPromptInput(suggestion)}
                    className="rounded-lg border bg-card px-3 py-2 text-left text-xs leading-relaxed text-foreground/85 transition-colors hover:border-foreground/20 hover:text-foreground"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            session.messages.map((msg, idx) => {
              if (msg.role === "system" || msg.handoffNotice) {
                const msgAdapterName =
                  (msg.adapterId
                    ? adapters.find((a) => a.id === msg.adapterId)?.name
                    : undefined) ??
                  msg.adapterId ??
                  t("acp.title");
                return (
                  <div key={msg.id} className="flex items-center justify-center py-1">
                    <span className="rounded-full border bg-muted/60 px-2.5 py-0.5 text-[10.5px] text-muted-foreground">
                      {t("acp.handoffDivider", { name: msgAdapterName })}
                    </span>
                  </div>
                );
              }
              const msgAdapter = msg.adapterId
                ? adapters.find((a) => a.id === msg.adapterId)
                : undefined;
              const speakerLabel =
                msgAdapter?.name.replace(/\s*\(ACP\)\s*$/i, "") ?? msg.adapterId ?? t("acp.title");

              let prevUserMsgId: string | null = null;
              for (let j = idx - 1; j >= 0; j--) {
                const cand = session.messages[j];
                if (cand?.role === "user") {
                  prevUserMsgId = cand.id;
                  break;
                }
              }
              const isLastMessage = idx === session.messages.length - 1;
              const isFailedOrInterrupted =
                msg.role === "assistant" &&
                (msg.stopReason === "error" || msg.stopReason === "cancelled");

              return (
                <div
                  key={msg.id}
                  className={cn(
                    "group flex min-w-0 flex-col gap-1",
                    msg.role === "user" && "items-end",
                  )}
                >
                  {msg.role === "user" ? (
                    <>
                      <div className="max-w-[92%] break-words rounded-xl bg-muted px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">
                        {msg.text}
                      </div>
                      {!isTurnBusy && (
                        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => void handleRollback(msg.id)}
                            title={t("acp.rollbackTooltip")}
                            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <RotateCcwIcon className="size-2.5" />
                            {t("acp.rollbackBtn")}
                          </button>
                          <button
                            type="button"
                            onClick={() => void retryAcpTurn(msg.id)}
                            title={t("acp.retryTooltip")}
                            className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <RefreshCwIcon className="size-2.5" />
                            {t("acp.retryBtn")}
                          </button>
                        </div>
                      )}
                      {isLastMessage && !isTurnBusy && (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                          <span>{t("acp.noReplyYet")}</span>
                          <Button
                            size="xs"
                            variant="outline"
                            className="h-5 px-2 text-[10.5px]"
                            onClick={() => void retryAcpTurn(msg.id)}
                          >
                            <RefreshCwIcon data-icon="inline-start" className="size-2.5" />
                            {t("acp.retryBtn")}
                          </Button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
                          <ProviderIcon
                            adapterId={msg.adapterId}
                            protocol={msgAdapter?.protocol}
                            className="size-3.5 shrink-0"
                          />
                          <span className="shrink-0 whitespace-nowrap text-foreground/85">
                            {speakerLabel}
                          </span>
                          {(() => {
                            const formattedModel = formatModelDisplayName(msg.model, msgAdapter);
                            return formattedModel ? (
                              <span
                                title={formattedModel}
                                className="min-w-0 truncate rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] font-normal text-muted-foreground"
                              >
                                {formattedModel}
                              </span>
                            ) : null;
                          })()}
                          {isFailedOrInterrupted && (
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                                msg.stopReason === "error"
                                  ? "bg-destructive/10 text-destructive"
                                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                              )}
                            >
                              {msg.stopReason === "error"
                                ? t("acp.statusFailed")
                                : t("acp.statusInterrupted")}
                            </span>
                          )}
                        </div>
                        {msg.text && (
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg.id, msg.text)}
                            title={t("acp.copyMsgTooltip")}
                            className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                          >
                            {copiedMsgId === msg.id ? (
                              <CheckIcon className="size-3 text-live" />
                            ) : (
                              <CopyIcon className="size-3" />
                            )}
                          </button>
                        )}
                      </div>
                      {msg.toolCalls && msg.toolCalls.length > 0 && (
                        <WorkStepsBlock
                          toolCalls={msg.toolCalls}
                          defaultExpanded={settings.defaultExpandWorkSteps}
                        />
                      )}
                      {msg.stopReason === "error" ? (
                        <div className="break-words rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap text-destructive">
                          {msg.text || "…"}
                        </div>
                      ) : msg.text ? (
                        <ChatMarkdown content={msg.text} />
                      ) : !msg.toolCalls?.length ? (
                        <div className="text-[13px] leading-relaxed text-muted-foreground">…</div>
                      ) : null}
                      {isFailedOrInterrupted && prevUserMsgId && !isTurnBusy && (
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => void retryAcpTurn(prevUserMsgId)}
                          >
                            <RefreshCwIcon data-icon="inline-start" className="size-3" />
                            {t("acp.retryBtn")}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {isTurnBusy && (
            <div className="flex items-center gap-2 rounded-lg border bg-card/70 px-3 py-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
              <span className="animate-pulse">
                {acpConnecting
                  ? t("acp.preparingAgent", {
                      name: connectingAdapterName,
                    })
                  : t("acp.thinking")}
              </span>
            </div>
          )}

          {/* Pending Permission Requests */}
          {session && session.pendingPermissions.length > 0 && (
            <div className="flex flex-col gap-2">
              {session.pendingPermissions.map((perm) => (
                <div
                  key={perm.requestId}
                  className="flex flex-col gap-2.5 rounded-xl border border-amber-500/30 bg-card p-3"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-foreground">
                        {t("acp.permissionRequired")}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {perm.title}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => void resolveAcpPermission(perm.requestId, { cancelled: true })}
                    >
                      {t("acp.deny")}
                    </Button>
                    {perm.options.map((opt) => (
                      <Button
                        key={opt.optionId}
                        size="xs"
                        variant={opt.kind.startsWith("allow") ? "default" : "outline"}
                        onClick={() =>
                          void resolveAcpPermission(perm.requestId, { optionId: opt.optionId })
                        }
                      >
                        <CheckIcon data-icon="inline-start" />
                        {opt.name}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div ref={scrollAnchorRef} />
        </div>
      </ScrollArea>

      {/* Composer with Multi-Element Context Chips & Explicitly Checked Comments */}
      <div className="shrink-0 border-t bg-sidebar p-2.5">
        {(selectedElements.length > 0 || activeCheckedCount > 0 || lastCapture) && (
          <div className="mb-2 flex flex-wrap items-center gap-1">
            {selectedElements.map((el) => {
              const chipKey = `${el.frameId ?? ""}::${el.selector}`;
              const label = el.sourceFile
                ? `${el.sourceFile.split("/").pop()}:${el.sourceLine ?? 1}`
                : (el.componentName ?? el.selector);
              return (
                <span
                  key={chipKey}
                  title={`${el.componentName ?? el.tagName} (${el.selector})`}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-selection/30 bg-selection/10 px-2 py-0.5 font-mono text-[10.5px] text-foreground"
                >
                  <CrosshairIcon className="size-2.5 shrink-0 text-selection" />
                  <span className="max-w-44 truncate">{label}</span>
                  <button
                    type="button"
                    onClick={() => removeSelectedElement(el.selector, el.frameId)}
                    className="ml-0.5 rounded hover:bg-foreground/10"
                    title={t("acp.removeElementTooltip")}
                  >
                    <XIcon className="size-2.5" />
                  </button>
                </span>
              );
            })}
            {selectedElements.length > 1 && (
              <button
                type="button"
                onClick={clearSelectedElements}
                className="px-1 text-[10.5px] text-muted-foreground hover:text-foreground"
              >
                {t("acp.clearCount", { count: selectedElements.length })}
              </button>
            )}
            {activeCheckedCount > 0 && (
              <span
                data-checked-comments-chip
                className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
              >
                <button
                  type="button"
                  onClick={() => setRightDrawer("comments")}
                  className="inline-flex items-center gap-1 hover:underline"
                >
                  <MessageSquareIcon className="size-2.5 text-primary" />
                  <span>{t("acp.checkedCommentsCount", { count: activeCheckedCount })}</span>
                </button>
                <button
                  type="button"
                  onClick={clearCheckedComments}
                  className="ml-0.5 rounded hover:bg-foreground/10"
                  title={t("common.clear")}
                >
                  <XIcon className="size-2.5" />
                </button>
              </span>
            )}
            {lastCapture && (
              <span className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                <CameraIcon className="size-2.5" />
                {t("acp.snapshot")}
              </span>
            )}
          </div>
        )}

        {session && session.queuedPrompts.length > 0 && (
          <div
            data-queued-prompts
            className="mb-2 flex flex-col gap-1.5 rounded-lg border bg-card/70 p-2"
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{t("acp.queuedCount", { count: session.queuedPrompts.length })}</span>
            </div>
            {session.queuedPrompts.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs"
              >
                <span className="min-w-0 flex-1 truncate text-foreground">{item.text}</span>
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
            ))}
          </div>
        )}

        <div className="flex flex-col rounded-xl border bg-card p-2 transition-colors focus-within:border-foreground/25">
          <Textarea
            ref={textareaRef}
            rows={3}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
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
            placeholder={activeDraftId ? t("acp.placeholderReady") : t("acp.placeholderNoDraft")}
            disabled={!activeDraftId}
            className="min-h-14 resize-none border-0 bg-transparent p-1 text-[13px] shadow-none focus-visible:ring-0"
          />
          <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
            <AgentHarnessPicker />
            {isTurnBusy ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!activeDraftId || !promptInput.trim()}
                  onClick={() => void handleSend()}
                >
                  <ListPlusIcon data-icon="inline-start" /> {t("acp.queueBtn")}
                </Button>
                <Button size="xs" variant="destructive" onClick={() => void cancelAcpTurn()}>
                  <OctagonXIcon data-icon="inline-start" /> {t("common.stop")}
                </Button>
              </div>
            ) : (
              <Button
                size="xs"
                disabled={!activeDraftId || !promptInput.trim()}
                onClick={() => void handleSend()}
              >
                <SendIcon data-icon="inline-start" /> {t("common.send")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
