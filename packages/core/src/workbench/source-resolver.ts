import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { type RawSourceMapInput, SourceMapConsumer } from "source-map-js";

export interface StackFrame {
  url: string;
  line: number;
  column: number;
  functionName?: string;
}

export interface SourceLocation {
  file: string;
  line: number;
  column?: number;
  approximate: boolean;
}

export interface SelectedElementAnchor {
  selector: string;
  tagName: string;
  componentName?: string;
  productComponentId?: string;
  sourceFile?: string;
  sourceLine?: number;
  sourceColumn?: number;
  textSnippet: string;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  debugStack?: string;
  sourceUrl?: string;
  compiledLine?: number;
  compiledColumn?: number;
}

export interface DomNodeSnapshot {
  selector: string;
  tagName: string;
  componentName?: string;
  text: string;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

const FRAME_WITH_FN = /^\s*at\s+(?<fn>.+?)\s+\((?<url>.+):(?<line>\d+):(?<col>\d+)\)\s*$/;
const FRAME_BARE = /^\s*at\s+(?:async\s+)?(?<url>\S.*):(?<line>\d+):(?<col>\d+)\s*$/;

const FRAMEWORK_URL_RE = new RegExp(
  [
    "^node:",
    "/node_modules/",
    "/\\.vite/deps/",
    "/@vite/",
    "/@react-refresh",
    "/@id/",
    "react-dom",
    "react[-_]jsx[-_](?:dev[-_])?runtime",
  ].join("|"),
);

const FRAMEWORK_FN_RE = /(?:^|\.)(?:jsxDEV|jsxs?|createElement|jsxWithValidation\w*)$/;

function stripQueryAndHash(raw: string): string {
  const qIndex = raw.indexOf("?");
  const hIndex = raw.indexOf("#");
  const cut = qIndex === -1 ? hIndex : hIndex === -1 ? qIndex : Math.min(qIndex, hIndex);
  return cut === -1 ? raw : raw.slice(0, cut);
}

/**
 * Parse a V8/React _debugStack trace into stack frames.
 */
export function parseReactDebugStack(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  for (const rawLine of stack.split("\n")) {
    const withFn = FRAME_WITH_FN.exec(rawLine);
    const bare = withFn ? null : FRAME_BARE.exec(rawLine);
    const groups = withFn?.groups ?? bare?.groups;
    const url = groups?.url?.trim();
    const line = Number(groups?.line);
    const column = Number(groups?.col);
    if (!url || !Number.isFinite(line) || !Number.isFinite(column)) {
      continue;
    }
    if (url.includes("eval at ") || url.includes("<anonymous>")) {
      continue;
    }
    const fnName = withFn?.groups?.fn?.replace(/^async\s+/, "").trim();
    frames.push({
      url,
      line,
      column,
      functionName: fnName,
    });
  }
  return frames;
}

export function isFrameworkStackFrame(frame: StackFrame): boolean {
  if (FRAMEWORK_URL_RE.test(frame.url)) {
    return true;
  }
  if (frame.functionName && FRAMEWORK_FN_RE.test(frame.functionName)) {
    return true;
  }
  return false;
}

/**
 * Normalize a browser Vite URL or filesystem path into a POSIX path relative to projectRoot.
 */
export function normalizeSourcePath(source: string, projectRoot: string): string | null {
  let clean = stripQueryAndHash(source.trim()).replace(/\\/g, "/");
  if (!clean) {
    return null;
  }

  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    try {
      const parsed = new URL(clean);
      clean = decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
  } else if (clean.startsWith("file://")) {
    try {
      const parsed = new URL(clean);
      clean = decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
  }

  if (clean.startsWith("/@fs/")) {
    clean = clean.slice("/@fs".length);
  }
  clean = clean
    .replace(/^\/s\/[^/]+\/__palladio\/module\//, "/")
    .replace(/^\/__palladio\/module\//, "/");

  const normalizedRoot = path.resolve(projectRoot).replace(/\\/g, "/");
  if (clean.startsWith(normalizedRoot)) {
    const rel = path.posix.normalize(clean.slice(normalizedRoot.length).replace(/^\/+/, ""));
    return rel.startsWith("..") ? null : rel;
  }

  const strippedLeading = clean.replace(/^\/+/, "");
  const candidateAbs = path.resolve(projectRoot, strippedLeading);
  const rel = path.relative(path.resolve(projectRoot), candidateAbs).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  return rel;
}

/**
 * Map a compiled/transpiled line+column back to original source using source-map-js.
 */
export function resolveSourceMapPosition(
  rawMapJson: string | RawSourceMapInput,
  compiledLine: number,
  compiledColumn: number,
  projectRoot?: string,
): SourceLocation | null {
  const parsedMap =
    typeof rawMapJson === "string" ? (JSON.parse(rawMapJson) as RawSourceMapInput) : rawMapJson;
  const consumer = new SourceMapConsumer(parsedMap);
  const original = consumer.originalPositionFor({
    line: Math.max(1, compiledLine),
    column: Math.max(0, compiledColumn - 1),
  });

  if (!original.source || original.line === null) {
    return null;
  }

  const normalized = projectRoot
    ? (normalizeSourcePath(original.source, projectRoot) ?? original.source.replace(/\\/g, "/"))
    : original.source.replace(/\\/g, "/");

  return {
    file: normalized,
    line: original.line,
    column: original.column !== null ? original.column + 1 : undefined,
    approximate: false,
  };
}

/**
 * Resolve a browser-captured selected element anchor to exact workspace file:line location,
 * using deterministic source hints, Vite source maps, or React _debugStack frames.
 */
export async function resolveElementToWorkspaceSource(
  projectRoot: string,
  payload: {
    selector: string;
    tagName?: string;
    componentName?: string;
    productComponentId?: string;
    textSnippet?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    dataSource?: string;
    debugStack?: string;
    rawSourceMap?: string | RawSourceMapInput;
  },
): Promise<SelectedElementAnchor> {
  const anchor: SelectedElementAnchor = {
    selector: payload.selector,
    tagName: payload.tagName ?? "div",
    componentName: payload.componentName,
    productComponentId: payload.productComponentId,
    textSnippet: payload.textSnippet ?? "",
    bounds: payload.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
    debugStack: payload.debugStack,
  };

  if (payload.dataSource) {
    const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(payload.dataSource.trim());
    if (match?.[1] && match[2]) {
      const normalized = normalizeSourcePath(match[1], projectRoot);
      if (normalized) {
        anchor.sourceFile = normalized;
        anchor.sourceLine = Number(match[2]);
        anchor.sourceColumn = match[3] ? Number(match[3]) : undefined;
        return anchor;
      }
    }
  }

  if (payload.debugStack) {
    const frames = parseReactDebugStack(payload.debugStack).filter(
      (f) => !isFrameworkStackFrame(f),
    );
    const firstFrame = frames[0];
    if (firstFrame) {
      anchor.sourceUrl = firstFrame.url;
      anchor.compiledLine = firstFrame.line;
      anchor.compiledColumn = firstFrame.column;

      if (payload.rawSourceMap) {
        const mapped = resolveSourceMapPosition(
          payload.rawSourceMap,
          firstFrame.line,
          firstFrame.column,
          projectRoot,
        );
        if (mapped) {
          anchor.sourceFile = mapped.file;
          anchor.sourceLine = mapped.line;
          anchor.sourceColumn = mapped.column;
          return anchor;
        }
      }
    }

    // Walk frames until we hit the nearest file inside the editable workspace (e.g. a Page calling @ds/shadcn-ui/button)
    for (const frame of frames) {
      const normalized = normalizeSourcePath(frame.url, projectRoot);
      if (normalized && existsSync(path.join(projectRoot, normalized))) {
        anchor.sourceUrl = frame.url;
        anchor.sourceFile = normalized;
        anchor.sourceLine = frame.line;
        anchor.sourceColumn = frame.column;
        return anchor;
      }
    }

    // Fallback: label out-of-tree read-only DS store frames clearly
    if (firstFrame) {
      const dsMatch = /\/__palladio\/ds\/([^/]+)\/(.+)$/.exec(stripQueryAndHash(firstFrame.url));
      if (dsMatch?.[1] && dsMatch[2]) {
        anchor.sourceFile = `@ds/${decodeURIComponent(dsMatch[1])}/${dsMatch[2]}`;
        anchor.sourceLine = firstFrame.line;
        anchor.sourceColumn = firstFrame.column;
        return anchor;
      }
    }
  }

  // Final deterministic fallback: resolve local Product Component, or bound upstream @ds package ref
  if (payload.productComponentId) {
    const pascal = payload.productComponentId
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("");
    for (const compRel of [
      `design-system/code/react/${pascal}.tsx`,
      `src/components/${pascal}.tsx`,
    ]) {
      if (existsSync(path.join(projectRoot, compRel))) {
        const content = await readFile(path.join(projectRoot, compRel), "utf8").catch(() => "");
        anchor.sourceFile = compRel;
        anchor.sourceLine = content ? 1 : undefined;
        return anchor;
      }
    }

    const manifestPath = path.join(projectRoot, "palladio.project.json");
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
          designSystems?: Array<{ id: string }>;
          designSystem?: { id: string };
        };
        const primaryDs = manifest.designSystems?.[0] ?? manifest.designSystem;
        if (primaryDs?.id) {
          anchor.sourceFile = `@ds/${primaryDs.id}/${pascal}.tsx`;
          anchor.sourceLine = 1;
        }
      } catch {
        // Ignore malformed manifest during fallback lookup
      }
    }
  }

  return anchor;
}

/**
 * Self-contained browser script injected into Electron <webview> or Playwright pages to enable:
 * - Interactive element hover & click selection with React Fiber / _debugStack inspection
 * - Non-invasive Diff node highlight overlays for V1/V2 review
 * - Structured DOM node snapshots for deterministic DOM diff computation
 */
export function createInspectorOverlayScript(options: { selectionEnabled?: boolean } = {}): string {
  const initialSelection = options.selectionEnabled ? "true" : "false";
  return `(() => {
  if (window.__palladioInspector) {
    window.__palladioInspector.setSelectionMode(${initialSelection});
    return true;
  }

  let selectionEnabled = ${initialSelection};
  let selectedSelectors = [];
  const pendingSelections = [];

  const hoverBox = document.createElement("div");
  hoverBox.setAttribute("data-palladio-overlay", "hover");
  Object.assign(hoverBox.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483645",
    border: "1.5px solid #0D99FF",
    background: "rgba(13, 153, 255, 0.08)",
    borderRadius: "3px",
    display: "none",
    boxSizing: "border-box",
  });

  const hoverLabel = document.createElement("div");
  hoverLabel.setAttribute("data-palladio-overlay", "hover-label");
  Object.assign(hoverLabel.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483646",
    background: "#0D99FF",
    color: "#ffffff",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: "11px",
    fontWeight: "500",
    padding: "2px 6px",
    borderRadius: "3px",
    display: "none",
    whiteSpace: "nowrap",
    boxShadow: "0 1px 3px rgba(0, 0, 0, 0.16)",
  });

  const selectionContainer = document.createElement("div");
  selectionContainer.setAttribute("data-palladio-overlay", "selection-container");
  Object.assign(selectionContainer.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483645",
  });

  const diffContainer = document.createElement("div");
  diffContainer.setAttribute("data-palladio-overlay", "diff-container");
  Object.assign(diffContainer.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483644",
  });

  function ensureOverlaysMounted() {
    if (!document.body) return;
    if (!selectionContainer.isConnected) document.body.appendChild(selectionContainer);
    if (!hoverBox.isConnected) document.body.appendChild(hoverBox);
    if (!hoverLabel.isConnected) document.body.appendChild(hoverLabel);
    if (!diffContainer.isConnected) document.body.appendChild(diffContainer);
  }

  function renderSelectedOutlines() {
    ensureOverlaysMounted();
    selectionContainer.innerHTML = "";
    if (!selectionEnabled || selectedSelectors.length === 0) return;
    for (const selector of selectedSelectors) {
      let el = null;
      try {
        el = document.querySelector(selector);
      } catch {
        el = null;
      }
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) continue;
      const box = document.createElement("div");
      box.setAttribute("data-palladio-overlay", "selected-item");
      box.setAttribute("data-palladio-selected-selector", selector);
      Object.assign(box.style, {
        position: "fixed",
        left: rect.left + "px",
        top: rect.top + "px",
        width: Math.max(4, rect.width) + "px",
        height: Math.max(4, rect.height) + "px",
        border: "2px solid #0D99FF",
        background: "rgba(13, 153, 255, 0.06)",
        borderRadius: "3px",
        boxSizing: "border-box",
      });
      selectionContainer.appendChild(box);
    }
  }

  function findReactFiber(el) {
    if (!el) return null;
    for (const key of Object.keys(el)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
        return el[key];
      }
    }
    return null;
  }

  function extractReactMeta(el) {
    let fiber = findReactFiber(el);
    let componentName;
    let debugStack;
    let dataSource;

    if (el.getAttribute && el.getAttribute("data-palladio-source")) {
      dataSource = el.getAttribute("data-palladio-source");
    }

    const compEl = el.closest ? el.closest("[data-palladio-component]") : null;
    const productComponentId = compEl?.getAttribute("data-palladio-component") || undefined;

    while (fiber) {
      if (!debugStack && fiber._debugStack && typeof fiber._debugStack.stack === "string") {
        debugStack = fiber._debugStack.stack;
      }
      if (!debugStack && fiber._debugSource && fiber._debugSource.fileName) {
        dataSource = fiber._debugSource.fileName + ":" + (fiber._debugSource.lineNumber || 1);
      }
      const type = fiber.type;
      if (!componentName && (typeof type === "function" || (type && typeof type === "object"))) {
        const name = type.displayName || type.name;
        if (name && /^[A-Z]/.test(name)) {
          componentName = name;
        }
      }
      if (componentName && (debugStack || dataSource)) {
        break;
      }
      fiber = fiber.return;
    }

    return { componentName, productComponentId, debugStack, dataSource };
  }

  function buildSelector(el) {
    if (!(el instanceof Element)) return "body";
    if (el.id) return "#" + CSS.escape(el.id);
    const comp = el.getAttribute("data-palladio-component");
    if (comp) {
      const variant = el.getAttribute("data-variant");
      if (variant) {
        return '[data-palladio-component="' + comp + '"][data-variant="' + variant + '"]';
      }
      return '[data-palladio-component="' + comp + '"]';
    }
    const pageAttr = el.getAttribute("data-palladio-page");
    if (pageAttr) {
      return '[data-palladio-page="' + pageAttr + '"]';
    }

    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      let part = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(cur) + 1) + ")";
        }
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(" > ");
  }

  function inspectDomElement(el) {
    const rect = el.getBoundingClientRect();
    const meta = extractReactMeta(el);
    return {
      selector: buildSelector(el),
      tagName: el.tagName.toLowerCase(),
      componentName: meta.componentName || (meta.productComponentId ? meta.productComponentId : undefined),
      productComponentId: meta.productComponentId,
      dataSource: meta.dataSource,
      debugStack: meta.debugStack,
      textSnippet: (el.textContent || "").trim().slice(0, 120),
      bounds: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }

  function isOverlayEl(el) {
    return el && el.closest && !!el.closest("[data-palladio-overlay]");
  }

  document.addEventListener("mousemove", (event) => {
    if (!selectionEnabled) return;
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    ensureOverlaysMounted();
    const rect = target.getBoundingClientRect();
    const meta = extractReactMeta(target);
    const labelText = meta.productComponentId
      ? "<" + meta.productComponentId + ">"
      : meta.componentName
        ? "<" + meta.componentName + ">"
        : target.tagName.toLowerCase();

    Object.assign(hoverBox.style, {
      display: "block",
      left: rect.left + "px",
      top: rect.top + "px",
      width: Math.max(4, rect.width) + "px",
      height: Math.max(4, rect.height) + "px",
    });
    hoverLabel.textContent = labelText;
    Object.assign(hoverLabel.style, {
      display: "block",
      left: Math.max(4, rect.left) + "px",
      top: Math.max(4, rect.top - 22) + "px",
    });
  }, true);

  document.addEventListener("mouseleave", () => {
    hoverBox.style.display = "none";
    hoverLabel.style.display = "none";
  });

  document.addEventListener("mousedown", (event) => {
    if (!selectionEnabled) return;
    if (event.button === 1) return;
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    event.preventDefault();
  }, true);

  document.addEventListener("click", (event) => {
    if (!selectionEnabled) return;
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    event.preventDefault();
    event.stopPropagation();

    const payload = {
      ...inspectDomElement(target),
      append: Boolean(event.shiftKey || event.metaKey || event.ctrlKey),
    };
    window.__palladioLastSelection = payload;
    pendingSelections.push(payload);
    window.dispatchEvent(new CustomEvent("palladio:select", { detail: payload }));
    console.debug("__PALLADIO_SELECT__:" + JSON.stringify(payload));
  }, true);

  let outlineSyncRaf = false;
  const scheduleOutlineSync = () => {
    if (outlineSyncRaf || selectedSelectors.length === 0) return;
    outlineSyncRaf = true;
    window.requestAnimationFrame(() => {
      outlineSyncRaf = false;
      renderSelectedOutlines();
    });
  };
  window.addEventListener("scroll", scheduleOutlineSync, { passive: true });
  window.addEventListener("resize", scheduleOutlineSync, { passive: true });

  window.__palladioInspector = {
    isSelectionMode() {
      return selectionEnabled;
    },
    setSelectionMode(enabled) {
      selectionEnabled = !!enabled;
      if (!selectionEnabled) {
        hoverBox.style.display = "none";
        hoverLabel.style.display = "none";
        selectionContainer.innerHTML = "";
      } else {
        renderSelectedOutlines();
      }
      return selectionEnabled;
    },
    setSelectedSelectors(selectors) {
      selectedSelectors = Array.isArray(selectors)
        ? selectors.filter((item) => typeof item === "string" && item.length > 0)
        : [];
      renderSelectedOutlines();
      return selectedSelectors.length;
    },
    consumePendingSelections() {
      const copy = pendingSelections.slice();
      pendingSelections.length = 0;
      return copy;
    },
    inspectSelector(selector) {
      const el = document.querySelector(selector);
      return el ? inspectDomElement(el) : null;
    },
    collectDomSnapshot() {
      const root = document.getElementById("root") || document.body;
      if (!root) return [];
      const nodes = [];
      const seenSelectors = new Set();
      const all = [root, ...Array.from(root.querySelectorAll("*"))];
      for (const el of all) {
        if (isOverlayEl(el)) continue;
        const selector = buildSelector(el);
        if (seenSelectors.has(selector)) continue;
        seenSelectors.add(selector);
        const rect = el.getBoundingClientRect();
        const meta = extractReactMeta(el);
        nodes.push({
          selector,
          tagName: el.tagName.toLowerCase(),
          componentName: meta.productComponentId || meta.componentName,
          text: (el.textContent || "").trim().slice(0, 140),
          bounds: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        });
      }
      return nodes;
    },
    highlightDiff(diff) {
      ensureOverlaysMounted();
      diffContainer.innerHTML = "";
      const entries = [
        ...(diff?.added || []).map((selector) => ({ selector, kind: "added", color: "#16a34a" })),
        ...(diff?.modified || []).map((selector) => ({ selector, kind: "modified", color: "#d97706" })),
        ...(diff?.removed || []).map((selector) => ({ selector, kind: "removed", color: "#dc2626" })),
      ];
      for (const item of entries) {
        const el = document.querySelector(item.selector);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const box = document.createElement("div");
        box.setAttribute("data-palladio-overlay", "diff-item");
        box.setAttribute("data-palladio-diff-kind", item.kind);
        box.setAttribute("data-palladio-diff-selector", item.selector);
        Object.assign(box.style, {
          position: "fixed",
          left: rect.left + "px",
          top: rect.top + "px",
          width: Math.max(6, rect.width) + "px",
          height: Math.max(6, rect.height) + "px",
          border: "2px dashed " + item.color,
          background: item.kind === "added" ? "rgba(22, 163, 74, 0.08)" : item.kind === "modified" ? "rgba(217, 119, 6, 0.08)" : "rgba(220, 38, 38, 0.08)",
          borderRadius: "4px",
        });
        diffContainer.appendChild(box);
      }
      return diffContainer.children.length;
    },
    clearDiffHighlights() {
      diffContainer.innerHTML = "";
    },
  };
  return true;
})();`;
}

/**
 * Runtime script served by Vite's /@palladio-bridge.js middleware plugin for embedded
 * <iframe> previews. Attaches inspector overlays plus typed postMessage host <-> preview RPC.
 */
export function createPreviewBridgeScript(): string {
  return `${createInspectorOverlayScript({ selectionEnabled: false })}
(() => {
  if (window.__palladioBridgeInstalled) {
    return;
  }
  window.__palladioBridgeInstalled = true;

  const postToHost = (payload) => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: "palladio-preview", ...payload }, "*");
      }
    } catch {
      // Ignore detached parent frame errors
    }
  };

  const formatArg = (arg) => {
    if (arg instanceof Error) {
      return arg.stack || arg.message;
    }
    if (typeof arg === "string") {
      return arg;
    }
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  };

  const origConsoleError = console.error.bind(console);
  console.error = (...args) => {
    origConsoleError(...args);
    postToHost({ type: "console-error", message: args.map(formatArg).join(" ") });
  };

  window.addEventListener("error", (event) => {
    const errText = event.error ? formatArg(event.error) : event.message;
    postToHost({ type: "console-error", message: errText || "Uncaught error in preview frame" });
  });

  window.addEventListener("unhandledrejection", (event) => {
    postToHost({
      type: "console-error",
      message: "Unhandled rejection: " + formatArg(event.reason),
    });
  });

  window.addEventListener("palladio:select", (event) => {
    postToHost({ type: "select", payload: event.detail });
  });

  const shouldForwardHostKey = (event) => {
    const key = (event.key || "").toLowerCase();
    if (event.code === "Space" || event.key === "Escape") return true;
    if (event.metaKey || event.ctrlKey) {
      return key === "k" || key === "," || key === "z" || key === "=" || key === "+" || key === "-" || key === "0";
    }
    return key === "v" || key === "h" || key === "c";
  };

  window.addEventListener(
    "keydown",
    (event) => {
      if (!window.__palladioInspector?.isSelectionMode?.()) return;
      if (!shouldForwardHostKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      postToHost({
        type: "host-key",
        phase: "down",
        code: event.code,
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        repeat: event.repeat,
      });
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (event) => {
      if (!window.__palladioInspector?.isSelectionMode?.()) return;
      if (event.code !== "Space") return;
      event.preventDefault();
      event.stopPropagation();
      postToHost({
        type: "host-key",
        phase: "up",
        code: event.code,
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        repeat: false,
      });
    },
    true,
  );

  window.addEventListener(
    "wheel",
    (event) => {
      if (!window.__palladioInspector?.isSelectionMode?.()) return;
      event.preventDefault();
      postToHost({
        type: "host-wheel",
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    },
    { passive: false, capture: true },
  );

  let scrollRafPending = false;
  window.addEventListener(
    "scroll",
    () => {
      if (scrollRafPending) return;
      scrollRafPending = true;
      window.requestAnimationFrame(() => {
        scrollRafPending = false;
        postToHost({ type: "scroll", scrollY: window.scrollY });
      });
    },
    { passive: true },
  );

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.source !== "palladio-host") return;
    const inspector = window.__palladioInspector;
    switch (msg.type) {
      case "set-selection-mode":
        inspector?.setSelectionMode(!!msg.enabled);
        break;
      case "set-selected-selectors":
        inspector?.setSelectedSelectors?.(Array.isArray(msg.selectors) ? msg.selectors : []);
        break;
      case "collect-dom-snapshot":
        postToHost({
          type: "dom-snapshot",
          requestId: msg.requestId,
          nodes: inspector ? inspector.collectDomSnapshot() : [],
        });
        break;
      case "highlight-diff":
        inspector?.highlightDiff(msg.diff);
        break;
      case "clear-diff":
        inspector?.clearDiffHighlights();
        break;
      case "scroll-to":
        window.scrollTo(0, Number(msg.scrollY) || 0);
        break;
      case "agent-snapshot": {
        const agent = window.__PALLADIO_AGENT__;
        try {
          const items = agent && typeof agent.snapshot === "function" ? agent.snapshot() : [];
          postToHost({
            type: "agent-snapshot",
            requestId: msg.requestId,
            available: Boolean(agent && typeof agent.snapshot === "function"),
            items: Array.isArray(items) ? items : [],
          });
        } catch (err) {
          postToHost({
            type: "agent-snapshot",
            requestId: msg.requestId,
            available: false,
            items: [],
            error: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }
      case "agent-act": {
        const agent = window.__PALLADIO_AGENT__;
        if (!agent || typeof agent.act !== "function") {
          postToHost({
            type: "agent-act-result",
            requestId: msg.requestId,
            ok: false,
            error: "window.__PALLADIO_AGENT__ is not available in this frame.",
          });
          break;
        }
        Promise.resolve(agent.act({ steps: Array.isArray(msg.steps) ? msg.steps : [] }))
          .then((result) => {
            postToHost({
              type: "agent-act-result",
              requestId: msg.requestId,
              ok: true,
              result: result ?? null,
            });
          })
          .catch((err) => {
            postToHost({
              type: "agent-act-result",
              requestId: msg.requestId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        break;
      }
    }
  });

  const notifyReady = () => {
    window.requestAnimationFrame(() => {
      postToHost({ type: "ready" });
    });
  };

  if (document.readyState === "complete") {
    notifyReady();
  } else {
    window.addEventListener("load", notifyReady, { once: true });
  }
})();`;
}
