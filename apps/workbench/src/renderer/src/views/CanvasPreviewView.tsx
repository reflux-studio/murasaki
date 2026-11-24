import {
  AlertCircleIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  CrosshairIcon,
  ExternalLinkIcon,
  HandIcon,
  ImagePlusIcon,
  LayersIcon,
  Loader2Icon,
  Maximize2Icon,
  MessageCirclePlusIcon,
  Minimize2Icon,
  MonitorIcon,
  MousePointer2Icon,
  PanelRightIcon,
  PlayIcon,
  PlusIcon,
  Redo2Icon,
  RefreshCwIcon,
  RotateCcwIcon,
  SendIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SquareIcon,
  TerminalIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import {
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PreviewFrame,
  type PreviewFrameHandle,
  type PreviewHostKeyEvent,
} from "@/components/PreviewFrame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type CanvasBounds, usePanZoomCanvas } from "@/hooks/usePanZoomCanvas";
import { cn } from "@/lib/utils";
import { type CanvasTool, useWorkbenchStore } from "@/store/workbench-store";
import type { CanvasDocument, CanvasFrame } from "../../../shared/ipc-types";

const FULL_APP_PRESENT_ID = "__app_root__";

function frameUrl(baseUrl: string, frame: CanvasFrame): string {
  if (frame.target.kind === "scene") {
    return `${baseUrl}/__palladio/scene?scene=${encodeURIComponent(frame.target.scene)}`;
  }
  const route = frame.target.route.startsWith("/") ? frame.target.route : `/${frame.target.route}`;
  return `${baseUrl}${route}`;
}

function computePageBounds(
  frames: Array<[string, CanvasFrame]>,
  notes: Array<[string, { x: number; y: number; w?: number }]>,
): CanvasBounds | null {
  if (frames.length === 0 && notes.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const [, f] of frames) {
    minX = Math.min(minX, f.x);
    minY = Math.min(minY, f.y - 170);
    maxX = Math.max(maxX, f.x + f.w);
    maxY = Math.max(maxY, f.y + f.h);
  }
  for (const [, n] of notes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + (n.w ?? 360));
    maxY = Math.max(maxY, n.y + 120);
  }
  return { minX, minY, maxX, maxY };
}

