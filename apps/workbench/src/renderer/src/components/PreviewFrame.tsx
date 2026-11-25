import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { tCurrent } from "@/i18n/core";
import type { DomNodeSnapshot } from "../../../shared/ipc-types";

export interface PreviewSelectedElement {
  selector: string;
  tagName?: string;
  componentName?: string;
  productComponentId?: string;
  textSnippet?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  dataSource?: string;
  debugStack?: string;
  append?: boolean;
}

export interface PreviewHostKeyEvent {
  phase: "down" | "up";
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
}

export interface PreviewHostWheelEvent {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  clientX: number;
  clientY: number;
}

export interface AgentSnapshotItem {
  ref: string;
  component: string;
  label?: string;
  actions?: string[];
  [key: string]: unknown;
}

export interface AgentActStep {
  ref: string;
  action: string;
  args?: unknown[];
}

export interface PreviewFrameHandle {
  reload: () => void;
  collectDomSnapshot: () => Promise<DomNodeSnapshot[]>;
  agentSnapshot: () => Promise<{ available: boolean; items: AgentSnapshotItem[]; error?: string }>;
  agentAct: (steps: AgentActStep[]) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  highlightDiff: (diff: { added: string[]; modified: string[]; removed: string[] }) => void;
  clearDiffHighlights: () => void;
  scrollTo: (scrollY: number) => void;
}

export interface PreviewFrameProps {
  src: string;
  title: string;
  selectionMode?: boolean;
  selectedSelectors?: string[];
  interactive?: boolean;
  className?: string;
  onReady?: () => void;
  onSelectElement?: (payload: PreviewSelectedElement) => void;
  onConsoleError?: (message: string) => void;
  onScroll?: (scrollY: number) => void;
  onHostKey?: (event: PreviewHostKeyEvent) => void;
  onHostWheel?: (event: PreviewHostWheelEvent) => void;
}

/**
 * Standard Chromium <iframe> preview surface communicating with Vite's /@palladio-bridge.js
 * plugin over origin-verified window.postMessage RPC.
 */
