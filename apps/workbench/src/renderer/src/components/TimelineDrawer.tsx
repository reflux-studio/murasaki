import {
  CopyPlusIcon,
  HistoryIcon,
  Loader2Icon,
  RotateCcwIcon,
  SparklesIcon,
  TagIcon,
} from "lucide-react";
import { useState } from "react";
import { ChatMarkdown } from "@/components/ChatMarkdown";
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { MilestoneType, TimelineEntry, TimelineSnapshot } from "../../../shared/ipc-types";

export interface TimelineDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timeline: TimelineSnapshot | null;
  loading: boolean;
  isTurnBusy: boolean;
  onRestore: (entry: TimelineEntry) => void | Promise<void>;
  onFork?: (entry: TimelineEntry) => void | Promise<void>;
  onGenerateSummary?: () => Promise<{
    title: string;
    summary: string;
    type?: MilestoneType;
  } | null>;
  onCommit?: (input: {
    title: string;
    summary?: string;
    type?: MilestoneType;
  }) => void | Promise<void>;
}

const TYPE_LABEL: Record<MilestoneType, string> = {
  milestone: "里程碑",
  page: "页面",
  system: "设计体系",
  polish: "精修",
  refactor: "重构",
};

const TYPE_TONE: Record<MilestoneType, string> = {
  milestone: "bg-foreground/8 text-foreground/80",
  page: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  system: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  polish: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  refactor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

function formatTimelineDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleString("zh-CN", {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TimelineDrawer({
  open,
  onOpenChange,
  timeline,
  loading,
  isTurnBusy,
  onRestore,
  onFork,
  onGenerateSummary,
  onCommit,
}: TimelineDrawerProps) {
  const [confirmEntry, setConfirmEntry] = useState<TimelineEntry | null>(null);
  const [busyEntryRef, setBusyEntryRef] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"restore" | "fork" | "commit" | null>(null);
  const [commitTitle, setCommitTitle] = useState("");
  const [commitSummary, setCommitSummary] = useState("");
  const [commitType, setCommitType] = useState<MilestoneType>("milestone");
  const [generatingSummary, setGeneratingSummary] = useState(false);

  const handleGenerateSummary = async () => {
    if (!onGenerateSummary || generatingSummary) return;
    setGeneratingSummary(true);
    try {
      const res = await onGenerateSummary();
      if (res) {
        setCommitTitle(res.title);
        setCommitSummary(res.summary);
        if (res.type) setCommitType(res.type);
      }
    } finally {
      setGeneratingSummary(false);
    }
  };

  const handleCommit = async () => {
    if (!onCommit || busyAction) return;
    const trimmedTitle = commitTitle.trim() || "更新设计稿";
    setBusyAction("commit");
    try {
      await onCommit({
        title: trimmedTitle,
        summary: commitSummary.trim() || undefined,
        type: commitType,
      });
      setCommitTitle("");
      setCommitSummary("");
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmEntry) return;
    setBusyEntryRef(confirmEntry.ref);
    setBusyAction("restore");
    try {
      await onRestore(confirmEntry);
      setConfirmEntry(null);
    } finally {
      setBusyAction(null);
      setBusyEntryRef(null);
    }
  };

  const handleFork = async (entry: TimelineEntry) => {
    if (!onFork || busyAction) return;
    setBusyEntryRef(entry.ref);
    setBusyAction("fork");
    try {
      await onFork(entry);
      onOpenChange(false);
    } finally {
      setBusyAction(null);
      setBusyEntryRef(null);
    }
  };

  const milestones = timeline?.milestones ?? [];

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          className="flex w-[440px] flex-col gap-0 p-0 sm:w-[490px] sm:max-w-[490px]"
        >
          <SheetHeader className="flex-row items-center justify-between space-y-0 border-b border-border/70 px-5 py-3.5 pr-12">
            <div className="flex min-w-0 items-center gap-2.5">
              <HistoryIcon className="size-4 shrink-0 text-muted-foreground" />
              <SheetTitle className="text-[14px] font-semibold tracking-tight">时间轴</SheetTitle>
              {timeline && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    timeline.hasUncommittedChanges
                      ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      timeline.hasUncommittedChanges ? "bg-amber-500" : "bg-emerald-500",
                    )}
                  />
                  {timeline.hasUncommittedChanges
                    ? `${timeline.changedFiles.length} 处未定稿`
                    : "已定稿"}
                </span>
              )}
            </div>
            {isTurnBusy && (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                <Loader2Icon className="size-3 animate-spin" />
                <span>运行中</span>
              </span>
            )}
          </SheetHeader>

          {timeline?.hasUncommittedChanges && onCommit && (
            <div className="flex shrink-0 flex-col gap-2 border-b border-border/70 bg-muted/30 px-5 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  当前有 {timeline.changedFiles.length} 处未定稿变更
                </span>
                {onGenerateSummary && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={generatingSummary || isTurnBusy || busyAction !== null}
                    onClick={() => void handleGenerateSummary()}
                    className="h-6 gap-1 text-[11px]"
                  >
                    {generatingSummary ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : (
                      <SparklesIcon className="size-3" />
                    )}
                    <span>{generatingSummary ? "生成中…" : "AI 生成摘要"}</span>
                  </Button>
                )}
              </div>
              <Input
                value={commitTitle}
                onChange={(e) => setCommitTitle(e.target.value)}
                placeholder="本次定稿标题（可点击 AI 生成摘要）"
                className="h-7 bg-background text-xs"
              />
              <Textarea
                rows={2}
                value={commitSummary}
                onChange={(e) => setCommitSummary(e.target.value)}
                placeholder="结构化变更说明（可选）"
                className="resize-none bg-background text-xs"
              />
              <div className="flex justify-end">
                <Button
                  size="xs"
                  disabled={isTurnBusy || busyAction !== null}
                  onClick={() => void handleCommit()}
                >
                  {busyAction === "commit" ? "定稿中…" : "确认定稿"}
                </Button>
              </div>
            </div>
          )}

          <ScrollArea className="min-h-0 flex-1">
            <div className="px-6 py-6">
              {loading && milestones.length === 0 ? (
                <div className="space-y-6">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex gap-4">
                      <div className="mt-1 size-4 shrink-0 animate-pulse rounded-full bg-muted" />
                      <div className="flex-1 space-y-2.5">
                        <div className="h-4 w-28 animate-pulse rounded bg-muted" />
                        <div className="h-4 w-3/4 animate-pulse rounded bg-muted/80" />
                        <div className="h-3 w-full animate-pulse rounded bg-muted/60" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : milestones.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                    <HistoryIcon className="size-4.5" />
                  </span>
                  <p className="text-[13px] font-medium text-foreground">暂无定稿里程碑</p>
                  <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-muted-foreground">
                    完成一轮设计后，在对话中确认定稿，每次演进都会沉淀为清晰的变更记录。
                  </p>
                </div>
              ) : (
                <ol className="relative flex flex-col">
                  {milestones.map((entry, idx) => {
                    const isHead = idx === 0 && !timeline?.hasUncommittedChanges;
                    const isLast = idx === milestones.length - 1;
                    const typeKey = entry.type ?? "milestone";
                    const isEntryForking = busyAction === "fork" && busyEntryRef === entry.ref;

                    return (
                      <li key={entry.sha} className="group relative flex gap-4">
                        {/* Left Editorial Rail */}
                        <div className="flex flex-col items-center" aria-hidden="true">
                          <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                            <span
                              className={cn(
                                "flex size-4 items-center justify-center rounded-full",
                                isHead ? "bg-emerald-500/20" : "bg-foreground/10",
                              )}
                            >
                              <span
                                className={cn(
                                  "size-2 rounded-full",
                                  isHead ? "bg-emerald-500" : "bg-foreground/45",
                                )}
                              />
                            </span>
                          </div>
                          {!isLast && <span className="mt-1.5 w-px flex-1 bg-border/80" />}
                        </div>

                        {/* Right Changelog Entry */}
                        <div className={cn("min-w-0 flex-1", isLast ? "pb-2" : "pb-8")}>
                          {/* Meta Row */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {entry.tag && (
                                <span className="inline-flex h-5 items-center gap-1 rounded-md bg-foreground px-1.5 font-mono text-[11px] font-medium text-background">
                                  <TagIcon className="size-2.5" />
                                  {entry.tag}
                                </span>
                              )}
                              <span
                                className={cn(
                                  "inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium",
                                  TYPE_TONE[typeKey],
                                )}
                              >
                                {TYPE_LABEL[typeKey]}
                              </span>
                              {isHead && (
                                <span className="inline-flex h-5 items-center rounded-md bg-emerald-500/10 px-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                  当前版本
                                </span>
                              )}
                            </div>
                            <time className="tabular-nums text-[11.5px] text-muted-foreground">
                              {formatTimelineDate(entry.createdAt)}
                            </time>
                          </div>

                          {/* Title */}
                          <h3 className="mt-2 text-[14px] leading-snug font-semibold tracking-tight text-foreground">
                            {entry.title}
                          </h3>

                          {/* Markdown Summary */}
                          {entry.summary && (
                            <div className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                              <ChatMarkdown
                                content={entry.summary}
                                className="space-y-1.5 text-[12.5px] leading-relaxed text-muted-foreground [&_li]:my-0.5 [&_p]:my-0 [&_ul]:my-1 [&_ul]:pl-4"
                              />
                            </div>
                          )}

                          {/* Pages & Design System Updates */}
                          {(entry.pages.length > 0 || entry.systemUpdates.length > 0) && (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {entry.pages.map((p) => (
                                <span
                                  key={`p-${p}`}
                                  className="inline-flex items-center rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] text-foreground/80"
                                >
                                  {p}
                                </span>
                              ))}
                              {entry.systemUpdates.map((s) => (
                                <span
                                  key={`s-${s}`}
                                  className="inline-flex items-center gap-1 rounded-md border border-violet-500/20 bg-violet-500/8 px-2 py-0.5 text-[11px] text-violet-700 dark:text-violet-300"
                                >
                                  <SparklesIcon className="size-2.5" />
                                  {s}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Quiet Action Row */}
                          <div className="mt-3 flex items-center gap-1">
                            {onFork && (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-6 gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                disabled={isTurnBusy || busyAction !== null}
                                onClick={() => void handleFork(entry)}
                              >
                                {isEntryForking ? (
                                  <Loader2Icon className="size-3 animate-spin" />
                                ) : (
                                  <CopyPlusIcon className="size-3" />
                                )}
                                <span>{isEntryForking ? "分叉中…" : "分叉副本"}</span>
                              </Button>
                            )}
                            {!isHead && (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-6 gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                disabled={isTurnBusy || busyAction !== null}
                                onClick={() => setConfirmEntry(entry)}
                              >
                                <RotateCcwIcon className="size-3" />
                                <span>回退到此版本</span>
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </ScrollArea>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={Boolean(confirmEntry)}
        onOpenChange={(next) => {
          if (!next && busyAction === null) setConfirmEntry(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认回退到此里程碑？</AlertDialogTitle>
            <AlertDialogDescription>
              即将将当前工作区直接回退到「{confirmEntry?.title}
              」，该节点之后的所有改动与未定稿内容将被丢弃且不可恢复。如需保留当前进度，请先使用「分叉副本」。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyAction !== null}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busyAction !== null}
              onClick={() => void handleConfirmRestore()}
            >
              {busyAction === "restore" ? "正在回退…" : "确认回退"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
