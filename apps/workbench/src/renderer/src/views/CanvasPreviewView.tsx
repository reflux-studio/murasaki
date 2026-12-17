import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CrosshairIcon,
  FrameIcon,
  HandIcon,
  LayersIcon,
  Loader2Icon,
  Maximize2Icon,
  MessageCirclePlusIcon,
  MessageSquareIcon,
  Minimize2Icon,
  MousePointer2Icon,
  PlayIcon,
  SendIcon,
  SquareIcon,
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
import { CanvasCommentPin } from "@/components/canvas/CanvasCommentPin";
import { CanvasCommentsDrawer } from "@/components/canvas/CanvasCommentsDrawer";
import {
  CanvasPageTreeMenu,
  type CanvasTreePageItem,
} from "@/components/canvas/CanvasPageTreeMenu";
import {
  commentPinColorClass,
  commentRegionColorClass,
  computePageBounds,
  type InlineDraftPopover,
  type PresentHistoryEntry,
  type WorldRegionDragState,
} from "@/components/canvas/canvas-geometry";
import {
  DEFAULT_DEVICE_PRESET,
  DeviceViewportFrame,
  getCompatibleShellsForFrame,
  getShellOuterDimensions,
  resolveDefaultShellForTarget,
  SHELL_LABELS,
} from "@/components/DeviceViewportFrame";
import {
  DsFoundationPages,
  flattenAndResolveTokens,
} from "@/components/design-system/DsFoundationPages";
import type { DsFoundationSection, DsNavTarget } from "@/components/design-system/ds-types";
import { RightInspectorSidebar } from "@/components/RightInspectorSidebar";
import {
  type SandboxCommentAnchorRect,
  type SandboxCommentRegion,
  type SandboxHostKeyEvent,
  SandboxRenderer,
  type SandboxRendererHandle,
  type SandboxSelectedElement,
} from "@/components/SandboxRenderer";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { usePanZoomCanvas } from "@/hooks/usePanZoomCanvas";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { type CanvasTool, useWorkbenchStore } from "@/store/workbench-store";
import type {
  CanvasFrame,
  CommentAnchor,
  FrameShell,
  RenderTarget,
} from "../../../shared/ipc-types";

