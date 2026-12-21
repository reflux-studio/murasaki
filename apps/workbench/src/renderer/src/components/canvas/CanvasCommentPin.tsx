import {
  CheckIcon,
  CornerDownLeftIcon,
  RotateCcwIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AttachmentMediaGallery } from "@/components/AttachmentMediaGallery";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DesignComment } from "../../../../shared/ipc-types";
import { commentPinColorClass } from "./canvas-geometry";

export interface CanvasCommentPinProps {
  comment: DesignComment;
  badgeNumber: number | string;
  /** Target position in frame-local pixel coordinates (already handles docked right-edge rail) */
  x: number;
  y: number;
  isDocked: boolean;
  isActive: boolean;
  /** Inverse canvas zoom scale so the pin bubble stays crisp and readable at any zoom level */
  pinScale?: number;
  onSelect: (commentId: string) => void;
  onExpandChange: (commentId: string, expanded: boolean) => void;
  onReply: (commentId: string, body: string) => void;
  onRunEdit: (prompt: string, commentId: string) => void;
  onToggleStatus: (comment: DesignComment) => Promise<void>;
  onDelete: (commentId: string) => Promise<void>;
}

/**
 * Single-DOM-node comment pin powered by Radix Popover (Floating UI):
 * - Pin smoothly glides between tracked element rect and right-edge docking rail via CSS transform.
 * - PopoverContent renders via Radix Portal at 1:1 screen scale with automatic collision flipping,
 *   so it never scales with canvas zoom and never clips at viewport edges.
 * - Hover (120ms intent) or Click opens the card and notifies parent for Human-Attention Auto-Freeze.
 */
