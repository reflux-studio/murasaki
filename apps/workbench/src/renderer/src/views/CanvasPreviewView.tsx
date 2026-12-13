import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronsUpDownIcon,
  CrosshairIcon,
  EyeIcon,
  EyeOffIcon,
  FrameIcon,
  HandIcon,
  ImagePlusIcon,
  LayersIcon,
  Loader2Icon,
  Maximize2Icon,
  MessageCirclePlusIcon,
  MessageSquareIcon,
  Minimize2Icon,
  MonitorIcon,
  PlayIcon,
  PresentationIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  RotateCwIcon,
  SendIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SquareIcon,
  TabletIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  type ChangeEvent,
  type CSSProperties,
  memo,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useShallow } from "zustand/react/shallow";
import {
  DEFAULT_DEVICE_PRESET,
  DEVICE_PRESETS,
  DeviceViewportFrame,
} from "@/components/DeviceViewportFrame";
import {
  type SandboxCommentRegion,
  type SandboxHostKeyEvent,
  SandboxRenderer,
  type SandboxRendererHandle,
  type SandboxSelectedElement,
} from "@/components/SandboxRenderer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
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
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { type CanvasTool, resolveProjectEditId, useWorkbenchStore } from "@/store/workbench-store";
import type {
  CanvasFrame,
  CommentAnchor,
  DesignComment,
  DesignCommentStatus,
  RenderTarget,
} from "../../../shared/ipc-types";

interface PresentHistoryEntry {
  frameId: string;
  propsOverride?: Record<string, unknown>;
}

interface InlineDraftPopover {
  frameId?: string;
  anchor: CommentAnchor;
  leftPercent?: number;
  topPercent?: number;
  worldX?: number;
  worldY?: number;
  attachment?: { label: string; path?: string; dataUrl?: string; mimeType?: string };
}

interface WorldRegionDragState {
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  currentWorldX: number;
  currentWorldY: number;
}

function commentPinColorClass(status: DesignCommentStatus): string {
  switch (status) {
    case "in_progress":
      return "bg-sky-600 text-white";
    case "waiting_review":
      return "bg-emerald-600 text-white";
    case "closed":
      return "bg-muted-foreground/60 text-white";
    default:
      return "bg-amber-600 text-white";
  }
}

