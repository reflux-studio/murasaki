import {
  AlertCircleIcon,
  BrainIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  HelpCircleIcon,
  Loader2Icon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { ProviderIcon } from "@/components/BrandIcons";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Marker, MarkerContent, MarkerIcon } from "@/components/ui/marker";
import { Message, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type {
  AcpChatMessage,
  AcpDraftSessionSnapshot,
  AcpMessagePart,
  AcpQuestionAnswerItem,
  AcpQuestionRequestView,
  AcpToolCallRecord,
  DiscoveredAgentAdapter,
} from "../../../shared/ipc-types";

export interface ChatTimelineProps {
  messages: AcpChatMessage[];
  pendingPermissions: AcpDraftSessionSnapshot["pendingPermissions"];
  pendingQuestions: AcpDraftSessionSnapshot["pendingQuestions"];
  adapters: DiscoveredAgentAdapter[];
  isTurnBusy: boolean;
  acpConnecting: boolean;
  connectingAdapterName: string;
  defaultExpandWorkSteps: boolean;
  copiedMsgId: string | null;
  onCopyMessage: (msgId: string, text: string) => void | Promise<void>;
  onRollback: (msgId: string) => void | Promise<void>;
  onRetry: (userMsgId: string) => void | Promise<void>;
  onResolvePermission: (
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ) => void | Promise<void>;
  onResolveQuestion: (
    requestId: string,
    decision: { answers?: AcpQuestionAnswerItem[]; cancelled?: boolean },
  ) => void | Promise<void>;
  onFocusFrame?: (frameId: string) => void;
}

type WorkItem =
  | { type: "thinking"; id: string; text: string }
  | { type: "tool"; id: string; toolCall: AcpToolCallRecord };

type TimelineSegment =
  | { kind: "work"; id: string; items: WorkItem[] }
  | { kind: "text"; id: string; text: string };

function isToolRunning(status: string): boolean {
  return status === "running" || status === "pending" || status === "in_progress";
}

function isToolFailed(status: string): boolean {
  return status === "failed" || status === "error";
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

function formatToolDisplayTitle(tool: AcpToolCallRecord): string {
  const title = tool.title?.trim();
  const isOpaqueId = !title || title === tool.toolCallId || /^call_[a-zA-Z0-9_-]{6,}$/i.test(title);
  if (!isOpaqueId) {
    return title;
  }
  if (tool.rawInput && typeof tool.rawInput === "object" && !Array.isArray(tool.rawInput)) {
    const rec = tool.rawInput as Record<string, unknown>;
    const candidate = [rec.toolName, rec.name, rec.command, rec.file_path, rec.path].find(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    if (candidate) {
      return candidate.trim();
    }
  }
  return tool.kind?.trim() || title || "tool";
}

function basenameOf(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, "");
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || cleaned;
}

function describeToolHumanReadable(
  tool: AcpToolCallRecord,
  running: boolean,
): { verb: string; detail: string } {
  const rawTitle = formatToolDisplayTitle(tool);
  const lower = rawTitle.toLowerCase();
  const kind = (tool.kind ?? "").toLowerCase();
  const rec =
    tool.rawInput && typeof tool.rawInput === "object" && !Array.isArray(tool.rawInput)
      ? (tool.rawInput as Record<string, unknown>)
      : {};

  const pickStr = (...keys: string[]): string => {
    for (const k of keys) {
      const v = rec[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };

  // Friendly labels for Murasaki MCP tools
  if (lower.includes("preview_screenshot")) {
    return {
      verb: running ? "正在截取" : "已截取",
      detail: pickStr("route", "frameId") || "页面预览截图",
    };
  }
  if (lower.includes("preview_inspect")) {
    return {
      verb: running ? "正在检查" : "已检查",
      detail: pickStr("selector", "route") || "页面元素结构",
    };
  }
  if (lower.includes("preview_console")) {
    return { verb: running ? "正在查看" : "已查看", detail: "页面运行日志" };
  }
  if (lower.includes("murasaki_check_page")) {
    return {
      verb: running ? "正在体检" : "已体检",
      detail: pickStr("route", "frameId") || "页面健康状态",
    };
  }
  if (lower.includes("murasaki_inspect")) {
    return {
      verb: running ? "正在查看" : "已查看",
      detail: pickStr("designSystemId", "projectId", "kind") || "工作区信息",
    };
  }
  if (lower.includes("murasaki_commit")) {
    return { verb: running ? "正在定稿" : "已定稿", detail: pickStr("title") || "当前里程碑" };
  }
  if (lower.includes("murasaki_timeline")) {
    return { verb: running ? "正在读取" : "已读取", detail: "时间轴记录" };
  }
  if (lower.includes("comment_list")) {
    return { verb: running ? "正在读取" : "已读取", detail: "画布评论" };
  }
  if (lower.includes("comment_reply")) {
    return { verb: running ? "正在回复" : "已回复", detail: "画布评论" };
  }
  if (lower.includes("comment_close")) {
    return { verb: running ? "正在关闭" : "已关闭", detail: "画布评论" };
  }

  // Subagent delegation as normal trace row
  if (kind === "subagent" || lower.startsWith("subagent")) {
    const role =
      rawTitle.replace(/^Subagent\s*·\s*/i, "").trim() ||
      pickStr("Role", "role", "description") ||
      "子助手";
    return { verb: running ? "正在委派" : "已委派", detail: role };
  }

  const filePath = pickStr("file_path", "path", "Path", "target_file", "TargetFile");
  const fileLabel = filePath ? basenameOf(filePath) : "";
  const cmdStr = pickStr("command", "CommandLine", "cmd");
  const descStr = pickStr("description", "toolSummary", "pattern", "query", "Query");

  if (kind === "edit" || /\b(edit|replace|patch|multiedit)\b/.test(lower)) {
    return { verb: running ? "正在编辑" : "已编辑", detail: fileLabel || descStr || rawTitle };
  }
  if (kind === "write" || /\b(write|create)\b/.test(lower)) {
    return { verb: running ? "正在写入" : "已写入", detail: fileLabel || descStr || rawTitle };
  }
  if (kind === "delete" || /\b(delete|remove)\b/.test(lower)) {
    return { verb: running ? "正在删除" : "已删除", detail: fileLabel || descStr || rawTitle };
  }
  if (kind === "search" || /\b(grep|glob|search|find)\b/.test(lower)) {
    return { verb: running ? "正在搜索" : "已搜索", detail: descStr || fileLabel || rawTitle };
  }
  if (kind === "read" || /\b(read|cat|view|list|ls)\b/.test(lower)) {
    return { verb: running ? "正在读取" : "已读取", detail: fileLabel || descStr || rawTitle };
  }
  if (kind === "execute" || /\b(bash|sh|shell|exec|run_command|wait_agent)\b/.test(lower)) {
    const summary =
      descStr || (cmdStr ? (cmdStr.split("\n")[0]?.slice(0, 48) ?? "") : "") || rawTitle;
    return { verb: running ? "正在执行" : "已执行", detail: summary };
  }

  return { verb: running ? "正在执行" : "已执行", detail: descStr || fileLabel || rawTitle };
}

interface ParsedCanvasChoiceCard {
  items: Array<{ groupTitle: string; frameTitle: string; frameId: string; recommended?: boolean }>;
}

const CHOICE_CARD_PREFIX = "<!-- murasaki:choice-card ";
const CHOICE_CARD_SUFFIX = " -->";

function parseCanvasChoiceCard(text: string): ParsedCanvasChoiceCard | null {
  if (!text.startsWith(CHOICE_CARD_PREFIX)) return null;
  const endIdx = text.indexOf(CHOICE_CARD_SUFFIX);
  if (endIdx < 0) return null;
  try {
    const jsonStr = text.slice(CHOICE_CARD_PREFIX.length, endIdx);
    const parsed = JSON.parse(jsonStr) as ParsedCanvasChoiceCard;
    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function resolveOrderedParts(msg: AcpChatMessage): AcpMessagePart[] {
  if (msg.parts && msg.parts.length > 0) {
    return msg.parts;
  }
  const fallback: AcpMessagePart[] = [];
  if (msg.thoughtText?.trim()) {
    fallback.push({ type: "thinking", id: `th-${msg.id}`, text: msg.thoughtText });
  }
  for (const tc of msg.toolCalls ?? []) {
    fallback.push({ type: "tool", id: tc.toolCallId, toolCall: tc });
  }
  if (msg.text) {
    fallback.push({ type: "text", id: `tx-${msg.id}`, text: msg.text });
  }
  return fallback;
}

function buildTimelineSegments(msg: AcpChatMessage): TimelineSegment[] {
  const parts = resolveOrderedParts(msg);
  const segments: TimelineSegment[] = [];

  for (const part of parts) {
    if (part.type === "thinking") {
      if (!part.text.trim()) continue;
      let last = segments[segments.length - 1];
      if (last?.kind !== "work") {
        last = { kind: "work", id: `wk-${part.id}`, items: [] };
        segments.push(last);
      }
      const prevItem = last.items[last.items.length - 1];
      if (prevItem && prevItem.type === "thinking") {
        prevItem.text += part.text;
      } else {
        last.items.push({ type: "thinking", id: part.id, text: part.text });
      }
      continue;
    }

    if (part.type === "tool") {
      let last = segments[segments.length - 1];
      if (last?.kind !== "work") {
        last = { kind: "work", id: `wk-${part.toolCall.toolCallId}`, items: [] };
        segments.push(last);
      }
      last.items.push({ type: "tool", id: part.toolCall.toolCallId, toolCall: part.toolCall });
      continue;
    }

    if (!part.text.trim()) continue;
    const last = segments[segments.length - 1];
    if (last && last.kind === "text") {
      last.text += part.text;
    } else {
      segments.push({ kind: "text", id: part.id, text: part.text });
    }
  }

  return segments;
}

function classifyToolCategory(tool: AcpToolCallRecord): "read" | "edit" | "step" {
  const kind = (tool.kind ?? "").toLowerCase();
  const title = formatToolDisplayTitle(tool).toLowerCase();
  if (
    kind === "edit" ||
    kind === "write" ||
    kind === "delete" ||
    /\b(write|edit|multiedit|patch|create|delete|update|remove|replace|write_file|edit_file)\b/.test(
      title,
    )
  ) {
    return "edit";
  }
  if (
    kind === "read" ||
    kind === "search" ||
    /\b(read|inspect|glob|grep|search|list|find|cat|murasaki_inspect|preview_console|preview_screenshot|preview_inspect|comment_list)\b/.test(
      title,
    )
  ) {
    return "read";
  }
  return "step";
}

function formatDurationSeconds(totalSec: number, t: ReturnType<typeof useI18n>["t"]): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0
    ? t("acp.workElapsedMinSec", { min: mins, sec: secs })
    : t("acp.workElapsedSec", { sec: secs });
}

function WorkProcessTrace({
  items,
  isActive,
  defaultExpanded,
}: {
  items: WorkItem[];
  isActive: boolean;
  defaultExpanded: boolean;
}) {
  const { t } = useI18n();
  // Controlled purely by user clicks — collapses cleanly once finished without layout jitter.
  const [open, setOpen] = useState(defaultExpanded);
  const [startedAt] = useState(() => Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!isActive) return;
    setElapsedSec(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActive, startedAt]);

  const tools = items
    .filter((it): it is Extract<WorkItem, { type: "tool" }> => it.type === "tool")
    .map((it) => it.toolCall);
  const runningTool = tools.find((tc) => isToolRunning(tc.status));
  const hasFailed = tools.some((tc) => isToolFailed(tc.status));
  const latestItem = items[items.length - 1];

  let reads = 0;
  let edits = 0;
  let steps = 0;
  for (const tc of tools) {
    const cat = classifyToolCategory(tc);
    if (cat === "read") reads += 1;
    else if (cat === "edit") edits += 1;
    else steps += 1;
  }

  let headerText: string;
  if (isActive) {
    if (runningTool) {
      const desc = describeToolHumanReadable(runningTool, true);
      headerText = `${desc.verb} ${desc.detail}`;
    } else if (latestItem?.type === "thinking") {
      headerText = t("acp.workStatusRunningThinking");
    } else {
      const lastTool = tools[tools.length - 1];
      if (lastTool) {
        const desc = describeToolHumanReadable(lastTool, true);
        headerText = `${desc.verb} ${desc.detail}`;
      } else {
        headerText = t("acp.workStatusRunningThinking");
      }
    }
  } else if (tools.length === 0) {
    headerText = t("acp.thinkingTitle");
  } else {
    const parts: string[] = [];
    if (reads > 0) parts.push(t("acp.workSummaryReads", { count: reads }));
    if (steps > 0) parts.push(t("acp.workSummarySteps", { count: steps }));
    if (edits > 0) parts.push(t("acp.workSummaryEdits", { count: edits }));
    headerText = parts.join(" · ");
  }

  return (
    <TraceCollapsible data-work-steps open={open} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine
          className="text-xs"
          status={isActive ? "running" : hasFailed ? "error" : undefined}
        >
          <TraceIcon>
            {isActive ? (
              <Loader2Icon className="animate-spin text-primary" />
            ) : hasFailed ? (
              <AlertCircleIcon className="text-destructive" />
            ) : tools.length === 0 ? (
              <BrainIcon />
            ) : (
              <WrenchIcon />
            )}
          </TraceIcon>
          <TraceTitle>{headerText}</TraceTitle>
          {isActive && elapsedSec > 0 && (
            <TraceDescription className="text-[11px]">
              {formatDurationSeconds(elapsedSec, t)}
            </TraceDescription>
          )}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="text-xs">
        <div className="flex max-h-72 flex-col gap-1 overflow-y-auto pr-1">
          {items.map((item) => {
            if (item.type === "thinking") {
              return (
                <TraceCollapsible key={item.id}>
                  <TraceCollapsibleTrigger>
                    <TraceLine className="text-[11.5px]">
                      <TraceIcon>
                        <BrainIcon className="size-3" />
                      </TraceIcon>
                      <TraceTitle>{t("acp.workItemThought")}</TraceTitle>
                    </TraceLine>
                  </TraceCollapsibleTrigger>
                  <TraceCollapsibleContent>
                    <div
                      data-selectable="true"
                      className="max-h-44 overflow-y-auto pr-1 text-[11px] leading-relaxed text-muted-foreground select-text"
                    >
                      <ChatMarkdown content={item.text} />
                    </div>
                  </TraceCollapsibleContent>
                </TraceCollapsible>
              );
            }
            const tool = item.toolCall;
            const running = isToolRunning(tool.status);
            const failed = isToolFailed(tool.status);
            const { verb, detail } = describeToolHumanReadable(tool, running);

            return (
              <TraceCollapsible key={tool.toolCallId}>
                <TraceCollapsibleTrigger>
                  <TraceLine
                    className="text-[11.5px]"
                    status={running ? "running" : failed ? "error" : undefined}
                  >
                    <TraceIcon>
                      {running ? (
                        <Loader2Icon className="size-3 animate-spin text-primary" />
                      ) : failed ? (
                        <AlertCircleIcon className="size-3 text-destructive" />
                      ) : (
                        <CheckCircle2Icon className="size-3 text-live" />
                      )}
                    </TraceIcon>
                    <TraceTitle className="font-normal text-[11.5px]">
                      <span className="font-medium text-foreground/85">{verb}</span>{" "}
                      <span className="text-muted-foreground">{detail}</span>
                    </TraceTitle>
                  </TraceLine>
                </TraceCollapsibleTrigger>
                <TraceCollapsibleContent>
                  <pre
                    data-selectable="true"
                    className="max-h-36 overflow-auto rounded-md border border-border/60 bg-muted/40 p-2 font-mono text-[10.5px] leading-relaxed text-muted-foreground select-text"
                  >
                    {JSON.stringify(
                      {
                        tool: formatToolDisplayTitle(tool),
                        status: tool.status,
                        input: tool.rawInput,
                        ...(tool.rawOutput !== undefined ? { output: tool.rawOutput } : {}),
                      },
                      null,
                      2,
                    )}
                  </pre>
                </TraceCollapsibleContent>
              </TraceCollapsible>
            );
          })}
        </div>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function AskUserQuestionCard({
  request,
  onSubmit,
  onCancel,
  onFocusFrame,
}: {
  request: AcpQuestionRequestView;
  onSubmit: (answers: AcpQuestionAnswerItem[]) => void;
  onCancel: () => void;
  onFocusFrame?: (frameId: string) => void;
}) {
  const { t } = useI18n();
  const [selectedMap, setSelectedMap] = useState<Record<string, string[]>>({});
  const [otherActiveMap, setOtherActiveMap] = useState<Record<string, boolean>>({});
  const [customTextMap, setCustomTextMap] = useState<Record<string, string>>({});

  const toggleOption = (qId: string, label: string, multiSelect: boolean) => {
    setSelectedMap((prev) => {
      const current = prev[qId] ?? [];
      if (multiSelect) {
        const next = current.includes(label)
          ? current.filter((item) => item !== label)
          : [...current, label];
        return { ...prev, [qId]: next };
      }
      return { ...prev, [qId]: [label] };
    });
    if (!multiSelect) {
      setOtherActiveMap((prev) => ({ ...prev, [qId]: false }));
    }
  };

  const toggleOther = (qId: string, multiSelect: boolean) => {
    const nextActive = !otherActiveMap[qId];
    setOtherActiveMap((prev) => ({ ...prev, [qId]: nextActive }));
    if (!multiSelect && nextActive) {
      setSelectedMap((prev) => ({ ...prev, [qId]: [] }));
    }
  };

  const canSubmit = request.questions.every((q) => {
    const chosen = selectedMap[q.id] ?? [];
    const custom = (customTextMap[q.id] ?? "").trim();
    return chosen.length > 0 || (Boolean(otherActiveMap[q.id]) && custom.length > 0);
  });

  const handleSubmit = () => {
    const answers: AcpQuestionAnswerItem[] = request.questions.map((q) => {
      const custom = (customTextMap[q.id] ?? "").trim();
      return {
        questionId: q.id,
        selectedLabels: selectedMap[q.id] ?? [],
        ...(otherActiveMap[q.id] && custom ? { customText: custom } : {}),
      };
    });
    onSubmit(answers);
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary/35 bg-card p-3 shadow-2xs">
      <div className="flex items-center gap-2">
        <HelpCircleIcon className="size-3.5 shrink-0 text-primary" />
        <span className="text-xs font-medium text-foreground">
          {request.title || t("acp.questionDefaultTitle")}
        </span>
      </div>

      <div className="flex flex-col gap-3">
        {request.questions.map((q) => {
          const chosen = selectedMap[q.id] ?? [];
          const otherActive = Boolean(otherActiveMap[q.id]);
          const multi = Boolean(q.multiSelect);
          return (
            <div key={q.id} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-foreground">{q.question}</span>
                {multi && (
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {t("acp.questionMultiHint")}
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {q.options.map((opt) => {
                  const isSelected = chosen.includes(opt.label);
                  return (
                    <div
                      key={opt.label}
                      className={cn(
                        "flex items-start gap-2 rounded-lg border px-2.5 py-1.5 transition-colors",
                        isSelected
                          ? "border-primary bg-primary/5"
                          : "border-border/70 bg-background hover:border-foreground/25 hover:bg-muted/40",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggleOption(q.id, opt.label, multi)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex size-3.5 shrink-0 items-center justify-center border",
                            multi ? "rounded-[4px]" : "rounded-full",
                            isSelected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground/40 bg-background",
                          )}
                        >
                          {isSelected && <CheckIcon className="size-2.5" />}
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-xs font-medium text-foreground">{opt.label}</span>
                          {opt.description && (
                            <span className="text-[11px] leading-snug text-muted-foreground">
                              {opt.description}
                            </span>
                          )}
                        </span>
                      </button>
                      {opt.frameId && onFocusFrame && (
                        <button
                          type="button"
                          onClick={() => {
                            if (opt.frameId) onFocusFrame(opt.frameId);
                          }}
                          title={t("acp.questionViewFrameTooltip", { frameId: opt.frameId })}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/85 hover:bg-muted/80 hover:text-primary"
                        >
                          <ExternalLinkIcon className="size-2.5" />
                          <span>{t("acp.questionViewFrame")}</span>
                        </button>
                      )}
                    </div>
                  );
                })}

                <div
                  className={cn(
                    "flex flex-col gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors",
                    otherActive
                      ? "border-primary bg-primary/5"
                      : "border-border/70 bg-background hover:border-foreground/25 hover:bg-muted/40",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleOther(q.id, multi)}
                    className="flex items-center gap-2 text-left"
                  >
                    <span
                      className={cn(
                        "flex size-3.5 shrink-0 items-center justify-center border",
                        multi ? "rounded-[4px]" : "rounded-full",
                        otherActive
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-muted-foreground/40 bg-background",
                      )}
                    >
                      {otherActive && <CheckIcon className="size-2.5" />}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t("acp.questionOtherOption")}
                    </span>
                  </button>
                  {otherActive && (
                    <Input
                      value={customTextMap[q.id] ?? ""}
                      onChange={(e) =>
                        setCustomTextMap((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      placeholder={t("acp.questionOtherPlaceholder")}
                      className="h-7 text-xs"
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex justify-end gap-1.5">
        <Button size="xs" variant="ghost" onClick={onCancel}>
          {t("acp.questionSkip")}
        </Button>
        <Button size="xs" disabled={!canSubmit} onClick={handleSubmit}>
          <CheckIcon data-icon="inline-start" />
          {t("acp.questionSubmit")}
        </Button>
      </div>
    </div>
  );
}

export function ChatTimeline({
  messages,
  pendingPermissions,
  pendingQuestions,
  adapters,
  isTurnBusy,
  acpConnecting,
  connectingAdapterName,
  defaultExpandWorkSteps,
  copiedMsgId,
  onCopyMessage,
  onRollback,
  onRetry,
  onResolvePermission,
  onResolveQuestion,
  onFocusFrame,
}: ChatTimelineProps) {
  const { t } = useI18n();

  const renderMarker = (msg: AcpChatMessage) => {
    const msgAdapterName =
      msg.markerMeta?.adapterName ??
      (msg.adapterId ? adapters.find((a) => a.id === msg.adapterId)?.name : undefined) ??
      msg.adapterId ??
      t("acp.title");

    let icon: ReactNode = <GitBranchIcon className="size-3.5" />;
    let label = msg.text;

    switch (msg.markerKind) {
      case "draft_opened":
        icon = <GitBranchIcon className="size-3.5 text-primary" />;
        label = t("acp.markerOpened", {
          title: msg.markerMeta?.title ?? msg.markerMeta?.draftId ?? msg.text,
        });
        break;
      case "draft_switched":
        icon = <GitBranchIcon className="size-3.5" />;
        label = msg.markerMeta?.draftId
          ? t("acp.markerSwitched", {
              title: msg.markerMeta?.title ?? msg.markerMeta.draftId,
            })
          : t("acp.markerSwitchedMain");
        break;
      case "draft_finalized":
        icon = <CheckCircle2Icon className="size-3.5 text-live" />;
        label = t("acp.markerFinalized", {
          title: msg.markerMeta?.title ?? msg.markerMeta?.draftId ?? "",
          tag: msg.markerMeta?.versionTag ?? "",
        });
        break;
      case "draft_discarded":
        icon = <Trash2Icon className="size-3.5 text-muted-foreground" />;
        label = t("acp.markerDiscarded", {
          title: msg.markerMeta?.title ?? msg.markerMeta?.draftId ?? "",
        });
        break;
      case "harness_switched":
        icon = <SparklesIcon className="size-3.5" />;
        label = t("acp.markerHarnessSwitched", { name: msgAdapterName });
        break;
      default:
        if (msg.handoffNotice) {
          icon = <SparklesIcon className="size-3.5" />;
          label = t("acp.markerHarnessSwitched", { name: msgAdapterName });
        }
        break;
    }

    return (
      <Marker variant="separator" title={label} className="my-0.5 py-0.5 text-[11px]">
        <MarkerIcon>{icon}</MarkerIcon>
        <MarkerContent>{label}</MarkerContent>
      </Marker>
    );
  };

  const lastMessage = messages[messages.length - 1];
  const lastAssistantSegments =
    lastMessage?.role === "assistant" ? buildTimelineSegments(lastMessage) : [];
  const lastSegment = lastAssistantSegments[lastAssistantSegments.length - 1];
  const lastMessageHasLiveActivity = Boolean(
    lastMessage?.role === "assistant" &&
      (lastSegment?.kind === "work" || lastSegment?.kind === "text"),
  );
  const showStandaloneLiveIndicator = isTurnBusy && (acpConnecting || !lastMessageHasLiveActivity);

  return (
    <>
      {messages.map((msg, idx) => {
        const isLastMessage = idx === messages.length - 1;
        if (msg.role === "system" || msg.markerKind || msg.handoffNotice) {
          return (
            <MessageScrollerItem key={msg.id} scrollAnchor={isLastMessage}>
              {renderMarker(msg)}
            </MessageScrollerItem>
          );
        }

        const msgAdapter = msg.adapterId ? adapters.find((a) => a.id === msg.adapterId) : undefined;
        const speakerLabel =
          msgAdapter?.name.replace(/\s*\(ACP\)\s*$/i, "") ?? msg.adapterId ?? t("acp.title");

        let prevUserMsgId: string | null = null;
        for (let j = idx - 1; j >= 0; j--) {
          const cand = messages[j];
          if (cand?.role === "user") {
            prevUserMsgId = cand.id;
            break;
          }
        }
        const isFailedOrInterrupted =
          msg.role === "assistant" &&
          (msg.stopReason === "error" || msg.stopReason === "cancelled");

        if (msg.role === "user") {
          const choiceCard = parseCanvasChoiceCard(msg.text);
          if (choiceCard) {
            return (
              <MessageScrollerItem key={msg.id} scrollAnchor={isLastMessage}>
                <div className="rounded-xl border border-[#c65d3b]/30 bg-card p-3 shadow-2xs">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <CheckCircle2Icon className="size-3.5 shrink-0 text-[#c65d3b]" />
                    <span>已确认画布方案</span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {choiceCard.items.map((item) => (
                      <div
                        key={`${item.groupTitle}::${item.frameId}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-muted/45 px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-[10.5px] text-muted-foreground">
                            {item.groupTitle}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {item.frameTitle}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {item.recommended && (
                            <span className="rounded-full bg-[#c65d3b]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#c65d3b]">
                              推荐
                            </span>
                          )}
                          {onFocusFrame && (
                            <button
                              type="button"
                              onClick={() => onFocusFrame(item.frameId)}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <ExternalLinkIcon className="size-2.5" />
                              <span>查看</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </MessageScrollerItem>
            );
          }
          return (
            <MessageScrollerItem key={msg.id} scrollAnchor={isLastMessage}>
              <Message align="end">
                <MessageContent className="gap-1">
                  <Bubble variant="muted" align="end">
                    <BubbleContent
                      data-selectable="true"
                      className="text-[13px] whitespace-pre-wrap text-foreground select-text"
                    >
                      {msg.text}
                    </BubbleContent>
                  </Bubble>
                  {!isTurnBusy && (
                    <MessageFooter className="gap-1 px-0 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => void onRollback(msg.id)}
                        title={t("acp.rollbackTooltip")}
                        className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <RotateCcwIcon className="size-2.5" />
                        {t("acp.rollbackBtn")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRetry(msg.id)}
                        title={t("acp.retryTooltip")}
                        className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <RefreshCwIcon className="size-2.5" />
                        {t("acp.retryBtn")}
                      </button>
                    </MessageFooter>
                  )}
                  {isLastMessage && !isTurnBusy && (
                    <div className="flex items-center gap-2 self-end rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                      <span>{t("acp.noReplyYet")}</span>
                      <Button
                        size="xs"
                        variant="outline"
                        className="h-5 px-2 text-[10.5px]"
                        onClick={() => void onRetry(msg.id)}
                      >
                        <RefreshCwIcon data-icon="inline-start" className="size-2.5" />
                        {t("acp.retryBtn")}
                      </Button>
                    </div>
                  )}
                </MessageContent>
              </Message>
            </MessageScrollerItem>
          );
        }

        const formattedModel = formatModelDisplayName(msg.model, msgAdapter);
        const segments = buildTimelineSegments(msg);
        const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
        const isMidTurnContinuation = Boolean(
          prevMsg && (prevMsg.role === "system" || prevMsg.markerKind || prevMsg.handoffNotice),
        );

        return (
          <MessageScrollerItem key={msg.id} scrollAnchor={isLastMessage}>
            <Message align="start">
              <MessageContent className="gap-2">
                {!isMidTurnContinuation && (
                  <MessageHeader className="items-center justify-between gap-2 px-0">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                      <ProviderIcon
                        adapterId={msg.adapterId}
                        protocol={msgAdapter?.protocol}
                        className="size-3.5 shrink-0"
                      />
                      <span className="shrink-0 text-xs leading-none font-medium whitespace-nowrap text-foreground/85">
                        {speakerLabel}
                      </span>
                      {formattedModel && (
                        <span
                          title={formattedModel}
                          className="inline-flex h-5 min-w-0 items-center truncate rounded bg-muted/70 px-1.5 font-mono text-[10.5px] leading-none font-normal text-muted-foreground"
                        >
                          {formattedModel}
                        </span>
                      )}
                      {isFailedOrInterrupted && (
                        <span
                          className={cn(
                            "inline-flex h-5 shrink-0 items-center rounded px-1.5 text-[10px] leading-none font-medium",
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
                        onClick={() => void onCopyMessage(msg.id, msg.text)}
                        title={t("acp.copyMsgTooltip")}
                        className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover/message:opacity-100 focus-visible:opacity-100"
                      >
                        {copiedMsgId === msg.id ? (
                          <CheckIcon className="size-3 text-live" />
                        ) : (
                          <CopyIcon className="size-3" />
                        )}
                      </button>
                    )}
                  </MessageHeader>
                )}

                {segments.map((seg, segIdx) => {
                  const isLastSeg = isLastMessage && segIdx === segments.length - 1;
                  if (seg.kind === "work") {
                    return (
                      <Trace key={seg.id} className="gap-1.5">
                        <WorkProcessTrace
                          items={seg.items}
                          isActive={isTurnBusy && isLastSeg}
                          defaultExpanded={defaultExpandWorkSteps}
                        />
                      </Trace>
                    );
                  }
                  if (msg.stopReason === "error" && segIdx === segments.length - 1) {
                    return (
                      <Bubble key={seg.id} variant="destructive" className="max-w-full">
                        <BubbleContent
                          data-selectable="true"
                          className="text-xs whitespace-pre-wrap select-text"
                        >
                          {seg.text}
                        </BubbleContent>
                      </Bubble>
                    );
                  }
                  return (
                    <Bubble key={seg.id} variant="ghost">
                      <BubbleContent data-selectable="true" className="select-text">
                        <ChatMarkdown content={seg.text} />
                      </BubbleContent>
                    </Bubble>
                  );
                })}

                {segments.length === 0 && !(isTurnBusy && isLastMessage) && (
                  <Bubble variant="ghost">
                    <BubbleContent className="text-[13px] text-muted-foreground">…</BubbleContent>
                  </Bubble>
                )}

                {isFailedOrInterrupted && prevUserMsgId && !isTurnBusy && (
                  <MessageFooter className="px-0 pt-0.5">
                    <Button
                      size="xs"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void onRetry(prevUserMsgId)}
                    >
                      <RefreshCwIcon data-icon="inline-start" className="size-3" />
                      {t("acp.retryBtn")}
                    </Button>
                  </MessageFooter>
                )}
              </MessageContent>
            </Message>
          </MessageScrollerItem>
        );
      })}

      {showStandaloneLiveIndicator && (
        <Trace>
          <TraceLine status="running" className="text-xs">
            <TraceIcon>
              <Loader2Icon className="animate-spin text-primary" />
            </TraceIcon>
            <TraceTitle>
              {acpConnecting
                ? t("acp.preparingAgent", {
                    name: connectingAdapterName,
                  })
                : t("acp.thinking")}
            </TraceTitle>
          </TraceLine>
        </Trace>
      )}

      {/* Interactive AskUserQuestion Cards */}
      {pendingQuestions.length > 0 && (
        <div className="flex flex-col gap-2">
          {pendingQuestions.map((req) => (
            <AskUserQuestionCard
              key={req.requestId}
              request={req}
              onFocusFrame={onFocusFrame}
              onSubmit={(answers) => void onResolveQuestion(req.requestId, { answers })}
              onCancel={() => void onResolveQuestion(req.requestId, { cancelled: true })}
            />
          ))}
        </div>
      )}

      {/* Inline Approval & Permission Requests */}
      {pendingPermissions.length > 0 && (
        <div className="flex flex-col gap-2">
          {pendingPermissions.map((perm) => {
            const hasRejectOption = perm.options.some((o) => o.kind.startsWith("reject"));
            return (
              <div
                key={perm.requestId}
                className={cn(
                  "flex flex-col gap-2.5 rounded-xl border bg-card p-3 shadow-2xs",
                  perm.highImpact ? "border-amber-500/40" : "border-primary/30",
                )}
              >
                <div className="flex items-start gap-2">
                  {perm.highImpact ? (
                    <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <SparklesIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <span className="truncate">{perm.title}</span>
                      {perm.highImpact && (
                        <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-normal text-amber-700 dark:text-amber-300">
                          {t("acp.highImpactBadge")}
                        </span>
                      )}
                    </div>
                    {perm.description ? (
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        {perm.description}
                      </p>
                    ) : (
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {t("acp.permissionRequired")}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {!hasRejectOption && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => void onResolvePermission(perm.requestId, { cancelled: true })}
                    >
                      {t("acp.deny")}
                    </Button>
                  )}
                  {perm.options.map((opt) => (
                    <Button
                      key={opt.optionId}
                      size="xs"
                      variant={opt.kind.startsWith("allow") ? "default" : "outline"}
                      onClick={() =>
                        void onResolvePermission(perm.requestId, {
                          optionId: opt.optionId,
                        })
                      }
                    >
                      {opt.kind.startsWith("allow") && <CheckIcon data-icon="inline-start" />}
                      {opt.name}
                    </Button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