export function CanvasCommentPin({
  comment,
  badgeNumber,
  x,
  y,
  isDocked,
  isActive,
  pinScale = 1,
  onSelect,
  onExpandChange,
  onReply,
  onRunEdit,
  onToggleStatus,
  onDelete,
}: CanvasCommentPinProps) {
  const { t } = useI18n();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isExpanded = hoverOpen || pinnedOpen;

  useEffect(() => {
    onExpandChange(comment.id, isExpanded);
  }, [comment.id, isExpanded, onExpandChange]);

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      onExpandChange(comment.id, false);
    };
  }, [comment.id, onExpandChange]);

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    clearTimers();
    if (isExpanded) return;
    openTimerRef.current = window.setTimeout(() => {
      setHoverOpen(true);
    }, 120);
  };

  const handleMouseLeave = () => {
    clearTimers();
    if (pinnedOpen) return;
    closeTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
    }, 180);
  };

  const isClosed = comment.status === "closed";
  const anchorLabel =
    comment.anchor.kind === "general"
      ? t("canvas.commentAnchorGeneral")
      : comment.anchor.kind === "point"
        ? t("canvas.commentAnchorPoint")
        : comment.anchor.kind === "region"
          ? t("canvas.commentAnchorRegion")
          : comment.anchor.componentName ||
            comment.anchor.textSnippet ||
            comment.anchor.tagName ||
            t("canvas.commentAnchorElement");

  const statusLabel =
    comment.status === "open"
      ? t("canvas.commentStatusOpen")
      : comment.status === "in_progress"
        ? t("canvas.commentStatusInProgress")
        : comment.status === "waiting_review"
          ? t("canvas.commentStatusWaitingReview")
          : t("canvas.commentStatusClosed");

  const messages =
    comment.messages && comment.messages.length > 0
      ? comment.messages
      : [
          {
            id: `${comment.id}-root`,
            threadId: comment.id,
            authorRole: "human" as const,
            body: comment.body,
            attachments: comment.attachments ?? [],
            createdAt: comment.createdAt,
            updatedAt: comment.updatedAt,
          },
        ];

  return (
    <div
      data-canvas-chrome
      data-comment-pin-node={comment.id}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -50%) scale(${pinScale})`,
        transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
        zIndex: isExpanded ? 60 : isActive ? 45 : 30,
      }}
      className="pointer-events-auto"
    >
      <Popover
        open={isExpanded}
        onOpenChange={(next) => {
          if (!next) {
            clearTimers();
            setHoverOpen(false);
            setPinnedOpen(false);
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            data-comment-pin={comment.id}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(comment.id);
              setPinnedOpen((v) => !v);
            }}
            title={isDocked ? `${anchorLabel}（元素已离开当前视图，停靠在画板右侧）` : comment.body}
            className={cn(
              "relative flex size-6 items-center justify-center rounded-full text-[11px] font-semibold shadow-md ring-2 ring-background transition-transform hover:scale-110",
              commentPinColorClass(comment.status),
              (isActive || isExpanded) && "scale-110 ring-foreground/80",
              isDocked && "ring-amber-400/90",
            )}
          >
            {badgeNumber}
            {isDocked && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-amber-400 ring-1 ring-background"
              />
            )}
          </button>
        </PopoverTrigger>

        <PopoverContent
          side={isDocked ? "left" : "right"}
          align="start"
          sideOffset={10}
          collisionPadding={16}
          data-canvas-chrome
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="w-80 gap-0 overflow-hidden rounded-xl border border-border/80 bg-popover/98 p-0 text-xs text-popover-foreground shadow-xl backdrop-blur-md"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  "flex size-4.5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                  commentPinColorClass(comment.status),
                )}
              >
                {badgeNumber}
              </span>
              <Badge
                variant={isClosed ? "secondary" : "outline"}
                className="h-4.5 px-1.5 text-[10px]"
              >
                {statusLabel}
              </Badge>
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                {anchorLabel}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {!isClosed && (
                <button
                  type="button"
                  onClick={() => {
                    onRunEdit(`请处理画布评论「${anchorLabel}」：${comment.body}`, comment.id);
                    setPinnedOpen(false);
                    setHoverOpen(false);
                  }}
                  title={t("canvas.runEditCommentTooltip")}
                  className="inline-flex h-5 items-center gap-1 rounded border border-border/80 bg-card px-1.5 text-[10px] font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <SparklesIcon className="size-2.5 text-primary" />
                  <span>{t("canvas.runEditCommentBtn")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void onToggleStatus(comment)}
                title={isClosed ? t("canvas.reopenComment") : t("canvas.resolveComment")}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {isClosed ? <RotateCcwIcon className="size-3" /> : <CheckIcon className="size-3" />}
              </button>
              <button
                type="button"
                onClick={() => void onDelete(comment.id)}
                title={t("canvas.deleteComment")}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
              >
                <Trash2Icon className="size-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPinnedOpen(false);
                  setHoverOpen(false);
                }}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          </div>

          {isDocked && (
            <div className="border-b border-amber-500/20 bg-amber-500/10 px-3 py-1 text-[10.5px] text-amber-700 dark:text-amber-300">
              关联元素已离开当前视图，评论已停靠在画板右侧
            </div>
          )}

          {/* Messages */}
          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto p-2.5">
            {messages.map((m) => {
              const isAgent = m.authorRole === "agent";
              return (
                <div
                  key={m.id}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5",
                    isAgent ? "bg-muted/70" : "bg-card shadow-2xs ring-1 ring-border/50",
                  )}
                >
                  <div className="mb-0.5 text-[10px] font-medium text-muted-foreground">
                    {m.authorName ??
                      (isAgent ? t("canvas.commentAuthorAgent") : t("canvas.commentAuthorHuman"))}
                  </div>
                  <p className="text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground">
                    {m.body}
                  </p>
                  {m.attachments.length > 0 && (
                    <AttachmentMediaGallery
                      compact
                      className="mt-1.5"
                      items={m.attachments.map((att) => ({
                        id: att.id,
                        label: att.label,
                        path: att.path,
                        mimeType: att.mimeType,
                      }))}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Quick Reply */}
          {!isClosed && (
            <div className="flex items-center gap-1.5 border-t border-border/60 p-2">
              <Input
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                onFocus={() => setPinnedOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && replyDraft.trim()) {
                    e.preventDefault();
                    onReply(comment.id, replyDraft.trim());
                    setReplyDraft("");
                  }
                }}
                placeholder={t("canvas.commentReplyPlaceholder")}
                className="h-7 text-xs"
              />
              <button
                type="button"
                disabled={!replyDraft.trim()}
                onClick={() => {
                  if (!replyDraft.trim()) return;
                  onReply(comment.id, replyDraft.trim());
                  setReplyDraft("");
                }}
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
              >
                <CornerDownLeftIcon className="size-3.5" />
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
