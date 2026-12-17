import { CameraIcon, CrosshairIcon, FileIcon, MessageSquareIcon, XIcon } from "lucide-react";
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
import { useI18n } from "@/i18n";
import type { SelectedCanvasElement } from "@/store/store-types";
import type { ChatAttachmentDraft } from "../../../shared/ipc-types";

export interface ComposerAttachmentTrayProps {
  attachments?: ChatAttachmentDraft[];
  onRemoveAttachment?: (id: string) => void;
  selectedElements?: SelectedCanvasElement[];
  onRemoveElement?: (selector: string, frameId?: string) => void;
  onClearElements?: () => void;
  onInspectElement?: (el: SelectedCanvasElement) => void;
  checkedCommentsCount?: number;
  onOpenComments?: () => void;
  onClearComments?: () => void;
  hasCaptureSnapshot?: boolean;
  className?: string;
}

/**
 * Shared attachment & selected-element chip tray reused across both
 * Chat Composer (`AcpSidebar`) and Comment Composer (`CanvasCommentsDrawer`).
 */
export function ComposerAttachmentTray({
  attachments = [],
  onRemoveAttachment,
  selectedElements = [],
  onRemoveElement,
  onClearElements,
  onInspectElement,
  checkedCommentsCount = 0,
  onOpenComments,
  onClearComments,
  hasCaptureSnapshot = false,
  className,
}: ComposerAttachmentTrayProps) {
  const { t } = useI18n();
  const hasAny =
    attachments.length > 0 ||
    selectedElements.length > 0 ||
    checkedCommentsCount > 0 ||
    hasCaptureSnapshot;

  if (!hasAny) return null;

  return (
    <AttachmentGroup className={className ?? "mb-1.5 gap-1.5 py-0.5"}>
      {attachments.map((att) => (
        <Attachment key={att.id} size="xs" title={att.name} className="min-w-0">
          <AttachmentMedia variant={att.previewDataUrl ? "image" : "icon"}>
            {att.previewDataUrl ? (
              <img src={att.previewDataUrl} alt={att.name} className="size-full object-cover" />
            ) : (
              <FileIcon />
            )}
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle className="max-w-36 text-[10.5px]">{att.name}</AttachmentTitle>
          </AttachmentContent>
          {onRemoveAttachment && (
            <AttachmentActions>
              <AttachmentAction
                onClick={() => onRemoveAttachment(att.id)}
                title={t("acp.removeAttachmentTooltip")}
              >
                <XIcon className="size-3" />
              </AttachmentAction>
            </AttachmentActions>
          )}
        </Attachment>
      ))}

      {selectedElements.map((el) => {
        const chipKey = `${el.frameId ?? ""}::${el.selector}`;
        const label = el.sourceFile
          ? `${el.sourceFile.split("/").pop()}:${el.sourceLine ?? 1}`
          : (el.componentName ?? el.selector);
        const dimLabel =
          el.bounds && el.bounds.width > 0 && el.bounds.height > 0
            ? ` ${Math.round(el.bounds.width)}×${Math.round(el.bounds.height)}`
            : "";
        return (
          <Attachment
            key={chipKey}
            size="xs"
            title={`${el.componentName ?? el.tagName} (${el.selector})${dimLabel} — 点击查看检视详情与上下文开关`}
            className="min-w-0 border-selection/30 bg-selection/10"
          >
            <AttachmentMedia className="bg-selection/15 text-selection">
              <CrosshairIcon />
            </AttachmentMedia>
            <AttachmentContent>
              {onInspectElement ? (
                <button
                  type="button"
                  onClick={() => onInspectElement(el)}
                  className="text-left hover:underline"
                >
                  <AttachmentTitle className="max-w-36 font-mono text-[10.5px]">
                    {label}
                  </AttachmentTitle>
                </button>
              ) : (
                <AttachmentTitle className="max-w-36 font-mono text-[10.5px]">
                  {label}
                </AttachmentTitle>
              )}
            </AttachmentContent>
            {onRemoveElement && (
              <AttachmentActions>
                <AttachmentAction
                  onClick={() => onRemoveElement(el.selector, el.frameId)}
                  title={t("acp.removeElementTooltip")}
                >
                  <XIcon className="size-3" />
                </AttachmentAction>
              </AttachmentActions>
            )}
          </Attachment>
        );
      })}

      {selectedElements.length > 1 && onClearElements && (
        <Button
          size="xs"
          variant="ghost"
          onClick={onClearElements}
          className="h-6 shrink-0 px-1.5 text-[10.5px] text-muted-foreground"
        >
          {t("acp.clearCount", { count: selectedElements.length })}
        </Button>
      )}

      {checkedCommentsCount > 0 && (
        <Attachment
          size="xs"
          data-checked-comments-chip
          className="min-w-0 border-primary/30 bg-primary/10"
        >
          <AttachmentMedia className="bg-primary/15 text-primary">
            <MessageSquareIcon />
          </AttachmentMedia>
          <AttachmentContent>
            {onOpenComments ? (
              <button
                type="button"
                onClick={onOpenComments}
                className="text-left text-[11px] font-medium hover:underline"
              >
                <AttachmentTitle>
                  {t("acp.checkedCommentsCount", { count: checkedCommentsCount })}
                </AttachmentTitle>
              </button>
            ) : (
              <AttachmentTitle>
                {t("acp.checkedCommentsCount", { count: checkedCommentsCount })}
              </AttachmentTitle>
            )}
          </AttachmentContent>
          {onClearComments && (
            <AttachmentActions>
              <AttachmentAction onClick={onClearComments} title={t("common.clear")}>
                <XIcon className="size-3" />
              </AttachmentAction>
            </AttachmentActions>
          )}
        </Attachment>
      )}

      {hasCaptureSnapshot && (
        <Attachment size="xs" className="min-w-0">
          <AttachmentMedia>
            <CameraIcon />
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle className="font-mono text-[10.5px]">
              {t("acp.snapshot")}
            </AttachmentTitle>
          </AttachmentContent>
        </Attachment>
      )}
    </AttachmentGroup>
  );
}
