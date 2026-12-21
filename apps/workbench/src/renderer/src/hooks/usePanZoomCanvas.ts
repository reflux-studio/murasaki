import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

export interface CanvasViewTransform {
  x: number;
  y: number;
  k: number;
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ForwardedWheelInput {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
  clientX: number;
  clientY: number;
}

const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2.4;
const GESTURE_SETTLE_MS = 140;

function clampZoom(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

function applyTransformToDom(
  node: HTMLDivElement | null,
  v: CanvasViewTransform,
  isGesturing: boolean,
): void {
  if (!node) return;
  node.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.k})`;
  node.style.willChange = isGesturing ? "transform" : "";
  const ctrlScale = v.k < 0.75 ? Math.min(2.2, 1 / Math.max(v.k, 0.35)) : 1;
  const pinScale = Math.max(0.8, Math.min(1.6, 1 / Math.max(0.35, v.k)));
  node.style.setProperty("--canvas-zoom", String(v.k));
  node.style.setProperty("--canvas-ctrl-scale", String(ctrlScale));
  node.style.setProperty("--canvas-pin-scale", String(pinScale));
}

export function usePanZoomCanvas(options: { handTool: boolean }) {
  const viewportNodeRef = useRef<HTMLDivElement | null>(null);
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const viewportRef = useCallback((node: HTMLDivElement | null) => {
    viewportNodeRef.current = node;
    setViewportEl(node);
  }, []);

  const worldNodeRef = useRef<HTMLDivElement | null>(null);
  const [settledView, setSettledView] = useState<CanvasViewTransform>({ x: 48, y: 92, k: 0.48 });
  const viewRef = useRef<CanvasViewTransform>(settledView);

  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const [gesturing, setGesturing] = useState(false);
  const gesturingRef = useRef(false);
  const [viewportSize, setViewportSize] = useState({ width: 1000, height: 700 });

  const dragOriginRef = useRef<{
    lastX: number;
    lastY: number;
  } | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const listenersRef = useRef<Set<() => void>>(new Set());

  const notifyViewListeners = useCallback(() => {
    for (const listener of listenersRef.current) {
      listener();
    }
  }, []);

  const subscribeView = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const getView = useCallback(() => viewRef.current, []);

  const worldRef = useCallback((node: HTMLDivElement | null) => {
    worldNodeRef.current = node;
    if (node) {
      applyTransformToDom(node, viewRef.current, gesturingRef.current);
    }
  }, []);

  const scheduleDomSync = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      applyTransformToDom(worldNodeRef.current, viewRef.current, gesturingRef.current);
      notifyViewListeners();
    });
  }, [notifyViewListeners]);

  const commitImmediateView = useCallback(
    (next: CanvasViewTransform) => {
      viewRef.current = next;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      applyTransformToDom(worldNodeRef.current, next, gesturingRef.current);
      notifyViewListeners();
      setSettledView(next);
    },
    [notifyViewListeners],
  );

  const markGesturing = useCallback(() => {
    if (!gesturingRef.current) {
      gesturingRef.current = true;
      setGesturing(true);
    }
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      gesturingRef.current = false;
      applyTransformToDom(worldNodeRef.current, viewRef.current, false);
      setGesturing(false);
      setSettledView(viewRef.current);
      notifyViewListeners();
    }, GESTURE_SETTLE_MS);
  }, [notifyViewListeners]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) window.cancelAnimationFrame(rafIdRef.current);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!viewportEl || typeof ResizeObserver === "undefined") return;
    const update = () => {
      setViewportSize({ width: viewportEl.clientWidth, height: viewportEl.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(viewportEl);
    return () => ro.disconnect();
  }, [viewportEl]);

  // Defense-in-depth: never allow browser programmatic scrollIntoView to shift the viewport origin
  useEffect(() => {
    if (!viewportEl) return;
    const resetScroll = () => {
      if (viewportEl.scrollLeft !== 0) viewportEl.scrollLeft = 0;
      if (viewportEl.scrollTop !== 0) viewportEl.scrollTop = 0;
    };
    resetScroll();
    viewportEl.addEventListener("scroll", resetScroll, { passive: true });
    return () => viewportEl.removeEventListener("scroll", resetScroll);
  }, [viewportEl]);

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
      if (e.code === "Space") {
        // Let open menus, select popups, or modal dialogs handle Space normally
        if (document.querySelector('[role="menu"], [role="listbox"], [role="dialog"]')) {
          return;
        }
        e.preventDefault();
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLButtonElement) {
          activeEl.blur();
        }
        if (!e.repeat) {
          setSpaceHeld(true);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpaceHeld(false);
      }
    };
    const onBlur = () => setSpaceHeld(false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const zoomAround = useCallback(
    (nextK: number, clientX: number, clientY: number, immediate = false) => {
      const el = viewportNodeRef.current;
      if (!el) return;
      if (el.scrollLeft !== 0) el.scrollLeft = 0;
      if (el.scrollTop !== 0) el.scrollTop = 0;
      const rect = el.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const cur = viewRef.current;
      const k = clampZoom(nextK);
      const ratio = k / cur.k;
      const next: CanvasViewTransform = {
        x: px - (px - cur.x) * ratio,
        y: py - (py - cur.y) * ratio,
        k,
      };
      if (immediate) {
        commitImmediateView(next);
      } else {
        viewRef.current = next;
        markGesturing();
        scheduleDomSync();
      }
    },
    [commitImmediateView, markGesturing, scheduleDomSync],
  );

  const handleForwardedWheel = useCallback(
    (e: ForwardedWheelInput) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const factor = Math.exp(-e.deltaY * 0.008);
        zoomAround(viewRef.current.k * factor, e.clientX, e.clientY);
      } else {
        const cur = viewRef.current;
        viewRef.current = {
          x: cur.x - e.deltaX,
          y: cur.y - e.deltaY,
          k: cur.k,
        };
        markGesturing();
        scheduleDomSync();
      }
    },
    [zoomAround, markGesturing, scheduleDomSync],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const el = viewportNodeRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAround(
        viewRef.current.k * factor,
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
        true,
      );
    },
    [zoomAround],
  );

  const zoomTo = useCallback(
    (targetK: number) => {
      const el = viewportNodeRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAround(targetK, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
    },
    [zoomAround],
  );

  const fitBounds = useCallback(
    (bounds: CanvasBounds | null) => {
      const el = viewportNodeRef.current;
      if (!el || !bounds) return;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width <= 0 || height <= 0) return;

      const padX = 64;
      const padTop = 92;
      const padBottom = 84;
      const availW = Math.max(120, width - padX * 2);
      const availH = Math.max(120, height - padTop - padBottom);
      const contentW = Math.max(1, bounds.maxX - bounds.minX);
      const contentH = Math.max(1, bounds.maxY - bounds.minY);
      const k = clampZoom(Math.min(availW / contentW, availH / contentH, 0.85));
      const x = padX + (availW - contentW * k) / 2 - bounds.minX * k;
      const y = padTop + (availH - contentH * k) / 2 - bounds.minY * k;
      commitImmediateView({ x, y, k });
    },
    [commitImmediateView],
  );

  // Native non-passive wheel listener so pinch-zoom prevents browser zoom cleanly
  useEffect(() => {
    if (!viewportEl) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-canvas-chrome]")) {
        return;
      }
      e.preventDefault();
      handleForwardedWheel({
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        clientX: e.clientX,
        clientY: e.clientY,
      });
    };
    viewportEl.addEventListener("wheel", onWheel, { passive: false });
    return () => viewportEl.removeEventListener("wheel", onWheel);
  }, [viewportEl, handleForwardedWheel]);

  const isHandActive = options.handTool || spaceHeld;

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      // Ignore synthetic events bubbled from React Portals (DropdownMenu, Select, Dialog, Popover)
      // whose real DOM nodes live outside the canvas viewport.
      if (!target || !e.currentTarget.contains(target)) {
        return;
      }
      if (target.closest("[data-canvas-chrome]") || target.closest("[data-frame-interactive]")) {
        return;
      }
      const isMiddle = e.button === 1;
      const isEmptyCanvasClick = e.button === 0 && !target?.closest("[data-canvas-frame]");
      if (!isHandActive && !isMiddle && !isEmptyCanvasClick) {
        return;
      }
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning(true);
      if (!gesturingRef.current) {
        gesturingRef.current = true;
        setGesturing(true);
      }
      dragOriginRef.current = {
        lastX: e.clientX,
        lastY: e.clientY,
      };
    },
    [isHandActive],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      const dx = e.clientX - origin.lastX;
      const dy = e.clientY - origin.lastY;
      origin.lastX = e.clientX;
      origin.lastY = e.clientY;
      const cur = viewRef.current;
      viewRef.current = {
        x: cur.x + dx,
        y: cur.y + dy,
        k: cur.k,
      };
      scheduleDomSync();
    },
    [scheduleDomSync],
  );

  const endPan = useCallback(() => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    setPanning(false);
    markGesturing();
  }, [markGesturing]);

  const getViewportRect = useCallback(
    () => viewportNodeRef.current?.getBoundingClientRect() ?? null,
    [],
  );

  return {
    viewportRef,
    worldRef,
    getViewportRect,
    viewportSize,
    view: settledView,
    getView,
    subscribeView,
    isHandActive,
    panning,
    gesturing,
    setSpaceHeld,
    handleForwardedWheel,
    zoomBy,
    zoomTo,
    fitBounds,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endPan,
      onPointerCancel: endPan,
    },
  };
}