export const PreviewFrame = forwardRef<PreviewFrameHandle, PreviewFrameProps>(function PreviewFrame(
  {
    src,
    title,
    selectionMode = false,
    selectedSelectors,
    interactive = true,
    className,
    onReady,
    onSelectElement,
    onConsoleError,
    onScroll,
    onHostKey,
    onHostWheel,
  },
  ref,
) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const isReadyNotifiedRef = useRef(false);
  const requestSeqRef = useRef(0);
  const pendingSnapshotsRef = useRef<Map<string, (nodes: DomNodeSnapshot[]) => void>>(new Map());
  const pendingAgentSnapshotsRef = useRef<
    Map<string, (res: { available: boolean; items: AgentSnapshotItem[]; error?: string }) => void>
  >(new Map());
  const pendingAgentActsRef = useRef<
    Map<string, (res: { ok: boolean; result?: unknown; error?: string }) => void>
  >(new Map());

  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;

  const selectedSelectorsRef = useRef<string[]>(selectedSelectors ?? []);
  selectedSelectorsRef.current = selectedSelectors ?? [];

  const callbacksRef = useRef({
    onReady,
    onSelectElement,
    onConsoleError,
    onScroll,
    onHostKey,
    onHostWheel,
  });
  callbacksRef.current = {
    onReady,
    onSelectElement,
    onConsoleError,
    onScroll,
    onHostKey,
    onHostWheel,
  };

  const expectedOrigin = useMemo(() => {
    try {
      return new URL(src).origin;
    } catch {
      return "";
    }
  }, [src]);

  const postToFrame = useCallback(
    (payload: Record<string, unknown>) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || !expectedOrigin) return;
      targetWindow.postMessage({ source: "palladio-host", ...payload }, expectedOrigin);
    },
    [expectedOrigin],
  );

  useImperativeHandle(
    ref,
    () => ({
      reload: () => {
        isReadyNotifiedRef.current = false;
        setReloadNonce((n) => n + 1);
      },
      collectDomSnapshot: () => {
        const targetWindow = iframeRef.current?.contentWindow;
        if (!targetWindow || !expectedOrigin) {
          return Promise.resolve([]);
        }
        requestSeqRef.current += 1;
        const requestId = `snap-${requestSeqRef.current}`;
        return new Promise<DomNodeSnapshot[]>((resolve) => {
          const timeout = window.setTimeout(() => {
            pendingSnapshotsRef.current.delete(requestId);
            resolve([]);
          }, 3000);
          pendingSnapshotsRef.current.set(requestId, (nodes) => {
            window.clearTimeout(timeout);
            resolve(nodes);
          });
          targetWindow.postMessage(
            { source: "palladio-host", type: "collect-dom-snapshot", requestId },
            expectedOrigin,
          );
        });
      },
      agentSnapshot: () => {
        const targetWindow = iframeRef.current?.contentWindow;
        if (!targetWindow || !expectedOrigin) {
          return Promise.resolve({ available: false, items: [] });
        }
        requestSeqRef.current += 1;
        const requestId = `agent-snap-${requestSeqRef.current}`;
        return new Promise((resolve) => {
          const timeout = window.setTimeout(() => {
            pendingAgentSnapshotsRef.current.delete(requestId);
            resolve({
              available: false,
              items: [],
              error: tCurrent("preview.timeoutSnapshot"),
            });
          }, 3000);
          pendingAgentSnapshotsRef.current.set(requestId, (res) => {
            window.clearTimeout(timeout);
            resolve(res);
          });
          targetWindow.postMessage(
            { source: "palladio-host", type: "agent-snapshot", requestId },
            expectedOrigin,
          );
        });
      },
      agentAct: (steps) => {
        const targetWindow = iframeRef.current?.contentWindow;
        if (!targetWindow || !expectedOrigin) {
          return Promise.resolve({ ok: false, error: tCurrent("preview.notReady") });
        }
        requestSeqRef.current += 1;
        const requestId = `agent-act-${requestSeqRef.current}`;
        return new Promise((resolve) => {
          const timeout = window.setTimeout(() => {
            pendingAgentActsRef.current.delete(requestId);
            resolve({ ok: false, error: tCurrent("preview.timeoutAct") });
          }, 5000);
          pendingAgentActsRef.current.set(requestId, (res) => {
            window.clearTimeout(timeout);
            resolve(res);
          });
          targetWindow.postMessage(
            { source: "palladio-host", type: "agent-act", requestId, steps },
            expectedOrigin,
          );
        });
      },
      highlightDiff: (diff) => {
        postToFrame({ type: "highlight-diff", diff });
      },
      clearDiffHighlights: () => {
        postToFrame({ type: "clear-diff" });
      },
      scrollTo: (scrollY) => {
        postToFrame({ type: "scroll-to", scrollY });
      },
    }),
    [expectedOrigin, postToFrame],
  );

  // Reset ready flag whenever source URL or reload nonce changes
  const fallbackTimerRef = useRef<number | null>(null);
  useEffect(() => {
    void src;
    void reloadNonce;
    isReadyNotifiedRef.current = false;
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };
  }, [src, reloadNonce]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeEl = iframeRef.current;
      const iframeWindow = iframeEl?.contentWindow;
      if (!iframeEl || !iframeWindow || event.source !== iframeWindow) {
        return;
      }
      if (expectedOrigin && event.origin !== expectedOrigin) {
        return;
      }

      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object" || data.source !== "palladio-preview") {
        return;
      }

      switch (data.type) {
        case "ready": {
          postToFrame({ type: "set-selection-mode", enabled: selectionModeRef.current });
          postToFrame({ type: "set-selected-selectors", selectors: selectedSelectorsRef.current });
          if (!isReadyNotifiedRef.current) {
            isReadyNotifiedRef.current = true;
            callbacksRef.current.onReady?.();
          }
          break;
        }
        case "select": {
          if (data.payload && typeof data.payload === "object") {
            callbacksRef.current.onSelectElement?.(data.payload as PreviewSelectedElement);
          }
          break;
        }
        case "console-error": {
          if (typeof data.message === "string") {
            callbacksRef.current.onConsoleError?.(data.message);
          }
          break;
        }
        case "scroll": {
          if (typeof data.scrollY === "number" && Number.isFinite(data.scrollY)) {
            callbacksRef.current.onScroll?.(data.scrollY);
          }
          break;
        }
        case "host-key": {
          callbacksRef.current.onHostKey?.({
            phase: data.phase === "up" ? "up" : "down",
            code: String(data.code ?? ""),
            key: String(data.key ?? ""),
            metaKey: Boolean(data.metaKey),
            ctrlKey: Boolean(data.ctrlKey),
            shiftKey: Boolean(data.shiftKey),
            altKey: Boolean(data.altKey),
            repeat: Boolean(data.repeat),
          });
          break;
        }
        case "host-wheel": {
          const rect = iframeEl.getBoundingClientRect();
          const scaleX = iframeEl.offsetWidth > 0 ? rect.width / iframeEl.offsetWidth : 1;
          const scaleY = iframeEl.offsetHeight > 0 ? rect.height / iframeEl.offsetHeight : 1;
          const localX = typeof data.clientX === "number" ? data.clientX : 0;
          const localY = typeof data.clientY === "number" ? data.clientY : 0;
          callbacksRef.current.onHostWheel?.({
            deltaX: typeof data.deltaX === "number" ? data.deltaX : 0,
            deltaY: typeof data.deltaY === "number" ? data.deltaY : 0,
            ctrlKey: Boolean(data.ctrlKey),
            metaKey: Boolean(data.metaKey),
            shiftKey: Boolean(data.shiftKey),
            clientX: rect.left + localX * scaleX,
            clientY: rect.top + localY * scaleY,
          });
          break;
        }
        case "dom-snapshot": {
          const reqId = typeof data.requestId === "string" ? data.requestId : "";
          const resolver = pendingSnapshotsRef.current.get(reqId);
          if (resolver) {
            pendingSnapshotsRef.current.delete(reqId);
            resolver(Array.isArray(data.nodes) ? (data.nodes as DomNodeSnapshot[]) : []);
          }
          break;
        }
        case "agent-snapshot": {
          const reqId = typeof data.requestId === "string" ? data.requestId : "";
          const resolver = pendingAgentSnapshotsRef.current.get(reqId);
          if (resolver) {
            pendingAgentSnapshotsRef.current.delete(reqId);
            resolver({
              available: Boolean(data.available),
              items: Array.isArray(data.items) ? (data.items as AgentSnapshotItem[]) : [],
              error: typeof data.error === "string" ? data.error : undefined,
            });
          }
          break;
        }
        case "agent-act-result": {
          const reqId = typeof data.requestId === "string" ? data.requestId : "";
          const resolver = pendingAgentActsRef.current.get(reqId);
          if (resolver) {
            pendingAgentActsRef.current.delete(reqId);
            resolver({
              ok: Boolean(data.ok),
              result: data.result,
              error: typeof data.error === "string" ? data.error : undefined,
            });
          }
          break;
        }
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      for (const resolver of pendingSnapshotsRef.current.values()) {
        resolver([]);
      }
      pendingSnapshotsRef.current.clear();
      for (const resolver of pendingAgentSnapshotsRef.current.values()) {
        resolver({ available: false, items: [] });
      }
      pendingAgentSnapshotsRef.current.clear();
      for (const resolver of pendingAgentActsRef.current.values()) {
        resolver({ ok: false, error: tCurrent("preview.unmounted") });
      }
      pendingAgentActsRef.current.clear();
    };
  }, [expectedOrigin, postToFrame]);

  useEffect(() => {
    postToFrame({ type: "set-selection-mode", enabled: selectionMode });
  }, [selectionMode, postToFrame]);

  const selectorsKey = (selectedSelectors ?? []).join("\u0000");
  useEffect(() => {
    void selectorsKey;
    postToFrame({ type: "set-selected-selectors", selectors: selectedSelectorsRef.current });
  }, [selectorsKey, postToFrame]);

  return (
    <iframe
      key={`${src}::${reloadNonce}`}
      ref={iframeRef}
      src={src}
      title={title}
      className={className}
      style={{ pointerEvents: interactive ? "auto" : "none" }}
      onLoad={() => {
        postToFrame({ type: "set-selection-mode", enabled: selectionModeRef.current });
        postToFrame({ type: "set-selected-selectors", selectors: selectedSelectorsRef.current });
        if (!isReadyNotifiedRef.current && fallbackTimerRef.current === null) {
          fallbackTimerRef.current = window.setTimeout(() => {
            fallbackTimerRef.current = null;
            if (!isReadyNotifiedRef.current) {
              isReadyNotifiedRef.current = true;
              callbacksRef.current.onReady?.();
            }
          }, 450);
        }
      }}
    />
  );
});
