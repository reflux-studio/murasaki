import { DownloadIcon, EyeIcon, FileIcon, ImageIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface RichAttachmentItem {
  id: string;
  label?: string;
  path?: string;
  dataUrl?: string;
  mimeType?: string;
  kind?: "image" | "file" | "element";
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i;
const RAW_FILE_ID_RE = /^(file|att|img|screenshot|crop)-[a-f0-9]{6,}/i;
const RAW_ELEMENT_ID_RE = /^element-[a-z0-9_-]+$/i;

export function formatFriendlyAttachmentName(item: RichAttachmentItem): string {
  const raw = (item.label ?? "").trim();
  const baseFromPath = item.path ? (item.path.split(/[\\/]/).pop() ?? "") : "";
  const isImg = isImageAttachment(item);

  if (item.kind === "element" || RAW_ELEMENT_ID_RE.test(raw)) {
    return isImg ? "元素截图" : "元素快照";
  }
  if (!raw || RAW_FILE_ID_RE.test(raw)) {
    if (baseFromPath && !RAW_FILE_ID_RE.test(baseFromPath)) {
      return baseFromPath;
    }
    return isImg ? "图片附件" : "文件附件";
  }
  return raw;
}

export function isImageAttachment(item: RichAttachmentItem): boolean {
  if (item.kind === "image") return true;
  if (item.mimeType?.startsWith("image/")) return true;
  if (item.dataUrl?.startsWith("data:image/")) return true;
  if (item.path && IMAGE_EXT_RE.test(item.path)) return true;
  if (item.label && IMAGE_EXT_RE.test(item.label)) return true;
  return false;
}

function LightboxModal({
  src,
  title,
  onClose,
  onDownload,
}: {
  src: string;
  title: string;
  onClose: () => void;
  onDownload: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-canvas-chrome
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm"
    >
      <div
        role="document"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className="relative flex max-h-[90vh] max-w-[90vw] flex-col overflow-hidden rounded-xl border border-white/15 bg-zinc-950 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-2.5 text-xs text-zinc-200">
          <span className="truncate font-medium">{title}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white/10 px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-white/20"
            >
              <DownloadIcon className="size-3.5" />
              <span>下载</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭预览"
              className="inline-flex size-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-zinc-900/60 p-4">
          <img
            src={src}
            alt={title}
            className="max-h-[78vh] max-w-[84vw] rounded-lg object-contain shadow-lg"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function AttachmentCard({ item, compact }: { item: RichAttachmentItem; compact?: boolean }) {
  const isImage = isImageAttachment(item);
  const friendlyName = formatFriendlyAttachmentName(item);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(item.dataUrl ?? null);
  const [loading, setLoading] = useState<boolean>(Boolean(isImage && !item.dataUrl && item.path));
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    if (item.dataUrl) {
      setResolvedUrl(item.dataUrl);
      setLoading(false);
      return;
    }
    if (!isImage || !item.path) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    window.murasaki.system
      .readFileDataUrl(item.path)
      .then((res) => {
        if (!cancelled && res.ok && res.dataUrl) {
          setResolvedUrl(res.dataUrl);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isImage, item.dataUrl, item.path]);

  const handleDownload = async () => {
    const ext = item.path?.match(/(\.[a-z0-9]+)$/i)?.[1] ?? (isImage ? ".png" : "");
    const suggestedName = friendlyName.includes(".") ? friendlyName : `${friendlyName}${ext}`;
    await window.murasaki.system
      .saveFileAs({
        sourcePath: item.path,
        dataUrl: resolvedUrl ?? item.dataUrl,
        suggestedName,
      })
      .catch(() => undefined);
  };

  if (isImage) {
    return (
      <>
        <div
          className={cn(
            "group relative overflow-hidden rounded-lg border border-border/70 bg-muted/30 transition-colors hover:border-foreground/30",
            compact ? "h-16 w-20" : "h-24 w-32",
          )}
        >
          {resolvedUrl ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="block size-full cursor-zoom-in text-left"
              title={`预览 ${friendlyName}`}
            >
              <img
                src={resolvedUrl}
                alt={friendlyName}
                className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              />
            </button>
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-1 px-1.5 text-muted-foreground">
              <ImageIcon className="size-4 opacity-60" />
              <span className="max-w-full truncate text-[9.5px]">
                {loading ? "加载中…" : friendlyName}
              </span>
            </div>
          )}

          {/* Hover actions bar */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-1.5 pt-4 pb-1 opacity-0 transition-opacity group-hover:opacity-100">
            <span className="min-w-0 truncate text-[9.5px] font-medium text-white">
              {friendlyName}
            </span>
            <div className="pointer-events-auto flex shrink-0 items-center gap-0.5">
              {resolvedUrl && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxOpen(true);
                  }}
                  title="查看大图"
                  className="inline-flex size-5 items-center justify-center rounded bg-black/45 text-white hover:bg-black/75"
                >
                  <EyeIcon className="size-3" />
                </button>
              )}
              {(item.path || resolvedUrl) && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownload();
                  }}
                  title="下载到本地"
                  className="inline-flex size-5 items-center justify-center rounded bg-black/45 text-white hover:bg-black/75"
                >
                  <DownloadIcon className="size-3" />
                </button>
              )}
            </div>
          </div>
        </div>
        {lightboxOpen && resolvedUrl && (
          <LightboxModal
            src={resolvedUrl}
            title={friendlyName}
            onClose={() => setLightboxOpen(false)}
            onDownload={() => void handleDownload()}
          />
        )}
      </>
    );
  }

  return (
    <div className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-foreground">
      <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate font-medium" title={friendlyName}>
        {friendlyName}
      </span>
      {item.path && (
        <button
          type="button"
          onClick={() => void handleDownload()}
          title="下载文件"
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <DownloadIcon className="size-3" />
        </button>
      )}
    </div>
  );
}

export function AttachmentMediaGallery({
  items,
  compact = false,
  className,
}: {
  items: RichAttachmentItem[];
  compact?: boolean;
  className?: string;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div className={cn("flex flex-wrap items-start gap-1.5", className)}>
      {items.map((item) => (
        <AttachmentCard key={item.id} item={item} compact={compact} />
      ))}
    </div>
  );
}
