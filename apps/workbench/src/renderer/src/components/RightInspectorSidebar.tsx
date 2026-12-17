import {
  BoxIcon,
  ChevronRightIcon,
  Code2Icon,
  CrosshairIcon,
  LayersIcon,
  PaletteIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

export interface RightInspectorSidebarProps {
  onClose: () => void;
  embedded?: boolean;
}

function formatBoxSide(v: number | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "-";
  const rounded = Math.round(v);
  return rounded === 0 ? "-" : String(rounded);
}

function DevToolsBoxModel({
  margin,
  padding,
  width,
  height,
}: {
  margin: [number, number, number, number];
  padding: [number, number, number, number];
  width?: number;
  height?: number;
}) {
  const [mt, mr, mb, ml] = margin;
  const [pt, pr, pb, pl] = padding;
  const wLabel = typeof width === "number" ? Math.round(width) : "-";
  const hLabel = typeof height === "number" ? Math.round(height) : "-";

  return (
    <div className="select-none rounded-lg border border-dashed border-[#f6b26b]/80 bg-[#f6b26b]/18 px-2 py-1.5 font-mono text-[10px] text-foreground/85">
      <div className="relative flex items-center justify-center pb-1">
        <span className="absolute left-0 text-[9px] text-[#b45309]/80 dark:text-[#fbbf24]/80">
          margin
        </span>
        <span className="tabular-nums">{formatBoxSide(mt)}</span>
      </div>
      <div className="grid grid-cols-[24px_minmax(0,1fr)_24px] items-center gap-1">
        <span className="text-center tabular-nums">{formatBoxSide(ml)}</span>
        <div className="rounded border border-dashed border-[#93c47d]/90 bg-[#93c47d]/20 px-2 py-1.5">
          <div className="relative flex items-center justify-center pb-1">
            <span className="absolute left-0 text-[9px] text-[#15803d]/80 dark:text-[#86efac]/80">
              padding
            </span>
            <span className="tabular-nums">{formatBoxSide(pt)}</span>
          </div>
          <div className="grid grid-cols-[20px_minmax(0,1fr)_20px] items-center gap-1">
            <span className="text-center tabular-nums">{formatBoxSide(pl)}</span>
            <div className="flex h-7 items-center justify-center rounded border border-[#6fa8dc]/80 bg-[#6fa8dc]/25 px-2 text-[10.5px] font-semibold text-foreground tabular-nums">
              {wLabel} × {hLabel}
            </div>
            <span className="text-center tabular-nums">{formatBoxSide(pr)}</span>
          </div>
          <div className="flex items-center justify-center pt-1">
            <span className="tabular-nums">{formatBoxSide(pb)}</span>
          </div>
        </div>
        <span className="text-center tabular-nums">{formatBoxSide(mr)}</span>
      </div>
      <div className="flex items-center justify-center pt-1">
        <span className="tabular-nums">{formatBoxSide(mb)}</span>
      </div>
    </div>
  );
}

/**
 * Collapsible Right Inspector Sidebar (D11 & D12):
 * - Figma-grade element properties (blue `#0D99FF` element / purple `#9747FF` DS component)
 * - Ancestor breadcrumb, W × H + Fill/Hug/Fixed sizing mode
 * - Chrome DevTools nested box-model diagram (margin / padding / content)
 * - Folded computed styles + read-only DOM snippet preview
 */
export function RightInspectorSidebar({ onClose, embedded = false }: RightInspectorSidebarProps) {
  const { selectedElements, selectedElement, removeSelectedElement, clearSelectedElements } =
    useWorkbenchStore();

  const activeEl = selectedElement ?? selectedElements[selectedElements.length - 1] ?? null;

  const computedEntries = activeEl?.computedStyles
    ? Object.entries(activeEl.computedStyles).filter(([, v]) => Boolean(v?.trim()))
    : [];

  const content = (
    <>
      {!embedded && (
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-3.5">
          <div className="flex items-center gap-2 text-xs">
            <CrosshairIcon className="size-3.5 text-muted-foreground" />
            <span className="font-semibold text-foreground">元素检视</span>
            {selectedElements.length > 0 && (
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                {selectedElements.length}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {selectedElements.length > 0 && (
              <button
                type="button"
                onClick={clearSelectedElements}
                title="清空已选元素"
                className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Trash2Icon className="size-3.5" />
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
      )}

      {embedded && selectedElements.length > 0 && (
        <div className="flex shrink-0 items-center justify-between border-b border-border/50 px-3.5 py-1.5 text-[11px] text-muted-foreground">
          <span>已选 {selectedElements.length} 个元素</span>
          <button
            type="button"
            onClick={clearSelectedElements}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Trash2Icon className="size-3" />
            <span>清空</span>
          </button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        {!activeEl ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <CrosshairIcon className="size-6 text-muted-foreground/60" />
            <div className="text-xs font-medium text-foreground">未选中元素</div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              切换到检视工具并点击画布中的任意元素（按住 Shift
              可多选），此处将展示尺寸、盒模型与关键样式。
            </p>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border/50 text-xs">
            {/* Multi-select switcher */}
            {selectedElements.length > 1 && (
              <div className="flex flex-wrap gap-1.5 p-3">
                {selectedElements.map((el, idx) => {
                  const isActive =
                    el.selector === activeEl.selector && el.frameId === activeEl.frameId;
                  const label = el.componentName ?? el.tagName ?? el.selector;
                  return (
                    <span
                      key={`${el.frameId ?? ""}::${el.selector}`}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]",
                        isActive
                          ? "border-[#0D99FF]/50 bg-[#0D99FF]/10 text-[#0D99FF]"
                          : "border-border/70 bg-muted/40 text-muted-foreground",
                      )}
                    >
                      <span className="font-mono text-[10px] font-semibold">#{idx + 1}</span>
                      <span className="max-w-28 truncate">{label}</span>
                      <button
                        type="button"
                        onClick={() => removeSelectedElement(el.selector, el.frameId)}
                        className="ml-0.5 hover:text-foreground"
                      >
                        <XIcon className="size-2.5" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Element Identity & Figma-style Geometry */}
            <div className="flex flex-col gap-2.5 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "inline-block size-2 shrink-0 rounded-full",
                        activeEl.isDesignSystem ? "bg-[#9747FF]" : "bg-[#0D99FF]",
                      )}
                    />
                    <span className="truncate text-[13px] font-semibold text-foreground">
                      {activeEl.componentName ?? activeEl.tagName ?? "Element"}
                    </span>
                    {activeEl.isDesignSystem && (
                      <Badge
                        variant="outline"
                        className="h-4 border-[#9747FF]/40 bg-[#9747FF]/10 px-1.5 text-[10px] text-[#9747FF]"
                      >
                        DS
                      </Badge>
                    )}
                  </div>
                  {activeEl.sourceFile && (
                    <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                      {activeEl.sourceFile}
                      {activeEl.sourceLine ? `:${activeEl.sourceLine}` : ""}
                    </span>
                  )}
                </div>
              </div>

              {/* Dimensions + Sizing Pill */}
              {activeEl.bounds && (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-medium text-white",
                      activeEl.isDesignSystem ? "bg-[#9747FF]" : "bg-[#0D99FF]",
                    )}
                  >
                    {Math.round(activeEl.bounds.width)} × {Math.round(activeEl.bounds.height)}
                  </span>
                  {activeEl.sizingMode && (
                    <span className="rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                      W: {activeEl.sizingMode.width} · H: {activeEl.sizingMode.height}
                    </span>
                  )}
                </div>
              )}

              {/* Ancestor Breadcrumb */}
              {activeEl.ancestors && activeEl.ancestors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-muted-foreground">
                  <LayersIcon className="size-3 shrink-0 opacity-70" />
                  {activeEl.ancestors.map((anc, idx) => (
                    <span
                      key={`${anc.selector}:${anc.tagName}`}
                      className="inline-flex items-center gap-0.5"
                    >
                      {idx > 0 && <ChevronRightIcon className="size-2.5 opacity-50" />}
                      <span className="rounded bg-muted/60 px-1 py-0.5 font-mono">
                        {anc.componentName ?? anc.label ?? anc.tagName}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Chrome DevTools Nested Box Model */}
            {activeEl.boxModel && (
              <div className="flex flex-col gap-2 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <BoxIcon className="size-3" />
                  <span>盒模型</span>
                </div>
                <DevToolsBoxModel
                  margin={activeEl.boxModel.margin}
                  padding={activeEl.boxModel.padding}
                  width={activeEl.bounds?.width}
                  height={activeEl.bounds?.height}
                />
              </div>
            )}

            {/* Folded Computed Styles */}
            {computedEntries.length > 0 && (
              <div className="flex flex-col gap-2 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <PaletteIcon className="size-3" />
                  <span>关键样式 ({computedEntries.length})</span>
                </div>
                <div className="flex flex-col gap-1 font-mono text-[10.5px]">
                  {computedEntries.slice(0, 14).map(([prop, val]) => (
                    <div
                      key={prop}
                      className="flex items-baseline justify-between gap-2 rounded bg-muted/30 px-2 py-0.5"
                    >
                      <span className="shrink-0 text-muted-foreground">{prop}</span>
                      <span className="truncate text-right text-foreground">{val}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Read-only DOM Snippet */}
            {activeEl.domSnippet && (
              <div className="flex flex-col gap-2 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  <Code2Icon className="size-3" />
                  <span>DOM 结构</span>
                </div>
                <pre
                  data-selectable="true"
                  className="max-h-40 overflow-auto rounded-lg border border-border/60 bg-muted/40 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground select-text"
                >
                  {activeEl.domSnippet}
                </pre>
              </div>
            )}
          </div>
        )}
      </ScrollArea>
    </>
  );

  if (embedded) {
    return (
      <div data-right-inspector-sidebar className="flex min-h-0 flex-1 flex-col">
        {content}
      </div>
    );
  }

  return (
    <aside
      data-right-inspector-sidebar
      className="flex w-84 shrink-0 flex-col border-l border-border/60 bg-panel"
    >
      {content}
    </aside>
  );
}