export const CanvasPreviewView = memo(function CanvasPreviewView() {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    selectedDsId,
    projectInspection,
    projectResolvedDs,
    dsInspection,
    canvasDoc,
    activeCanvasPageId,
    selectedFrameId,
    canvasTool,
    rightDrawer,
    servers,
    presentationFlows,
    selectedElements,
    comments,
    checkedCommentIds,
    activeCommentId,
    acpSessions,
    acpConnecting,
    setCanvasTool,
    setActiveCanvasPageId,
    setSelectedFrameId,
    setRightDrawer,
    setSidebarOpen,
    setSettingsOpen,
    setActiveTab,
    ensureProjectPreview,
    resolveSelectedElement,
    clearSelectedElements,
    ensureServerRunning,
    ensureDesignSystemServerRunning,
    setActiveCommentId,
    toggleCommentChecked,
    addComment,
    replyComment,
    editComment,
    toggleCommentStatus,
    deleteComment,
    sendAcpPrompt,
    dispatchAgentAction,
  } = useWorkbenchStore(
    useShallow((s) => ({
      workspaceMode: s.workspaceMode,
      selectedProjectId: s.selectedProjectId,
      selectedDsId: s.selectedDsId,
      projectInspection: s.projectInspection,
      projectResolvedDs: s.projectResolvedDs,
      dsInspection: s.dsInspection,
      canvasDoc: s.canvasDoc,
      activeCanvasPageId: s.activeCanvasPageId,
      selectedFrameId: s.selectedFrameId,
      canvasTool: s.canvasTool,
      rightDrawer: s.rightDrawer,
      servers: s.servers,
      presentationFlows: s.presentationFlows,
      selectedElements: s.selectedElements,
      comments: s.comments,
      checkedCommentIds: s.checkedCommentIds,
      activeCommentId: s.activeCommentId,
      acpSessions: s.acpSessions,
      acpConnecting: s.acpConnecting,
      setCanvasTool: s.setCanvasTool,
      setActiveCanvasPageId: s.setActiveCanvasPageId,
      setSelectedFrameId: s.setSelectedFrameId,
      setRightDrawer: s.setRightDrawer,
      setSidebarOpen: s.setSidebarOpen,
      setSettingsOpen: s.setSettingsOpen,
      setActiveTab: s.setActiveTab,
      ensureProjectPreview: s.ensureProjectPreview,
      resolveSelectedElement: s.resolveSelectedElement,
      clearSelectedElements: s.clearSelectedElements,
      ensureServerRunning: s.ensureServerRunning,
      ensureDesignSystemServerRunning: s.ensureDesignSystemServerRunning,
      setActiveCommentId: s.setActiveCommentId,
      toggleCommentChecked: s.toggleCommentChecked,
      addComment: s.addComment,
      replyComment: s.replyComment,
      editComment: s.editComment,
      toggleCommentStatus: s.toggleCommentStatus,
      deleteComment: s.deleteComment,
      sendAcpPrompt: s.sendAcpPrompt,
      dispatchAgentAction: s.dispatchAgentAction,
    })),
  );

  const frameHandlesRef = useRef<Map<string, SandboxRendererHandle>>(new Map());
  const presentFrameRef = useRef<SandboxRendererHandle | null>(null);
  const autoStartAttemptedRef = useRef<string>("");

  // Dedicated full-viewport Present Mode with real multi-page router history & AI Walkthrough
  const [presentNav, setPresentNav] = useState<{
    entries: PresentHistoryEntry[];
    idx: number;
  }>({ entries: [], idx: -1 });
  const [presentShellOverride, setPresentShellOverride] = useState<FrameShell>("none");
  const [presentTool, setPresentTool] = useState<"interact" | "inspect" | "comment">("interact");
  const [presentFrameHovered, setPresentFrameHovered] = useState(false);
  const [presentStageEl, setPresentStageEl] = useState<HTMLDivElement | null>(null);
  const [presentStageSize, setPresentStageSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  useEffect(() => {
    if (!presentStageEl) return;
    const measure = () => {
      const rect = presentStageEl.getBoundingClientRect();
      setPresentStageSize((prev) =>
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(presentStageEl);
    return () => ro.disconnect();
  }, [presentStageEl]);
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

  // Ryugi-style in-canvas multi-option selection per choice group
  const [selectedChoices, setSelectedChoices] = useState<Record<string, string | null>>({});
  const [submittedChoiceSig, setSubmittedChoiceSig] = useState<string | null>(null);

  // Comment composer, inline canvas popover & multi-turn reply state
  const [commentText, setCommentText] = useState("");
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

  // D17/D18/D19: Human-attention freeze, live element comment anchor rects, Portal click-through guard & DS fullscreen
  const [hoveredFrameId, setHoveredFrameId] = useState<string | null>(null);
  const [expandedCommentById, setExpandedCommentById] = useState<Record<string, string>>({});
  const [commentAnchorRectsByFrame, setCommentAnchorRectsByFrame] = useState<
    Record<string, Record<string, SandboxCommentAnchorRect>>
  >({});
  const menuClosedAtRef = useRef(0);
  const [presentDsLangSection, setPresentDsLangSection] = useState<DsFoundationSection | null>(
    null,
  );

  const handleCommentExpandChange = useCallback(
    (frameId: string, commentId: string, expanded: boolean) => {
      setExpandedCommentById((prev) => {
        if (expanded) {
          if (prev[commentId] === frameId) return prev;
          return { ...prev, [commentId]: frameId };
        }
        if (!(commentId in prev)) return prev;
        const next = { ...prev };
        delete next[commentId];
        return next;
      });
    },
    [],
  );

  const isDsMode = workspaceMode === "design-system";
  const activeAssetId = isDsMode ? selectedDsId : selectedProjectId;
  const activeServer = isDsMode
    ? servers.find((s) => s.alive && s.key === `ds::${selectedDsId ?? ""}`)
    : servers.find((s) => s.alive && s.projectId === selectedProjectId && s.draftId === null);

  const currentPresentEntry =
    presentNav.idx >= 0 ? (presentNav.entries[presentNav.idx] ?? null) : null;
  const presentTargetId = currentPresentEntry?.frameId ?? null;

  const allFramesByIdRef = useRef<Map<string, CanvasFrame>>(new Map());

  const resolveNavigationTargetFrameId = useCallback((to: string): string | null => {
    const framesMap = allFramesByIdRef.current;
    if (framesMap.has(to)) return to;
    const clean = to.replace(/^\/+/, "");
    if (framesMap.has(clean)) return clean;
    for (const [fid, frame] of framesMap.entries()) {
      if (frame.file === to || frame.file === clean || frame.file.endsWith(`/${clean}`)) {
        return fid;
      }
    }
    for (const [fid, frame] of framesMap.entries()) {
      if (frame.page === clean) return fid;
    }
    return null;
  }, []);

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

  // Transparently auto-start the in-process preview compiler server when entering a Workspace canvas
  useEffect(() => {
    if (!activeAssetId || activeServer) return;
    const contextKey = `${workspaceMode}::${activeAssetId}::main`;
    if (autoStartAttemptedRef.current === contextKey) return;
    autoStartAttemptedRef.current = contextKey;
    if (isDsMode && selectedDsId) {
      void ensureDesignSystemServerRunning(selectedDsId);
    } else if (selectedProjectId) {
      void ensureServerRunning(undefined, { silent: true });
    }
  }, [
    workspaceMode,
    isDsMode,
    activeAssetId,
    selectedDsId,
    selectedProjectId,
    activeServer,
    ensureServerRunning,
    ensureDesignSystemServerRunning,
  ]);

  const canvasDocRef = useRef(canvasDoc);
  canvasDocRef.current = canvasDoc;

  // Single main-process WorkspaceWatcher delta listener (D13/M6 — replaces legacy SSE + staggered timers)
  useEffect(() => {
    if (!activeAssetId || typeof window.murasaki.workspace?.onDelta !== "function") return;
    const expectedKind = isDsMode ? "design-system" : "project";
    return window.murasaki.workspace.onDelta((ev) => {
      if (ev.assetKind !== expectedKind || ev.assetId !== activeAssetId) return;

      if (ev.bucket === "css") {
        for (const handle of frameHandlesRef.current.values()) {
          handle.reloadCss();
        }
        presentFrameRef.current?.reloadCss();
        return;
      }

      if (ev.bucket === "code") {
        const framesMap = canvasDocRef.current?.frames ?? {};
        const mountedIds = Array.from(frameHandlesRef.current.keys());
        const allAreKnownFrameEntries =
          ev.paths.length > 0 &&
          ev.paths.every((f) =>
            Object.values(framesMap).some((fr) => f === fr.file || f.endsWith(`/${fr.file}`)),
          );

        if (allAreKnownFrameEntries) {
          const matchingIds = mountedIds.filter((id) => {
            const fr = framesMap[id];
            if (!fr) return false;
            return ev.paths.some((f) => f === fr.file || f.endsWith(`/${fr.file}`));
          });
          if (matchingIds.length > 0) {
            for (const id of matchingIds) {
              frameHandlesRef.current.get(id)?.reload();
            }
            presentFrameRef.current?.reload();
            return;
          }
        }

        for (const id of mountedIds) {
          frameHandlesRef.current.get(id)?.reload();
        }
        presentFrameRef.current?.reload();
      }
    });
  }, [isDsMode, activeAssetId]);

  const projectApps = useMemo(
    () => (isDsMode ? [] : (projectInspection?.manifest.apps ?? [])),
    [isDsMode, projectInspection],
  );

  const resolveEffectiveAppId = useCallback(
    (frame?: CanvasFrame | null): string | undefined => {
      if (isDsMode || !frame) return undefined;
      if (frame.appId) return frame.appId;
      const match = /^apps\/([^/]+)\//.exec(frame.file);
      if (match?.[1]) return match[1];
      const page = canvasDoc?.pages.find((p) => p.id === frame.page);
      if (page?.appId) return page.appId;
      return projectApps[0]?.id;
    },
    [isDsMode, canvasDoc?.pages, projectApps],
  );

  const resolveAppTargetsForFrame = useCallback(
    (frame?: CanvasFrame | null) => {
      const appId = resolveEffectiveAppId(frame);
      if (!appId) return projectApps[0]?.targets;
      return projectApps.find((a) => a.id === appId)?.targets ?? projectApps[0]?.targets;
    },
    [resolveEffectiveAppId, projectApps],
  );

  const activeDsSnapshot = isDsMode
    ? (dsInspection?.snapshot ?? null)
    : (projectResolvedDs?.snapshot ?? null);

  const resolvedDsComponents = useMemo(() => {
    if (isDsMode) {
      return (dsInspection?.snapshot.components ?? []).map((comp) => ({
        ...comp,
        sourceId: "local",
        sourceLabel: "",
        sourceKind: "local" as const,
      }));
    }
    return projectResolvedDs?.components ?? [];
  }, [isDsMode, dsInspection, projectResolvedDs]);

  const resolvedDsAssets = useMemo(() => {
    if (isDsMode) {
      return (dsInspection?.snapshot.assets ?? []).map((item) => ({
        ...item,
        sourceId: "local",
        sourceLabel: "",
        sourceKind: "local" as const,
      }));
    }
    return projectResolvedDs?.assets ?? [];
  }, [isDsMode, dsInspection, projectResolvedDs]);

  const flatDsTokens = useMemo(
    () => (activeDsSnapshot ? flattenAndResolveTokens(activeDsSnapshot.tokens) : []),
    [activeDsSnapshot],
  );

  const { treePages, synthesizedFramesByPage, frameSourceById, frameModeById } = useMemo(() => {
    const items: CanvasTreePageItem[] = [];
    const synthFrames = new Map<string, Array<[string, CanvasFrame]>>();
    const sourceMap = new Map<string, string>();
    const modeMap = new Map<string, "canvas" | "component">();

    const explicitPages = canvasDoc?.pages ?? [];
    const frameCountByPage = new Map<string, number>();
    for (const frame of Object.values(canvasDoc?.frames ?? {})) {
      frameCountByPage.set(frame.page, (frameCountByPage.get(frame.page) ?? 0) + 1);
    }
    for (const p of explicitPages) {
      items.push({
        id: p.id,
        name: p.name,
        kind: p.kind ?? "page",
        ...(p.appId ? { appId: p.appId } : {}),
        frameCount: frameCountByPage.get(p.id) ?? 0,
      });
    }

    const existingIds = new Set(items.map((p) => p.id));

    if (activeDsSnapshot) {
      const langSections: Array<{ section: DsFoundationSection; name: string }> = [
        { section: "colors", name: "色彩" },
        { section: "typography", name: "排版与图标" },
        { section: "spacing", name: "间距与形态" },
        { section: "motion", name: "动效与交互" },
      ];
      for (const { section, name } of langSections) {
        const pageId = `__ds_lang__:${section}`;
        if (existingIds.has(pageId)) continue;
        existingIds.add(pageId);
        items.push({
          id: pageId,
          name,
          kind: "ds-language",
        });
      }
    }

    const collectionNameById = new Map<string, string>([
      ["components", "组件"],
      ["patterns", "页面模式"],
      ["exemplars", "参考页"],
      ["motions", "动效"],
    ]);
    for (const col of activeDsSnapshot?.collections ?? []) {
      collectionNameById.set(col.id, col.name);
    }

    const registerCollectionAsset = (asset: {
      id: string;
      collectionId: string;
      name: string;
      category?: string;
      sourceId: string;
      sourceLabel: string;
      sourceKind: "local" | "upstream";
      sourceFile?: string;
      specimen?: { file: string; export?: string; props?: Record<string, unknown> };
    }) => {
      const entryFile = asset.specimen?.file ?? asset.sourceFile;
      if (!entryFile) return;
      const pageId = `__ds_col__:${asset.collectionId}:${asset.sourceId}:${asset.id}`;
      if (existingIds.has(pageId)) return;
      existingIds.add(pageId);
      items.push({
        id: pageId,
        name: asset.name || asset.id,
        kind: "ds-collection",
        collectionId: asset.collectionId,
        collectionName: collectionNameById.get(asset.collectionId) ?? asset.collectionId,
        subtitle: asset.category,
        sourceLabel: !isDsMode ? asset.sourceLabel : undefined,
      });
      const dims =
        asset.collectionId === "exemplars"
          ? { w: 1280, h: 820 }
          : asset.collectionId === "motions"
            ? { w: 960, h: 640 }
            : { w: 1120, h: 760 };
      const mode: "canvas" | "component" =
        asset.collectionId === "exemplars" ? "canvas" : "component";
      const frameId = `__ds_frame__:${pageId}`;
      const frame: CanvasFrame = {
        title: asset.name || asset.id,
        page: pageId,
        file: entryFile,
        ...(asset.specimen?.export ? { export: asset.specimen.export } : {}),
        ...(asset.specimen?.props ? { props: asset.specimen.props } : {}),
        x: 0,
        y: 0,
        w: dims.w,
        h: dims.h,
      };
      synthFrames.set(pageId, [[frameId, frame]]);
      modeMap.set(frameId, mode);
      if (!isDsMode) {
        sourceMap.set(frameId, asset.sourceId);
      }
    };

    for (const asset of resolvedDsAssets) {
      registerCollectionAsset(asset);
    }

    return {
      treePages: items,
      synthesizedFramesByPage: synthFrames,
      frameSourceById: sourceMap,
      frameModeById: modeMap,
    };
  }, [canvasDoc, activeDsSnapshot, resolvedDsAssets, isDsMode]);

  const allFramesById = useMemo(() => {
    const map = new Map<string, CanvasFrame>();
    for (const [fid, f] of Object.entries(canvasDoc?.frames ?? {})) {
      map.set(fid, f);
    }
    for (const entries of synthesizedFramesByPage.values()) {
      for (const [fid, f] of entries) {
        map.set(fid, f);
      }
    }
    return map;
  }, [canvasDoc, synthesizedFramesByPage]);
  allFramesByIdRef.current = allFramesById;

  const currentPageId =
    activeCanvasPageId && treePages.some((p) => p.id === activeCanvasPageId)
      ? activeCanvasPageId
      : (treePages[0]?.id ?? null);
  const currentPage = treePages.find((p) => p.id === currentPageId) ?? treePages[0] ?? null;
  const activeDsLangSection: DsFoundationSection | null = currentPageId?.startsWith("__ds_lang__:")
    ? (currentPageId.slice("__ds_lang__:".length) as DsFoundationSection)
    : null;

  const handleDsFoundationNavigate = useCallback(
    (target: DsNavTarget) => {
      if (target.kind === "foundation") {
        setActiveCanvasPageId(`__ds_lang__:${target.section}`);
      } else if (target.kind === "asset") {
        setActiveCanvasPageId(`__ds_col__:${target.module}:${target.sourceId}:${target.id}`);
      }
    },
    [setActiveCanvasPageId],
  );

  const pageFrames = useMemo(() => {
    if (!currentPageId) return [] as Array<[string, CanvasFrame]>;
    const docFrames = canvasDoc
      ? Object.entries(canvasDoc.frames).filter(([, f]) => f.page === currentPageId)
      : [];
    const synth = synthesizedFramesByPage.get(currentPageId) ?? [];
    return [...docFrames, ...synth];
  }, [canvasDoc, currentPageId, synthesizedFramesByPage]);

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

  const pageBounds = useMemo(() => {
    if (activeDsLangSection && activeDsSnapshot) {
      return { minX: 0, minY: 0, maxX: 920, maxY: 780 };
    }
    return computePageBounds(pageFrames, pageNotes);
  }, [activeDsLangSection, activeDsSnapshot, pageFrames, pageNotes]);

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

  // Fit canvas cleanly whenever page / workspace / frame count updates
  const fitKey = `${activeAssetId ?? ""}::${currentPageId ?? ""}::${pageFrames.length}`;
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
        if (presentDsLangSection) {
          setPresentDsLangSection(null);
        } else if (presentTargetId) {
          stopWalkthrough();
          setPresentNav({ entries: [], idx: -1 });
        } else if (inlineDraft) {
          setInlineDraft(null);
          setInlineCommentText("");
        } else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "interact") setCanvasTool("interact");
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
      } else if (lower === "v" || code === "KeyV") {
        setCanvasTool("interact");
      } else if (lower === "h" || code === "KeyH") {
        setCanvasTool("hand");
      } else if (lower === "i" || code === "KeyI") {
        setCanvasTool("inspect");
      } else if (lower === "c" || code === "KeyC") {
        setCanvasTool("comment");
      }
    },
    [
      presentDsLangSection,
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
        if (presentDsLangSection) {
          setPresentDsLangSection(null);
        } else if (presentTargetId) {
          stopWalkthrough();
          setPresentNav({ entries: [], idx: -1 });
        } else if (inlineDraft) {
          setInlineDraft(null);
          setInlineCommentText("");
        } else if (selectedElements.length > 0) clearSelectedElements();
        else if (canvasTool !== "interact") setCanvasTool("interact");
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
      } else if (lower === "v" || code === "KeyV") {
        setCanvasTool("interact");
      } else if (lower === "h" || code === "KeyH") {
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
    presentDsLangSection,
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
    const useElementAnchor = Boolean(primaryEl);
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
      if (!selectedProjectId || typeof window.murasaki.canvas.captureCrop !== "function") {
        return;
      }
      const captured = await window.murasaki.canvas
        .captureCrop({
          projectId: selectedProjectId,
          draftId: "main",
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
    [selectedProjectId],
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
      if (selectedProjectId && typeof window.murasaki.canvas.resolveElement === "function") {
        resolved = await window.murasaki.canvas
          .resolveElement({
            projectId: selectedProjectId,
            draftId: "main",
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
    [attachInlineCaptureCrop, selectedProjectId],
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
    if (!targetId && activeDsLangSection && activeDsSnapshot) {
      setPresentNav({ entries: [], idx: -1 });
      setPresentDsLangSection(activeDsLangSection);
      setPresentTool("interact");
      return;
    }
    const chosen =
      targetId ??
      selectedFrameId ??
      pageFrames[0]?.[0] ??
      Array.from(allFramesById.keys())[0] ??
      null;
    if (!chosen) return;
    const frame = allFramesById.get(chosen);
    const isDsFrame = isDsMode || Boolean(frame?.page.startsWith("__ds_"));
    setPresentDsLangSection(null);
    setPresentTool("interact");
    const frameTargets = resolveAppTargetsForFrame(frame);
    const defaultShell: FrameShell = isDsFrame
      ? "none"
      : (frame?.shell ??
        (frame && frame.w <= 260
          ? "watchos"
          : frame && frame.w <= 480
            ? "ios-iphone"
            : frameTargets?.[0]
              ? resolveDefaultShellForTarget(frameTargets[0])
              : "none"));
    setPresentShellOverride(defaultShell);
    setPresentNav({ entries: [{ frameId: chosen }], idx: 0 });
  };

  const orderedPresentFrames = useMemo(() => {
    if (!presentTargetId) return [] as Array<[string, CanvasFrame]>;
    const currentFrame = allFramesById.get(presentTargetId);
    const targetPage = currentFrame?.page ?? currentPageId;
    return Array.from(allFramesById.entries())
      .filter(([, f]) => !targetPage || f.page === targetPage)
      .sort(([, a], [, b]) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x);
  }, [allFramesById, presentTargetId, currentPageId]);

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

  const presentFrame = presentTargetId ? allFramesById.get(presentTargetId) : undefined;
  const isPresentDsFrame = isDsMode || Boolean(presentFrame?.page.startsWith("__ds_"));
  const effectivePresentShell: FrameShell = isPresentDsFrame ? "none" : presentShellOverride;
  const presentFrameTargets = useMemo(
    () => resolveAppTargetsForFrame(presentFrame),
    [resolveAppTargetsForFrame, presentFrame],
  );
  const compatibleShells = useMemo(
    () =>
      isPresentDsFrame
        ? ["none" as FrameShell]
        : getCompatibleShellsForFrame(presentFrame, presentFrameTargets),
    [isPresentDsFrame, presentFrame, presentFrameTargets],
  );
  useEffect(() => {
    if (!compatibleShells.includes(presentShellOverride)) {
      setPresentShellOverride(compatibleShells[0] ?? "none");
    }
  }, [compatibleShells, presentShellOverride]);

  const presentTreePages = useMemo<CanvasTreePageItem[]>(() => {
    const docFrames = Object.entries(canvasDoc?.frames ?? {});
    return treePages.map((page) => {
      if (page.kind && page.kind !== "page") return page;
      const children = docFrames
        .filter(([, f]) => f.page === page.id)
        .sort(([, a], [, b]) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x)
        .map(([fid, f]) => ({ id: fid, name: f.title }));
      return children.length > 0 ? { ...page, children } : page;
    });
  }, [treePages, canvasDoc?.frames]);

  const handleSelectPresentMenuItem = useCallback(
    (itemId: string) => {
      if (itemId.startsWith("__ds_lang__:")) {
        const sec = itemId.slice("__ds_lang__:".length) as DsFoundationSection;
        setPresentNav({ entries: [], idx: -1 });
        setPresentDsLangSection(sec);
        setActiveCanvasPageId(itemId);
        setPresentTool("interact");
        return;
      }
      const synthEntries = synthesizedFramesByPage.get(itemId);
      if (synthEntries && synthEntries.length > 0) {
        const firstFrameId = synthEntries[0]?.[0];
        if (firstFrameId) {
          setPresentDsLangSection(null);
          navigatePresent(firstFrameId, undefined, false);
        }
        return;
      }
      if (allFramesById.has(itemId)) {
        setPresentDsLangSection(null);
        navigatePresent(itemId, undefined, false);
        return;
      }
      const firstOnPage = Object.entries(canvasDoc?.frames ?? {}).find(
        ([, f]) => f.page === itemId,
      )?.[0];
      if (firstOnPage) {
        setPresentDsLangSection(null);
        navigatePresent(firstOnPage, undefined, false);
      }
    },
    [
      synthesizedFramesByPage,
      allFramesById,
      canvasDoc?.frames,
      navigatePresent,
      setActiveCanvasPageId,
    ],
  );

  const presentActiveTreeId = presentDsLangSection
    ? `__ds_lang__:${presentDsLangSection}`
    : presentFrame?.page.startsWith("__ds_")
      ? presentFrame.page
      : presentTargetId;

  const closePresentMode = () => {
    stopWalkthrough();
    setPresentNav({ entries: [], idx: -1 });
    setPresentDsLangSection(null);
    setPresentTool("interact");
    setInlineDraft(null);
    setInlineCommentText("");
  };

  const activeComments = comments.filter((c) => c.status !== "closed");
  const closedComments = comments.filter((c) => c.status === "closed");
  const visibleDrawerComments = showClosedComments ? comments : activeComments;
  const choiceGroups = useMemo(() => pageGroups.filter(([, g]) => Boolean(g.choose)), [pageGroups]);
  const choiceGroupByFrameId = useMemo(() => {
    const map = new Map<string, { groupId: string; title: string; recommend?: string }>();
    for (const [groupId, group] of choiceGroups) {
      for (const fid of group.frames) {
        map.set(fid, { groupId, title: group.title, recommend: group.recommend });
      }
    }
    return map;
  }, [choiceGroups]);
  const chosenGroupCount = useMemo(
    () =>
      choiceGroups.filter(([gid, g]) => {
        const picked = selectedChoices[gid];
        return Boolean(picked && g.frames.includes(picked));
      }).length,
    [choiceGroups, selectedChoices],
  );
  const isTurnBusy =
    acpConnecting || Boolean(selectedProjectId && acpSessions[selectedProjectId]?.isRunning);
  const choiceGroupsSig = useMemo(
    () => choiceGroups.map(([gid, g]) => `${gid}:${g.frames.join(",")}`).join("|"),
    [choiceGroups],
  );
  const isChoiceLocked =
    isTurnBusy || (Boolean(submittedChoiceSig) && submittedChoiceSig === choiceGroupsSig);
  const handleSubmitCanvasChoices = useCallback(() => {
    if (choiceGroups.length === 0 || isChoiceLocked) return;
    const cardItems: Array<{
      groupTitle: string;
      frameTitle: string;
      frameId: string;
      recommended?: boolean;
    }> = [];
    const lines: string[] = [];
    for (const [gid, g] of choiceGroups) {
      const pickedId = selectedChoices[gid] ?? g.recommend ?? null;
      if (!pickedId) continue;
      const frame = canvasDoc?.frames[pickedId];
      const frameTitle = frame ? frame.title : pickedId;
      const isRec = g.recommend === pickedId;
      cardItems.push({
        groupTitle: g.title,
        frameTitle,
        frameId: pickedId,
        ...(isRec ? { recommended: true } : {}),
      });
      lines.push(`- ${g.title}：选择「${frameTitle} (${pickedId})」${isRec ? " [推荐]" : ""}`);
    }
    if (cardItems.length === 0) return;
    const payload = [
      `<!-- murasaki:choice-card ${JSON.stringify({ items: cardItems })} -->`,
      "我在画布上确认了以下设计方案选择：",
      ...lines,
      "",
      "请保留选中的方案作为主线继续推进，并清理或归档其余候选画板。",
    ].join("\n");
    setSubmittedChoiceSig(choiceGroupsSig);
    setSidebarOpen(true);
    void sendAcpPrompt(payload);
  }, [
    canvasDoc,
    choiceGroups,
    choiceGroupsSig,
    isChoiceLocked,
    selectedChoices,
    sendAcpPrompt,
    setSidebarOpen,
  ]);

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
  const isPresentIframe = Boolean(presentTargetId && activeServer && presentRenderTarget);
  const isPresentDsLang = Boolean(presentDsLangSection && activeDsSnapshot);
  const isPresentOpen = isPresentIframe || isPresentDsLang;

  const rightDrawerNode = rightDrawer ? (
    <aside
      data-canvas-chrome
      data-floating-inspector-panel
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="absolute top-16 right-3 z-50 flex max-h-[calc(100%-5rem)] w-84 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/96 shadow-xl backdrop-blur-md"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setRightDrawer("comments")}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors",
              rightDrawer === "comments"
                ? "bg-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <span>{t("canvas.commentsPill")}</span>
            {activeComments.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {activeComments.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setRightDrawer("inspect")}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors",
              rightDrawer === "inspect"
                ? "bg-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <span>检查器</span>
            {selectedElements.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                {selectedElements.length}
              </span>
            )}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setRightDrawer(null)}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={t("common.close")}
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      {rightDrawer === "inspect" ? (
        <RightInspectorSidebar embedded onClose={() => setRightDrawer(null)} />
      ) : (
        <CanvasCommentsDrawer
          embedded
          activeComments={activeComments}
          closedComments={closedComments}
          visibleDrawerComments={visibleDrawerComments}
          showClosedComments={showClosedComments}
          onToggleShowClosed={() => setShowClosedComments((prev) => !prev)}
          onClose={() => setRightDrawer(null)}
          selectedElementsCount={selectedElements.length}
          commentText={commentText}
          onCommentTextChange={setCommentText}
          attachment={attachment}
          onClearAttachment={() => setAttachment(null)}
          onFileAttach={handleFileAttach}
          onSubmitDrawerComment={handleSubmitDrawerComment}
          checkedCommentIds={checkedCommentIds}
          activeCommentId={activeCommentId}
          onToggleCommentChecked={toggleCommentChecked}
          onSelectComment={setActiveCommentId}
          onRunEditComment={(prompt) => {
            void sendAcpPrompt(prompt);
          }}
          onToggleCommentStatus={toggleCommentStatus}
          onDeleteComment={deleteComment}
          editingCommentId={editingCommentId}
          editingCommentBody={editingCommentBody}
          onStartEditComment={(id, body) => {
            setEditingCommentId(id);
            setEditingCommentBody(body);
          }}
          onEditingCommentBodyChange={setEditingCommentBody}
          onCancelEditComment={() => setEditingCommentId(null)}
          onSaveEditComment={async (id, body) => {
            await editComment(id, body);
            setEditingCommentId(null);
          }}
          replyDraftByCommentId={replyDraftByCommentId}
          onReplyDraftChange={(id, value) =>
            setReplyDraftByCommentId((prev) => ({ ...prev, [id]: value }))
          }
          onReplySubmit={(id, body) => {
            setReplyDraftByCommentId((prev) => ({ ...prev, [id]: "" }));
            void replyComment(id, { body });
          }}
          onFocusChat={() => {
            setSidebarOpen(true);
            if (checkedCommentIds.length > 0) {
              void dispatchAgentAction({
                intent: { type: "review-comments", commentIds: [...checkedCommentIds] },
              });
            }
          }}
        />
      )}
    </aside>
  ) : null;

  if (!activeAssetId) {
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

  if ((!isDsMode && !canvasDoc) || (isDsMode && !dsInspection)) {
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
          // D18 Portal click-through guard: ignore events originating from outside viewport (e.g. Radix Popover Portal) or within 220ms of menu close
          if (e.target instanceof Node && !e.currentTarget.contains(e.target)) {
            return;
          }
          if (Date.now() - menuClosedAtRef.current < 220) {
            return;
          }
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
        {/* Top-Left Floating Studio Chrome Pill */}
        <div
          data-canvas-chrome
          onPointerDown={(e) => e.stopPropagation()}
          className="studio-pill absolute top-3 left-3 z-20 flex h-10 items-center gap-1 rounded-xl px-1.5"
        >
          <CanvasPageTreeMenu
            pages={treePages}
            apps={projectApps}
            currentPageId={currentPageId}
            onSelectPage={setActiveCanvasPageId}
            onMenuOpenChange={(open) => {
              if (!open) menuClosedAtRef.current = Date.now();
            }}
            fallbackLabel={t("canvas.overviewFallback")}
          />

          <span className="mx-0.5 h-4 w-px bg-border" />

          {(
            [
              { id: "interact", icon: MousePointer2Icon, label: "交互 (V)" },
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

        {/* Top-Right Floating Zoom, Inspect, Comments & Present Pill */}
        <div
          data-canvas-chrome
          onPointerDown={(e) => e.stopPropagation()}
          className="studio-pill absolute top-3 right-3 z-20 flex h-10 items-center gap-1 rounded-xl px-1.5"
        >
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

          <span className="h-4 w-px bg-border" />

          {/* Collapsible Right Inspector Sidebar Toggle (D11/D12) */}
          <button
            type="button"
            data-inspect-drawer-toggle
            onClick={() => setRightDrawer(rightDrawer === "inspect" ? null : "inspect")}
            title="元素检视与 AI 上下文"
            aria-pressed={rightDrawer === "inspect"}
            className={cn(
              "relative flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors",
              rightDrawer === "inspect"
                ? "bg-accent font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <CrosshairIcon className="size-3.5" />
            <span>检视</span>
            {selectedElements.length > 0 && (
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-[#0D99FF] px-1 text-[10px] font-semibold tabular-nums text-white">
                {selectedElements.length}
              </span>
            )}
          </button>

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
            disabled={!activeServer && !(activeDsLangSection && activeDsSnapshot)}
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

          {/* Live Canvas Design Language Boards — unified frame chrome (D17) */}
          {activeDsLangSection && activeDsSnapshot && (
            <div
              data-canvas-frame={`__ds_lang__:${activeDsLangSection}`}
              data-ds-language-board={activeDsLangSection}
              className="relative w-[920px]"
              onPointerDown={(e) => {
                if (!isHandActive) e.stopPropagation();
              }}
            >
              <div
                data-frame-interactive
                className="absolute right-0 -top-11 left-0 flex h-9 items-center justify-between gap-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="truncate text-[16px] font-medium text-foreground">
                    {currentPage?.name ?? "设计语言"}
                  </span>
                  <span className="truncate font-mono text-[13px] text-muted-foreground/75">
                    tokens.json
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
                  <button
                    type="button"
                    onClick={() => openPresentMode()}
                    title={t("canvas.openPresentTooltip")}
                    className="flex size-6 cursor-pointer items-center justify-center rounded-md border bg-card text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Maximize2Icon className="size-3" />
                  </button>
                </div>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card px-12 py-10 shadow-sm">
                <DsFoundationPages
                  section={activeDsLangSection}
                  snapshot={activeDsSnapshot}
                  flatTokens={flatDsTokens}
                  tokenSources={projectResolvedDs?.tokenSources ?? {}}
                  showSourceBadges={!isDsMode}
                  components={resolvedDsComponents}
                  hideNavigation
                  onNavigate={handleDsFoundationNavigate}
                  onOpenExport={() => undefined}
                />
              </div>
            </div>
          )}

          {/* Live Preview Frames (Unified SandboxRenderer: UI = f(props), isolated per frame) */}
          {pageFrames.map(([frameId, frame]) => {
            const rect = effectiveFrameRect(frameId, frame);
            const visible = isFrameVisible(rect);
            const isSelected = selectedFrameId === frameId;
            const choiceMeta = choiceGroupByFrameId.get(frameId);
            const isChosenOption = Boolean(
              choiceMeta && selectedChoices[choiceMeta.groupId] === frameId,
            );
            const isRecommendedOption = Boolean(choiceMeta && choiceMeta.recommend === frameId);
            const frameSelectedSelectors = selectedElements
              .filter((el) => el.frameId === frameId)
              .map((el) => el.selector);
            const hasExpandedComment = Object.values(expandedCommentById).includes(frameId);
            const isFrameFrozen =
              ((canvasTool === "inspect" || canvasTool === "comment") &&
                hoveredFrameId === frameId) ||
              frameSelectedSelectors.length > 0 ||
              inlineDraft?.frameId === frameId ||
              hasExpandedComment;
            const frameCommentAnchors = activeComments
              .filter(
                (c): c is typeof c & { anchor: Extract<CommentAnchor, { kind: "element" }> } =>
                  c.anchor.kind === "element" &&
                  Boolean(c.anchor.selector) &&
                  (c.anchor.frameId === frameId || !c.anchor.frameId),
              )
              .map((c) => ({ id: c.id, selector: c.anchor.selector }));
            const liveRectsForFrame = commentAnchorRectsByFrame[frameId] ?? {};

            return (
              <section
                key={frameId}
                aria-label={frame.title}
                data-canvas-frame={frameId}
                className="absolute"
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.w,
                  height: rect.h,
                }}
                onMouseEnter={() => setHoveredFrameId(frameId)}
                onMouseLeave={() => setHoveredFrameId((prev) => (prev === frameId ? null : prev))}
                onPointerDown={() => {
                  if (!isHandActive) setSelectedFrameId(frameId);
                }}
              >
                {/* Frame Floating Label & Choice Radio / Controls */}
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
                    {choiceMeta && (
                      <button
                        type="button"
                        data-choice-radio={frameId}
                        disabled={isChoiceLocked}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          if (isChoiceLocked) return;
                          setSelectedChoices((prev) => ({
                            ...prev,
                            [choiceMeta.groupId]:
                              prev[choiceMeta.groupId] === frameId ? null : frameId,
                          }));
                        }}
                        aria-label={`选择方案 ${frame.title}`}
                        aria-pressed={isChosenOption}
                        className={cn(
                          "pointer-events-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 transition-colors disabled:pointer-events-none disabled:opacity-45",
                          isChosenOption
                            ? "border-[#c65d3b] bg-[#c65d3b] text-white"
                            : "border-[#c65d3b]/70 bg-card hover:border-[#c65d3b]",
                        )}
                      >
                        {isChosenOption && <CheckIcon className="size-3.5 stroke-[2.5]" />}
                      </button>
                    )}
                    <span
                      className={cn(
                        "truncate text-[16px] font-medium",
                        isChosenOption
                          ? "text-[#c65d3b]"
                          : isSelected
                            ? "text-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      {frame.title}
                    </span>
                    {isRecommendedOption && (
                      <span className="rounded-full bg-[#c65d3b]/15 px-2.5 py-0.5 text-[12px] font-semibold text-[#c65d3b]">
                        Recommended
                      </span>
                    )}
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
                  </div>
                </div>

                {/* Frame Surface (M4: wraps in DeviceViewportFrame when frame.shell is declared) */}
                <div
                  className={cn(
                    "relative h-full w-full transition-shadow",
                    frame.shell && frame.shell !== "none"
                      ? "rounded-[12px]"
                      : "overflow-hidden rounded-[6px] bg-card shadow-sm",
                    isChosenOption
                      ? "ring-[3px] ring-[#c65d3b] shadow-lg"
                      : frameSelectedSelectors.length > 0
                        ? "ring-2 ring-selection/60 shadow-md"
                        : isSelected
                          ? "ring-1 ring-foreground/25 shadow-md"
                          : frame.shell && frame.shell !== "none"
                            ? ""
                            : "ring-1 ring-border",
                  )}
                >
                  {activeServer && visible ? (
                    <>
                      {(() => {
                        const sandboxNode = (
                          <SandboxRenderer
                            ref={(handle) => {
                              if (handle) frameHandlesRef.current.set(frameId, handle);
                              else frameHandlesRef.current.delete(frameId);
                            }}
                            serverUrl={activeServer.url}
                            target={frame}
                            source={frameSourceById.get(frameId)}
                            appId={resolveEffectiveAppId(frame)}
                            mode={frameModeById.get(frameId) ?? "canvas"}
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
                              inlineDraft?.frameId === frameId &&
                              inlineDraft.anchor.kind === "element"
                                ? inlineDraft.anchor.selector
                                : null
                            }
                            frozen={isFrameFrozen}
                            commentAnchors={frameCommentAnchors}
                            interactive={!showGestureShield}
                            className="h-full w-full border-0 bg-white"
                            onSelectElement={(payload) => {
                              if (canvasTool !== "inspect") return;
                              setSelectedFrameId(frameId);
                              setRightDrawer("inspect");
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
                            onCommentAnchorRects={(rects) => {
                              setCommentAnchorRectsByFrame((prev) => ({
                                ...prev,
                                [frameId]: rects,
                              }));
                            }}
                            onNavigateIntent={handleCanvasNavigateIntent}
                            onRequestAgentFix={handleRequestAgentFix}
                            onHostKey={handleHostKey}
                            onHostWheel={handleForwardedWheel}
                          />
                        );
                        if (frame.shell && frame.shell !== "none") {
                          const isMobileShell =
                            frame.shell === "ios-iphone" ||
                            frame.shell === "ipados" ||
                            frame.shell === "android" ||
                            frame.shell === "harmony" ||
                            frame.shell === "watchos";
                          return (
                            <DeviceViewportFrame
                              preset={DEFAULT_DEVICE_PRESET}
                              shellOverride={frame.shell}
                              width={isMobileShell ? rect.w : null}
                              height={isMobileShell ? rect.h : null}
                              rotated={false}
                              showFrame
                              urlLabel={frame.title}
                            >
                              {sandboxNode}
                            </DeviceViewportFrame>
                          );
                        }
                        return sandboxNode;
                      })()}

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

                {/* Active (non-closed) Canvas Comment Pins & Region Boxes (outside overflow-hidden so right-edge docked pins & inline cards never clip — D18) */}
                {activeServer && visible && (
                  <div className="pointer-events-none absolute inset-0 z-25 overflow-visible">
                    {(() => {
                      let dockIdx = 0;
                      return activeComments.map((c, idx) => {
                        const pinNum = idx + 1;
                        const isFocused = activeCommentId === c.id;
                        if (
                          c.anchor.kind === "point" &&
                          "frameId" in c.anchor &&
                          c.anchor.frameId === frameId
                        ) {
                          const px = (c.anchor.xPercent / 100) * rect.w;
                          const py = (c.anchor.yPercent / 100) * rect.h;
                          return (
                            <CanvasCommentPin
                              key={c.id}
                              comment={c}
                              badgeNumber={pinNum}
                              x={px}
                              y={py}
                              isDocked={false}
                              isActive={isFocused}
                              pinScale={Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)))}
                              onSelect={(cid) => {
                                setActiveCommentId(cid);
                              }}
                              onExpandChange={(cid, expanded) =>
                                handleCommentExpandChange(frameId, cid, expanded)
                              }
                              onReply={(cid, body) => {
                                void replyComment(cid, { body });
                              }}
                              onRunEdit={(prompt) => {
                                setSidebarOpen(true);
                                void sendAcpPrompt(prompt);
                              }}
                              onToggleStatus={toggleCommentStatus}
                              onDelete={deleteComment}
                            />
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
                          (c.anchor.frameId === frameId || !c.anchor.frameId)
                        ) {
                          const live = liveRectsForFrame[c.id];
                          let pinX: number;
                          let pinY: number;
                          let isDocked = false;

                          if (live && (!live.visible || !live.inViewport || !live.rect)) {
                            isDocked = true;
                            pinX = rect.w + 18;
                            pinY = 24 + dockIdx * 34;
                            dockIdx += 1;
                          } else if (live?.rect) {
                            pinX = Math.max(
                              12,
                              Math.min(rect.w - 16, live.rect.x + live.rect.width),
                            );
                            pinY = Math.max(12, Math.min(rect.h - 16, live.rect.y));
                          } else if (c.anchor.bounds) {
                            pinX = Math.max(
                              12,
                              Math.min(rect.w - 16, c.anchor.bounds.x + c.anchor.bounds.width),
                            );
                            pinY = Math.max(12, Math.min(rect.h - 16, c.anchor.bounds.y));
                          } else {
                            isDocked = true;
                            pinX = rect.w + 18;
                            pinY = 24 + dockIdx * 34;
                            dockIdx += 1;
                          }

                          return (
                            <CanvasCommentPin
                              key={c.id}
                              comment={c}
                              badgeNumber={pinNum}
                              x={pinX}
                              y={pinY}
                              isDocked={isDocked}
                              isActive={isFocused}
                              pinScale={Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, view.k)))}
                              onSelect={(cid) => {
                                setActiveCommentId(cid);
                              }}
                              onExpandChange={(cid, expanded) =>
                                handleCommentExpandChange(frameId, cid, expanded)
                              }
                              onReply={(cid, body) => {
                                void replyComment(cid, { body });
                              }}
                              onRunEdit={(prompt) => {
                                setSidebarOpen(true);
                                void sendAcpPrompt(prompt);
                              }}
                              onToggleStatus={toggleCommentStatus}
                              onDelete={deleteComment}
                            />
                          );
                        }
                        return null;
                      });
                    })()}
                  </div>
                )}
              </section>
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

        {/* Bottom-Center Ryugi-Style In-Canvas Choice Submit Bar */}
        {choiceGroups.length > 0 && !presentTargetId && !isChoiceLocked && (
          <div
            data-canvas-chrome
            data-choice-submit-bar
            className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-4"
          >
            <div className="pointer-events-auto flex h-11 max-w-full items-center gap-3 rounded-xl bg-[#18181b] px-4 text-[13px] text-white shadow-xl">
              <span className="font-medium">
                方案比选 · 已选 {chosenGroupCount} / {choiceGroups.length}
              </span>
              {choiceGroups.some(([, g]) => Boolean(g.recommend)) &&
                chosenGroupCount < choiceGroups.length && (
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, string | null> = { ...selectedChoices };
                      for (const [gid, g] of choiceGroups) {
                        if (!next[gid] && g.recommend) next[gid] = g.recommend;
                      }
                      setSelectedChoices(next);
                    }}
                    className="h-7 rounded-md bg-white/10 px-2.5 text-xs text-white/90 transition-colors hover:bg-white/20"
                  >
                    采用推荐
                  </button>
                )}
              <span className="h-4 w-px bg-white/15" />
              <button
                type="button"
                disabled={
                  chosenGroupCount === 0 && !choiceGroups.some(([, g]) => Boolean(g.recommend))
                }
                onClick={handleSubmitCanvasChoices}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#c65d3b] px-3 text-xs font-medium text-white transition-colors hover:bg-[#b55232] disabled:pointer-events-none disabled:opacity-45"
              >
                <SendIcon className="size-3" />
                <span>确认选择并发送给 AI</span>
              </button>
            </div>
          </div>
        )}

        {/* In-Panel Focused Preview Overlay: keeps outer App topbar & single left AcpSidebar intact */}
        {isPresentOpen && (
          <section
            data-canvas-chrome
            aria-label={isPresentDsLang ? "设计语言聚焦预览" : t("canvas.presentAria")}
            className="absolute inset-0 z-30 flex flex-col bg-background"
          >
            {/* Top-Left Focused Preview Pill (Unified CanvasPageTreeMenu + Tools + Shell-Only Switcher) */}
            <div
              data-canvas-chrome
              onPointerDown={(e) => e.stopPropagation()}
              className="studio-pill absolute top-3 left-3 z-40 flex h-10 items-center gap-1.5 rounded-xl px-2"
            >
              <CanvasPageTreeMenu
                pages={presentTreePages}
                apps={projectApps}
                currentPageId={presentActiveTreeId}
                onSelectPage={handleSelectPresentMenuItem}
                onMenuOpenChange={(open) => {
                  if (!open) menuClosedAtRef.current = Date.now();
                }}
                fallbackLabel={t("canvas.livePrototype")}
              />

              {isPresentIframe && presentTargetId && (
                <>
                  <span className="h-4 w-px bg-border" />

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

                  <span className="h-4 w-px bg-border" />

                  <div className="flex items-center gap-0.5">
                    {(
                      [
                        { id: "interact", icon: MousePointer2Icon, label: "交互 (V)" },
                        { id: "inspect", icon: CrosshairIcon, label: t("canvas.toolInspect") },
                        {
                          id: "comment",
                          icon: MessageCirclePlusIcon,
                          label: t("canvas.toolComment"),
                        },
                      ] as const
                    ).map((tool) => {
                      const Icon = tool.icon;
                      const active = presentTool === tool.id;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          data-present-tool={tool.id}
                          title={tool.label}
                          aria-label={tool.label}
                          aria-pressed={active}
                          onClick={() => setPresentTool(tool.id)}
                          className={cn(
                            "flex size-7 items-center justify-center rounded-md transition-colors",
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

                  {!isPresentDsFrame && compatibleShells.length > 1 && (
                    <>
                      <span className="h-4 w-px bg-border" />
                      <Select
                        value={effectivePresentShell}
                        onValueChange={(nextShell) =>
                          setPresentShellOverride(nextShell as FrameShell)
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          className="h-7 w-32 text-xs"
                          title="窗口外观 / 设备壳"
                        >
                          <FrameIcon className="size-3 text-muted-foreground" />
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {compatibleShells.map((shell) => (
                              <SelectItem key={shell} value={shell}>
                                {SHELL_LABELS[shell]}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </>
              )}

              {isPresentDsLang && (
                <span className="font-mono text-[11px] text-muted-foreground">tokens.json</span>
              )}
            </div>

            {/* Top-Right Focused Preview Pill */}
            <div
              data-canvas-chrome
              onPointerDown={(e) => e.stopPropagation()}
              className="studio-pill absolute top-3 right-3 z-40 flex h-10 items-center gap-1.5 rounded-xl px-2"
            >
              {isPresentIframe && (
                <button
                  type="button"
                  onClick={() => setRightDrawer(rightDrawer === "inspect" ? null : "inspect")}
                  title="元素检视与 AI 上下文"
                  aria-pressed={rightDrawer === "inspect"}
                  className={cn(
                    "relative flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors",
                    rightDrawer === "inspect"
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <CrosshairIcon className="size-3.5" />
                  <span>检视</span>
                  {selectedElements.length > 0 && (
                    <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-[#0D99FF] px-1 text-[10px] font-semibold tabular-nums text-white">
                      {selectedElements.length}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setRightDrawer(rightDrawer === "comments" ? null : "comments")}
                title={t("canvas.toggleInspector")}
                aria-pressed={rightDrawer === "comments"}
                className={cn(
                  "relative flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors",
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

              {isPresentIframe &&
                presentationFlows.length > 0 &&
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

              <span className="h-4 w-px bg-border" />

              <Button size="xs" variant="outline" onClick={closePresentMode}>
                <Minimize2Icon data-icon="inline-start" /> {t("canvas.exitPresent")}
              </Button>
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {isPresentDsLang && presentDsLangSection && activeDsSnapshot ? (
                <div className="canvas-dot-grid min-h-0 flex-1 overflow-y-auto px-8 pt-16 pb-8">
                  <div className="mx-auto max-w-[960px] rounded-2xl border border-border/70 bg-card px-12 py-10 shadow-sm">
                    <DsFoundationPages
                      section={presentDsLangSection}
                      snapshot={activeDsSnapshot}
                      flatTokens={flatDsTokens}
                      tokenSources={projectResolvedDs?.tokenSources ?? {}}
                      showSourceBadges={!isDsMode}
                      components={resolvedDsComponents}
                      hideNavigation
                      onNavigate={handleDsFoundationNavigate}
                      onOpenExport={() => undefined}
                    />
                  </div>
                </div>
              ) : isPresentIframe && presentTargetId && activeServer && presentRenderTarget ? (
                <div
                  ref={setPresentStageEl}
                  className={cn(
                    "canvas-dot-grid relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-6 pt-16",
                    orderedPresentFrames.length > 1 ? "pb-16" : "pb-6",
                  )}
                >
                  {(() => {
                    const presentFrameW = presentFrame?.w ?? 1440;
                    const presentFrameH = presentFrame?.h ?? 900;
                    const shellOuter = getShellOuterDimensions(
                      presentFrameW,
                      presentFrameH,
                      effectivePresentShell,
                    );
                    const padX = 48;
                    const padTop = 64;
                    const padBottom = orderedPresentFrames.length > 1 ? 64 : 24;
                    const availW = Math.max(160, presentStageSize.width - padX);
                    const availH = Math.max(160, presentStageSize.height - padTop - padBottom);
                    const presentScale =
                      presentStageSize.width > 0 && presentStageSize.height > 0
                        ? Math.min(availW / shellOuter.width, availH / shellOuter.height)
                        : 1;
                    const presentPinScale = Math.max(
                      0.8,
                      Math.min(1.6, 1 / Math.max(0.35, presentScale)),
                    );
                    const presentRect = { x: 0, y: 0, w: presentFrameW, h: presentFrameH };
                    const presentSelectedSelectors = selectedElements
                      .filter((el) => el.frameId === presentTargetId)
                      .map((el) => el.selector);
                    const hasExpandedPresentComment =
                      Object.values(expandedCommentById).includes(presentTargetId);
                    const isPresentFrozen =
                      ((presentTool === "inspect" || presentTool === "comment") &&
                        presentFrameHovered) ||
                      presentSelectedSelectors.length > 0 ||
                      inlineDraft?.frameId === presentTargetId ||
                      hasExpandedPresentComment;
                    const presentCommentAnchors = activeComments
                      .filter(
                        (
                          c,
                        ): c is typeof c & {
                          anchor: Extract<CommentAnchor, { kind: "element" }>;
                        } =>
                          c.anchor.kind === "element" &&
                          Boolean(c.anchor.selector) &&
                          (c.anchor.frameId === presentTargetId || !c.anchor.frameId),
                      )
                      .map((c) => ({ id: c.id, selector: c.anchor.selector }));
                    const presentLiveRects = commentAnchorRectsByFrame[presentTargetId] ?? {};

                    return (
                      <div
                        className="relative shrink-0"
                        style={{
                          width: shellOuter.width * presentScale,
                          height: shellOuter.height * presentScale,
                        }}
                      >
                        <div
                          style={{
                            width: shellOuter.width,
                            height: shellOuter.height,
                            transform: `scale(${presentScale})`,
                            transformOrigin: "top left",
                          }}
                        >
                          <DeviceViewportFrame
                            preset={DEFAULT_DEVICE_PRESET}
                            shellOverride={effectivePresentShell}
                            width={presentFrameW}
                            height={presentFrameH}
                            rotated={false}
                            showFrame={effectivePresentShell !== "none"}
                            urlLabel={presentFrame?.title ?? presentTargetId}
                          >
                            <section
                              aria-label={presentFrame?.title ?? t("canvas.livePrototype")}
                              className="relative h-full w-full"
                              onMouseEnter={() => setPresentFrameHovered(true)}
                              onMouseLeave={() => setPresentFrameHovered(false)}
                            >
                              <SandboxRenderer
                                key={`${presentTargetId}::${presentRenderTarget.file}::${presentRenderTarget.export ?? ""}`}
                                ref={presentFrameRef}
                                serverUrl={activeServer.url}
                                target={presentRenderTarget}
                                source={frameSourceById.get(presentTargetId)}
                                appId={resolveEffectiveAppId(presentFrame)}
                                mode="present"
                                title={
                                  presentFrame
                                    ? `${presentFrame.title} (${t("canvas.present")})`
                                    : t("canvas.livePrototype")
                                }
                                selectionMode={presentTool === "inspect"}
                                interactionMode={
                                  presentTool === "inspect"
                                    ? "inspect"
                                    : presentTool === "comment"
                                      ? "comment"
                                      : "off"
                                }
                                selectedSelectors={presentSelectedSelectors}
                                commentSelectedSelector={
                                  inlineDraft?.frameId === presentTargetId &&
                                  inlineDraft.anchor.kind === "element"
                                    ? inlineDraft.anchor.selector
                                    : null
                                }
                                frozen={isPresentFrozen}
                                commentAnchors={presentCommentAnchors}
                                interactive
                                onSelectElement={(payload) => {
                                  if (presentTool !== "inspect") return;
                                  setSelectedFrameId(presentTargetId);
                                  setRightDrawer("inspect");
                                  void resolveSelectedElement({
                                    ...payload,
                                    frameId: presentTargetId,
                                  });
                                }}
                                onCommentElement={(payload) => {
                                  if (presentTool !== "comment") return;
                                  setSelectedFrameId(presentTargetId);
                                  void handleFrameCommentElement(
                                    presentTargetId,
                                    presentRect,
                                    payload,
                                  );
                                }}
                                onCommentRegion={(payload) => {
                                  if (presentTool !== "comment") return;
                                  setSelectedFrameId(presentTargetId);
                                  void handleFrameCommentRegion(
                                    presentTargetId,
                                    presentRect,
                                    payload,
                                  );
                                }}
                                onCommentAnchorRects={(rects) => {
                                  setCommentAnchorRectsByFrame((prev) => ({
                                    ...prev,
                                    [presentTargetId]: rects,
                                  }));
                                }}
                                onNavigate={({ to, props, replace }) =>
                                  navigatePresent(to, props, replace)
                                }
                                onNavigateBack={() =>
                                  setPresentNav((p) => ({ ...p, idx: Math.max(0, p.idx - 1) }))
                                }
                                onHostKey={(ev) => {
                                  if (ev.phase !== "down") return;
                                  const lower = ev.key.toLowerCase();
                                  if (ev.key === "Escape") {
                                    if (inlineDraft) {
                                      setInlineDraft(null);
                                      setInlineCommentText("");
                                    } else if (presentTool !== "interact") {
                                      setPresentTool("interact");
                                    } else {
                                      closePresentMode();
                                    }
                                  } else if (lower === "v" || ev.code === "KeyV") {
                                    setPresentTool("interact");
                                  } else if (lower === "i" || ev.code === "KeyI") {
                                    setPresentTool("inspect");
                                  } else if (lower === "c" || ev.code === "KeyC") {
                                    setPresentTool("comment");
                                  } else if (ev.key === "ArrowRight" || ev.key === "PageDown") {
                                    stepPresentFrame(1);
                                  } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
                                    stepPresentFrame(-1);
                                  }
                                }}
                                onRequestAgentFix={handleRequestAgentFix}
                                className="h-full w-full border-0"
                              />

                              {/* Fullscreen Comment Pins & Region Boxes */}
                              <div className="pointer-events-none absolute inset-0 z-25 overflow-visible">
                                {(() => {
                                  let dockIdx = 0;
                                  return activeComments.map((c, idx) => {
                                    const pinNum = idx + 1;
                                    const isFocused = activeCommentId === c.id;
                                    if (
                                      c.anchor.kind === "point" &&
                                      "frameId" in c.anchor &&
                                      c.anchor.frameId === presentTargetId
                                    ) {
                                      const px = (c.anchor.xPercent / 100) * presentFrameW;
                                      const py = (c.anchor.yPercent / 100) * presentFrameH;
                                      return (
                                        <CanvasCommentPin
                                          key={c.id}
                                          comment={c}
                                          badgeNumber={pinNum}
                                          x={px}
                                          y={py}
                                          isDocked={false}
                                          isActive={isFocused}
                                          pinScale={presentPinScale}
                                          onSelect={(cid) => setActiveCommentId(cid)}
                                          onExpandChange={(cid, expanded) =>
                                            handleCommentExpandChange(
                                              presentTargetId,
                                              cid,
                                              expanded,
                                            )
                                          }
                                          onReply={(cid, body) => {
                                            void replyComment(cid, { body });
                                          }}
                                          onRunEdit={(prompt) => {
                                            setSidebarOpen(true);
                                            void sendAcpPrompt(prompt);
                                          }}
                                          onToggleStatus={toggleCommentStatus}
                                          onDelete={deleteComment}
                                        />
                                      );
                                    }
                                    if (
                                      c.anchor.kind === "region" &&
                                      "frameId" in c.anchor &&
                                      c.anchor.frameId === presentTargetId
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
                                      (c.anchor.frameId === presentTargetId || !c.anchor.frameId)
                                    ) {
                                      const live = presentLiveRects[c.id];
                                      let pinX: number;
                                      let pinY: number;
                                      let isDocked = false;
                                      if (
                                        live &&
                                        (!live.visible || !live.inViewport || !live.rect)
                                      ) {
                                        isDocked = true;
                                        pinX = Math.max(24, presentFrameW - 22);
                                        pinY = 24 + dockIdx * 34;
                                        dockIdx += 1;
                                      } else if (live?.rect) {
                                        pinX = Math.max(
                                          12,
                                          Math.min(
                                            presentFrameW - 16,
                                            live.rect.x + live.rect.width,
                                          ),
                                        );
                                        pinY = Math.max(
                                          12,
                                          Math.min(presentFrameH - 16, live.rect.y),
                                        );
                                      } else if (c.anchor.bounds) {
                                        pinX = Math.max(
                                          12,
                                          Math.min(
                                            presentFrameW - 16,
                                            c.anchor.bounds.x + c.anchor.bounds.width,
                                          ),
                                        );
                                        pinY = Math.max(
                                          12,
                                          Math.min(presentFrameH - 16, c.anchor.bounds.y),
                                        );
                                      } else {
                                        isDocked = true;
                                        pinX = Math.max(24, presentFrameW - 22);
                                        pinY = 24 + dockIdx * 34;
                                        dockIdx += 1;
                                      }
                                      return (
                                        <CanvasCommentPin
                                          key={c.id}
                                          comment={c}
                                          badgeNumber={pinNum}
                                          x={pinX}
                                          y={pinY}
                                          isDocked={isDocked}
                                          isActive={isFocused}
                                          pinScale={presentPinScale}
                                          onSelect={(cid) => setActiveCommentId(cid)}
                                          onExpandChange={(cid, expanded) =>
                                            handleCommentExpandChange(
                                              presentTargetId,
                                              cid,
                                              expanded,
                                            )
                                          }
                                          onReply={(cid, body) => {
                                            void replyComment(cid, { body });
                                          }}
                                          onRunEdit={(prompt) => {
                                            setSidebarOpen(true);
                                            void sendAcpPrompt(prompt);
                                          }}
                                          onToggleStatus={toggleCommentStatus}
                                          onDelete={deleteComment}
                                        />
                                      );
                                    }
                                    return null;
                                  });
                                })()}
                              </div>

                              {/* Fullscreen Inline Comment Popover */}
                              {inlineDraft &&
                                inlineDraft.frameId === presentTargetId &&
                                renderInlinePopover(inlineDraft, {
                                  left: `${Math.min(72, Math.max(4, inlineDraft.leftPercent ?? 40))}%`,
                                  top: `${Math.min(70, Math.max(8, inlineDraft.topPercent ?? 20))}%`,
                                })}
                            </section>
                          </DeviceViewportFrame>
                        </div>
                      </div>
                    );
                  })()}

                  {orderedPresentFrames.length > 1 && !flowStepState && (
                    <div className="pointer-events-auto absolute bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border/70 bg-card/92 px-2 py-1 text-xs shadow-lg backdrop-blur-md">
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
                          currentSlideIndex < 0 ||
                          currentSlideIndex >= orderedPresentFrames.length - 1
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
                    <div className="pointer-events-auto absolute bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-dock px-4 py-2.5 text-xs text-dock-foreground shadow-xl">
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
              ) : null}
            </div>
          </section>
        )}
      </div>

      {rightDrawerNode}
    </div>
  );
});