export function CanvasPreviewView() {
  const {
    selectedProjectId,
    activeDraftId,
    systemInfo,
    canvasDoc,
    canvasHistoryPast,
    canvasHistoryFuture,
    discoveredScenes,
    activeCanvasPageId,
    selectedFrameId,
    canvasTool,
    rightDrawer,
    servers,
    serverBusy,
    serverError,
    auditBusy,
    selectedElements,
    comments,
    variations,
    auditReport,
    busy,
    setCanvasTool,
    setActiveCanvasPageId,
    setSelectedFrameId,
    setRightDrawer,
    setSidebarOpen,
    setSettingsOpen,
    setCommandPaletteOpen,
    setActiveTab,
    resolveSelectedElement,
    removeSelectedElement,
    clearSelectedElements,
    ensureServerRunning,
    startServer,
    stopServer,
    captureCurrentRoute,
    runBaselineAudit,
    saveCanvas,
    undoCanvas,
    redoCanvas,
    addComment,
    editComment,
    toggleCommentStatus,
    deleteComment,
    activateVariation,
    keepVariation,
    discardVariation,
    sendAcpPrompt,
  } = useWorkbenchStore();

  const frameHandlesRef = useRef<Map<string, PreviewFrameHandle>>(new Map());
  const presentFrameRef = useRef<PreviewFrameHandle | null>(null);
  const autoStartAttemptedRef = useRef<string>("");

  // Dedicated Figma-style full-viewport interactive prototype mode
  const [presentTargetId, setPresentTargetId] = useState<string | null>(null);
  const [presentViewport, setPresentViewport] = useState<"full" | "narrow">("full");

  const [frameErrors, setFrameErrors] = useState<string[]>([]);
  const [inspectorTab, setInspectorTab] = useState<"inspect" | "comments">("inspect");

  // Comment composer state
  const [commentText, setCommentText] = useState("");
  const [attachment, setAttachment] = useState<{
    label: string;
    dataUrl: string;
    mimeType?: string;
  } | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");

  // Add Frame dialog state
  const [addFrameOpen, setAddFrameOpen] = useState(false);
  const [newFrameTitle, setNewFrameTitle] = useState("");
  const [newFrameKind, setNewFrameKind] = useState<"scene" | "route">("scene");
  const [newFrameScene, setNewFrameScene] = useState("");
  const [newFrameRoute, setNewFrameRoute] = useState("/");
  const [newFramePreset, setNewFramePreset] = useState<"desktop" | "narrow">("desktop");

  // Server logs dialog
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsContent, setLogsContent] = useState("");

  // Frame drag state
  const [draggingFrame, setDraggingFrame] = useState<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    x: number;
    y: number;
  } | null>(null);

  const activeServer = servers.find(
    (s) => s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
  );

  // Transparently auto-start the Vite preview dev server when entering a Project/Draft canvas
  useEffect(() => {
    if (!selectedProjectId || activeServer) return;
    const contextKey = `${selectedProjectId}::${activeDraftId ?? "main"}`;
    if (autoStartAttemptedRef.current === contextKey) return;
    autoStartAttemptedRef.current = contextKey;
    void ensureServerRunning(undefined, { silent: true });
  }, [selectedProjectId, activeDraftId, activeServer, ensureServerRunning]);

  const currentPageId = activeCanvasPageId ?? canvasDoc?.pages[0]?.id ?? null;
  const currentPage = canvasDoc?.pages.find((p) => p.id === currentPageId) ?? canvasDoc?.pages[0];

  const pageFrames = useMemo(() => {
    if (!canvasDoc || !currentPageId) return [] as Array<[string, CanvasFrame]>;
    return Object.entries(canvasDoc.frames).filter(([, f]) => f.page === currentPageId);
  }, [canvasDoc, currentPageId]);

  const pageGroups = useMemo(() => {
    if (!canvasDoc || !currentPageId) return [];
    return Object.entries(canvasDoc.groups).filter(([, g]) => g.page === currentPageId);
  }, [canvasDoc, currentPageId]);

  const pageEdges = useMemo(() => {
    if (!canvasDoc || !currentPageId) return [];
    return canvasDoc.edges.filter((e) => e.page === currentPageId);
  }, [canvasDoc, currentPageId]);

  const pageNotes = useMemo(() => {
    if (!canvasDoc || !currentPageId) return [];
    return Object.entries(canvasDoc.notes).filter(([, n]) => n.page === currentPageId);
  }, [canvasDoc, currentPageId]);

  const pageBounds = useMemo(
    () => computePageBounds(pageFrames, pageNotes),
    [pageFrames, pageNotes],
  );

  const {
    viewportRef,
    viewportSize,
    view,
    isHandActive,
    panning,
    gesturing,
    setSpaceHeld,
    handleForwardedWheel,
    zoomBy,
    zoomTo,
    fitBounds,
    handlers,
  } = usePanZoomCanvas({ handTool: canvasTool === "hand" });

  // Fit canvas cleanly whenever page / project / draft changes
  const fitKey = `${selectedProjectId ?? ""}::${activeDraftId ?? ""}::${currentPageId ?? ""}::${pageFrames.length}`;
  const lastFittedKeyRef = useRef("");
  useEffect(() => {
    if (!pageBounds || fitKey === lastFittedKeyRef.current) return;
    lastFittedKeyRef.current = fitKey;
    const raf = requestAnimationFrame(() => fitBounds(pageBounds));
    return () => cancelAnimationFrame(raf);
  }, [fitKey, pageBounds, fitBounds]);

  // Unified host keyboard handler (also receives forwarded key events from inside preview iframes!)
  const handleHostKey = useCallback(
    (ev: PreviewHostKeyEvent) => {
      if (ev.code === "Space") {
        setSpaceHeld(ev.phase === "down");
        return;
      }
      if (ev.phase !== "down") return;

      const lower = ev.key.toLowerCase();
      if (ev.key === "Escape") {
        if (presentTargetId) setPresentTargetId(null);
        else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "select") setCanvasTool("select");
        return;
      }
      if (ev.metaKey || ev.ctrlKey) {
        if (lower === "k") {
          setCommandPaletteOpen(!useWorkbenchStore.getState().commandPaletteOpen);
        } else if (ev.key === ",") {
          setSettingsOpen(!useWorkbenchStore.getState().settingsOpen);
        } else if (lower === "z") {
          if (ev.shiftKey) void redoCanvas();
          else void undoCanvas();
        } else if (ev.key === "=" || ev.key === "+") {
          zoomBy(1.2);
        } else if (ev.key === "-") {
          zoomBy(1 / 1.2);
        } else if (ev.key === "0") {
          zoomTo(1);
        }
        return;
      }
      if (lower === "v") setCanvasTool("select");
      else if (lower === "h") setCanvasTool("hand");
      else if (lower === "c") setCanvasTool("comment");
    },
    [
      presentTargetId,
      selectedElements.length,
      canvasTool,
      setSpaceHeld,
      clearSelectedElements,
      setCanvasTool,
      setCommandPaletteOpen,
      setSettingsOpen,
      undoCanvas,
      redoCanvas,
      zoomBy,
      zoomTo,
    ],
  );

  // Keyboard shortcuts scoped to Canvas host window (V/H/C, ⇧1 Fit, ⇧0 100%, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Escape") {
        if (presentTargetId) setPresentTargetId(null);
        else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "select") setCanvasTool("select");
        return;
      }
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          zoomBy(1.2);
        } else if (e.key === "-") {
          e.preventDefault();
          zoomBy(1 / 1.2);
        }
        return;
      }
      if (e.shiftKey && e.key === "!") {
        e.preventDefault();
        fitBounds(pageBounds);
        return;
      }
      if (e.shiftKey && e.key === ")") {
        e.preventDefault();
        zoomTo(1);
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === "v") setCanvasTool("select");
      else if (lower === "h") setCanvasTool("hand");
      else if (lower === "c") setCanvasTool("comment");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    presentTargetId,
    selectedElements.length,
    canvasTool,
    clearSelectedElements,
    setCanvasTool,
    zoomBy,
    zoomTo,
    fitBounds,
    pageBounds,
  ]);

  const effectiveFrameRect = useCallback(
    (id: string, frame: CanvasFrame) => {
      if (draggingFrame && draggingFrame.id === id) {
        return { x: draggingFrame.x, y: draggingFrame.y, w: frame.w, h: frame.h };
      }
      return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
    },
    [draggingFrame],
  );

  const isFrameVisible = useCallback(
    (rect: { x: number; y: number; w: number; h: number }) => {
      if (pageFrames.length <= 6) return true;
      const margin = 400;
      const left = rect.x * view.k + view.x;
      const top = rect.y * view.k + view.y;
      const right = left + rect.w * view.k;
      const bottom = top + rect.h * view.k;
      return (
        right >= -margin &&
        left <= viewportSize.width + margin &&
        bottom >= -margin &&
        top <= viewportSize.height + margin
      );
    },
    [pageFrames.length, view, viewportSize],
  );

  const handleFrameHeaderPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    frameId: string,
    frame: CanvasFrame,
  ) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button") || isHandActive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedFrameId(frameId);
    setDraggingFrame({
      id: frameId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: frame.x,
      origY: frame.y,
      x: frame.x,
      y: frame.y,
    });
  };

  const handleFrameHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingFrame) return;
    const dx = (e.clientX - draggingFrame.startClientX) / view.k;
    const dy = (e.clientY - draggingFrame.startClientY) / view.k;
    setDraggingFrame((prev) =>
      prev
        ? {
            ...prev,
            x: Math.round((prev.origX + dx) / 8) * 8,
            y: Math.round((prev.origY + dy) / 8) * 8,
          }
        : null,
    );
  };

  const handleFrameHeaderPointerUp = async () => {
    if (!draggingFrame || !canvasDoc) return;
    const moved = draggingFrame;
    setDraggingFrame(null);
    const existing = canvasDoc.frames[moved.id];
    if (!existing || (existing.x === moved.x && existing.y === moved.y)) return;
    const nextDoc: CanvasDocument = {
      ...canvasDoc,
      frames: {
        ...canvasDoc.frames,
        [moved.id]: {
          ...existing,
          x: moved.x,
          y: moved.y,
        },
      },
    };
    await saveCanvas(nextDoc);
  };

  const handleAddFrame = async () => {
    if (!canvasDoc || !currentPageId) return;
    const maxRight = pageFrames.reduce((acc, [, f]) => Math.max(acc, f.x + f.w), -120);
    const id = `frame-${Date.now().toString(36)}`;
    const dims = newFramePreset === "narrow" ? { w: 390, h: 844 } : { w: 1440, h: 900 };
    const sceneId = newFrameScene || discoveredScenes[0]?.id || "";
    const target =
      newFrameKind === "scene" && sceneId
        ? ({ kind: "scene", scene: sceneId } as const)
        : ({ kind: "route", route: newFrameRoute.trim() || "/" } as const);
    const fallbackTitle =
      target.kind === "scene"
        ? (discoveredScenes.find((s) => s.id === target.scene)?.label ?? target.scene)
        : `Route ${target.route}`;
    const nextDoc: CanvasDocument = {
      ...canvasDoc,
      frames: {
        ...canvasDoc.frames,
        [id]: {
          page: currentPageId,
          title: newFrameTitle.trim() || fallbackTitle,
          stateTag: newFramePreset === "narrow" ? "mobile" : undefined,
          x: pageFrames.length === 0 ? 0 : maxRight + 120,
          y: 0,
          ...dims,
          target,
        },
      },
    };
    await saveCanvas(nextDoc);
    setAddFrameOpen(false);
    setNewFrameTitle("");
  };

  const handleDeleteFrame = async (frameId: string) => {
    if (!canvasDoc || pageFrames.length <= 1) return;
    const nextFrames = { ...canvasDoc.frames };
    delete nextFrames[frameId];
    const nextGroups = Object.fromEntries(
      Object.entries(canvasDoc.groups).map(([gId, g]) => [
        gId,
        { ...g, frames: g.frames.filter((id) => id !== frameId) },
      ]),
    );
    const nextEdges = canvasDoc.edges.filter((e) => e.from !== frameId && e.to !== frameId);
    await saveCanvas({
      ...canvasDoc,
      frames: nextFrames,
      groups: nextGroups,
      edges: nextEdges,
    });
    if (selectedFrameId === frameId) setSelectedFrameId(null);
  };

  const handleOpenLogs = async () => {
    if (!activeServer) return;
    const text = await window.palladio.runtime.readLogs({ key: activeServer.key, tailLines: 80 });
    setLogsContent(text || "(No log output yet)");
    setLogsOpen(true);
  };

  const handleFileAttach = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAttachment({ label: file.name, dataUrl: reader.result, mimeType: file.type });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitComment = async () => {
    if (!commentText.trim()) return;
    await addComment(commentText, attachment ? [attachment] : undefined);
    setCommentText("");
    setAttachment(null);
  };

  const reloadAllFrames = () => {
    setFrameErrors([]);
    for (const handle of frameHandlesRef.current.values()) {
      handle.reload();
    }
  };

  const openPresentMode = (targetId?: string) => {
    const chosen = targetId ?? selectedFrameId ?? FULL_APP_PRESENT_ID;
    const frame = chosen !== FULL_APP_PRESENT_ID ? canvasDoc?.frames[chosen] : undefined;
    setPresentViewport(frame && frame.w <= 480 ? "narrow" : "full");
    setPresentTargetId(chosen);
  };

  const openComments = comments.filter((c) => c.status === "open");
  const activeVariationSet = variations[0];
  const presentFrame =
    presentTargetId && presentTargetId !== FULL_APP_PRESENT_ID
      ? canvasDoc?.frames[presentTargetId]
      : undefined;
  const presentUrl = activeServer
    ? presentFrame
      ? frameUrl(activeServer.url, presentFrame)
      : `${activeServer.url}/`
    : null;
  const canUndo = canvasHistoryPast.length > 0;
  const canRedo = canvasHistoryFuture.length > 0;
  const primarySelectedElement = selectedElements[selectedElements.length - 1] ?? null;
  const showGestureShield = isHandActive || gesturing || Boolean(draggingFrame);
  const isMac =
    systemInfo?.platform === "darwin" || navigator.platform.toLowerCase().includes("mac");

  if (!selectedProjectId) {
    return (
      <div className="canvas-dot-grid flex h-full flex-1 flex-col items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border bg-card p-6 text-center shadow-xs">
          <LayersIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">No project open</div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Open a Pure-UI Project from Studio Home to explore its live multi-state canvas.
          </p>
          <Button size="sm" onClick={() => setActiveTab("home")}>
            Go to Studio Home
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {/* Full-Bleed Infinite Pan & Zoom Canvas */}
      <div
        ref={viewportRef}
        {...handlers}
        className={cn(
          "canvas-dot-grid relative min-w-0 flex-1 overflow-hidden select-none",
          isHandActive ? (panning ? "cursor-grabbing" : "cursor-grab") : "cursor-default",
        )}
      >
        {/* Top-Left Floating Studio Chrome Pill (Page + 3 Clean Tools + Undo/Redo) */}
        <div
          data-canvas-chrome
          className="studio-pill absolute top-3 left-3 z-20 flex h-10 items-center gap-1 rounded-xl px-1.5"
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                <LayersIcon className="size-3.5 text-muted-foreground" />
                <span className="max-w-44 truncate">{currentPage?.name ?? "Overview"}</span>
                <ChevronsUpDownIcon className="size-3 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {(canvasDoc?.pages ?? []).map((page) => (
                <DropdownMenuItem
                  key={page.id}
                  onClick={() => setActiveCanvasPageId(page.id)}
                  className="justify-between"
                >
                  <span className="truncate">{page.name}</span>
                  {page.id === currentPageId && <CheckIcon className="size-3.5" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  setNewFrameKind(discoveredScenes.length > 0 ? "scene" : "route");
                  setNewFrameScene(discoveredScenes[0]?.id ?? "");
                  requestAnimationFrame(() => setAddFrameOpen(true));
                }}
              >
                <PlusIcon className="size-3.5" />
                Add frame to canvas…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {(
            [
              {
                id: "select",
                icon: MousePointer2Icon,
                label: "Select & Multi-select (V · Shift+Click)",
              },
              { id: "hand", icon: HandIcon, label: "Pan Canvas (H / Hold Space)" },
              { id: "comment", icon: MessageCirclePlusIcon, label: "Pin Comment (C)" },
            ] as Array<{ id: CanvasTool; icon: typeof MousePointer2Icon; label: string }>
          ).map((tool) => {
            const Icon = tool.icon;
            const active =
              (tool.id === "hand" && isHandActive) ||
              (tool.id !== "hand" && !isHandActive && canvasTool === tool.id);
            return (
              <button
                key={tool.id}
                type="button"
                title={tool.label}
                aria-label={tool.label}
                onClick={() => setCanvasTool(tool.id)}
                className={cn(
                  "flex size-7 items-center justify-center rounded-lg transition-colors",
                  active
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}

          <span className="mx-0.5 h-4 w-px bg-border" />

          <button
            type="button"
            disabled={!canUndo}
            onClick={() => void undoCanvas()}
            title="Undo canvas edit (⌘Z)"
            aria-label="Undo canvas edit"
            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Undo2Icon className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => void redoCanvas()}
            title="Redo canvas edit (⇧⌘Z)"
            aria-label="Redo canvas edit"
            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          >
            <Redo2Icon className="size-3.5" />
          </button>
        </div>

        {/* Top-Right Floating Status, Viewport & Dedicated Present Pill */}
        <div
          data-canvas-chrome
          className="studio-pill absolute top-3 right-3 z-20 flex h-10 items-center gap-1 rounded-xl px-1.5"
        >
          {/* Quiet Auto DevServer Popover */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-foreground transition-colors hover:bg-accent"
                title="Preview server status"
              >
                {serverBusy ? (
                  <Loader2Icon className="size-3 animate-spin text-primary" />
                ) : (
                  <span
                    className={cn(
                      "size-2 rounded-full",
                      activeServer
                        ? "bg-live ring-3 ring-live/20"
                        : serverError
                          ? "bg-destructive"
                          : "bg-muted-foreground/40",
                    )}
                  />
                )}
                <span className="font-mono tabular-nums text-[12px]">
                  {activeServer
                    ? `:${activeServer.port}`
                    : serverBusy
                      ? "Starting"
                      : serverError
                        ? "Error"
                        : "Paused"}
                </span>
                <ChevronDownIcon className="size-3 text-muted-foreground" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-3">
              <div className="flex flex-col gap-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Vite Preview Server</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {activeDraftId ?? "main"}
                  </span>
                </div>
                {activeServer ? (
                  <div className="truncate rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
                    {activeServer.url}
                  </div>
                ) : serverError ? (
                  <p className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
                    {serverError}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Starts automatically in the background to render all live canvas frames with
                    HMR.
                  </p>
                )}
                <div className="flex items-center gap-1.5">
                  {activeServer ? (
                    <>
                      <Button
                        size="xs"
                        variant="outline"
                        className="flex-1"
                        onClick={reloadAllFrames}
                      >
                        <RefreshCwIcon data-icon="inline-start" /> Reload
                      </Button>
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={serverBusy}
                        onClick={() => void stopServer(activeDraftId ?? undefined)}
                      >
                        <SquareIcon data-icon="inline-start" /> Stop
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="xs"
                      className="w-full"
                      disabled={serverBusy}
                      onClick={() => void startServer(activeDraftId ?? undefined)}
                    >
                      <PlayIcon data-icon="inline-start" />
                      {serverBusy ? "Starting…" : "Start Server"}
                    </Button>
                  )}
                </div>
                {activeServer && (
                  <div className="flex items-center justify-between border-t pt-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={serverBusy}
                      onClick={() => void captureCurrentRoute()}
                    >
                      <CameraIcon data-icon="inline-start" /> Capture
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => void handleOpenLogs()}>
                      <TerminalIcon data-icon="inline-start" /> Logs
                    </Button>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          <span className="h-4 w-px bg-border" />

          {/* Audit micro-button */}
          <button
            type="button"
            disabled={auditBusy}
            onClick={() => void runBaselineAudit()}
            title="Run Baseline Audit (typecheck + token drift + DS Delta)"
            className={cn(
              "flex h-7 items-center gap-1 rounded-lg px-2 text-xs transition-colors hover:bg-accent",
              auditReport
                ? auditReport.passed
                  ? "text-live"
                  : "text-destructive"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {auditBusy ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <ShieldCheckIcon className="size-3.5" />
            )}
            {auditReport && (
              <span className="tabular-nums font-medium">
                {auditReport.passed ? "Pass" : auditReport.blockingIssues.length}
              </span>
            )}
          </button>

          <span className="h-4 w-px bg-border" />

          {/* Zoom Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-foreground transition-colors hover:bg-accent"
                title="Canvas zoom"
              >
                <span className="w-9 text-right font-mono tabular-nums">
                  {Math.round(view.k * 100)}%
                </span>
                <ChevronDownIcon className="size-3 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => zoomBy(1.2)} className="justify-between">
                Zoom in <kbd className="font-mono text-[10px] text-muted-foreground">⌘ +</kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => zoomBy(1 / 1.2)} className="justify-between">
                Zoom out <kbd className="font-mono text-[10px] text-muted-foreground">⌘ −</kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => fitBounds(pageBounds)} className="justify-between">
                Fit all frames{" "}
                <kbd className="font-mono text-[10px] text-muted-foreground">⇧ 1</kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => zoomTo(1)} className="justify-between">
                Actual size <kbd className="font-mono text-[10px] text-muted-foreground">⇧ 0</kbd>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="h-4 w-px bg-border" />

          {/* On-demand Right Inspector / Comments Drawer Toggle */}
          <button
            type="button"
            onClick={() => setRightDrawer(rightDrawer === "inspector" ? null : "inspector")}
            title="Toggle Inspect & Comments drawer"
            aria-pressed={rightDrawer === "inspector"}
            className={cn(
              "relative flex size-7 items-center justify-center rounded-lg transition-colors",
              rightDrawer === "inspector"
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <PanelRightIcon className="size-3.5" />
            {openComments.length > 0 && (
              <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
            )}
          </button>

          <span className="h-4 w-px bg-border" />

          {/* Figma-style Dedicated Present Button (Interactive Prototype Mode) */}
          <Button
            size="xs"
            disabled={!activeServer}
            onClick={() => openPresentMode()}
            title="Launch full-screen interactive prototype"
            className="h-7 gap-1 rounded-lg px-2.5"
          >
            <PlayIcon className="size-3 fill-current" />
            Present
          </Button>
        </div>

        {/* Runtime Console Error Pill (only when errors exist) */}
        {frameErrors.length > 0 && (
          <div
            data-canvas-chrome
            className="absolute top-16 right-3 z-20 flex max-w-md items-center gap-2 rounded-lg border border-destructive/30 bg-card px-3 py-1.5 text-xs text-destructive shadow-md"
          >
            <AlertCircleIcon className="size-3.5 shrink-0" />
            <span className="truncate font-mono">{frameErrors[frameErrors.length - 1]}</span>
            <button
              type="button"
              onClick={() => setFrameErrors([])}
              className="rounded p-0.5 hover:bg-muted"
            >
              <XIcon className="size-3" />
            </button>
          </div>
        )}

        {/* GPU-Transformed Infinite World */}
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          }}
        >
          {/* Page Heading inside World */}
          {currentPage && (
            <div
              className="pointer-events-none absolute font-semibold tracking-tight text-foreground"
              style={{ left: 0, top: -168, fontSize: 44, lineHeight: 1.15, whiteSpace: "nowrap" }}
            >
              {currentPage.name}
            </div>
          )}

          {/* Group Headers */}
          {pageGroups.map(([groupId, group]) => {
            const memberRects = group.frames
              .map((fid) => {
                const f = canvasDoc?.frames[fid];
                return f ? effectiveFrameRect(fid, f) : null;
              })
              .filter((r): r is { x: number; y: number; w: number; h: number } => Boolean(r));
            if (memberRects.length === 0) return null;
            const gx = Math.min(...memberRects.map((r) => r.x));
            const gy = Math.min(...memberRects.map((r) => r.y)) - 92;
            return (
              <div
                key={groupId}
                className="pointer-events-none absolute flex items-center gap-3"
                style={{ left: gx, top: gy, whiteSpace: "nowrap" }}
              >
                <span className="rounded-md bg-foreground px-2.5 py-1 font-mono text-[15px] font-medium text-background">
                  {group.kind}
                </span>
                <span className="text-[22px] font-semibold tracking-tight text-foreground">
                  {group.title}
                </span>
              </div>
            );
          })}

          {/* SVG Flow Connector Edges */}
          {pageEdges.length > 0 && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 overflow-visible"
              width={1}
              height={1}
            >
              <defs>
                <marker
                  id="palladio-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="currentColor" />
                </marker>
              </defs>
              {pageEdges.map((edge) => {
                const fromFrame = canvasDoc?.frames[edge.from];
                const toFrame = canvasDoc?.frames[edge.to];
                if (!fromFrame || !toFrame) return null;
                const r1 = effectiveFrameRect(edge.from, fromFrame);
                const r2 = effectiveFrameRect(edge.to, toFrame);
                const x1 = r1.x + r1.w;
                const y1 = r1.y + r1.h / 2;
                const x2 = r2.x;
                const y2 = r2.y + r2.h / 2;
                const midX = (x1 + x2) / 2;
                const d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
                return (
                  <g key={edge.id} className="text-muted-foreground/70">
                    <path
                      d={d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      markerEnd="url(#palladio-arrow)"
                    />
                    {edge.label && (
                      <g transform={`translate(${midX}, ${(y1 + y2) / 2 - 14})`}>
                        <rect
                          x={-edge.label.length * 4.5 - 12}
                          y={-12}
                          width={edge.label.length * 9 + 24}
                          height={24}
                          rx={6}
                          fill="var(--card)"
                          stroke="var(--border)"
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize={12}
                          fill="var(--foreground)"
                          fontFamily="Inter, system-ui, sans-serif"
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>
          )}

          {/* Live Preview Frames (Static preview on canvas: animations run, clicks select/comment, never navigate) */}
          {pageFrames.map(([frameId, frame]) => {
            const rect = effectiveFrameRect(frameId, frame);
            const visible = isFrameVisible(rect);
            const isSelected = selectedFrameId === frameId;
            const src = activeServer ? frameUrl(activeServer.url, frame) : null;
            const frameSelectedSelectors = selectedElements
              .filter((el) => el.frameId === frameId)
              .map((el) => el.selector);

            return (
              <div
                key={frameId}
                data-canvas-frame={frameId}
                className="absolute"
                style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
                onPointerDown={() => {
                  if (!isHandActive) setSelectedFrameId(frameId);
                }}
              >
                {/* Frame Floating Label & Controls */}
                <div
                  data-frame-interactive
                  onPointerDown={(e) => handleFrameHeaderPointerDown(e, frameId, frame)}
                  onPointerMove={handleFrameHeaderPointerMove}
                  onPointerUp={() => void handleFrameHeaderPointerUp()}
                  className={cn(
                    "absolute right-0 -top-11 left-0 flex h-9 items-center justify-between gap-2",
                    isHandActive ? "pointer-events-none" : "cursor-grab active:cursor-grabbing",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        "truncate text-[16px] font-medium",
                        isSelected ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {frame.title}
                    </span>
                    {frame.stateTag && (
                      <span className="rounded bg-muted px-2 py-0.5 font-mono text-[13px] text-muted-foreground">
                        {frame.stateTag}
                      </span>
                    )}
                    <span className="truncate font-mono text-[13px] text-muted-foreground/75">
                      {frame.target.kind === "scene" ? frame.target.scene : frame.target.route}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {activeServer && (
                      <button
                        type="button"
                        onClick={() => openPresentMode(frameId)}
                        title="Open in Present interactive mode"
                        className="flex size-6 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Maximize2Icon className="size-3" />
                      </button>
                    )}
                    {activeServer && (
                      <button
                        type="button"
                        onClick={() => frameHandlesRef.current.get(frameId)?.reload()}
                        title="Reload frame"
                        className="flex size-6 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <RefreshCwIcon className="size-3" />
                      </button>
                    )}
                    {pageFrames.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteFrame(frameId)}
                        title="Remove frame from canvas"
                        className="flex size-6 items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <Trash2Icon className="size-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Frame Surface */}
                <div
                  className={cn(
                    "relative h-full w-full overflow-hidden rounded-[6px] bg-card shadow-sm transition-shadow",
                    frameSelectedSelectors.length > 0
                      ? "ring-2 ring-selection/60 shadow-md"
                      : isSelected
                        ? "ring-1 ring-foreground/25 shadow-md"
                        : "ring-1 ring-border",
                  )}
                >
                  {src && visible ? (
                    <>
                      <PreviewFrame
                        ref={(handle) => {
                          if (handle) frameHandlesRef.current.set(frameId, handle);
                          else frameHandlesRef.current.delete(frameId);
                        }}
                        src={src}
                        title={frame.title}
                        selectionMode
                        selectedSelectors={frameSelectedSelectors}
                        interactive={!showGestureShield}
                        className="h-full w-full border-0 bg-white"
                        onSelectElement={(payload) => {
                          setSelectedFrameId(frameId);
                          void resolveSelectedElement({ ...payload, frameId });
                          if (canvasTool === "comment") {
                            setInspectorTab("comments");
                            setRightDrawer("inspector");
                          }
                        }}
                        onHostKey={handleHostKey}
                        onHostWheel={handleForwardedWheel}
                        onConsoleError={(msg) => setFrameErrors((prev) => [...prev.slice(-4), msg])}
                      />
                      {/* Transparent gesture shield during Space+Drag, Hand tool, or Wheel gestures so iframes never block panning */}
                      {showGestureShield && (
                        <div
                          className={cn(
                            "absolute inset-0 z-10",
                            isHandActive
                              ? panning
                                ? "cursor-grabbing"
                                : "cursor-grab"
                              : "cursor-default",
                          )}
                        />
                      )}
                    </>
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-card p-8 text-center">
                      <span className="font-mono text-xs text-muted-foreground">
                        {frame.w} × {frame.h}
                      </span>
                      <span className="text-sm font-medium text-foreground">{frame.title}</span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                        {activeServer ? (
                          "Outside viewport (culled)"
                        ) : serverBusy ? (
                          <>
                            <Loader2Icon className="size-3.5 animate-spin text-primary" />
                            Starting Vite preview…
                          </>
                        ) : (
                          "Preview server paused"
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Architectural Sticky Notes */}
          {pageNotes.map(([noteId, note]) => (
            <div
              key={noteId}
              className="absolute rounded-md border p-4 text-[13px] leading-relaxed shadow-xs"
              style={{
                left: note.x,
                top: note.y,
                width: note.w ?? 360,
                backgroundColor: "var(--sticky-bg)",
                color: "var(--sticky-fg)",
                borderColor: "var(--sticky-border)",
              }}
            >
              {note.text}
            </div>
          ))}
        </div>

        {/* Quiet Server Boot / Error Pill (never shows a manual start banner during normal auto-boot) */}
        {!activeServer && (serverBusy || serverError) && (
          <div
            data-canvas-chrome
            className="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center"
          >
            <div className="pointer-events-auto flex h-10 items-center gap-2.5 rounded-xl bg-dock px-3.5 text-xs text-dock-foreground shadow-xl">
              {serverBusy ? (
                <>
                  <Loader2Icon className="size-3.5 animate-spin text-primary" />
                  <span>
                    Starting preview for{" "}
                    <strong className="font-mono font-medium">{activeDraftId ?? "main"}</strong>…
                  </span>
                </>
              ) : (
                <>
                  <AlertCircleIcon className="size-3.5 text-destructive" />
                  <span className="max-w-72 truncate">{serverError}</span>
                  <Button
                    size="xs"
                    disabled={serverBusy}
                    onClick={() => void startServer(activeDraftId ?? undefined)}
                  >
                    <RefreshCwIcon data-icon="inline-start" /> Retry
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Bottom-Center Dark Floating Decision Dock */}
        {activeServer &&
          (activeVariationSet || openComments.length > 0 || selectedElements.length > 0) && (
            <div
              data-canvas-chrome
              className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4"
            >
              <div className="pointer-events-auto flex h-11 max-w-full items-center gap-2.5 rounded-xl bg-dock px-3.5 text-[13px] text-dock-foreground shadow-xl">
                {activeVariationSet ? (
                  <>
                    <span className="max-w-44 truncate font-medium">
                      {activeVariationSet.anchorLabel}
                    </span>
                    <span className="h-4 w-px bg-white/15" />
                    <div className="flex items-center gap-1">
                      {activeVariationSet.variants.map((opt) => {
                        const active = activeVariationSet.activeVariantId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void activateVariation(activeVariationSet.id, opt.id)}
                            className={cn(
                              "h-7 rounded-md px-2.5 text-xs transition-colors",
                              active
                                ? "bg-white/20 font-medium text-white"
                                : "text-white/70 hover:bg-white/10 hover:text-white",
                            )}
                          >
                            {opt.name}
                          </button>
                        );
                      })}
                    </div>
                    <span className="h-4 w-px bg-white/15" />
                    <Button
                      size="xs"
                      disabled={busy}
                      onClick={() => void keepVariation(activeVariationSet.id)}
                    >
                      <CheckIcon data-icon="inline-start" /> Keep
                    </Button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void discardVariation(activeVariationSet.id)}
                      className="h-7 rounded-md px-2 text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      Discard
                    </button>
                  </>
                ) : selectedElements.length > 0 ? (
                  <>
                    <CrosshairIcon className="size-3.5 text-selection" />
                    <span className="max-w-60 truncate font-mono text-xs">
                      {selectedElements.length === 1 && primarySelectedElement
                        ? primarySelectedElement.sourceFile
                          ? `${primarySelectedElement.sourceFile}:${primarySelectedElement.sourceLine ?? 1}`
                          : primarySelectedElement.selector
                        : `${selectedElements.length} elements selected`}
                    </span>
                    <span className="h-4 w-px bg-white/15" />
                    <button
                      type="button"
                      onClick={() => {
                        setInspectorTab("comments");
                        setRightDrawer("inspector");
                      }}
                      className="h-7 rounded-md px-2 text-xs text-white/75 hover:bg-white/10 hover:text-white"
                    >
                      Comment
                    </button>
                    <button
                      type="button"
                      onClick={clearSelectedElements}
                      className="h-7 rounded-md px-2 text-xs text-white/75 hover:bg-white/10 hover:text-white"
                    >
                      Clear
                    </button>
                    <Button
                      size="xs"
                      onClick={() => {
                        setSidebarOpen(true);
                      }}
                    >
                      Ask Agent
                    </Button>
                  </>
                ) : openComments.length > 0 ? (
                  <>
                    <span className="tabular-nums font-medium">
                      {openComments.length} open{" "}
                      {openComments.length === 1 ? "comment" : "comments"}
                    </span>
                    <span className="h-4 w-px bg-white/15" />
                    <button
                      type="button"
                      onClick={() => {
                        setInspectorTab("comments");
                        setRightDrawer("inspector");
                      }}
                      className="h-7 rounded-md px-2 text-xs text-white/75 hover:bg-white/10 hover:text-white"
                    >
                      Review
                    </button>
                    <Button
                      size="xs"
                      disabled={!activeDraftId}
                      onClick={() => {
                        setSidebarOpen(true);
                        void sendAcpPrompt(
                          `Please address all ${openComments.length} open canvas comments attached in context.`,
                        );
                      }}
                    >
                      <SendIcon data-icon="inline-start" /> Send to Agent
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          )}

        {/* Full-Viewport Figma-Style Present Prototype Mode Overlay */}
        {presentTargetId && activeServer && presentUrl && (
          <div
            data-canvas-chrome
            role="dialog"
            aria-modal="true"
            aria-label="Interactive Prototype Present Mode"
            className="fixed inset-0 z-50 flex flex-col bg-background"
          >
            <div
              className={cn(
                "app-drag-region flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-card pr-4",
                isMac ? "pl-[92px]" : "pl-4",
              )}
            >
              <div className="app-no-drag flex min-w-0 items-center gap-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-live/12 px-2 py-0.5 font-medium text-live">
                  <span className="size-1.5 rounded-full bg-live" />
                  Live Prototype
                </span>
                <Select value={presentTargetId} onValueChange={setPresentTargetId}>
                  <SelectTrigger size="sm" className="h-7 w-56 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={FULL_APP_PRESENT_ID}>Full Interactive App (/)</SelectItem>
                      {pageFrames.map(([fid, f]) => (
                        <SelectItem key={fid} value={fid}>
                          {f.title}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <a
                  href={presentUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Open in external browser"
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              </div>

              <div className="app-no-drag inline-flex h-7 items-center gap-0.5 rounded-lg bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setPresentViewport("full")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs transition-colors",
                    presentViewport === "full"
                      ? "bg-card font-medium text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <MonitorIcon className="size-3" /> Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPresentViewport("narrow")}
                  className={cn(
                    "inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs transition-colors",
                    presentViewport === "narrow"
                      ? "bg-card font-medium text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <SmartphoneIcon className="size-3" /> Mobile 390
                </button>
              </div>

              <div className="app-no-drag flex shrink-0 items-center gap-1.5">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => presentFrameRef.current?.reload()}
                  title="Reload prototype"
                >
                  <RefreshCwIcon data-icon="inline-start" /> Reload
                </Button>
                <Button size="xs" variant="outline" onClick={() => setPresentTargetId(null)}>
                  <Minimize2Icon data-icon="inline-start" /> Exit Present (Esc)
                </Button>
              </div>
            </div>

            <div className="canvas-dot-grid flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
              <div
                className={cn(
                  "h-full overflow-hidden rounded-lg border bg-white shadow-xl transition-all",
                  presentViewport === "narrow" ? "w-[390px] max-w-full" : "w-full",
                )}
              >
                <PreviewFrame
                  ref={presentFrameRef}
                  src={presentUrl}
                  title={presentFrame ? `${presentFrame.title} (Present)` : "Interactive Prototype"}
                  selectionMode={false}
                  interactive
                  className="h-full w-full border-0"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right On-Demand Inspector & Comments Drawer */}
      {rightDrawer === "inspector" && (
        <aside className="flex w-80 shrink-0 flex-col border-l bg-card">
          <div className="flex h-11 shrink-0 items-center justify-between border-b px-3">
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setInspectorTab("inspect")}
                className={cn(
                  "font-medium transition-colors",
                  inspectorTab === "inspect"
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Inspect
                {selectedElements.length > 0 && (
                  <span className="ml-1 tabular-nums font-mono text-[11px] text-selection">
                    {selectedElements.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab("comments")}
                className={cn(
                  "inline-flex items-center gap-1 font-medium transition-colors",
                  inspectorTab === "comments"
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Comments
                <span className="tabular-nums font-mono text-[11px] text-muted-foreground">
                  {openComments.length}
                </span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setRightDrawer(null)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          <ScrollArea className="min-h-0 flex-1">
            {inspectorTab === "inspect" ? (
              <div className="flex min-w-0 flex-col gap-4 p-3.5 text-xs">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-medium text-muted-foreground">
                      Selected elements ({selectedElements.length})
                    </span>
                    {selectedElements.length > 0 && (
                      <button
                        type="button"
                        onClick={clearSelectedElements}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {selectedElements.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {selectedElements.map((el) => {
                        const key = `${el.frameId ?? ""}::${el.selector}`;
                        return (
                          <div
                            key={key}
                            className="flex flex-col gap-1 rounded-lg border bg-muted/40 p-2.5 font-mono text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-semibold text-foreground">
                                {el.componentName ?? el.tagName ?? "Element"}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeSelectedElement(el.selector, el.frameId)}
                                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                                title="Remove from selection"
                              >
                                <XIcon className="size-3" />
                              </button>
                            </div>
                            <div className="break-all text-muted-foreground">{el.selector}</div>
                            {el.sourceFile && (
                              <div className="truncate text-primary">
                                {el.sourceFile}:{el.sourceLine ?? 1}
                              </div>
                            )}
                            {el.textSnippet && (
                              <div className="line-clamp-2 text-muted-foreground">
                                &ldquo;{el.textSnippet}&rdquo;
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">
                      Click any element on a frame to inspect its React component &amp; source file.
                      Hold <kbd className="rounded border px-1 font-mono text-[10px]">Shift</kbd> or{" "}
                      <kbd className="rounded border px-1 font-mono text-[10px]">⌘</kbd> to
                      multi-select.
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-medium text-muted-foreground">
                      Discovered scenes ({discoveredScenes.length})
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setNewFrameKind(discoveredScenes.length > 0 ? "scene" : "route");
                        setNewFrameScene(discoveredScenes[0]?.id ?? "");
                        setAddFrameOpen(true);
                      }}
                    >
                      <PlusIcon data-icon="inline-start" /> Place
                    </Button>
                  </div>
                  {discoveredScenes.length === 0 ? (
                    <p className="text-muted-foreground">
                      Export named React components in{" "}
                      <code className="font-mono">src/scenes/*.scenes.tsx</code> to inspect states
                      directly.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {discoveredScenes.map((scene) => (
                        <div
                          key={scene.id}
                          className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-foreground">
                              {scene.label}
                            </div>
                            <div className="truncate font-mono text-[10px] text-muted-foreground">
                              {scene.id}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-col divide-y">
                {/* New Comment Composer */}
                <div className="flex flex-col gap-2 p-3.5">
                  <Textarea
                    rows={2}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder={
                      activeDraftId
                        ? "Leave an element-anchored note for the agent…"
                        : "Activate a Draft to add comments…"
                    }
                    disabled={!activeDraftId}
                    className="resize-none text-xs"
                  />
                  {attachment && (
                    <div className="flex items-center justify-between rounded-md bg-muted px-2 py-1 text-[11px]">
                      <span className="truncate">{attachment.label}</span>
                      <button type="button" onClick={() => setAttachment(null)}>
                        <XIcon className="size-3" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground">
                      <ImagePlusIcon className="size-3.5" />
                      <span>Attach image</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleFileAttach}
                      />
                    </label>
                    <Button
                      size="xs"
                      disabled={!activeDraftId || !commentText.trim()}
                      onClick={() => void handleSubmitComment()}
                    >
                      Post
                    </Button>
                  </div>
                </div>

                {/* Comment Threads */}
                {comments.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No comments on this Draft yet.
                  </div>
                ) : (
                  comments.map((c, idx) => (
                    <div key={c.id} className="flex flex-col gap-1.5 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "flex size-5 items-center justify-center rounded-full text-[10px] font-semibold text-white",
                              c.status === "open" ? "bg-selection" : "bg-muted-foreground/50",
                            )}
                          >
                            {idx + 1}
                          </span>
                          <Badge variant={c.status === "open" ? "outline" : "secondary"}>
                            {c.status}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void toggleCommentStatus(c)}
                            title={c.status === "open" ? "Resolve" : "Reopen"}
                            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            {c.status === "open" ? (
                              <CheckIcon className="size-3" />
                            ) : (
                              <RotateCcwIcon className="size-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteComment(c.id)}
                            title="Delete comment"
                            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                          >
                            <Trash2Icon className="size-3" />
                          </button>
                        </div>
                      </div>

                      {c.anchor.sourceFile && (
                        <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                          {c.anchor.sourceFile}:{c.anchor.sourceLine ?? 1}
                        </div>
                      )}

                      {editingCommentId === c.id ? (
                        <div className="flex flex-col gap-1.5">
                          <Textarea
                            rows={2}
                            value={editingCommentBody}
                            onChange={(e) => setEditingCommentBody(e.target.value)}
                            className="text-xs"
                          />
                          <div className="flex justify-end gap-1">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => setEditingCommentId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              size="xs"
                              onClick={async () => {
                                await editComment(c.id, editingCommentBody);
                                setEditingCommentId(null);
                              }}
                            >
                              Save
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p
                          className="cursor-pointer leading-relaxed text-foreground"
                          onDoubleClick={() => {
                            setEditingCommentId(c.id);
                            setEditingCommentBody(c.body);
                          }}
                        >
                          {c.body}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </ScrollArea>
        </aside>
      )}

      {/* Add Frame Modal */}
      <Dialog open={addFrameOpen} onOpenChange={setAddFrameOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add frame to canvas</DialogTitle>
            <DialogDescription>
              Place a live React scene export or app route directly on this canvas page.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="frame-title">Frame title</FieldLabel>
              <Input
                id="frame-title"
                value={newFrameTitle}
                onChange={(e) => setNewFrameTitle(e.target.value)}
                placeholder="e.g. Edit Drawer · Validation Error"
              />
            </Field>
            <Field>
              <FieldLabel>Source type</FieldLabel>
              <Select
                value={newFrameKind}
                onValueChange={(v) => setNewFrameKind(v as "scene" | "route")}
              >
                <SelectTrigger size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="scene">Native .scenes.tsx export</SelectItem>
                    <SelectItem value="route">App route URL</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            {newFrameKind === "scene" ? (
              <Field>
                <FieldLabel>Scene export</FieldLabel>
                <Select value={newFrameScene} onValueChange={setNewFrameScene}>
                  <SelectTrigger size="sm">
                    <SelectValue placeholder="Select a discovered scene" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {discoveredScenes.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.label} ({s.id})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <Field>
                <FieldLabel htmlFor="frame-route">Route path</FieldLabel>
                <Input
                  id="frame-route"
                  value={newFrameRoute}
                  onChange={(e) => setNewFrameRoute(e.target.value)}
                  placeholder="/orders"
                  className="font-mono"
                />
              </Field>
            )}

            <Field>
              <FieldLabel>Viewport size</FieldLabel>
              <Select
                value={newFramePreset}
                onValueChange={(v) => setNewFramePreset(v as "desktop" | "narrow")}
              >
                <SelectTrigger size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="desktop">Desktop (1440 × 900)</SelectItem>
                    <SelectItem value="narrow">Narrow (390 × 844)</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddFrameOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={newFrameKind === "scene" && !newFrameScene}
              onClick={() => void handleAddFrame()}
            >
              Add frame
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Server Logs Modal */}
      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Vite Preview Logs · {activeServer?.key}
            </DialogTitle>
          </DialogHeader>
          <ScrollArea className="max-h-[55vh] rounded-lg border bg-muted/50 p-3">
            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
              {logsContent}
            </pre>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
}
