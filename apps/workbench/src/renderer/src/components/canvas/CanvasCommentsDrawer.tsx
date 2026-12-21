import {
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  SendIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { ChangeEvent } from "react";
import { AttachmentMediaGallery } from "@/components/AttachmentMediaGallery";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DesignComment } from "../../../../shared/ipc-types";
import { commentPinColorClass } from "./canvas-geometry";

export interface CanvasCommentsDrawerProps {
  embedded?: boolean;
  activeComments: DesignComment[];
  closedComments: DesignComment[];
  visibleDrawerComments: DesignComment[];
  showClosedComments: boolean;
  onToggleShowClosed: () => void;
  onClose: () => void;
  selectedElementsCount: number;
  commentText: string;
  onCommentTextChange: (value: string) => void;
  attachment: { label: string; dataUrl?: string; mimeType?: string } | null;
  onClearAttachment: () => void;
  onFileAttach: (event: ChangeEvent<HTMLInputElement>) => void;
  onSubmitDrawerComment: () => Promise<void>;
  checkedCommentIds: string[];
  activeCommentId: string | null;
  onToggleCommentChecked: (commentId: string) => void;
  onSelectComment: (commentId: string) => void;
  onRunEditComment: (prompt: string, commentId: string) => void;
  onToggleCommentStatus: (comment: DesignComment) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  editingCommentId: string | null;
  editingCommentBody: string;
  onStartEditComment: (commentId: string, body: string) => void;
  onEditingCommentBodyChange: (body: string) => void;
  onCancelEditComment: () => void;
  onSaveEditComment: (commentId: string, body: string) => Promise<void>;
  replyDraftByCommentId: Record<string, string>;
  onReplyDraftChange: (commentId: string, value: string) => void;
  onReplySubmit: (commentId: string, body: string) => void;
  onFocusChat: () => void;
}