function commentRegionColorClass(status: DesignCommentStatus): string {
  switch (status) {
    case "in_progress":
      return "border-sky-500/80 bg-sky-500/10";
    case "waiting_review":
      return "border-emerald-500/80 bg-emerald-500/10";
    case "closed":
      return "border-muted-foreground/40 bg-muted/10";
    default:
      return "border-amber-500/80 bg-amber-500/10";
  }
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

export const CanvasPreviewView = memo(function CanvasPreviewView() {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    activeDraftId,
    systemInfo,
    canvasDoc,
    activeCanvasPageId,
    selectedFrameId,
    canvasTool,
    rightDrawer,
    servers,
    presentationFlows,
    auditBusy,
    selectedElements,
    comments,
    checkedCommentIds,
    activeCommentId,
    variations,
    auditReport,
    busy,
    setCanvasTool,
    setActiveCanvasPageId,
    setSelectedFrameId,
    setRightDrawer,
    setSidebarOpen,
    setSettingsOpen,
    setActiveTab,
    loadCanvas,
    ensureProjectPreview,
    resolveSelectedElement,
    clearSelectedElements,
    ensureServerRunning,
    runBaselineAudit,
    setActiveCommentId,
    toggleCommentChecked,
    addComment,
    replyComment,
    editComment,
    toggleCommentStatus,
    deleteComment,
    activateVariation,
    keepVariation,
    discardVariation,
    sendAcpPrompt,
  } = useWorkbenchStore(
    useShallow((s) => ({
      workspaceMode: s.workspaceMode,
      selectedProjectId: s.selectedProjectId,
      activeDraftId: s.activeDraftId,
      systemInfo: s.systemInfo,
      canvasDoc: s.canvasDoc,
      activeCanvasPageId: s.activeCanvasPageId,
      selectedFrameId: s.selectedFrameId,
      canvasTool: s.canvasTool,
      rightDrawer: s.rightDrawer,
      servers: s.servers,
      presentationFlows: s.presentationFlows,
      auditBusy: s.auditBusy,
      selectedElements: s.selectedElements,
      comments: s.comments,
      checkedCommentIds: s.checkedCommentIds,
      activeCommentId: s.activeCommentId,
      variations: s.variations,
      auditReport: s.auditReport,
      busy: s.busy,
      setCanvasTool: s.setCanvasTool,
      setActiveCanvasPageId: s.setActiveCanvasPageId,
      setSelectedFrameId: s.setSelectedFrameId,
      setRightDrawer: s.setRightDrawer,
      setSidebarOpen: s.setSidebarOpen,
      setSettingsOpen: s.setSettingsOpen,
      setActiveTab: s.setActiveTab,
      loadCanvas: s.loadCanvas,
      ensureProjectPreview: s.ensureProjectPreview,
      resolveSelectedElement: s.resolveSelectedElement,
      clearSelectedElements: s.clearSelectedElements,
      ensureServerRunning: s.ensureServerRunning,
      runBaselineAudit: s.runBaselineAudit,
      setActiveCommentId: s.setActiveCommentId,
      toggleCommentChecked: s.toggleCommentChecked,
      addComment: s.addComment,
      replyComment: s.replyComment,
      editComment: s.editComment,
      toggleCommentStatus: s.toggleCommentStatus,
      deleteComment: s.deleteComment,
      activateVariation: s.activateVariation,
      keepVariation: s.keepVariation,
      discardVariation: s.discardVariation,
      sendAcpPrompt: s.sendAcpPrompt,
    })),
  );

  const frameHandlesRef = useRef<Map<string, SandboxRendererHandle>>(new Map());
  const presentFrameRef = useRef<SandboxRendererHandle | null>(null);
  const autoStartAttemptedRef = useRef<string>("");
  const reloadTimersRef = useRef<number[]>([]);
  const canvasReloadTimerRef = useRef<number | null>(null);

  // Dedicated full-viewport Present Mode with real multi-page router history & AI Walkthrough
  const [presentNav, setPresentNav] = useState<{
    entries: PresentHistoryEntry[];
    idx: number;
  }>({ entries: [], idx: -1 });
  const [presentPresetId, setPresentPresetId] = useState<string>("responsive");
  const [presentCustomW, setPresentCustomW] = useState<number>(393);
  const [presentCustomH, setPresentCustomH] = useState<number>(852);
  const [presentRotated, setPresentRotated] = useState(false);
  const [presentShowFrame, setPresentShowFrame] = useState(true);
  const [navIntentToast, setNavIntentToast] = useState<string | null>(null);
  const navIntentTimerRef = useRef<number | null>(null);
  const [activeFlowId, setActiveFlowId] = useState<string | null>(null);
  const [flowStepState, setFlowStepState] = useState<{
    index: number;
    total: number;
    narrate: string;
    status: "running" | "done" | "error";
    error?: string;
  } | null>(null);
  const flowAbortRef = useRef(false);

  const [auditPopoverOpen, setAuditPopoverOpen] = useState(false);

  // Comment composer, inline canvas popover & multi-turn reply state
  const [commentText, setCommentText] = useState("");
  const [commentComposerMode, setCommentComposerMode] = useState<"general" | "element">("general");
  const [showClosedComments, setShowClosedComments] = useState(false);
  const [attachment, setAttachment] = useState<{
    label: string;
    dataUrl?: string;
    path?: string;
    mimeType?: string;
  } | null>(null);
  const [inlineDraft, setInlineDraft] = useState<InlineDraftPopover | null>(null);
  const [inlineCommentText, setInlineCommentText] = useState("");
  const [worldDrag, setWorldDrag] = useState<WorldRegionDragState | null>(null);
  const [replyDraftByCommentId, setReplyDraftByCommentId] = useState<Record<string, string>>({});
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");

  const editRefId = useMemo(
    () => resolveProjectEditId({ workspaceMode, activeDraftId }),
    [workspaceMode, activeDraftId],
  );

  const activeServer = servers.find(
    (s) => s.alive && s.projectId === selectedProjectId && s.draftId === (editRefId ?? null),
  );

  const currentPresentEntry =
    presentNav.idx >= 0 ? (presentNav.entries[presentNav.idx] ?? null) : null;
  const presentTargetId = currentPresentEntry?.frameId ?? null;

  const resolveNavigationTargetFrameId = useCallback(
    (to: string): string | null => {
      if (!canvasDoc) return null;
      if (canvasDoc.frames[to]) return to;
      const clean = to.replace(/^\/+/, "");
      if (canvasDoc.frames[clean]) return clean;
      for (const [fid, frame] of Object.entries(canvasDoc.frames)) {
        if (frame.file === to || frame.file === clean || frame.file.endsWith(`/${clean}`)) {
          return fid;
        }
      }
      for (const [fid, frame] of Object.entries(canvasDoc.frames)) {
        if (frame.page === clean) return fid;
      }
      return null;
    },
    [canvasDoc],
  );

  const navigatePresent = useCallback(
    (to: string, propsOverride?: Record<string, unknown>, replace = false) => {
      const targetId = resolveNavigationTargetFrameId(to);
      if (!targetId) return;
      const nextEntry: PresentHistoryEntry = { frameId: targetId, propsOverride };
      setPresentNav((prev) => {
        if (replace && prev.idx >= 0) {
          const copy = prev.entries.slice(0, prev.idx + 1);
          copy[prev.idx] = nextEntry;
          return { entries: copy, idx: prev.idx };
        }
        const base = prev.idx >= 0 ? prev.entries.slice(0, prev.idx + 1) : prev.entries;
        return { entries: [...base, nextEntry], idx: base.length };
      });
    },
    [resolveNavigationTargetFrameId],
  );

  const handleCanvasNavigateIntent = useCallback(
    (payload: { to: string }) => {
      const targetId = resolveNavigationTargetFrameId(payload.to);
      const targetLabel = (targetId ? canvasDoc?.frames[targetId]?.title : null) ?? payload.to;
      setNavIntentToast(t("canvas.navigateIntentHint", { target: targetLabel }));
      if (navIntentTimerRef.current !== null) {
        window.clearTimeout(navIntentTimerRef.current);
      }
      navIntentTimerRef.current = window.setTimeout(() => {
        setNavIntentToast(null);
      }, 2800);
    },
    [canvasDoc, resolveNavigationTargetFrameId, t],
  );

  const handleRequestAgentFix = useCallback(
    (payload: { file: string; error: string }) => {
      setSidebarOpen(true);
      const summary = `${payload.file} - ${payload.error}`;
      void sendAcpPrompt(t("canvas.askAgentFixPrompt", { summary }));
    },
    [sendAcpPrompt, setSidebarOpen, t],
  );

  const stopWalkthrough = useCallback(() => {
    flowAbortRef.current = true;
    setActiveFlowId(null);
    setFlowStepState(null);
  }, []);

  const runWalkthrough = useCallback(
    async (flowId: string) => {
      const flow = presentationFlows.find((f) => f.id === flowId);
      if (!flow) return;
      flowAbortRef.current = false;
      setActiveFlowId(flow.id);

      if (flow.startFrameId && canvasDoc?.frames[flow.startFrameId]) {
        navigatePresent(flow.startFrameId, flow.props, true);
        await new Promise((resolve) => window.setTimeout(resolve, 450));
      }

      for (let i = 0; i < flow.steps.length; i += 1) {
        if (flowAbortRef.current) return;
        const step = flow.steps[i];
        if (!step) continue;
        setFlowStepState({
          index: i + 1,
          total: flow.steps.length,
          narrate:
            step.narrate ||
            (step.navigate
              ? `Navigate to "${step.navigate}"`
              : `${step.action ?? "act"} on "${step.ref ?? ""}"`),
          status: "running",
        });

        if (step.navigate) {
          navigatePresent(step.navigate, step.props, false);
        } else if (step.ref && step.action) {
          if (!presentFrameRef.current) return;
          const res = await presentFrameRef.current.agentAct([
            { ref: step.ref, action: step.action, args: step.args },
          ]);
          if (flowAbortRef.current) return;
          if (!res.ok) {
            setFlowStepState({
              index: i + 1,
              total: flow.steps.length,
              narrate: step.narrate || `${step.action} on "${step.ref}"`,
              status: "error",
              error: res.error ?? t("canvas.actionFailed"),
            });
            setActiveFlowId(null);
            return;
          }
        }

        const pauseMs = step.delayMs ?? 650;
        await new Promise((resolve) => window.setTimeout(resolve, pauseMs));
      }
      if (!flowAbortRef.current) {
        setFlowStepState({
          index: flow.steps.length,
          total: flow.steps.length,
          narrate: t("canvas.completedWalkthrough", { title: flow.title }),
          status: "done",
        });
        setActiveFlowId(null);
      }
    },
    [canvasDoc, navigatePresent, presentationFlows, t],
  );

  // Transparently auto-start the in-process preview compiler server when entering a Project/Change canvas
  useEffect(() => {
    if (!selectedProjectId || activeServer) return;
    const contextKey = `${selectedProjectId}::${editRefId ?? "main"}`;
    if (autoStartAttemptedRef.current === contextKey) return;
    autoStartAttemptedRef.current = contextKey;
    void ensureServerRunning(undefined, { silent: true });
  }, [selectedProjectId, editRefId, activeServer, ensureServerRunning]);

  const canvasDocRef = useRef(canvasDoc);
  canvasDocRef.current = canvasDoc;

  const clearScheduledReloads = useCallback(() => {
    for (const timer of reloadTimersRef.current) {
      window.clearTimeout(timer);
    }
    reloadTimersRef.current = [];
  }, []);

  const reloadFrameIdsStaggered = useCallback(
    (frameIds: string[]) => {
      clearScheduledReloads();
      const targets = frameIds.filter((id) => frameHandlesRef.current.has(id));
      for (let i = 0; i < targets.length; i += 1) {
        const frameId = targets[i];
        if (!frameId) continue;
        const delayMs = Math.floor(i / 2) * 180;
        if (delayMs === 0) {
          frameHandlesRef.current.get(frameId)?.reload();
        } else {
          const timer = window.setTimeout(() => {
            frameHandlesRef.current.get(frameId)?.reload();
          }, delayMs);
          reloadTimersRef.current.push(timer);
        }
      }
      presentFrameRef.current?.reload();
    },
    [clearScheduledReloads],
  );

  const reloadAllFramesStaggered = useCallback(() => {
    reloadFrameIdsStaggered(Array.from(frameHandlesRef.current.keys()));
  }, [reloadFrameIdsStaggered]);

  // Single host-level EventSource shared across all canvas frames to avoid Chromium's 6-connection-per-origin SSE starvation
  useEffect(() => {
    const serverUrl = activeServer?.url;
    if (!serverUrl || typeof EventSource === "undefined") return;

    const es = new EventSource(`${serverUrl}/__murasaki/events`);
    const onChange = (ev: MessageEvent) => {
      let files: string[] = [];
      try {
        const parsed = JSON.parse(String(ev.data || "{}")) as { files?: unknown };
        if (Array.isArray(parsed.files)) {
          files = parsed.files.filter((f): f is string => typeof f === "string");
        }
      } catch {
        files = [];
      }

      const hasCanvasMetadataChange = files.some(
        (f) =>
          f === "murasaki.canvas.json" ||
          f === "murasaki.flows.json" ||
          f.endsWith("/murasaki.canvas.json") ||
          f.endsWith("/murasaki.flows.json"),
      );
      if (hasCanvasMetadataChange) {
        if (canvasReloadTimerRef.current !== null) {
          window.clearTimeout(canvasReloadTimerRef.current);
        }
        canvasReloadTimerRef.current = window.setTimeout(() => {
          canvasReloadTimerRef.current = null;
          void loadCanvas();
        }, 150);
      }

      const codeOrStyleFiles = files.filter(
        (f) =>
          f !== "murasaki.canvas.json" &&
          f !== "murasaki.flows.json" &&
          !f.endsWith("/murasaki.canvas.json") &&
          !f.endsWith("/murasaki.flows.json"),
      );
      if (files.length > 0 && codeOrStyleFiles.length === 0) {
        return;
      }

      if (codeOrStyleFiles.length > 0 && codeOrStyleFiles.every((f) => f.endsWith(".css"))) {
        for (const handle of frameHandlesRef.current.values()) {
          handle.reloadCss();
        }
        presentFrameRef.current?.reloadCss();
        return;
      }

      const framesMap = canvasDocRef.current?.frames ?? {};
      const mountedIds = Array.from(frameHandlesRef.current.keys());
      const allAreKnownFrameEntries =
        codeOrStyleFiles.length > 0 &&
        codeOrStyleFiles.every((f) =>
          Object.values(framesMap).some((fr) => f === fr.file || f.endsWith(`/${fr.file}`)),
        );

      if (allAreKnownFrameEntries) {
        const matchingIds = mountedIds.filter((id) => {
          const fr = framesMap[id];
          if (!fr) return false;
          return codeOrStyleFiles.some((f) => f === fr.file || f.endsWith(`/${fr.file}`));
        });
        if (matchingIds.length > 0) {
          reloadFrameIdsStaggered(matchingIds);
          presentFrameRef.current?.reload();
          return;
        }
      }

      reloadFrameIdsStaggered(mountedIds);
      presentFrameRef.current?.reload();
    };

    es.addEventListener("change", onChange);
    return () => {
      es.removeEventListener("change", onChange);
      es.close();
      clearScheduledReloads();
      if (canvasReloadTimerRef.current !== null) {
        window.clearTimeout(canvasReloadTimerRef.current);
        canvasReloadTimerRef.current = null;
      }
    };
  }, [activeServer?.url, loadCanvas, reloadFrameIdsStaggered, clearScheduledReloads]);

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
    getViewportRect,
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

  // Fit canvas cleanly whenever page / project / change ref updates
  const fitKey = `${selectedProjectId ?? ""}::${editRefId ?? ""}::${currentPageId ?? ""}::${pageFrames.length}`;
  const lastFittedKeyRef = useRef("");
  useEffect(() => {
    if (!pageBounds || fitKey === lastFittedKeyRef.current) return;
    lastFittedKeyRef.current = fitKey;
    const raf = requestAnimationFrame(() => fitBounds(pageBounds));
    return () => cancelAnimationFrame(raf);
  }, [fitKey, pageBounds, fitBounds]);

  // Allow AskUserQuestion cards or sidebar actions to pan/zoom straight to a candidate frame
  useEffect(() => {
    const onFocusFrame = (ev: Event) => {
      const frameId = (ev as CustomEvent<{ frameId?: string }>).detail?.frameId;
      if (!frameId || !canvasDoc) return;
      const frame = canvasDoc.frames[frameId];
      if (!frame) return;
      if (frame.page && frame.page !== currentPageId) {
        setActiveCanvasPageId(frame.page);
      }
      setSelectedFrameId(frameId);
      requestAnimationFrame(() => {
        fitBounds({
          minX: frame.x,
          minY: frame.y,
          maxX: frame.x + frame.w,
          maxY: frame.y + frame.h,
        });
      });
    };
    window.addEventListener("murasaki:focus-frame", onFocusFrame);
    return () => window.removeEventListener("murasaki:focus-frame", onFocusFrame);
  }, [canvasDoc, currentPageId, fitBounds, setActiveCanvasPageId, setSelectedFrameId]);

  // Capture a clean off-screen first-screen thumbnail for the official project baseline
  const capturedPreviewKeyRef = useRef("");
  useEffect(() => {
    if (
      workspaceMode !== "project" ||
      !selectedProjectId ||
      activeDraftId ||
      !activeServer?.url ||
      pageFrames.length === 0 ||
      presentTargetId
    ) {
      return;
    }
    const previewKey = `${selectedProjectId}::${currentPageId ?? ""}::${pageFrames.length}`;
    if (capturedPreviewKeyRef.current === previewKey) return;
    capturedPreviewKeyRef.current = previewKey;
    const timer = window.setTimeout(() => {
      void ensureProjectPreview(selectedProjectId);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    workspaceMode,
    selectedProjectId,
    activeDraftId,
    activeServer?.url,
    currentPageId,
    pageFrames.length,
    presentTargetId,
    ensureProjectPreview,
  ]);

  // Unified host keyboard handler (also receives forwarded key events from inside preview iframes!)
  const handleHostKey = useCallback(
    (ev: SandboxHostKeyEvent) => {
      if (ev.code === "Space") {
        setSpaceHeld(ev.phase === "down");
        return;
      }
      if (ev.phase !== "down") return;

      const lower = ev.key.toLowerCase();
      const code = ev.code;
      if (ev.key === "Escape") {
        if (presentTargetId) {
          stopWalkthrough();
          setPresentNav({ entries: [], idx: -1 });
        } else if (inlineDraft) {
          setInlineDraft(null);
          setInlineCommentText("");
        } else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "hand") setCanvasTool("hand");
        return;
      }
      if (ev.metaKey || ev.ctrlKey) {
        if (ev.key === "," || code === "Comma") {
          setSettingsOpen(!useWorkbenchStore.getState().settingsOpen);
        } else if (ev.key === "=" || ev.key === "+" || code === "Equal" || code === "NumpadAdd") {
          zoomBy(1.2);
        } else if (ev.key === "-" || code === "Minus" || code === "NumpadSubtract") {
          zoomBy(1 / 1.2);
        } else if (ev.key === "0" || code === "Digit0" || code === "Numpad0") {
          zoomTo(1);
        }
        return;
      }
      if (ev.shiftKey && (code === "Digit1" || ev.key === "!")) {
        fitBounds(pageBounds);
        return;
      }
      if (ev.shiftKey && (code === "Digit0" || ev.key === ")")) {
        zoomTo(1);
        return;
      }
      if (code === "Equal" || code === "NumpadAdd" || ev.key === "=" || ev.key === "+") {
        zoomBy(1.2);
      } else if (code === "Minus" || code === "NumpadSubtract" || ev.key === "-") {
        zoomBy(1 / 1.2);
      } else if (lower === "h" || lower === "v" || code === "KeyH" || code === "KeyV") {
        setCanvasTool("hand");
      } else if (lower === "i" || code === "KeyI") {
        setCanvasTool("inspect");
      } else if (lower === "c" || code === "KeyC") {
        setCanvasTool("comment");
      }
    },
    [
      presentTargetId,
      inlineDraft,
      selectedElements.length,
      canvasTool,
      pageBounds,
      setSpaceHeld,
      stopWalkthrough,
      clearSelectedElements,
      setCanvasTool,
      setSettingsOpen,
      zoomBy,
      zoomTo,
      fitBounds,
    ],
  );

  // Keyboard shortcuts scoped to Canvas host window (H/I/C, ⇧1 Fit, ⇧0 100%, ⌘+/⌘-/⌘0, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Escape") {
        if (presentTargetId) {
          stopWalkthrough();
          setPresentNav({ entries: [], idx: -1 });
        } else if (inlineDraft) {
          setInlineDraft(null);
          setInlineCommentText("");
        } else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "hand") setCanvasTool("hand");
        return;
      }
      const code = e.code;
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "=" || e.key === "+" || code === "Equal" || code === "NumpadAdd") {
          e.preventDefault();
          zoomBy(1.2);
        } else if (e.key === "-" || code === "Minus" || code === "NumpadSubtract") {
          e.preventDefault();
          zoomBy(1 / 1.2);
        } else if (e.key === "0" || code === "Digit0" || code === "Numpad0") {
          e.preventDefault();
          zoomTo(1);
        }
        return;
      }
      if (e.shiftKey && (code === "Digit1" || e.key === "!")) {
        e.preventDefault();
        fitBounds(pageBounds);
        return;
      }
      if (e.shiftKey && (code === "Digit0" || e.key === ")")) {
        e.preventDefault();
        zoomTo(1);
        return;
      }
      const lower = e.key.toLowerCase();
      if (code === "Equal" || code === "NumpadAdd" || e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomBy(1.2);
      } else if (code === "Minus" || code === "NumpadSubtract" || e.key === "-") {
        e.preventDefault();
        zoomBy(1 / 1.2);
      } else if (lower === "h" || lower === "v" || code === "KeyH" || code === "KeyV") {
        setCanvasTool("hand");
      } else if (lower === "i" || code === "KeyI") {
        setCanvasTool("inspect");
      } else if (lower === "c" || code === "KeyC") {
        setCanvasTool("comment");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    presentTargetId,
    inlineDraft,
    selectedElements.length,
    canvasTool,
    stopWalkthrough,
    clearSelectedElements,
    setCanvasTool,
    zoomBy,
    zoomTo,
    fitBounds,
    pageBounds,
  ]);

  const effectiveFrameRect = useCallback((_id: string, frame: CanvasFrame) => {
    return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  }, []);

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

  const handleSubmitDrawerComment = async () => {
    const trimmed = commentText.trim();
    if (!trimmed) return;
    const primaryEl = selectedElements[selectedElements.length - 1];
    const useElementAnchor = commentComposerMode === "element" && Boolean(primaryEl);
    const anchor: CommentAnchor =
      useElementAnchor && primaryEl
        ? {
            kind: "element",
            frameId: primaryEl.frameId,
            selector: primaryEl.selector,
            tagName: primaryEl.tagName,
            componentName: primaryEl.componentName,
            productComponentId: primaryEl.productComponentId,
            sourceFile: primaryEl.sourceFile,
            sourceLine: primaryEl.sourceLine,
            sourceColumn: primaryEl.sourceColumn,
            textSnippet: primaryEl.textSnippet,
            bounds: primaryEl.bounds,
          }
        : { kind: "general" };
    await addComment({
      anchor,
      body: trimmed,
      attachments: attachment ? [attachment] : undefined,
    });
    setCommentText("");
    setAttachment(null);
  };

  const handleSubmitInlineComment = async () => {
    if (!inlineDraft || !inlineCommentText.trim()) return;
    const created = await addComment({
      anchor: inlineDraft.anchor,
      body: inlineCommentText.trim(),
      attachments: inlineDraft.attachment ? [inlineDraft.attachment] : undefined,
    });
    setInlineDraft(null);
    setInlineCommentText("");
    if (created) {
      setRightDrawer("comments");
      setActiveCommentId(created.id);
    }
  };

  const attachInlineCaptureCrop = useCallback(
    async (
      targetAnchor: CommentAnchor,
      label: string,
      cropRect: { x: number; y: number; width: number; height: number },
    ) => {
      if (
        !selectedProjectId ||
        !editRefId ||
        typeof window.murasaki.canvas.captureCrop !== "function"
      ) {
        return;
      }
      const captured = await window.murasaki.canvas
        .captureCrop({
          projectId: selectedProjectId,
          draftId: editRefId,
          label,
          rect: {
            x: Math.max(0, Math.floor(cropRect.x)),
            y: Math.max(0, Math.floor(cropRect.y)),
            width: Math.max(16, Math.ceil(cropRect.width)),
            height: Math.max(16, Math.ceil(cropRect.height)),
          },
        })
        .catch(() => null);
      if (!captured) return;
      setInlineDraft((prev) =>
        prev && prev.anchor === targetAnchor
          ? {
              ...prev,
              attachment: {
                label,
                path: captured.path,
                mimeType: captured.mimeType,
              },
            }
          : prev,
      );
    },
    [editRefId, selectedProjectId],
  );

  const handleFrameCommentElement = useCallback(
    async (
      frameId: string,
      frameRect: { x: number; y: number; w: number; h: number },
      payload: SandboxSelectedElement,
    ) => {
      const clampPct = (val: number) => Math.max(4, Math.min(92, Math.round(val * 100) / 100));
      let resolved:
        | { sourceFile?: string; sourceLine?: number; componentName?: string }
        | null
        | undefined;
      if (
        selectedProjectId &&
        editRefId &&
        typeof window.murasaki.canvas.resolveElement === "function"
      ) {
        resolved = await window.murasaki.canvas
          .resolveElement({
            projectId: selectedProjectId,
            draftId: editRefId,
            selector: payload.selector,
            componentName: payload.componentName,
            productComponentId: payload.productComponentId,
            dataSource: payload.dataSource,
            debugStack: payload.debugStack,
          })
          .catch(() => null);
      }

      const anchor: CommentAnchor = {
        kind: "element",
        frameId,
        selector: payload.selector,
        tagName: payload.tagName,
        componentName: resolved?.componentName ?? payload.componentName,
        productComponentId: payload.productComponentId,
        sourceFile: resolved?.sourceFile,
        sourceLine: resolved?.sourceLine,
        textSnippet: payload.textSnippet,
        bounds: payload.bounds,
      };
      const leftPercent = payload.bounds
        ? clampPct(((payload.bounds.x + payload.bounds.width) / Math.max(1, frameRect.w)) * 100)
        : 50;
      const topPercent = payload.bounds
        ? clampPct((payload.bounds.y / Math.max(1, frameRect.h)) * 100)
        : 20;
      const worldX =
        frameRect.x +
        (payload.bounds ? payload.bounds.x + payload.bounds.width : frameRect.w * 0.5);
      const worldY = frameRect.y + (payload.bounds ? payload.bounds.y : frameRect.h * 0.2);

      setInlineCommentText("");
      setInlineDraft({ frameId, anchor, leftPercent, topPercent, worldX, worldY });

      if (payload.clientBounds) {
        await attachInlineCaptureCrop(anchor, `element-${frameId}`, {
          x: payload.clientBounds.x - 24,
          y: payload.clientBounds.y - 24,
          width: payload.clientBounds.width + 48,
          height: payload.clientBounds.height + 48,
        });
      }
    },
    [editRefId, attachInlineCaptureCrop, selectedProjectId],
  );

  const handleFrameCommentRegion = useCallback(
    async (
      frameId: string,
      frameRect: { x: number; y: number; w: number; h: number },
      payload: SandboxCommentRegion,
    ) => {
      const anchor: CommentAnchor = {
        kind: "region",
        frameId,
        xPercent: payload.xPercent,
        yPercent: payload.yPercent,
        widthPercent: Math.max(1, payload.widthPercent),
        heightPercent: Math.max(1, payload.heightPercent),
      };
      setInlineCommentText("");
      setInlineDraft({
        frameId,
        anchor,
        leftPercent: payload.xPercent,
        topPercent: payload.yPercent,
        worldX: frameRect.x + (payload.xPercent / 100) * frameRect.w,
        worldY: frameRect.y + (payload.yPercent / 100) * frameRect.h,
      });
      if (payload.clientBounds) {
        await attachInlineCaptureCrop(anchor, `region-${frameId}`, {
          x: payload.clientBounds.x - 24,
          y: payload.clientBounds.y - 24,
          width: payload.clientBounds.width + 48,
          height: payload.clientBounds.height + 48,
        });
      }
    },
    [attachInlineCaptureCrop],
  );

  const clientToWorldPoint = (clientX: number, clientY: number) => {
    const vpRect = getViewportRect();
    if (!vpRect) return null;
    return {
      x: (clientX - vpRect.left - view.x) / view.k,
      y: (clientY - vpRect.top - view.y) / view.k,
    };
  };

  const handleWorldCommentPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isHandActive || canvasTool !== "comment") return;
    const pt = clientToWorldPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setWorldDrag({
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: pt.x,
      startWorldY: pt.y,
      currentWorldX: pt.x,
      currentWorldY: pt.y,
    });
  };

  const handleWorldCommentPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!worldDrag) return;
    const pt = clientToWorldPoint(e.clientX, e.clientY);
    if (!pt) return;
    setWorldDrag((prev) => (prev ? { ...prev, currentWorldX: pt.x, currentWorldY: pt.y } : null));
  };

  const handleWorldCommentPointerUp = async (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!worldDrag) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { startClientX, startClientY, startWorldX, startWorldY, currentWorldX, currentWorldY } =
      worldDrag;
    setWorldDrag(null);

    const endClientX = e.clientX;
    const endClientY = e.clientY;
    const dist = Math.hypot(endClientX - startClientX, endClientY - startClientY);
    const pageId = currentPage?.id;

    if (dist <= 8) {
      const canvasX = Math.round(startWorldX * 100) / 100;
      const canvasY = Math.round(startWorldY * 100) / 100;
      const anchor: CommentAnchor = {
        kind: "point",
        ...(pageId ? { pageId } : {}),
        canvasX,
        canvasY,
      };
      setInlineCommentText("");
      setInlineDraft({ anchor, worldX: canvasX, worldY: canvasY });
      await attachInlineCaptureCrop(anchor, "canvas-pin", {
        x: startClientX - 140,
        y: startClientY - 100,
        width: 280,
        height: 200,
      });
      return;
    }

    const canvasX = Math.round(Math.min(startWorldX, currentWorldX) * 100) / 100;
    const canvasY = Math.round(Math.min(startWorldY, currentWorldY) * 100) / 100;
    const canvasW = Math.max(12, Math.round(Math.abs(currentWorldX - startWorldX) * 100) / 100);
    const canvasH = Math.max(12, Math.round(Math.abs(currentWorldY - startWorldY) * 100) / 100);
    const leftPx = Math.min(startClientX, endClientX);
    const topPx = Math.min(startClientY, endClientY);
    const rightPx = Math.max(startClientX, endClientX);
    const bottomPx = Math.max(startClientY, endClientY);

    const anchor: CommentAnchor = {
      kind: "region",
      ...(pageId ? { pageId } : {}),
      canvasX,
      canvasY,
      canvasW,
      canvasH,
    };
    setInlineCommentText("");
    setInlineDraft({ anchor, worldX: canvasX, worldY: canvasY });
    await attachInlineCaptureCrop(anchor, "canvas-region", {
      x: leftPx - 24,
      y: topPx - 24,
      width: rightPx - leftPx + 48,
      height: bottomPx - topPx + 48,
    });
  };

  const renderInlinePopover = (draft: InlineDraftPopover, style: CSSProperties) => {
    const titleLabel =
      draft.anchor.kind === "element"
        ? draft.anchor.componentName ||
          draft.anchor.textSnippet ||
          draft.anchor.tagName ||
          t("canvas.commentAnchorElement")
        : draft.anchor.kind === "region"
          ? t("canvas.commentAnchorRegion")
          : t("canvas.commentAnchorPoint");
    return (
      <div
        data-inline-comment-popover
        role="dialog"
        aria-label={t("canvas.commentsPill")}
        onPointerDown={(e) => e.stopPropagation()}
        style={style}
        className="pointer-events-auto absolute z-40 w-72 rounded-xl border bg-card p-3 shadow-xl"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-medium text-foreground">
          <span className="min-w-0 truncate">{titleLabel}</span>
          <button
            type="button"
            onClick={() => {
              setInlineDraft(null);
              setInlineCommentText("");
            }}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
        <Textarea
          autoFocus
          data-inline-comment-input
          rows={3}
          value={inlineCommentText}
          onChange={(e) => setInlineCommentText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void handleSubmitInlineComment();
            }
          }}
          placeholder={t("canvas.commentPlaceholder")}
          className="resize-none text-xs"
        />
        <div className="mt-2 flex items-center justify-end gap-1.5">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setInlineDraft(null);
              setInlineCommentText("");
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button
            size="xs"
            data-inline-comment-submit
            disabled={!inlineCommentText.trim()}
            onClick={() => void handleSubmitInlineComment()}
          >
            {t("canvas.postComment")}
          </Button>
        </div>
      </div>
    );
  };

  const openPresentMode = (targetId?: string) => {
    const chosen =
      targetId ??
      selectedFrameId ??
      pageFrames[0]?.[0] ??
      Object.keys(canvasDoc?.frames ?? {})[0] ??
      null;
    if (!chosen) return;
    const frame = canvasDoc?.frames[chosen];
    if (frame && frame.w <= 480) {
      setPresentPresetId("iphone-16-pro");
      setPresentCustomW(frame.w || 393);
      setPresentCustomH(frame.h || 852);
      setPresentShowFrame(true);
    } else if (
      frame &&
      frame.w > 480 &&
      frame.h > 0 &&
      frame.w / frame.h >= 1.65 &&
      frame.w / frame.h <= 1.9 &&
      frame.h <= 1080
    ) {
      setPresentPresetId("slide-16-9");
      setPresentCustomW(frame.w);
      setPresentCustomH(frame.h);
      setPresentShowFrame(false);
    } else if (frame && frame.w > 480 && frame.w <= 1080 && frame.h > frame.w) {
      setPresentPresetId("poster-3-4");
      setPresentCustomW(frame.w);
      setPresentCustomH(frame.h);
      setPresentShowFrame(false);
    } else {
      setPresentPresetId("responsive");
      setPresentCustomW(1440);
      setPresentCustomH(900);
      setPresentShowFrame(true);
    }
    setPresentRotated(false);
    setPresentNav({ entries: [{ frameId: chosen }], idx: 0 });
  };

  const orderedPresentFrames = useMemo(() => {
    if (!canvasDoc || !presentTargetId) return [] as Array<[string, CanvasFrame]>;
    const currentFrame = canvasDoc.frames[presentTargetId];
    const targetPage = currentFrame?.page ?? currentPageId;
    return Object.entries(canvasDoc.frames)
      .filter(([, f]) => !targetPage || f.page === targetPage)
      .sort(([, a], [, b]) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x);
  }, [canvasDoc, presentTargetId, currentPageId]);

  const currentSlideIndex = useMemo(
    () => orderedPresentFrames.findIndex(([fid]) => fid === presentTargetId),
    [orderedPresentFrames, presentTargetId],
  );

  const stepPresentFrame = useCallback(
    (delta: -1 | 1) => {
      if (orderedPresentFrames.length <= 1 || currentSlideIndex < 0) return;
      const nextIdx = currentSlideIndex + delta;
      if (nextIdx < 0 || nextIdx >= orderedPresentFrames.length) return;
      const nextEntry = orderedPresentFrames[nextIdx];
      if (!nextEntry) return;
      setPresentNav((prev) => ({
        entries: [{ frameId: nextEntry[0] }],
        idx: 0,
        ...(prev.entries.length > 0 ? {} : {}),
      }));
    },
    [orderedPresentFrames, currentSlideIndex],
  );

  useEffect(() => {
    if (!presentTargetId) return;
    const onPresentSlideKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        stepPresentFrame(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        stepPresentFrame(-1);
      }
    };
    window.addEventListener("keydown", onPresentSlideKey);
    return () => window.removeEventListener("keydown", onPresentSlideKey);
  }, [presentTargetId, stepPresentFrame]);

  const activePreset = useMemo(
    () => DEVICE_PRESETS.find((p) => p.id === presentPresetId) ?? DEFAULT_DEVICE_PRESET,
    [presentPresetId],
  );
  const resolvedPresentW = presentPresetId === "custom" ? presentCustomW : activePreset.width;
  const resolvedPresentH = presentPresetId === "custom" ? presentCustomH : activePreset.height;
  const isPresentResponsive = resolvedPresentW === null || resolvedPresentH === null;

  const closePresentMode = () => {
    stopWalkthrough();
    setPresentNav({ entries: [], idx: -1 });
  };

  const activeComments = comments.filter((c) => c.status !== "closed");
  const closedComments = comments.filter((c) => c.status === "closed");
  const visibleDrawerComments = showClosedComments ? comments : activeComments;
  const activeVariationSet = variations[0];
  const presentFrame = presentTargetId ? canvasDoc?.frames[presentTargetId] : undefined;
  const presentRenderTarget: RenderTarget | null = presentFrame
    ? {
        file: presentFrame.file,
        export: presentFrame.export,
        props: {
          ...(presentFrame.props ?? {}),
          ...(currentPresentEntry?.propsOverride ?? {}),
        },
      }
    : null;
  const canPresentBack = presentNav.idx > 0;
  const canPresentForward = presentNav.idx >= 0 && presentNav.idx < presentNav.entries.length - 1;
  const showGestureShield = isHandActive || gesturing;
  const isMac =
    systemInfo?.platform === "darwin" || navigator.platform.toLowerCase().includes("mac");

  if (!selectedProjectId) {
    return (
      <div className="canvas-dot-grid flex h-full flex-1 flex-col items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border bg-card p-6 text-center shadow-xs">
          <LayersIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("canvas.noProjectTitle")}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("canvas.noProjectDesc")}
          </p>
          <Button size="sm" onClick={() => setActiveTab("home")}>
            {t("canvas.goToHome")}
          </Button>
        </div>
      </div>
    );
  }

  if (!canvasDoc) {
    return (
      <div className="canvas-dot-grid flex h-full flex-1 flex-col items-center justify-center p-8">
        <div className="flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
          <Loader2Icon className="size-3.5 animate-spin" />
          <span>{t("common.loading")}</span>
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
        onPointerDown={(e) => {
          if (
            canvasTool === "comment" &&
            !isHandActive &&
            e.button === 0 &&
            e.target instanceof Element &&
            !e.target.closest(
              "[data-canvas-chrome],[data-canvas-frame],[data-comment-pin],[data-comment-region],[data-inline-comment-popover]",
            )
          ) {
            handleWorldCommentPointerDown(e);
            return;
          }
          handlers.onPointerDown?.(e);
        }}
        onPointerMove={(e) => {
          if (worldDrag) {
            handleWorldCommentPointerMove(e);
            return;
          }
          handlers.onPointerMove?.(e);
        }}
        onPointerUp={(e) => {
          if (worldDrag) {
            void handleWorldCommentPointerUp(e);
            return;
          }
          handlers.onPointerUp();
        }}
        className={cn(
          "canvas-dot-grid relative min-w-0 flex-1 overflow-hidden select-none",
          isHandActive
            ? panning
              ? "cursor-grabbing"
              : "cursor-grab"
            : canvasTool === "comment"
              ? "cursor-crosshair"
              : "cursor-default",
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
                <span className="max-w-44 truncate">
                  {currentPage?.name ?? t("canvas.overviewFallback")}
                </span>
                <ChevronsUpDownIcon className="size-3 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-56"
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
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
            </DropdownMenuContent>
          </DropdownMenu>

          <span className="mx-0.5 h-4 w-px bg-border" />

          {(
            [
              { id: "hand", icon: HandIcon, label: t("canvas.toolHand") },
              { id: "inspect", icon: CrosshairIcon, label: t("canvas.toolInspect") },
              { id: "comment", icon: MessageCirclePlusIcon, label: t("canvas.toolComment") },
            ] as Array<{ id: CanvasTool; icon: typeof HandIcon; label: string }>
          ).map((tool) => {
            const Icon = tool.icon;
            const active =
              (tool.id === "hand" && isHandActive) ||
              (tool.id !== "hand" && !isHandActive && canvasTool === tool.id);
            return (
              <button
                key={tool.id}
                type="button"
                data-canvas-tool={tool.id}
                title={tool.label}
                aria-label={tool.label}
                aria-pressed={active}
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
        </div>

        {/* Top-Right Floating Audit, Zoom, Inspector & Present Pill (Zero build-tooling chrome) */}
        <div
          data-canvas-chrome
          className="studio-pill absolute top-3 right-3 z-20 flex h-10 items-center gap-1 rounded-xl px-1.5"
        >
          {/* Baseline Audit Shield + Structured Report Popover */}
          <Popover
            open={auditPopoverOpen}
            onOpenChange={(open) => {
              setAuditPopoverOpen(open);
              if (open && !auditReport && !auditBusy) {
                void runBaselineAudit();
              }
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                title={t("canvas.auditTooltip")}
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
                    {auditReport.passed ? t("canvas.auditPass") : auditReport.blockingIssues.length}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-96 p-0">
              <div className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <ShieldCheckIcon
                    className={cn(
                      "size-4",
                      auditReport
                        ? auditReport.passed
                          ? "text-live"
                          : "text-destructive"
                        : "text-muted-foreground",
                    )}
                  />
                  <span className="text-xs font-semibold">{t("canvas.auditReportTitle")}</span>
                  {auditReport && (
                    <Badge
                      variant={auditReport.passed ? "secondary" : "destructive"}
                      className="text-[10.5px]"
                    >
                      {auditReport.passed
                        ? t("canvas.auditPass")
                        : t("canvas.auditBlockingHeading", {
                            count: auditReport.blockingIssues.length,
                          })}
                    </Badge>
                  )}
                </div>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={auditBusy}
                  onClick={() => void runBaselineAudit()}
                >
                  {auditBusy ? (
                    <Loader2Icon className="size-3 animate-spin" />
                  ) : (
                    <RefreshCwIcon className="size-3" />
                  )}
                  <span className="ml-1">{t("canvas.auditRunAgain")}</span>
                </Button>
              </div>

              <div className="max-h-80 overflow-y-auto p-3 text-xs">
                {!auditReport ? (
                  <div className="py-4 text-center text-muted-foreground">
                    {auditBusy ? t("common.loading") : t("canvas.auditNotRun")}
                  </div>
                ) : auditReport.passed &&
                  auditReport.advisories.length === 0 &&
                  auditReport.exemptedIssues.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-lg border border-live/25 bg-live/8 px-3 py-2.5 text-foreground">
                    <CheckIcon className="size-3.5 shrink-0 text-live" />
                    <span>{t("canvas.auditAllClear")}</span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {auditReport.blockingIssues.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="font-medium text-destructive">
                          {t("canvas.auditBlockingHeading", {
                            count: auditReport.blockingIssues.length,
                          })}
                        </div>
                        {auditReport.blockingIssues.map((issue) => (
                          <div
                            key={issue.id}
                            className="flex flex-col gap-0.5 rounded-lg border border-destructive/25 bg-destructive/5 p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                              <span className="truncate font-semibold text-foreground">
                                {issue.file}:{issue.line}
                              </span>
                              <span className="shrink-0 text-destructive">{issue.targetRule}</span>
                            </div>
                            <div className="text-[11px] leading-relaxed text-muted-foreground">
                              {issue.message}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {auditReport.advisories.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="font-medium text-amber-600 dark:text-amber-400">
                          {t("canvas.auditAdvisoriesHeading", {
                            count: auditReport.advisories.length,
                          })}
                        </div>
                        {auditReport.advisories.map((issue) => (
                          <div
                            key={issue.id}
                            className="flex flex-col gap-0.5 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                              <span className="truncate font-semibold text-foreground">
                                {issue.file}:{issue.line}
                              </span>
                              <span className="shrink-0 text-amber-700 dark:text-amber-300">
                                {issue.targetRule}
                              </span>
                            </div>
                            <div className="text-[11px] leading-relaxed text-muted-foreground">
                              {issue.message}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {auditReport.exemptedIssues.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="font-medium text-muted-foreground">
                          {t("canvas.auditExemptedHeading", {
                            count: auditReport.exemptedIssues.length,
                          })}
                        </div>
                        {auditReport.exemptedIssues.map((issue) => (
                          <div
                            key={issue.id}
                            className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-2.5 py-2 font-mono text-[10.5px] text-muted-foreground"
                          >
                            <span className="truncate">
                              {issue.file}:{issue.line}
                            </span>
                            <span className="shrink-0">{issue.targetRule}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {auditReport && auditReport.blockingIssues.length > 0 && (
                <div className="border-t p-2.5">
                  <Button
                    size="xs"
                    className="w-full"
                    onClick={() => {
                      const summary = auditReport.blockingIssues
                        .map((i) => `- ${i.file}:${i.line} [${i.targetRule}] ${i.message}`)
                        .join("\n");
                      setAuditPopoverOpen(false);
                      setSidebarOpen(true);
                      void sendAcpPrompt(t("canvas.auditFixPrompt", { summary }));
                    }}
                  >
                    <SendIcon data-icon="inline-start" /> {t("canvas.auditFixWithAgent")}
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          <span className="h-4 w-px bg-border" />

          {/* Zoom Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-foreground transition-colors hover:bg-accent"
                title={t("canvas.zoomTooltip")}
              >
                <span className="w-9 text-right font-mono tabular-nums">
                  {Math.round(view.k * 100)}%
                </span>
                <ChevronDownIcon className="size-3 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-44"
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
              <DropdownMenuItem onClick={() => zoomBy(1.2)} className="justify-between">
                {t("canvas.zoomIn")} <Kbd>⌘ +</Kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => zoomBy(1 / 1.2)} className="justify-between">
                {t("canvas.zoomOut")} <Kbd>⌘ −</Kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => fitBounds(pageBounds)} className="justify-between">
                {t("canvas.fitAll")} <Kbd>⇧ 1</Kbd>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => zoomTo(1)} className="justify-between">
                {t("canvas.actualSize")} <Kbd>⇧ 0</Kbd>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            data-canvas-refresh-all
            disabled={!activeServer || pageFrames.length === 0}
            onClick={reloadAllFramesStaggered}
            title={t("canvas.refreshAllTooltip")}
            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <RefreshCwIcon className="size-3.5" />
          </button>

          <span className="h-4 w-px bg-border" />

          {/* Focused Comments Drawer Toggle with Active Count Badge */}
          <button
            type="button"
            data-comments-drawer-toggle
            onClick={() => setRightDrawer(rightDrawer === "comments" ? null : "comments")}
            title={t("canvas.toggleInspector")}
            aria-pressed={rightDrawer === "comments"}
            className={cn(
              "relative flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors",
              rightDrawer === "comments"
                ? "bg-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <MessageSquareIcon className="size-3.5" />
            <span>{t("canvas.commentsPill")}</span>
            {activeComments.length > 0 && (
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
                {activeComments.length}
              </span>
            )}
          </button>

          <span className="h-4 w-px bg-border" />

          {/* Figma-style Dedicated Present Button (Interactive Prototype Mode) */}
          <Button
            size="xs"
            disabled={!activeServer}
            onClick={() => openPresentMode()}
            title={t("canvas.presentTooltip")}
            className="h-7 gap-1 rounded-lg px-2.5"
          >
            <PlayIcon className="size-3 fill-current" />
            {t("canvas.present")}
          </Button>
        </div>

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
                  id="murasaki-arrow"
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
                      markerEnd="url(#murasaki-arrow)"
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

          {/* Live Preview Frames (Unified SandboxRenderer: UI = f(props), isolated per frame) */}
          {pageFrames.map(([frameId, frame]) => {
            const rect = effectiveFrameRect(frameId, frame);
            const visible = isFrameVisible(rect);
            const isSelected = selectedFrameId === frameId;
            const frameSelectedSelectors = selectedElements
              .filter((el) => el.frameId === frameId)
              .map((el) => el.selector);

            return (
              <div
                key={frameId}
                data-canvas-frame={frameId}
                className="absolute"
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.w,
                  height: rect.h,
                  contain: "layout style",
                }}
                onPointerDown={() => {
                  if (!isHandActive) setSelectedFrameId(frameId);
                }}
              >
                {/* Frame Floating Label & Read-Only Controls */}
                <div
                  data-frame-interactive
                  className="absolute right-0 -top-11 left-0 flex h-9 items-center justify-between gap-2"
                >
                  <div
                    className={cn(
                      "flex min-w-0 items-center gap-2.5",
                      isHandActive ? "pointer-events-none" : "cursor-default",
                    )}
                  >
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
                      {frame.file}
                    </span>
                  </div>

                  <div
                    className="pointer-events-auto flex shrink-0 items-center gap-1"
                    style={
                      view.k < 0.75
                        ? {
                            transform: `scale(${Math.min(2.2, 1 / Math.max(view.k, 0.35))})`,
                            transformOrigin: "right center",
                          }
                        : undefined
                    }
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {activeServer && (
                      <button
                        type="button"
                        onClick={() => openPresentMode(frameId)}
                        title={t("canvas.openPresentTooltip")}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Maximize2Icon className="size-3" />
                      </button>
                    )}
                    {activeServer && (
                      <button
                        type="button"
                        onClick={() => frameHandlesRef.current.get(frameId)?.reload()}
                        title={t("canvas.reloadFrameTooltip")}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <RefreshCwIcon className="size-3" />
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
                  {activeServer && visible ? (
                    <>
                      <SandboxRenderer
                        ref={(handle) => {
                          if (handle) frameHandlesRef.current.set(frameId, handle);
                          else frameHandlesRef.current.delete(frameId);
                        }}
                        serverUrl={activeServer.url}
                        target={frame}
                        mode="canvas"
                        title={frame.title}
                        selectionMode={canvasTool === "inspect"}
                        interactionMode={
                          canvasTool === "inspect"
                            ? "inspect"
                            : canvasTool === "comment"
                              ? "comment"
                              : "off"
                        }
                        selectedSelectors={frameSelectedSelectors}
                        commentSelectedSelector={
                          inlineDraft?.frameId === frameId && inlineDraft.anchor.kind === "element"
                            ? inlineDraft.anchor.selector
                            : null
                        }
                        interactive={!showGestureShield}
                        className="h-full w-full border-0 bg-white"
                        onSelectElement={(payload) => {
                          if (canvasTool !== "inspect") return;
                          setSelectedFrameId(frameId);
                          void resolveSelectedElement({ ...payload, frameId });
                        }}
                        onCommentElement={(payload) => {
                          if (canvasTool !== "comment") return;
                          setSelectedFrameId(frameId);
                          void handleFrameCommentElement(frameId, rect, payload);
                        }}
                        onCommentRegion={(payload) => {
                          if (canvasTool !== "comment") return;
                          setSelectedFrameId(frameId);
                          void handleFrameCommentRegion(frameId, rect, payload);
                        }}
                        onNavigateIntent={handleCanvasNavigateIntent}
                        onRequestAgentFix={handleRequestAgentFix}
                        onHostKey={handleHostKey}
                        onHostWheel={handleForwardedWheel}
                      />

                      {/* Active (non-closed) Canvas Comment Pins & Region Boxes */}
                      <div className="pointer-events-none absolute inset-0 z-15">
                        {activeComments.map((c, idx) => {
                          const pinNum = idx + 1;
                          const isFocused = activeCommentId === c.id;
                          if (
                            c.anchor.kind === "point" &&
                            "frameId" in c.anchor &&
                            c.anchor.frameId === frameId
                          ) {
                            return (
                              <button
                                key={c.id}
                                type="button"
                                data-comment-pin={c.id}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRightDrawer("comments");
                                  setActiveCommentId(c.id);
                                }}
                                style={{
                                  left: `${c.anchor.xPercent}%`,
                                  top: `${c.anchor.yPercent}%`,
                                  transform: `translate(-50%, -50%) scale(${Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)))})`,
                                }}
                                className={cn(
                                  "pointer-events-auto absolute flex size-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold shadow-md transition-transform hover:scale-110",
                                  commentPinColorClass(c.status),
                                  isFocused && "ring-2 ring-foreground",
                                )}
                              >
                                {pinNum}
                              </button>
                            );
                          }
                          if (
                            c.anchor.kind === "region" &&
                            "frameId" in c.anchor &&
                            c.anchor.frameId === frameId
                          ) {
                            return (
                              <div
                                key={c.id}
                                data-comment-region={c.id}
                                style={{
                                  left: `${c.anchor.xPercent}%`,
                                  top: `${c.anchor.yPercent}%`,
                                  width: `${c.anchor.widthPercent}%`,
                                  height: `${c.anchor.heightPercent}%`,
                                }}
                                className={cn(
                                  "pointer-events-none absolute rounded border-2 border-dashed",
                                  commentRegionColorClass(c.status),
                                  isFocused && "ring-2 ring-foreground/60",
                                )}
                              >
                                <button
                                  type="button"
                                  data-comment-pin={c.id}
                                  onPointerDown={(e) => e.stopPropagation()}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRightDrawer("comments");
                                    setActiveCommentId(c.id);
                                  }}
                                  style={{
                                    transform: `scale(${Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)))})`,
                                    transformOrigin: "top left",
                                  }}
                                  className={cn(
                                    "pointer-events-auto absolute -top-3 -left-3 flex size-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold shadow-md",
                                    commentPinColorClass(c.status),
                                  )}
                                >
                                  {pinNum}
                                </button>
                              </div>
                            );
                          }
                          if (
                            c.anchor.kind === "element" &&
                            c.anchor.bounds &&
                            (c.anchor.frameId === frameId || !c.anchor.frameId)
                          ) {
                            const leftPx = Math.max(
                              12,
                              Math.min(rect.w - 16, c.anchor.bounds.x + c.anchor.bounds.width),
                            );
                            const topPx = Math.max(12, Math.min(rect.h - 16, c.anchor.bounds.y));
                            return (
                              <button
                                key={c.id}
                                type="button"
                                data-comment-pin={c.id}
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRightDrawer("comments");
                                  setActiveCommentId(c.id);
                                }}
                                style={{
                                  left: leftPx,
                                  top: topPx,
                                  transform: `translate(-50%, -50%) scale(${Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)))})`,
                                }}
                                className={cn(
                                  "pointer-events-auto absolute flex size-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold shadow-md",
                                  commentPinColorClass(c.status),
                                  isFocused && "ring-2 ring-foreground",
                                )}
                              >
                                {pinNum}
                              </button>
                            );
                          }
                          return null;
                        })}
                      </div>

                      {/* Transparent gesture shield during Space+Drag, Hand tool, or Wheel gestures so iframes never block panning */}
                      {showGestureShield && (
                        <div
                          className={cn(
                            "absolute inset-0 z-20",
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
                      {!activeServer && (
                        <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                      )}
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

          {/* Live Canvas-World Comment Region Marquee */}
          {worldDrag &&
            (() => {
              const w = Math.abs(worldDrag.currentWorldX - worldDrag.startWorldX);
              const h = Math.abs(worldDrag.currentWorldY - worldDrag.startWorldY);
              if (Math.hypot(w * view.k, h * view.k) <= 8) return null;
              return (
                <div
                  data-world-comment-marquee
                  className="pointer-events-none absolute z-20 rounded border-2 border-dashed border-amber-500 bg-amber-500/15"
                  style={{
                    left: Math.min(worldDrag.startWorldX, worldDrag.currentWorldX),
                    top: Math.min(worldDrag.startWorldY, worldDrag.currentWorldY),
                    width: w,
                    height: h,
                  }}
                />
              );
            })()}

          {/* Active Canvas-World Point & Region Comments (outside frames) */}
          {activeComments.map((c, idx) => {
            if ("frameId" in c.anchor) return null;
            if (c.anchor.kind !== "point" && c.anchor.kind !== "region") return null;
            if (c.anchor.pageId && currentPage && c.anchor.pageId !== currentPage.id) return null;
            const pinNum = idx + 1;
            const isFocused = activeCommentId === c.id;
            const pinScale = Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)));

            if (c.anchor.kind === "point") {
              return (
                <button
                  key={c.id}
                  type="button"
                  data-comment-pin={c.id}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRightDrawer("comments");
                    setActiveCommentId(c.id);
                  }}
                  style={{
                    left: c.anchor.canvasX,
                    top: c.anchor.canvasY,
                    transform: `translate(-50%, -50%) scale(${pinScale})`,
                  }}
                  className={cn(
                    "pointer-events-auto absolute z-20 flex size-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold shadow-md transition-transform hover:scale-110",
                    commentPinColorClass(c.status),
                    isFocused && "ring-2 ring-foreground",
                  )}
                >
                  {pinNum}
                </button>
              );
            }

            return (
              <div
                key={c.id}
                data-comment-region={c.id}
                style={{
                  left: c.anchor.canvasX,
                  top: c.anchor.canvasY,
                  width: c.anchor.canvasW,
                  height: c.anchor.canvasH,
                }}
                className={cn(
                  "pointer-events-none absolute z-20 rounded border-2 border-dashed",
                  commentRegionColorClass(c.status),
                  isFocused && "ring-2 ring-foreground/60",
                )}
              >
                <button
                  type="button"
                  data-comment-pin={c.id}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRightDrawer("comments");
                    setActiveCommentId(c.id);
                  }}
                  style={{
                    transform: `scale(${pinScale})`,
                    transformOrigin: "top left",
                  }}
                  className={cn(
                    "pointer-events-auto absolute -top-3 -left-3 flex size-6 items-center justify-center rounded-full border-2 border-white text-[11px] font-semibold shadow-md",
                    commentPinColorClass(c.status),
                  )}
                >
                  {pinNum}
                </button>
              </div>
            );
          })}
        </div>

        {/* Unified Screen-Projected Inline Comment Popover (always above frames, clamped inside viewport) */}
        {inlineDraft &&
          inlineDraft.worldX !== undefined &&
          inlineDraft.worldY !== undefined &&
          (() => {
            const rawLeft = view.x + inlineDraft.worldX * view.k + 12;
            const rawTop = view.y + inlineDraft.worldY * view.k + 8;
            const maxLeft = Math.max(12, viewportSize.width - 304);
            const maxTop = Math.max(56, viewportSize.height - 210);
            return renderInlinePopover(inlineDraft, {
              left: Math.max(12, Math.min(maxLeft, rawLeft)),
              top: Math.max(56, Math.min(maxTop, rawTop)),
            });
          })()}

        {/* Subtle Router Intercept Hint in Canvas Mode */}
        {navIntentToast && (
          <div
            data-canvas-chrome
            className="pointer-events-none absolute top-16 left-1/2 z-30 -translate-x-1/2"
          >
            <div className="rounded-lg bg-dock px-3.5 py-2 text-xs text-dock-foreground shadow-lg">
              {navIntentToast}
            </div>
          </div>
        )}

        {/* Bottom-Center Variation Switcher Dock (only shown during A/B variant comparison) */}
        {activeServer && activeVariationSet && (
          <div
            data-canvas-chrome
            className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4"
          >
            <div className="pointer-events-auto flex h-11 max-w-full items-center gap-2.5 rounded-xl bg-dock px-3.5 text-[13px] text-dock-foreground shadow-xl">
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
                <CheckIcon data-icon="inline-start" /> {t("canvas.keep")}
              </Button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void discardVariation(activeVariationSet.id)}
                className="h-7 rounded-md px-2 text-xs text-white/70 transition-colors hover:bg-white/10 hover:text-white"
              >
                {t("canvas.discard")}
              </button>
            </div>
          </div>
        )}

        {/* Full-Viewport Present Prototype Mode Overlay (Multi-page @murasaki/runtime Router + History + AI Walkthrough) */}
        {presentTargetId && activeServer && presentRenderTarget && (
          <div
            data-canvas-chrome
            role="dialog"
            aria-modal="true"
            aria-label={t("canvas.presentAria")}
            className="fixed inset-0 z-40 flex flex-col bg-background"
          >
            <div
              className={cn(
                "app-drag-region flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-card pr-4",
                isMac ? "pl-[92px]" : "pl-4",
              )}
            >
              <div className="app-no-drag flex min-w-0 items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-live/12 px-2 py-0.5 font-medium text-live">
                  <span className="size-1.5 rounded-full bg-live" />
                  {t("canvas.livePrototype")}
                </span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={!canPresentBack}
                    onClick={() => setPresentNav((p) => ({ ...p, idx: Math.max(0, p.idx - 1) }))}
                    title={t("canvas.presentBack")}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ArrowLeftIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canPresentForward}
                    onClick={() =>
                      setPresentNav((p) => ({
                        ...p,
                        idx: Math.min(p.entries.length - 1, p.idx + 1),
                      }))
                    }
                    title={t("canvas.presentForward")}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ArrowRightIcon className="size-3.5" />
                  </button>
                </div>
                <Select
                  value={presentTargetId}
                  onValueChange={(fid) => navigatePresent(fid, undefined, false)}
                >
                  <SelectTrigger size="sm" className="h-7 w-56 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Object.entries(canvasDoc?.frames ?? {}).map(([fid, f]) => (
                        <SelectItem key={fid} value={fid}>
                          {f.title}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="app-no-drag flex items-center gap-1.5 text-xs">
                <Select
                  value={presentPresetId}
                  onValueChange={(nextId) => {
                    const found = DEVICE_PRESETS.find((p) => p.id === nextId);
                    setPresentPresetId(nextId);
                    if (found && found.width !== null && found.height !== null) {
                      setPresentCustomW(found.width);
                      setPresentCustomH(found.height);
                    }
                    setPresentRotated(false);
                  }}
                >
                  <SelectTrigger size="sm" className="h-7 w-44 text-xs">
                    {activePreset.category === "mobile" ? (
                      <SmartphoneIcon className="size-3 text-muted-foreground" />
                    ) : activePreset.category === "tablet" ? (
                      <TabletIcon className="size-3 text-muted-foreground" />
                    ) : activePreset.category === "presentation" ? (
                      <PresentationIcon className="size-3 text-muted-foreground" />
                    ) : (
                      <MonitorIcon className="size-3 text-muted-foreground" />
                    )}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {DEVICE_PRESETS.map((preset) => (
                        <SelectItem key={preset.id} value={preset.id}>
                          {t(preset.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>

                {resolvedPresentW !== null && resolvedPresentH !== null && (
                  <div className="flex items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px]">
                    <Input
                      type="number"
                      min={240}
                      max={2560}
                      value={presentRotated ? resolvedPresentH : resolvedPresentW}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val) || val < 200) return;
                        setPresentPresetId("custom");
                        if (presentRotated) setPresentCustomH(val);
                        else setPresentCustomW(val);
                      }}
                      aria-label={t("canvas.viewportWidthAria")}
                      className="h-5 w-12 border-0 bg-transparent px-0.5 text-center font-mono text-[11px] shadow-none focus-visible:ring-0"
                    />
                    <span className="text-muted-foreground">×</span>
                    <Input
                      type="number"
                      min={320}
                      max={2560}
                      value={presentRotated ? resolvedPresentW : resolvedPresentH}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isFinite(val) || val < 200) return;
                        setPresentPresetId("custom");
                        if (presentRotated) setPresentCustomW(val);
                        else setPresentCustomH(val);
                      }}
                      aria-label={t("canvas.viewportHeightAria")}
                      className="h-5 w-12 border-0 bg-transparent px-0.5 text-center font-mono text-[11px] shadow-none focus-visible:ring-0"
                    />
                  </div>
                )}

                {activePreset.rotatable && (
                  <button
                    type="button"
                    onClick={() => setPresentRotated((r) => !r)}
                    title={t("canvas.rotateViewport")}
                    aria-label={t("canvas.rotateViewport")}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                      presentRotated && "bg-accent text-foreground",
                    )}
                  >
                    <RotateCwIcon className="size-3.5" />
                  </button>
                )}

                {activePreset.shell !== "none" && (
                  <button
                    type="button"
                    onClick={() => setPresentShowFrame((s) => !s)}
                    title={t("canvas.toggleDeviceFrame")}
                    aria-label={t("canvas.toggleDeviceFrame")}
                    aria-pressed={presentShowFrame}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors hover:bg-accent hover:text-foreground",
                      presentShowFrame
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    <FrameIcon className="size-3.5" />
                    <span className="hidden xl:inline">{t("canvas.deviceFrame")}</span>
                  </button>
                )}
              </div>

              <div className="app-no-drag flex shrink-0 items-center gap-1.5">
                {presentationFlows.length > 0 &&
                  (activeFlowId ? (
                    <Button size="xs" variant="destructive" onClick={stopWalkthrough}>
                      <SquareIcon data-icon="inline-start" /> {t("canvas.stopWalkthrough")}
                    </Button>
                  ) : presentationFlows.length === 1 ? (
                    <Button
                      size="xs"
                      onClick={() => {
                        const first = presentationFlows[0];
                        if (first) void runWalkthrough(first.id);
                      }}
                    >
                      <PlayIcon data-icon="inline-start" /> {t("canvas.playWalkthrough")}
                    </Button>
                  ) : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="xs">
                          <PlayIcon data-icon="inline-start" /> {t("canvas.walkthroughs")}
                          <ChevronDownIcon className="size-3" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-60">
                        {presentationFlows.map((flow) => (
                          <DropdownMenuItem
                            key={flow.id}
                            onClick={() => void runWalkthrough(flow.id)}
                          >
                            <PlayIcon className="size-3.5" />
                            <span className="truncate">{flow.title}</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ))}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    stopWalkthrough();
                    presentFrameRef.current?.reload();
                  }}
                  title={t("canvas.reloadPrototypeTooltip")}
                >
                  <RefreshCwIcon data-icon="inline-start" /> {t("canvas.reload")}
                </Button>
                <Button size="xs" variant="outline" onClick={closePresentMode}>
                  <Minimize2Icon data-icon="inline-start" /> {t("canvas.exitPresent")}
                </Button>
              </div>
            </div>

            <div
              className={cn(
                "canvas-dot-grid relative flex min-h-0 flex-1",
                isPresentResponsive ? "overflow-hidden p-4" : "overflow-auto p-6",
              )}
            >
              <div
                className={cn(
                  "flex items-center justify-center",
                  isPresentResponsive ? "h-full w-full" : "m-auto max-w-full",
                )}
              >
                <DeviceViewportFrame
                  preset={activePreset}
                  width={resolvedPresentW}
                  height={resolvedPresentH}
                  rotated={presentRotated}
                  showFrame={presentShowFrame}
                  urlLabel={`murasaki.local/${presentTargetId}`}
                >
                  <SandboxRenderer
                    key={`${presentTargetId}::${presentRenderTarget.file}::${presentRenderTarget.export ?? ""}`}
                    ref={presentFrameRef}
                    serverUrl={activeServer.url}
                    target={presentRenderTarget}
                    mode="present"
                    title={
                      presentFrame
                        ? `${presentFrame.title} (${t("canvas.present")})`
                        : t("canvas.livePrototype")
                    }
                    selectionMode={false}
                    interactive
                    onNavigate={({ to, props, replace }) => navigatePresent(to, props, replace)}
                    onNavigateBack={() =>
                      setPresentNav((p) => ({ ...p, idx: Math.max(0, p.idx - 1) }))
                    }
                    onHostKey={(ev) => {
                      if (ev.phase !== "down") return;
                      if (ev.key === "Escape") {
                        closePresentMode();
                      } else if (ev.key === "ArrowRight" || ev.key === "PageDown") {
                        stepPresentFrame(1);
                      } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
                        stepPresentFrame(-1);
                      }
                    }}
                    onRequestAgentFix={handleRequestAgentFix}
                    className="h-full w-full border-0"
                  />
                </DeviceViewportFrame>
              </div>

              {orderedPresentFrames.length > 1 && !flowStepState && (
                <div className="pointer-events-auto fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/70 bg-card/92 px-2 py-1 text-xs shadow-lg backdrop-blur-md">
                  <button
                    type="button"
                    disabled={currentSlideIndex <= 0}
                    onClick={() => stepPresentFrame(-1)}
                    title={t("canvas.presentPrevSlide")}
                    aria-label={t("canvas.presentPrevSlide")}
                    className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ArrowLeftIcon className="size-3.5" />
                  </button>
                  <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-muted-foreground">
                    {currentSlideIndex + 1} / {orderedPresentFrames.length}
                  </span>
                  <button
                    type="button"
                    disabled={
                      currentSlideIndex < 0 || currentSlideIndex >= orderedPresentFrames.length - 1
                    }
                    onClick={() => stepPresentFrame(1)}
                    title={t("canvas.presentNextSlide")}
                    aria-label={t("canvas.presentNextSlide")}
                    className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ArrowRightIcon className="size-3.5" />
                  </button>
                </div>
              )}

              {flowStepState && (
                <div className="pointer-events-auto fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-dock px-4 py-2.5 text-xs text-dock-foreground shadow-xl">
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      flowStepState.status === "error"
                        ? "bg-destructive"
                        : flowStepState.status === "done"
                          ? "bg-live"
                          : "animate-pulse bg-primary",
                    )}
                  />
                  <span className="font-mono tabular-nums text-white/70">
                    {flowStepState.index}/{flowStepState.total}
                  </span>
                  <span className="max-w-md truncate font-medium">
                    {flowStepState.error
                      ? `${flowStepState.narrate} — ${flowStepState.error}`
                      : flowStepState.narrate}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFlowStepState(null)}
                    className="rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
                    aria-label={t("canvas.dismissWalkthrough")}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right Focused Comments Drawer */}
      {rightDrawer === "comments" && (
        <aside data-comments-drawer className="flex w-84 shrink-0 flex-col border-l bg-card">
          <div className="flex h-11 shrink-0 items-center justify-between border-b px-3.5">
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
                  onClick={() => setShowClosedComments((prev) => !prev)}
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
                onClick={() => setRightDrawer(null)}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex min-w-0 flex-col divide-y">
              {/* General / Element Comment Composer */}
              <div className="flex flex-col gap-2 p-3.5">
                {selectedElements.length > 0 && (
                  <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setCommentComposerMode("general")}
                      className={cn(
                        "flex-1 rounded-md px-2 py-1 transition-colors",
                        commentComposerMode === "general"
                          ? "bg-background font-medium text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t("canvas.commentGlobalMode")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCommentComposerMode("element")}
                      className={cn(
                        "flex-1 truncate rounded-md px-2 py-1 transition-colors",
                        commentComposerMode === "element"
                          ? "bg-background font-medium text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t("canvas.commentElementMode")}
                    </button>
                  </div>
                )}
                <Textarea
                  data-drawer-comment-input
                  rows={2}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={
                    editRefId
                      ? t("canvas.commentPlaceholder")
                      : t("canvas.commentDisabledPlaceholder")
                  }
                  disabled={!editRefId}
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
                    <span>{t("canvas.attachImage")}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleFileAttach}
                    />
                  </label>
                  <Button
                    size="xs"
                    data-drawer-comment-submit
                    disabled={!editRefId || !commentText.trim()}
                    onClick={() => void handleSubmitDrawerComment()}
                  >
                    {t("canvas.postComment")}
                  </Button>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {t("canvas.commentPointHint")}
                </p>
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
                              onCheckedChange={() => toggleCommentChecked(c.id)}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveCommentId(c.id)}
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
                          <button
                            type="button"
                            data-comment-status-btn={c.id}
                            onClick={() => void toggleCommentStatus(c)}
                            title={
                              isClosed ? t("canvas.reopenComment") : t("canvas.resolveComment")
                            }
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
                            onClick={() => void deleteComment(c.id)}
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
                          const isEditableHuman =
                            !isAgent && mIdx === 0 && editingCommentId === c.id;
                          return (
                            <div
                              key={m.id}
                              className={cn(
                                "rounded-lg px-2.5 py-2",
                                isAgent
                                  ? "border border-border/70 bg-muted/45"
                                  : "bg-background/80",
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
                                    onChange={(e) => setEditingCommentBody(e.target.value)}
                                    className="text-xs"
                                  />
                                  <div className="flex justify-end gap-1">
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() => setEditingCommentId(null)}
                                    >
                                      {t("common.cancel")}
                                    </Button>
                                    <Button
                                      size="xs"
                                      onClick={async () => {
                                        await editComment(c.id, editingCommentBody);
                                        setEditingCommentId(null);
                                      }}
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
                                      setEditingCommentId(c.id);
                                      setEditingCommentBody(c.body);
                                    }
                                  }}
                                >
                                  {m.body}
                                </p>
                              )}
                              {m.attachments.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {m.attachments.map((att) => (
                                    <span
                                      key={att.id}
                                      className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                    >
                                      {att.label}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Reply Input */}
                      {!isClosed && editRefId && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <Input
                            value={replyDraft}
                            onChange={(e) =>
                              setReplyDraftByCommentId((prev) => ({
                                ...prev,
                                [c.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey && replyDraft.trim()) {
                                e.preventDefault();
                                const nextBody = replyDraft.trim();
                                setReplyDraftByCommentId((prev) => ({ ...prev, [c.id]: "" }));
                                void replyComment(c.id, { body: nextBody });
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
                              const nextBody = replyDraft.trim();
                              if (!nextBody) return;
                              setReplyDraftByCommentId((prev) => ({ ...prev, [c.id]: "" }));
                              void replyComment(c.id, { body: nextBody });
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
            <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-muted/40 px-3.5 py-2.5 text-xs">
              <span className="truncate text-muted-foreground">
                {t("canvas.checkedBarSummary", { count: checkedCommentIds.length })}
              </span>
              <Button size="xs" onClick={() => setSidebarOpen(true)}>
                <SendIcon data-icon="inline-start" />
                {t("canvas.focusChatBtn")}
              </Button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
});
