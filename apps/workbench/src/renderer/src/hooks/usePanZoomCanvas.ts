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

export function usePanZoomCanvas(options: { handTool: boolean }) {
  const viewportNodeRef = useRef<HTMLDivElement | null>(null);
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null);
  const viewportRef = useCallback((node: HTMLDivElement | null) => {
    viewportNodeRef.current = node;
    setViewportEl(node);
  }, []);
  const [view, setView] = useState<CanvasViewTransform>({ x: 48, y: 92, k: 0.48 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const [gesturing, setGesturing] = useState(false);
  const [viewportSize, setViewportSize] = useState({ width: 1000, height: 700 });

  const dragOriginRef = useRef<{
    lastX: number;
    lastY: number;
  } | null>(null);
  const settleTimerRef = useRef<number | null>(null);

  const markGesturing = useCallback(() => {
    setGesturing(true);
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }
    settleTimerRef.current = window.setTimeout(() => {
      setGesturing(false);
      settleTimerRef.current = null;
    }, GESTURE_SETTLE_MS);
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
    (nextK: number, clientX: number, clientY: number) => {
      const el = viewportNodeRef.current;
      if (!el) return;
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
      viewRef.current = next;
      setView(next);
      markGesturing();
    },
    [markGesturing],
  );

  const handleForwardedWheel = useCallback(
    (e: ForwardedWheelInput) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        const factor = Math.exp(-e.deltaY * 0.008);
        zoomAround(viewRef.current.k * factor, e.clientX, e.clientY);
      } else {
        const cur = viewRef.current;
        const next: CanvasViewTransform = {
          x: cur.x - e.deltaX,
          y: cur.y - e.deltaY,
          k: cur.k,
        };
        viewRef.current = next;
        setView(next);
        markGesturing();
      }
    },
    [zoomAround, markGesturing],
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
      );
    },
    [zoomAround],
  );

  const zoomTo = useCallback(
    (targetK: number) => {
      const el = viewportNodeRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAround(targetK, rect.left + rect.width / 2, rect.top + rect.height / 2);
    },
    [zoomAround],
  );

  const fitBounds = useCallback((bounds: CanvasBounds | null) => {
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
    const next = { x, y, k };
    viewRef.current = next;
    setView(next);
  }, []);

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
      setGesturing(true);
      dragOriginRef.current = {
        lastX: e.clientX,
        lastY: e.clientY,
      };
    },
    [isHandActive],
  );

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const dx = e.clientX - origin.lastX;
    const dy = e.clientY - origin.lastY;
    origin.lastX = e.clientX;
    origin.lastY = e.clientY;
    const cur = viewRef.current;
    const next: CanvasViewTransform = {
      x: cur.x + dx,
      y: cur.y + dy,
      k: cur.k,
    };
    viewRef.current = next;
    setView(next);
  }, []);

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
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endPan,
      onPointerCancel: endPan,
    },
  };
}