export function CanvasCommentsDrawer({
  embedded = false,
  activeComments,
  closedComments,
  visibleDrawerComments,
  showClosedComments,
  onToggleShowClosed,
  onClose,
  selectedElementsCount,
  commentText,
  onCommentTextChange,
  attachment,
  onClearAttachment,
  onFileAttach,
  onSubmitDrawerComment,
  checkedCommentIds,
  activeCommentId,
  onToggleCommentChecked,
  onSelectComment,
  onRunEditComment,
  onToggleCommentStatus,
  onDeleteComment,
  editingCommentId,
  editingCommentBody,
  onStartEditComment,
  onEditingCommentBodyChange,
  onCancelEditComment,
  onSaveEditComment,
  replyDraftByCommentId,
  onReplyDraftChange,
  onReplySubmit,
  onFocusChat,
}: CanvasCommentsDrawerProps) {
  const { t } = useI18n();

  const inner = (
    <>
      {!embedded ? (
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-3.5">
          <div className="flex items-center gap-2 text-xs">
            <MessageSquareIcon className="size-3.5 text-muted-foreground" />
            <span className="font-semibold text-foreground">{t("canvas.commentsPill")}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {t("canvas.commentsActiveCount", { count: activeComments.length })}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {closedComments.length > 0 && (
              <button
                type="button"
                onClick={onToggleShowClosed}
                className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {showClosedComments ? (
                  <EyeOffIcon className="size-3" />
                ) : (
                  <EyeIcon className="size-3" />
                )}
                <span>
                  {showClosedComments
                    ? t("canvas.hideClosedComments", { count: closedComments.length })
                    : t("canvas.showClosedComments", { count: closedComments.length })}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-3 border-b border-border/50 px-3.5 py-2 text-xs">
          <button
            type="button"
            onClick={() => {
              if (showClosedComments) onToggleShowClosed();
            }}
            className={cn(
              "transition-colors",
              !showClosedComments
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            未解决 {activeComments.length}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!showClosedComments) onToggleShowClosed();
            }}
            className={cn(
              "transition-colors",
              showClosedComments
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            全部 {activeComments.length + closedComments.length}
          </button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-w-0 flex-col divide-y divide-border/50">
          {/* Simplified Comment Composer — paste images directly (D8) */}
          <div className="flex flex-col gap-2 p-3.5">
            <Textarea
              data-drawer-comment-input
              rows={2}
              value={commentText}
              onChange={(e) => onCommentTextChange(e.target.value)}
              onPaste={(e) => {
                const file = Array.from(e.clipboardData?.files ?? []).find((f) =>
                  f.type.startsWith("image/"),
                );
                if (!file) return;
                e.preventDefault();
                const dt = new DataTransfer();
                dt.items.add(file);
                const synthetic = {
                  target: { files: dt.files, value: "" },
                } as unknown as ChangeEvent<HTMLInputElement>;
                onFileAttach(synthetic);
              }}
              placeholder={t("canvas.commentPlaceholder")}
              className="resize-none text-xs"
            />
            {attachment && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/60 px-2 py-1 text-[11px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  {attachment.dataUrl && (
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.label}
                      className="size-5 shrink-0 rounded object-cover"
                    />
                  )}
                  <span className="truncate">{attachment.label}</span>
                </div>
                <button
                  type="button"
                  onClick={onClearAttachment}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-muted-foreground">
                {selectedElementsCount > 0
                  ? `已自动关联 ${selectedElementsCount} 个已选元素 · 支持直接粘贴图片`
                  : "支持直接粘贴图片"}
              </span>
              <Button
                size="xs"
                data-drawer-comment-submit
                disabled={!commentText.trim()}
                onClick={() => void onSubmitDrawerComment()}
              >
                {t("canvas.postComment")}
              </Button>
            </div>
          </div>

          {/* Comment Threads */}
          {visibleDrawerComments.length === 0 ? (
            <div className="p-6 text-center text-xs leading-relaxed text-muted-foreground">
              {t("canvas.noCommentsYet")}
            </div>
          ) : (
            visibleDrawerComments.map((c: DesignComment) => {
              const activeIndex = activeComments.findIndex((ac) => ac.id === c.id);
              const badgeNumber = activeIndex >= 0 ? activeIndex + 1 : "·";
              const isClosed = c.status === "closed";
              const isChecked = checkedCommentIds.includes(c.id);
              const isFocused = activeCommentId === c.id;
              const statusLabel =
                c.status === "open"
                  ? t("canvas.commentStatusOpen")
                  : c.status === "in_progress"
                    ? t("canvas.commentStatusInProgress")
                    : c.status === "waiting_review"
                      ? t("canvas.commentStatusWaitingReview")
                      : t("canvas.commentStatusClosed");
              const anchorLabel =
                c.anchor.kind === "general"
                  ? t("canvas.commentAnchorGeneral")
                  : c.anchor.kind === "point"
                    ? t("canvas.commentAnchorPoint")
                    : c.anchor.kind === "region"
                      ? t("canvas.commentAnchorRegion")
                      : c.anchor.componentName ||
                        c.anchor.textSnippet ||
                        c.anchor.tagName ||
                        t("canvas.commentAnchorElement");
              const messages =
                c.messages && c.messages.length > 0
                  ? c.messages
                  : [
                      {
                        id: `${c.id}-root`,
                        threadId: c.id,
                        authorRole: "human" as const,
                        body: c.body,
                        attachments: c.attachments ?? [],
                        createdAt: c.createdAt,
                        updatedAt: c.updatedAt,
                      },
                    ];
              const replyDraft = replyDraftByCommentId[c.id] ?? "";

              return (
                <div
                  key={c.id}
                  data-comment-card={c.id}
                  className={cn(
                    "flex flex-col gap-2 p-3.5 text-xs transition-colors",
                    isFocused && "bg-accent/35",
                    isClosed && "opacity-65",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {!isClosed && (
                        <Checkbox
                          checked={isChecked}
                          data-comment-checkbox={c.id}
                          aria-label={t("canvas.commentCheckToSend")}
                          onCheckedChange={() => onToggleCommentChecked(c.id)}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectComment(c.id)}
                        className="flex min-w-0 items-center gap-2 text-left"
                      >
                        <span
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                            commentPinColorClass(c.status),
                          )}
                        >
                          {badgeNumber}
                        </span>
                        <Badge
                          variant={isClosed ? "secondary" : "outline"}
                          className="shrink-0 text-[10.5px]"
                        >
                          {statusLabel}
                        </Badge>
                        <span className="truncate text-[11px] text-muted-foreground hover:text-foreground">
                          {anchorLabel}
                        </span>
                      </button>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!isClosed && (
                        <button
                          type="button"
                          onClick={() => {
                            onRunEditComment(`请处理画布评论「${anchorLabel}」：${c.body}`, c.id);
                          }}
                          title={t("canvas.runEditCommentTooltip")}
                          className="inline-flex h-5 items-center gap-1 rounded-md border border-border/80 bg-card px-1.5 text-[10.5px] font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-accent"
                        >
                          <span>{t("canvas.runEditCommentBtn")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-comment-status-btn={c.id}
                        onClick={() => void onToggleCommentStatus(c)}
                        title={isClosed ? t("canvas.reopenComment") : t("canvas.resolveComment")}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        {isClosed ? (
                          <RotateCcwIcon className="size-3" />
                        ) : (
                          <CheckIcon className="size-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteComment(c.id)}
                        title={t("canvas.deleteComment")}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                      >
                        <Trash2Icon className="size-3" />
                      </button>
                    </div>
                  </div>

                  {/* Multi-Turn Thread Messages */}
                  <div className="flex flex-col gap-1.5">
                    {messages.map((m, mIdx) => {
                      const isAgent = m.authorRole === "agent";
                      const isEditableHuman = !isAgent && mIdx === 0 && editingCommentId === c.id;
                      return (
                        <div
                          key={m.id}
                          className={cn(
                            "rounded-lg px-2.5 py-2",
                            isAgent ? "bg-muted/65" : "bg-card shadow-(--shadow-card)",
                          )}
                        >
                          <div className="mb-0.5 text-[10.5px] font-medium text-muted-foreground">
                            {m.authorName ??
                              (isAgent
                                ? t("canvas.commentAuthorAgent")
                                : t("canvas.commentAuthorHuman"))}
                          </div>
                          {isEditableHuman ? (
                            <div className="flex flex-col gap-1.5">
                              <Textarea
                                rows={2}
                                value={editingCommentBody}
                                onChange={(e) => onEditingCommentBodyChange(e.target.value)}
                                className="text-xs"
                              />
                              <div className="flex justify-end gap-1">
                                <Button size="xs" variant="ghost" onClick={onCancelEditComment}>
                                  {t("common.cancel")}
                                </Button>
                                <Button
                                  size="xs"
                                  onClick={() => void onSaveEditComment(c.id, editingCommentBody)}
                                >
                                  {t("common.save")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <p
                              className="leading-relaxed whitespace-pre-wrap text-foreground"
                              onDoubleClick={() => {
                                if (!isAgent && mIdx === 0) {
                                  onStartEditComment(c.id, c.body);
                                }
                              }}
                            >
                              {m.body}
                            </p>
                          )}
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

                  {/* Reply Input */}
                  {!isClosed && (
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <Input
                        value={replyDraft}
                        onChange={(e) => onReplyDraftChange(c.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && replyDraft.trim()) {
                            e.preventDefault();
                            onReplySubmit(c.id, replyDraft.trim());
                          }
                        }}
                        placeholder={t("canvas.commentReplyPlaceholder")}
                        className="h-7 text-xs"
                      />
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!replyDraft.trim()}
                        onClick={() => {
                          if (!replyDraft.trim()) return;
                          onReplySubmit(c.id, replyDraft.trim());
                        }}
                      >
                        {t("canvas.commentReplySend")}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>

      {checkedCommentIds.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 bg-muted/40 px-3.5 py-2.5 text-xs">
          <span className="truncate text-muted-foreground">
            {t("canvas.checkedBarSummary", { count: checkedCommentIds.length })}
          </span>
          <Button size="xs" onClick={onFocusChat}>
            <SendIcon data-icon="inline-start" />
            {t("canvas.focusChatBtn")}
          </Button>
        </div>
      )}
    </>
  );

  if (embedded) {
    return (
      <div data-comments-drawer className="flex min-h-0 flex-1 flex-col">
        {inner}
      </div>
    );
  }

  return (
    <aside
      data-comments-drawer
      className="flex w-84 shrink-0 flex-col border-l border-border/60 bg-panel"
    >
      {inner}
    </aside>
  );
}
