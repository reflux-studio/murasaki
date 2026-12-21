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
import type { DomNodeSnapshot, RenderMode, RenderTarget } from "../../../shared/ipc-types";
import { shouldPostSetProps } from "./sandbox-props-sync";

export interface SandboxSelectedElement {
  selector: string;
  tagName?: string;
  componentName?: string;
  productComponentId?: string;
  textSnippet?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  clientBounds?: { x: number; y: number; width: number; height: number };
  dataSource?: string;
  debugStack?: string;
  computedStyles?: Record<string, string>;
  domSnippet?: string;
  append?: boolean;
}

export interface SandboxHostKeyEvent {
  phase: "down" | "up";
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat: boolean;
}

export interface SandboxHostWheelEvent {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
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

export interface SandboxRendererHandle {
  reload: () => void;
  reloadCss: () => void;
  setProps: (props: Record<string, unknown>) => void;
  tourHighlight: (ref: string, narrate?: string) => void;
  tourClear: () => void;
  collectDomSnapshot: () => Promise<DomNodeSnapshot[]>;
  agentSnapshot: () => Promise<{ available: boolean; items: AgentSnapshotItem[]; error?: string }>;
  agentAct: (steps: AgentActStep[]) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
  highlightDiff: (diff: { added: string[]; modified: string[]; removed: string[] }) => void;
  clearDiffHighlights: () => void;
  scrollTo: (scrollY: number) => void;
}

export type SandboxInteractionMode = "off" | "inspect" | "comment";

export interface SandboxCommentRegion {
  xPercent: number;
  yPercent: number;
  widthPercent: number;
  heightPercent: number;
  bounds?: { x: number; y: number; width: number; height: number };
  clientBounds?: { x: number; y: number; width: number; height: number };
}

export interface SandboxCommentAnchorRect {
  visible: boolean;
  inViewport: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
}

export interface SandboxRendererProps {
  /** Preview server base URL (e.g. http://127.0.0.1:PORT). */
  serverUrl?: string;
  /** RenderTarget (`{ file, export?, props? }`). Omit only when passing a raw `src` override. */
  target?: RenderTarget;
  /** Optional direct iframe URL override (e.g. Review Diff root route). */
  src?: string;
  /** Optional DS source layer (`local` or upstream `<dsId>`) for merged DS preview. */
  source?: string;
  /** Optional App id (`workspace.json#apps[].id`) for strict per-app token isolation. */
  appId?: string;
  mode?: RenderMode;
  title: string;
  label?: string;
  selectionMode?: boolean;
  interactionMode?: SandboxInteractionMode;
  selectedSelectors?: string[];
  commentSelectedSelector?: string | null;
  /** Freeze CSS/WAAPI/rAF/timers inside the iframe during human attention (D19). */
  frozen?: boolean;
  /** Element comment anchors to live-track inside the iframe (D18). */
  commentAnchors?: Array<{ id: string; selector: string }>;
  interactive?: boolean;
  className?: string;
  onReady?: () => void;
  onSelectElement?: (payload: SandboxSelectedElement) => void;
  onCommentElement?: (payload: SandboxSelectedElement) => void;
  onCommentRegion?: (payload: SandboxCommentRegion) => void;
  onCommentAnchorRects?: (rects: Record<string, SandboxCommentAnchorRect>) => void;
  onConsoleError?: (message: string) => void;
  onRenderError?: (payload: { file: string; error: string }) => void;
  onRequestAgentFix?: (payload: { file: string; error: string }) => void;
  onTourStepError?: (payload: { ref: string; message: string }) => void;
  onNavigate?: (payload: {
    to: string;
    props?: Record<string, unknown>;
    replace?: boolean;
  }) => void;
  onNavigateBack?: () => void;
  onNavigateIntent?: (payload: {
    to: string;
    props?: Record<string, unknown>;
    fromFile?: string;
  }) => void;
  onScroll?: (scrollY: number) => void;
  onHostKey?: (event: SandboxHostKeyEvent) => void;
  onHostWheel?: (event: SandboxHostWheelEvent) => void;
}

function buildRenderUrl(
  serverUrl: string,
  file: string,
  exportName: string | undefined,
  mode: RenderMode,
  label?: string,
  title?: string,
  source?: string,
  appId?: string,
): string {
  const params = new URLSearchParams();
  params.set("file", file);
  if (exportName) params.set("export", exportName);
  params.set("mode", mode);
  if (label) params.set("label", label);
  if (title) params.set("title", title);
  if (source) params.set("source", source);
  if (appId) params.set("appId", appId);
  return `${serverUrl.replace(/\/+$/, "")}/__murasaki/render?${params.toString()}`;
}

/**
 * Single universal isolated iframe sandbox renderer shared across Canvas frames,
 * Present Mode, Design System components/patterns/exemplars, and Review Diff (ADR-0005).
 *
 * Keeps the iframe URL stable across live `props` changes, streaming updates via
 * origin-verified `postMessage` so open drawers/dialogs and state never flash or reset.
 */
export const SandboxRenderer = forwardRef<SandboxRendererHandle, SandboxRendererProps>(
  function SandboxRenderer(
    {
      serverUrl,
      target,
      src: rawSrc,
      source,
      appId,
      mode = "canvas",
      title,
      label,
      selectionMode = false,
      interactionMode,
      selectedSelectors,
      commentSelectedSelector,
      frozen = false,
      commentAnchors,
      interactive = true,
      className,
      onReady,
      onSelectElement,
      onCommentElement,
      onCommentRegion,
      onCommentAnchorRects,
      onConsoleError,
      onRenderError,
      onRequestAgentFix,
      onTourStepError,
      onNavigate,
      onNavigateBack,
      onNavigateIntent,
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

    const livePropsRef = useRef<Record<string, unknown>>(target?.props ?? {});
    if (target !== undefined) {
      livePropsRef.current = target.props ?? {};
    }
    const hasManagedTargetRef = useRef(target !== undefined);
    hasManagedTargetRef.current = target !== undefined;

    const modeRef = useRef<RenderMode>(mode);
    modeRef.current = mode;

    const effectiveInteractionMode: SandboxInteractionMode =
      interactionMode ?? (selectionMode ? "inspect" : "off");

    const interactionModeRef = useRef<SandboxInteractionMode>(effectiveInteractionMode);
    interactionModeRef.current = effectiveInteractionMode;

    const selectedSelectorsRef = useRef<string[]>(selectedSelectors ?? []);
    selectedSelectorsRef.current = selectedSelectors ?? [];

    const commentSelectedSelectorRef = useRef<string | null>(commentSelectedSelector ?? null);
    commentSelectedSelectorRef.current = commentSelectedSelector ?? null;

    const frozenRef = useRef<boolean>(frozen);
    frozenRef.current = frozen;

    const commentAnchorsRef = useRef<Array<{ id: string; selector: string }>>(commentAnchors ?? []);
    commentAnchorsRef.current = commentAnchors ?? [];

    const callbacksRef = useRef({
      onReady,
      onSelectElement,
      onCommentElement,
      onCommentRegion,
      onCommentAnchorRects,
      onConsoleError,
      onRenderError,
      onRequestAgentFix,
      onTourStepError,
      onNavigate,
      onNavigateBack,
      onNavigateIntent,
      onScroll,
      onHostKey,
      onHostWheel,
    });
    callbacksRef.current = {
      onReady,
      onSelectElement,
      onCommentElement,
      onCommentRegion,
      onCommentAnchorRects,
      onConsoleError,
      onRenderError,
      onRequestAgentFix,
      onTourStepError,
      onNavigate,
      onNavigateBack,
      onNavigateIntent,
      onScroll,
      onHostKey,
      onHostWheel,
    };

    const targetFile = target?.file;
    const targetExport = target?.export;

    // Stable base iframe URL: intentionally excludes `target.props` so prop toggles update live via postMessage
    const resolvedBaseSrc = useMemo(() => {
      if (rawSrc) return rawSrc;
      if (serverUrl && targetFile) {
        return buildRenderUrl(
          serverUrl,
          targetFile,
          targetExport,
          mode,
          label,
          title,
          source,
          appId,
        );
      }
      return "";
    }, [rawSrc, serverUrl, targetFile, targetExport, mode, label, title, source, appId]);

    const expectedOrigin = useMemo(() => {
      if (!resolvedBaseSrc) return "";
      try {
        return new URL(resolvedBaseSrc).origin;
      } catch {
        return "";
      }
    }, [resolvedBaseSrc]);

    const postToFrame = useCallback(
      (payload: Record<string, unknown>) => {
        const targetWindow = iframeRef.current?.contentWindow;
        if (!targetWindow || !expectedOrigin) return;
        targetWindow.postMessage({ source: "murasaki-host", ...payload }, expectedOrigin);
      },
      [expectedOrigin],
    );

    const syncRuntimeState = useCallback(() => {
      // Direct `src` mounts (e.g. built-in DsLanguageBoard) receive their initial props from the
      // generated HTML shell; never overwrite them with an empty set-props payload.
      if (shouldPostSetProps(hasManagedTargetRef.current, livePropsRef.current)) {
        postToFrame({ type: "set-props", props: livePropsRef.current });
      }
      postToFrame({ type: "set-mode", mode: modeRef.current });
      postToFrame({ type: "set-interaction-mode", mode: interactionModeRef.current });
      postToFrame({
        type: "set-comment-selected-selector",
        selector: commentSelectedSelectorRef.current,
      });
      postToFrame({ type: "set-selected-selectors", selectors: selectedSelectorsRef.current });
      postToFrame({ type: "set-frozen", frozen: frozenRef.current });
      postToFrame({ type: "set-comment-anchors", anchors: commentAnchorsRef.current });
    }, [postToFrame]);

    useImperativeHandle(
      ref,
      () => ({
        reload: () => {
          isReadyNotifiedRef.current = false;
          setReloadNonce((n) => n + 1);
        },
        reloadCss: () => {
          postToFrame({ type: "css-reload" });
        },
        setProps: (props) => {
          livePropsRef.current = props;
          if (shouldPostSetProps(hasManagedTargetRef.current, props)) {
            postToFrame({ type: "set-props", props });
          }
        },
        tourHighlight: (ref, narrate) => {
          postToFrame({
            type: "tour-highlight",
            ref,
            ...(narrate ? { narrate } : {}),
          });
        },
        tourClear: () => {
          postToFrame({ type: "tour-clear" });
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
              { source: "murasaki-host", type: "collect-dom-snapshot", requestId },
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
              { source: "murasaki-host", type: "agent-snapshot", requestId },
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
              { source: "murasaki-host", type: "agent-act", requestId, steps },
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

    const fallbackTimerRef = useRef<number | null>(null);
    useEffect(() => {
      void resolvedBaseSrc;
      void reloadNonce;
      isReadyNotifiedRef.current = false;
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    }, [resolvedBaseSrc, reloadNonce]);

    // Stream live props updates via postMessage without reloading the iframe
    const hasManagedTarget = target !== undefined;
    const propsKey = JSON.stringify(target?.props ?? {});
    useEffect(() => {
      void propsKey;
      if (hasManagedTarget) {
        postToFrame({ type: "set-props", props: livePropsRef.current });
      }
    }, [propsKey, postToFrame, hasManagedTarget]);

    useEffect(() => {
      postToFrame({ type: "set-mode", mode });
    }, [mode, postToFrame]);

    useEffect(() => {
      postToFrame({ type: "set-interaction-mode", mode: effectiveInteractionMode });
    }, [effectiveInteractionMode, postToFrame]);

    useEffect(() => {
      postToFrame({
        type: "set-comment-selected-selector",
        selector: commentSelectedSelector ?? null,
      });
    }, [commentSelectedSelector, postToFrame]);

    const selectorsKey = JSON.stringify(selectedSelectors ?? []);
    useEffect(() => {
      void selectorsKey;
      postToFrame({ type: "set-selected-selectors", selectors: selectedSelectorsRef.current });
    }, [selectorsKey, postToFrame]);

    useEffect(() => {
      postToFrame({ type: "set-frozen", frozen });
    }, [frozen, postToFrame]);

    const anchorsKey = JSON.stringify(commentAnchors ?? []);
    useEffect(() => {
      void anchorsKey;
      postToFrame({ type: "set-comment-anchors", anchors: commentAnchorsRef.current });
    }, [anchorsKey, postToFrame]);

    // Allow host capture pipeline (canvas-slice) to temporarily hide inspect overlay before captureCrop (D12)
    useEffect(() => {
      const onOverlayVisible = (ev: Event) => {
        const visible = (ev as CustomEvent<{ visible?: boolean }>).detail?.visible !== false;
        postToFrame({ type: "set-overlay-visible", visible });
      };
      window.addEventListener("murasaki:set-overlay-visible", onOverlayVisible);
      return () => {
        window.removeEventListener("murasaki:set-overlay-visible", onOverlayVisible);
      };
    }, [postToFrame]);

    useEffect(() => {
      if (!expectedOrigin) return;

      const handleMessage = (event: MessageEvent) => {
        const frameWin = iframeRef.current?.contentWindow;
        if (!frameWin || event.source !== frameWin || event.origin !== expectedOrigin) {
          return;
        }
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== "object" || data.source !== "murasaki-preview") {
          return;
        }

        switch (data.type) {
          case "ready":
          case "stage-ready": {
            if (fallbackTimerRef.current !== null) {
              window.clearTimeout(fallbackTimerRef.current);
              fallbackTimerRef.current = null;
            }
            syncRuntimeState();
            if (!isReadyNotifiedRef.current) {
              isReadyNotifiedRef.current = true;
              callbacksRef.current.onReady?.();
            }
            break;
          }
          case "select": {
            if (data.payload && typeof data.payload === "object") {
              const rawPayload = data.payload as SandboxSelectedElement;
              const iframeEl = iframeRef.current;
              const iframeRect = iframeEl?.getBoundingClientRect();
              let clientBounds: { x: number; y: number; width: number; height: number } | undefined;
              if (iframeEl && iframeRect && rawPayload.bounds) {
                const logicalW = iframeEl.clientWidth || iframeRect.width || 1;
                const logicalH = iframeEl.clientHeight || iframeRect.height || 1;
                const scaleX = iframeRect.width / logicalW;
                const scaleY = iframeRect.height / logicalH;
                clientBounds = {
                  x: iframeRect.left + rawPayload.bounds.x * scaleX,
                  y: iframeRect.top + rawPayload.bounds.y * scaleY,
                  width: rawPayload.bounds.width * scaleX,
                  height: rawPayload.bounds.height * scaleY,
                };
              }
              callbacksRef.current.onSelectElement?.({
                ...rawPayload,
                ...(clientBounds ? { clientBounds } : {}),
              });
            }
            break;
          }
          case "comment-element": {
            const rawPayload = data.payload as SandboxSelectedElement | undefined;
            if (rawPayload && typeof rawPayload.selector === "string") {
              const iframeRect = iframeRef.current?.getBoundingClientRect();
              const logicalW = iframeRef.current?.offsetWidth || 0;
              const logicalH = iframeRef.current?.offsetHeight || 0;
              let clientBounds: SandboxSelectedElement["clientBounds"];
              if (iframeRect && logicalW > 0 && logicalH > 0 && rawPayload.bounds) {
                const scaleX = iframeRect.width / logicalW;
                const scaleY = iframeRect.height / logicalH;
                clientBounds = {
                  x: iframeRect.left + rawPayload.bounds.x * scaleX,
                  y: iframeRect.top + rawPayload.bounds.y * scaleY,
                  width: rawPayload.bounds.width * scaleX,
                  height: rawPayload.bounds.height * scaleY,
                };
              }
              callbacksRef.current.onCommentElement?.({
                ...rawPayload,
                ...(clientBounds ? { clientBounds } : {}),
              });
            }
            break;
          }
          case "comment-region": {
            const rawPayload = data.payload as SandboxCommentRegion | undefined;
            if (rawPayload && typeof rawPayload.xPercent === "number") {
              const iframeRect = iframeRef.current?.getBoundingClientRect();
              const logicalW = iframeRef.current?.offsetWidth || 0;
              const logicalH = iframeRef.current?.offsetHeight || 0;
              let clientBounds: SandboxCommentRegion["clientBounds"];
              if (iframeRect && logicalW > 0 && logicalH > 0 && rawPayload.bounds) {
                const scaleX = iframeRect.width / logicalW;
                const scaleY = iframeRect.height / logicalH;
                clientBounds = {
                  x: iframeRect.left + rawPayload.bounds.x * scaleX,
                  y: iframeRect.top + rawPayload.bounds.y * scaleY,
                  width: rawPayload.bounds.width * scaleX,
                  height: rawPayload.bounds.height * scaleY,
                };
              }
              callbacksRef.current.onCommentRegion?.({
                ...rawPayload,
                ...(clientBounds ? { clientBounds } : {}),
              });
            }
            break;
          }
          case "comment-anchor-rects": {
            if (data.rects && typeof data.rects === "object") {
              callbacksRef.current.onCommentAnchorRects?.(
                data.rects as Record<string, SandboxCommentAnchorRect>,
              );
            }
            break;
          }
          case "console-error": {
            if (typeof data.message === "string") {
              callbacksRef.current.onConsoleError?.(data.message);
            }
            break;
          }
          case "render-error": {
            if (typeof data.file === "string" && typeof data.error === "string") {
              callbacksRef.current.onRenderError?.({ file: data.file, error: data.error });
            }
            break;
          }
          case "request-agent-fix": {
            if (typeof data.file === "string" && typeof data.error === "string") {
              callbacksRef.current.onRequestAgentFix?.({ file: data.file, error: data.error });
            }
            break;
          }
          case "step-error": {
            if (typeof data.ref === "string") {
              callbacksRef.current.onTourStepError?.({
                ref: data.ref,
                message:
                  typeof data.message === "string"
                    ? data.message
                    : `Tour target "${data.ref}" was not found.`,
              });
            }
            break;
          }
          case "navigate": {
            if (typeof data.to === "string") {
              callbacksRef.current.onNavigate?.({
                to: data.to,
                props:
                  data.props && typeof data.props === "object"
                    ? (data.props as Record<string, unknown>)
                    : undefined,
                replace: Boolean(data.replace),
              });
            }
            break;
          }
          case "navigate-back": {
            callbacksRef.current.onNavigateBack?.();
            break;
          }
          case "navigate-intent": {
            if (typeof data.to === "string") {
              callbacksRef.current.onNavigateIntent?.({
                to: data.to,
                props:
                  data.props && typeof data.props === "object"
                    ? (data.props as Record<string, unknown>)
                    : undefined,
                fromFile: typeof data.fromFile === "string" ? data.fromFile : undefined,
              });
            }
            break;
          }
          case "scroll": {
            if (typeof data.scrollY === "number") {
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
          case "host-key": {
            callbacksRef.current.onHostKey?.({
              phase: data.phase === "up" ? "up" : "down",
              code: typeof data.code === "string" ? data.code : "",
              key: typeof data.key === "string" ? data.key : "",
              metaKey: Boolean(data.metaKey),
              ctrlKey: Boolean(data.ctrlKey),
              shiftKey: Boolean(data.shiftKey),
              altKey: Boolean(data.altKey),
              repeat: Boolean(data.repeat),
            });
            break;
          }
          case "host-wheel": {
            const localX = typeof data.clientX === "number" ? data.clientX : 0;
            const localY = typeof data.clientY === "number" ? data.clientY : 0;
            const iframeEl = iframeRef.current;
            const iframeRect = iframeEl?.getBoundingClientRect();
            const logicalW = iframeEl?.offsetWidth || 0;
            const logicalH = iframeEl?.offsetHeight || 0;
            const mappedX =
              iframeRect && logicalW > 0
                ? iframeRect.left + localX * (iframeRect.width / logicalW)
                : localX;
            const mappedY =
              iframeRect && logicalH > 0
                ? iframeRect.top + localY * (iframeRect.height / logicalH)
                : localY;
            callbacksRef.current.onHostWheel?.({
              deltaX: typeof data.deltaX === "number" ? data.deltaX : 0,
              deltaY: typeof data.deltaY === "number" ? data.deltaY : 0,
              ctrlKey: Boolean(data.ctrlKey),
              metaKey: Boolean(data.metaKey),
              altKey: Boolean(data.altKey),
              shiftKey: Boolean(data.shiftKey),
              clientX: mappedX,
              clientY: mappedY,
            });
            break;
          }
        }
      };

      window.addEventListener("message", handleMessage);
      return () => {
        window.removeEventListener("message", handleMessage);
      };
    }, [expectedOrigin, syncRuntimeState]);

    const effectiveSrc = useMemo(() => {
      if (!resolvedBaseSrc) return "";
      const url = new URL(resolvedBaseSrc);
      const initialProps = livePropsRef.current;
      if (initialProps && Object.keys(initialProps).length > 0) {
        url.searchParams.set("props", JSON.stringify(initialProps));
      }
      if (reloadNonce > 0) {
        url.searchParams.set("_reload", String(reloadNonce));
      }
      return url.toString();
    }, [resolvedBaseSrc, reloadNonce]);

    const handleLoad = () => {
      syncRuntimeState();
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null;
        syncRuntimeState();
        if (!isReadyNotifiedRef.current) {
          isReadyNotifiedRef.current = true;
          callbacksRef.current.onReady?.();
        }
      }, 250);
    };

    if (!effectiveSrc) {
      return (
        <div
          className={`flex h-full w-full items-center justify-center bg-muted/20 text-xs text-muted-foreground ${className ?? ""}`}
        >
          <span className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
        </div>
      );
    }

    return (
      <iframe
        ref={iframeRef}
        src={effectiveSrc}
        title={title}
        onLoad={handleLoad}
        className={`h-full w-full border-0 bg-white ${interactive ? "" : "pointer-events-none"} ${className ?? ""}`}
      />
    );
  },
);
