import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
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
}

export interface PreviewFrameHandle {
  reload: () => void;
  collectDomSnapshot: () => Promise<DomNodeSnapshot[]>;
  highlightDiff: (diff: { added: string[]; modified: string[]; removed: string[] }) => void;
  clearDiffHighlights: () => void;
  scrollTo: (scrollY: number) => void;
}

export interface PreviewFrameProps {
  src: string;
  title: string;
  selectionMode?: boolean;
  className?: string;
  onReady?: () => void;
  onSelectElement?: (payload: PreviewSelectedElement) => void;
  onConsoleError?: (message: string) => void;
  onScroll?: (scrollY: number) => void;
}

/**
 * Standard Chromium <iframe> preview surface communicating with Vite's /@palladio-bridge.js
 * plugin over origin-verified window.postMessage RPC (replacing legacy Electron <webview>).
 */
export const PreviewFrame = forwardRef<PreviewFrameHandle, PreviewFrameProps>(function PreviewFrame(
  {
    src,
    title,
    selectionMode = false,
    className,
    onReady,
    onSelectElement,
    onConsoleError,
    onScroll,
  },
  ref,
) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const isReadyNotifiedRef = useRef(false);
  const requestSeqRef = useRef(0);
  const pendingSnapshotsRef = useRef<Map<string, (nodes: DomNodeSnapshot[]) => void>>(new Map());

  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;

  const callbacksRef = useRef({ onReady, onSelectElement, onConsoleError, onScroll });
  callbacksRef.current = { onReady, onSelectElement, onConsoleError, onScroll };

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
      const iframeWindow = iframeRef.current?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) {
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
        case "dom-snapshot": {
          const reqId = typeof data.requestId === "string" ? data.requestId : "";
          const resolver = pendingSnapshotsRef.current.get(reqId);
          if (resolver) {
            pendingSnapshotsRef.current.delete(reqId);
            resolver(Array.isArray(data.nodes) ? (data.nodes as DomNodeSnapshot[]) : []);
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
    };
  }, [expectedOrigin, postToFrame]);

  useEffect(() => {
    postToFrame({ type: "set-selection-mode", enabled: selectionMode });
  }, [selectionMode, postToFrame]);

  return (
    <iframe
      key={`${src}::${reloadNonce}`}
      ref={iframeRef}
      src={src}
      title={title}
      className={className}
      onLoad={() => {
        postToFrame({ type: "set-selection-mode", enabled: selectionModeRef.current });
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
