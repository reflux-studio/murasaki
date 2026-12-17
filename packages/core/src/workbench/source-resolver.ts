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

export interface ElementAncestorNode {
  selector: string;
  label: string;
  tagName: string;
  componentName?: string;
  isDesignSystem?: boolean;
}

export interface ElementBoxModel {
  margin: [number, number, number, number];
  padding: [number, number, number, number];
  border: [number, number, number, number];
}

export interface ElementSizingMode {
  width: "Fill" | "Hug" | "Fixed";
  height: "Fill" | "Hug" | "Fixed";
}

export interface SelectedElementAnchor {
  selector: string;
  tagName: string;
  componentName?: string;
  productComponentId?: string;
  isDesignSystem?: boolean;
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
  sizingMode?: ElementSizingMode;
  boxModel?: ElementBoxModel;
  ancestors?: ElementAncestorNode[];
  computedStyles?: Record<string, string>;
  domSnippet?: string;
  cropImagePath?: string;
  debugStack?: string;
  sourceUrl?: string;
  compiledLine?: number;
  compiledColumn?: number;
}

/**
 * Fold 4-side CSS box values (top, right, bottom, left) into minimal CSS shorthand.
 */
export function collapseCssBox(t: string, r: string, b: string, l: string): string {
  const vals = [t, r, b, l].map((v) => v.trim() || "0px");
  if (vals[0] === vals[1] && vals[1] === vals[2] && vals[2] === vals[3]) {
    return vals[0] ?? "0px";
  }
  if (vals[0] === vals[2] && vals[1] === vals[3]) {
    return `${vals[0]} ${vals[1]}`;
  }
  if (vals[1] === vals[3]) {
    return `${vals[0]} ${vals[1]} ${vals[2]}`;
  }
  return vals.join(" ");
}

/**
 * Compress raw HTML into a high-signal semantic skeleton:
 * - strips <script>, <style>, and data: URIs
 * - collapses inline <svg> bodies to <svg width="..." height="..."/>
 * - applies 80% head / 20% tail truncation when exceeding maxChars
 */
export function compressDomHtml(rawHtml: string, maxChars = 2500): string {
  let cleaned = rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/(src|href)=(['"])data:[^'"]+\2/gi, "$1=$2data:redacted$2")
    .replace(/<svg\b([^>]*)>[\s\S]*?<\/svg>/gi, (_match, attrs: string) => {
      const wMatch = /\bwidth=(['"])([^'"]+)\1/i.exec(attrs);
      const hMatch = /\bheight=(['"])([^'"]+)\1/i.exec(attrs);
      const parts: string[] = [];
      if (wMatch?.[2]) parts.push(`width="${wMatch[2]}"`);
      if (hMatch?.[2]) parts.push(`height="${hMatch[2]}"`);
      return `<svg${parts.length > 0 ? ` ${parts.join(" ")}` : ""} />`;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  const headLen = Math.floor(maxChars * 0.8);
  const tailLen = Math.max(0, maxChars - headLen - 16);
  cleaned = `${cleaned.slice(0, headLen)}…[omitted]…${tailLen > 0 ? cleaned.slice(-tailLen) : ""}`;
  return cleaned;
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
    .replace(/^\/s\/[^/]+\/__murasaki\/module\//, "/")
    .replace(/^\/__murasaki\/module\//, "/");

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
    isDesignSystem?: boolean;
    sizingMode?: ElementSizingMode;
    boxModel?: ElementBoxModel;
    ancestors?: ElementAncestorNode[];
    computedStyles?: Record<string, string>;
    domSnippet?: string;
    cropImagePath?: string;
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
    isDesignSystem: payload.isDesignSystem ?? Boolean(payload.productComponentId),
    textSnippet: payload.textSnippet ?? "",
    bounds: payload.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
    sizingMode: payload.sizingMode,
    boxModel: payload.boxModel,
    ancestors: payload.ancestors,
    computedStyles: payload.computedStyles,
    domSnippet: payload.domSnippet ? compressDomHtml(payload.domSnippet, 2500) : undefined,
    cropImagePath: payload.cropImagePath,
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
      const dsMatch = /\/__murasaki\/ds\/([^/]+)\/(.+)$/.exec(stripQueryAndHash(firstFrame.url));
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

    const manifestPath = path.join(projectRoot, "workspace.json");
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
  if (window.__murasakiInspector) {
    window.__murasakiInspector.setSelectionMode(${initialSelection});
    return true;
  }

  let interactionMode = ${initialSelection} ? "inspect" : "off";
  let selectedSelectors = [];
  let commentSelectedSelector = null;
  let commentSelectedEl = null;
  const pendingSelections = [];

  const hoverBox = document.createElement("div");
  hoverBox.setAttribute("data-murasaki-overlay", "hover");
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
  hoverLabel.setAttribute("data-murasaki-overlay", "hover-label");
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

  const regionBox = document.createElement("div");
  regionBox.setAttribute("data-murasaki-overlay", "comment-region");
  Object.assign(regionBox.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483646",
    border: "2px dashed #D97706",
    background: "rgba(217, 119, 6, 0.14)",
    borderRadius: "4px",
    display: "none",
    boxSizing: "border-box",
  });

  const selectionContainer = document.createElement("div");
  selectionContainer.setAttribute("data-murasaki-overlay", "selection-container");
  Object.assign(selectionContainer.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483645",
  });

  const diffContainer = document.createElement("div");
  diffContainer.setAttribute("data-murasaki-overlay", "diff-container");
  Object.assign(diffContainer.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483644",
  });

  const hoverBoxModelContainer = document.createElement("div");
  hoverBoxModelContainer.setAttribute("data-murasaki-overlay", "hover-box-model");
  Object.assign(hoverBoxModelContainer.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483644",
  });

  function renderBoxModelStrips(parent, rect, bm) {
    if (!bm) return;
    const [mt, mr, mb, ml] = bm.margin || [0, 0, 0, 0];
    const [pt, pr, pb, pl] = bm.padding || [0, 0, 0, 0];
    const [bt, br, bb, bl] = bm.border || [0, 0, 0, 0];
    const addRect = (x, y, w, h, bg) => {
      if (w <= 0 || h <= 0) return;
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "fixed",
        left: x + "px",
        top: y + "px",
        width: w + "px",
        height: h + "px",
        background: bg,
        pointerEvents: "none",
      });
      parent.appendChild(d);
    };
    const marginBg = "rgba(246, 178, 107, 0.35)";
    const paddingBg = "rgba(147, 196, 125, 0.35)";
    if (mt > 0) addRect(rect.left - ml, rect.top - mt, rect.width + ml + mr, mt, marginBg);
    if (mb > 0) addRect(rect.left - ml, rect.bottom, rect.width + ml + mr, mb, marginBg);
    if (ml > 0) addRect(rect.left - ml, rect.top, ml, rect.height, marginBg);
    if (mr > 0) addRect(rect.right, rect.top, mr, rect.height, marginBg);
    const innerL = rect.left + bl;
    const innerT = rect.top + bt;
    const innerW = Math.max(0, rect.width - bl - br);
    const innerH = Math.max(0, rect.height - bt - bb);
    if (pt > 0) addRect(innerL, innerT, innerW, pt, paddingBg);
    if (pb > 0) addRect(innerL, innerT + innerH - pb, innerW, pb, paddingBg);
    if (pl > 0) addRect(innerL, innerT + pt, pl, Math.max(0, innerH - pt - pb), paddingBg);
    if (pr > 0) addRect(innerL + innerW - pr, innerT + pt, pr, Math.max(0, innerH - pt - pb), paddingBg);
  }

  function ensureOverlaysMounted() {
    if (!document.body) return;
    if (!hoverBoxModelContainer.isConnected) document.body.appendChild(hoverBoxModelContainer);
    if (!selectionContainer.isConnected) document.body.appendChild(selectionContainer);
    if (!hoverBox.isConnected) document.body.appendChild(hoverBox);
    if (!hoverLabel.isConnected) document.body.appendChild(hoverLabel);
    if (!regionBox.isConnected) document.body.appendChild(regionBox);
    if (!diffContainer.isConnected) document.body.appendChild(diffContainer);
  }

  function renderSelectedOutlines() {
    ensureOverlaysMounted();
    selectionContainer.innerHTML = "";
    if (interactionMode === "comment" && (commentSelectedEl || commentSelectedSelector)) {
      let el = commentSelectedEl && commentSelectedEl.isConnected ? commentSelectedEl : null;
      if (!el && commentSelectedSelector) {
        try {
          el = document.querySelector(commentSelectedSelector);
        } catch {
          el = null;
        }
      }
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) return;
      const box = document.createElement("div");
      box.setAttribute("data-murasaki-overlay", "comment-selected-item");
      box.setAttribute("data-murasaki-selected-selector", commentSelectedSelector);
      Object.assign(box.style, {
        position: "fixed",
        left: rect.left + "px",
        top: rect.top + "px",
        width: Math.max(4, rect.width) + "px",
        height: Math.max(4, rect.height) + "px",
        border: "2px solid #D97706",
        background: "rgba(217, 119, 6, 0.08)",
        borderRadius: "3px",
        boxSizing: "border-box",
      });
      const meta = extractReactMeta(el);
      const badgeText = meta.productComponentId
        ? "<" + meta.productComponentId + ">"
        : meta.componentName
          ? "<" + meta.componentName + ">"
          : el.tagName.toLowerCase();
      const tag = document.createElement("div");
      tag.textContent = badgeText;
      Object.assign(tag.style, {
        position: "fixed",
        left: Math.max(4, rect.left) + "px",
        top: Math.max(4, rect.top - 22) + "px",
        background: "#D97706",
        color: "#ffffff",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "11px",
        fontWeight: "500",
        padding: "2px 6px",
        borderRadius: "3px",
        whiteSpace: "nowrap",
        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.16)",
      });
      selectionContainer.appendChild(box);
      selectionContainer.appendChild(tag);
      return;
    }
    if (interactionMode !== "inspect" || selectedSelectors.length === 0) return;
    for (let idx = 0; idx < selectedSelectors.length; idx++) {
      const selector = selectedSelectors[idx];
      let el = null;
      try {
        el = document.querySelector(selector);
      } catch {
        el = null;
      }
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) continue;
      const meta = extractReactMeta(el);
      const isDs = Boolean(meta.productComponentId);
      const accent = isDs ? "#9747FF" : "#0D99FF";
      const bgTint = isDs ? "rgba(151, 71, 255, 0.06)" : "rgba(13, 153, 255, 0.06)";
      renderBoxModelStrips(selectionContainer, rect, extractBoxModel(el));
      const box = document.createElement("div");
      box.setAttribute("data-murasaki-overlay", "selected-item");
      box.setAttribute("data-murasaki-selected-selector", selector);
      Object.assign(box.style, {
        position: "fixed",
        left: rect.left + "px",
        top: rect.top + "px",
        width: Math.max(4, rect.width) + "px",
        height: Math.max(4, rect.height) + "px",
        border: "1.5px solid " + accent,
        background: bgTint,
        boxSizing: "border-box",
      });
      const corners = [
        { left: "-4px", top: "-4px" },
        { right: "-4px", top: "-4px" },
        { left: "-4px", bottom: "-4px" },
        { right: "-4px", bottom: "-4px" },
      ];
      for (const c of corners) {
        const handle = document.createElement("div");
        Object.assign(handle.style, {
          position: "absolute",
          width: "7px",
          height: "7px",
          background: "#ffffff",
          border: "1.5px solid " + accent,
          borderRadius: "1px",
          boxSizing: "border-box",
          ...c,
        });
        box.appendChild(handle);
      }
      if (selectedSelectors.length > 1) {
        const num = document.createElement("div");
        num.textContent = String(idx + 1);
        Object.assign(num.style, {
          position: "absolute",
          left: "-8px",
          top: "-8px",
          width: "16px",
          height: "16px",
          borderRadius: "999px",
          background: accent,
          color: "#ffffff",
          fontSize: "10px",
          fontWeight: "600",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
        });
        box.appendChild(num);
      }
      const sizing = inferSizingMode(el);
      const pill = document.createElement("div");
      pill.textContent = Math.round(rect.width) + " " + sizing.width + " × " + Math.round(rect.height) + " " + sizing.height;
      Object.assign(pill.style, {
        position: "fixed",
        left: Math.round(rect.left + rect.width / 2) + "px",
        top: Math.min(window.innerHeight - 24, Math.round(rect.bottom + 6)) + "px",
        transform: "translateX(-50%)",
        background: accent,
        color: "#ffffff",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "10px",
        fontWeight: "600",
        padding: "2px 6px",
        borderRadius: "3px",
        whiteSpace: "nowrap",
        boxShadow: "0 1px 4px rgba(0, 0, 0, 0.18)",
      });
      selectionContainer.appendChild(box);
      selectionContainer.appendChild(pill);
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

    if (el.getAttribute && el.getAttribute("data-murasaki-source")) {
      dataSource = el.getAttribute("data-murasaki-source");
    }

    const compEl = el.closest ? el.closest("[data-murasaki-component]") : null;
    const productComponentId = compEl?.getAttribute("data-murasaki-component") || undefined;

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

  function isUniqueSelector(sel, targetEl) {
    if (!sel) return false;
    try {
      const matches = document.querySelectorAll(sel);
      return matches.length === 1 && matches[0] === targetEl;
    } catch {
      return false;
    }
  }

  function buildSelector(el) {
    if (!(el instanceof Element)) return "body";
    if (el === document.body) return "body";
    if (el.id) {
      const idSel = "#" + CSS.escape(el.id);
      if (isUniqueSelector(idSel, el)) return idSel;
    }
    const comp = el.getAttribute("data-murasaki-component");
    if (comp) {
      const variant = el.getAttribute("data-variant");
      if (variant) {
        const variantSel = '[data-murasaki-component="' + comp + '"][data-variant="' + variant + '"]';
        if (isUniqueSelector(variantSel, el)) return variantSel;
      }
      const compSel = '[data-murasaki-component="' + comp + '"]';
      if (isUniqueSelector(compSel, el)) return compSel;
    }
    const pageAttr = el.getAttribute("data-murasaki-page");
    if (pageAttr) {
      const pageSel = '[data-murasaki-page="' + pageAttr + '"]';
      if (isUniqueSelector(pageSel, el)) return pageSel;
    }

    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      if (cur !== el && cur.id) {
        const curIdSel = "#" + CSS.escape(cur.id);
        if (isUniqueSelector(curIdSel, cur)) {
          parts.unshift(curIdSel);
          const candidate = parts.join(" > ");
          if (isUniqueSelector(candidate, el)) return candidate;
        }
      }
      let part = cur.tagName.toLowerCase();
      const curComp = cur.getAttribute("data-murasaki-component");
      if (curComp) {
        part += '[data-murasaki-component="' + curComp + '"]';
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
        if (siblings.length > 1) {
          part += ":nth-of-type(" + (siblings.indexOf(cur) + 1) + ")";
        }
      }
      parts.unshift(part);
      const candidate = parts.join(" > ");
      if (isUniqueSelector(candidate, el)) return candidate;
      cur = parent;
    }

    if (parts.length > 0) {
      const bodyCandidate = "body > " + parts.join(" > ");
      if (isUniqueSelector(bodyCandidate, el)) return bodyCandidate;
      return bodyCandidate;
    }
    return el.tagName.toLowerCase();
  }

  function collapseBox4(t, r, b, l) {
    const vals = [t, r, b, l].map((v) => String(v || "0px").trim());
    if (vals[0] === vals[1] && vals[1] === vals[2] && vals[2] === vals[3]) return vals[0];
    if (vals[0] === vals[2] && vals[1] === vals[3]) return vals[0] + " " + vals[1];
    if (vals[1] === vals[3]) return vals[0] + " " + vals[1] + " " + vals[2];
    return vals.join(" ");
  }

  function inferSizingMode(el) {
    const cs = window.getComputedStyle(el);
    const styleW = el.style?.width || "";
    const styleH = el.style?.height || "";
    const cls = typeof el.className === "string" ? el.className : "";
    const width =
      styleW === "100%" || /\b(w-full|flex-1|grow)\b/.test(cls) || cs.flexGrow === "1"
        ? "Fill"
        : /\b(w-fit|w-auto)\b/.test(cls) || cs.display.startsWith("inline")
          ? "Hug"
          : "Fixed";
    const height =
      styleH === "100%" || /\b(h-full)\b/.test(cls)
        ? "Fill"
        : /\b(h-fit|h-auto)\b/.test(cls) || !styleH
          ? "Hug"
          : "Fixed";
    return { width, height };
  }

  function extractBoxModel(el) {
    const cs = window.getComputedStyle(el);
    const n = (v) => Math.round(Number.parseFloat(v) || 0);
    return {
      margin: [n(cs.marginTop), n(cs.marginRight), n(cs.marginBottom), n(cs.marginLeft)],
      padding: [n(cs.paddingTop), n(cs.paddingRight), n(cs.paddingBottom), n(cs.paddingLeft)],
      border: [n(cs.borderTopWidth), n(cs.borderRightWidth), n(cs.borderBottomWidth), n(cs.borderLeftWidth)],
    };
  }

  function extractAncestors(el) {
    const out = [];
    let cur = el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement && out.length < 6) {
      const meta = extractReactMeta(cur);
      const label = meta.productComponentId || meta.componentName || cur.tagName.toLowerCase();
      out.unshift({
        selector: buildSelector(cur),
        label,
        tagName: cur.tagName.toLowerCase(),
        componentName: meta.componentName || meta.productComponentId,
        isDesignSystem: Boolean(meta.productComponentId),
      });
      cur = cur.parentElement;
    }
    return out;
  }

  function extractDenoisedStyles(el) {
    const cs = window.getComputedStyle(el);
    if (!cs) return undefined;
    const props = [
      "display",
      "position",
      "flexDirection",
      "justifyContent",
      "alignItems",
      "gap",
      "width",
      "height",
      "fontFamily",
      "fontSize",
      "fontWeight",
      "lineHeight",
      "color",
      "backgroundColor",
      "border",
      "boxShadow",
      "opacity",
    ];
    const noisyValues = new Set([
      "",
      "none",
      "normal",
      "static",
      "auto",
      "0px",
      "0px 0px 0px 0px",
      "rgba(0, 0, 0, 0)",
      "transparent",
      "row",
      "stretch",
      "start",
    ]);
    const out = {};
    for (const prop of props) {
      const val = String(cs[prop] || "").trim();
      if (!val || noisyValues.has(val)) continue;
      if (prop === "opacity" && val === "1") continue;
      if (prop === "border" && val.startsWith("0px ")) continue;
      if (prop === "flexDirection" && cs.display !== "flex" && cs.display !== "inline-flex") continue;
      if ((prop === "justifyContent" || prop === "alignItems" || prop === "gap") && !String(cs.display).includes("flex") && !String(cs.display).includes("grid")) continue;
      out[prop] = val;
    }
    const foldedPadding = collapseBox4(cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft);
    if (foldedPadding && foldedPadding !== "0px") out.padding = foldedPadding;
    const foldedMargin = collapseBox4(cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft);
    if (foldedMargin && foldedMargin !== "0px") out.margin = foldedMargin;
    const foldedRadius = collapseBox4(cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius);
    if (foldedRadius && foldedRadius !== "0px") out.borderRadius = foldedRadius;
    return Object.keys(out).length > 0 ? out : undefined;
  }

  function extractDomSnippet(el) {
    try {
      const clone = el.cloneNode(true);
      if (clone instanceof Element) {
        clone.querySelectorAll("script, style").forEach((n) => n.remove());
        clone.querySelectorAll("[src^='data:']").forEach((n) => n.setAttribute("src", "data:redacted"));
        clone.querySelectorAll("svg").forEach((svg) => {
          const w = svg.getAttribute("width") || "";
          const h = svg.getAttribute("height") || "";
          svg.innerHTML = "";
          if (w) svg.setAttribute("width", w);
          if (h) svg.setAttribute("height", h);
        });
        const html = (clone.outerHTML || "").replace(/\\s{2,}/g, " ").trim();
        if (html.length <= 2500) return html;
        const headLen = Math.floor(2500 * 0.8);
        const tailLen = 2500 - headLen - 16;
        return html.slice(0, headLen) + "…[omitted]…" + html.slice(-tailLen);
      }
    } catch {
      // ignore clone errors
    }
    return undefined;
  }

  function inspectDomElement(el) {
    const rect = el.getBoundingClientRect();
    const meta = extractReactMeta(el);
    return {
      selector: buildSelector(el),
      tagName: el.tagName.toLowerCase(),
      componentName: meta.componentName || (meta.productComponentId ? meta.productComponentId : undefined),
      productComponentId: meta.productComponentId,
      isDesignSystem: Boolean(meta.productComponentId),
      dataSource: meta.dataSource,
      debugStack: meta.debugStack,
      textSnippet: (el.textContent || "").trim().slice(0, 120),
      sizingMode: inferSizingMode(el),
      boxModel: extractBoxModel(el),
      ancestors: extractAncestors(el),
      computedStyles: extractDenoisedStyles(el),
      domSnippet: extractDomSnippet(el),
      bounds: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    };
  }

  function isOverlayEl(el) {
    return el && el.closest && !!el.closest("[data-murasaki-overlay]");
  }

  let commentDrag = null;
  let suppressNextCommentClick = false;

  document.addEventListener("mousemove", (event) => {
    if (interactionMode === "off") return;
    if (interactionMode === "comment" && commentDrag) {
      const dx = event.clientX - commentDrag.startX;
      const dy = event.clientY - commentDrag.startY;
      if (Math.hypot(dx, dy) > 8) {
        ensureOverlaysMounted();
        const left = Math.min(commentDrag.startX, event.clientX);
        const top = Math.min(commentDrag.startY, event.clientY);
        const width = Math.abs(dx);
        const height = Math.abs(dy);
        Object.assign(regionBox.style, {
          display: "block",
          left: left + "px",
          top: top + "px",
          width: width + "px",
          height: height + "px",
        });
        hoverBox.style.display = "none";
        hoverLabel.style.display = "none";
        return;
      }
    }
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    if (interactionMode === "comment" && commentSelectedSelector) {
      hoverBox.style.display = "none";
      hoverLabel.style.display = "none";
      return;
    }
    ensureOverlaysMounted();
    const rect = target.getBoundingClientRect();
    const meta = extractReactMeta(target);
    const labelText = meta.productComponentId
      ? "<" + meta.productComponentId + ">"
      : meta.componentName
        ? "<" + meta.componentName + ">"
        : target.tagName.toLowerCase();
    const accent = interactionMode === "comment" ? "#D97706" : "#0D99FF";
    const bgTint =
      interactionMode === "comment" ? "rgba(217, 119, 6, 0.08)" : "rgba(13, 153, 255, 0.08)";

    hoverBoxModelContainer.innerHTML = "";
    if (interactionMode === "inspect") {
      renderBoxModelStrips(hoverBoxModelContainer, rect, extractBoxModel(target));
    }
    Object.assign(hoverBox.style, {
      display: "block",
      border: "1.5px solid " + accent,
      background: bgTint,
      left: rect.left + "px",
      top: rect.top + "px",
      width: Math.max(4, rect.width) + "px",
      height: Math.max(4, rect.height) + "px",
    });
    hoverLabel.textContent = labelText;
    Object.assign(hoverLabel.style, {
      display: "block",
      background: accent,
      left: Math.max(4, rect.left) + "px",
      top: Math.max(4, rect.top - 22) + "px",
    });
  }, true);

  document.addEventListener("mouseleave", () => {
    hoverBoxModelContainer.innerHTML = "";
    hoverBox.style.display = "none";
    hoverLabel.style.display = "none";
    regionBox.style.display = "none";
    commentDrag = null;
  });

  document.addEventListener("mousedown", (event) => {
    if (interactionMode === "off") return;
    if (event.button === 1) return;
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    event.preventDefault();
    if (interactionMode === "comment" && event.button === 0) {
      commentDrag = { startX: event.clientX, startY: event.clientY, target };
    }
  }, true);

  document.addEventListener("mouseup", (event) => {
    if (interactionMode !== "comment" || !commentDrag) return;
    const drag = commentDrag;
    commentDrag = null;
    regionBox.style.display = "none";
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 10) {
      suppressNextCommentClick = true;
      window.setTimeout(() => {
        suppressNextCommentClick = false;
      }, 60);
      event.preventDefault();
      event.stopPropagation();
      const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth);
      const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight);
      const leftPx = Math.max(0, Math.min(drag.startX, event.clientX));
      const topPx = Math.max(0, Math.min(drag.startY, event.clientY));
      const rightPx = Math.min(vw, Math.max(drag.startX, event.clientX));
      const bottomPx = Math.min(vh, Math.max(drag.startY, event.clientY));
      const wPx = Math.max(4, rightPx - leftPx);
      const hPx = Math.max(4, bottomPx - topPx);
      const regionPayload = {
        xPercent: Math.round((leftPx / vw) * 10000) / 100,
        yPercent: Math.round((topPx / vh) * 10000) / 100,
        widthPercent: Math.max(1, Math.round((wPx / vw) * 10000) / 100),
        heightPercent: Math.max(1, Math.round((hPx / vh) * 10000) / 100),
        bounds: {
          x: Math.round(leftPx),
          y: Math.round(topPx),
          width: Math.round(wPx),
          height: Math.round(hPx),
        },
      };
      window.dispatchEvent(new CustomEvent("murasaki:comment-region", { detail: regionPayload }));
    }
  }, true);

  document.addEventListener("click", (event) => {
    if (interactionMode === "off") return;
    const target = event.target;
    if (!(target instanceof Element) || isOverlayEl(target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (interactionMode === "comment") {
      if (suppressNextCommentClick) {
        suppressNextCommentClick = false;
        return;
      }
      const commentPayload = inspectDomElement(target);
      commentSelectedEl = target;
      commentSelectedSelector = commentPayload.selector || null;
      hoverBox.style.display = "none";
      hoverLabel.style.display = "none";
      renderSelectedOutlines();
      window.dispatchEvent(new CustomEvent("murasaki:comment-element", { detail: commentPayload }));
      return;
    }

    const payload = {
      ...inspectDomElement(target),
      append: Boolean(event.shiftKey || event.metaKey || event.ctrlKey),
    };
    window.__murasakiLastSelection = payload;
    pendingSelections.push(payload);
    window.dispatchEvent(new CustomEvent("murasaki:select", { detail: payload }));
    console.debug("__MURASAKI_SELECT__:" + JSON.stringify(payload));
  }, true);

  let outlineSyncRaf = false;
  const scheduleOutlineSync = () => {
    if (outlineSyncRaf || (selectedSelectors.length === 0 && !commentSelectedSelector)) return;
    outlineSyncRaf = true;
    window.requestAnimationFrame(() => {
      outlineSyncRaf = false;
      renderSelectedOutlines();
    });
  };
  window.addEventListener("scroll", scheduleOutlineSync, { passive: true });
  window.addEventListener("resize", scheduleOutlineSync, { passive: true });

  window.__murasakiInspector = {
    isSelectionMode() {
      return interactionMode !== "off";
    },
    setInteractionMode(mode) {
      const next = mode === "inspect" || mode === "comment" ? mode : "off";
      interactionMode = next;
      if (document.documentElement) {
        document.documentElement.style.cursor = next === "comment" ? "crosshair" : "";
      }
      if (next !== "comment") {
        commentSelectedSelector = null;
        commentSelectedEl = null;
      }
      if (next === "off") {
        hoverBoxModelContainer.innerHTML = "";
        hoverBox.style.display = "none";
        hoverLabel.style.display = "none";
        regionBox.style.display = "none";
        commentDrag = null;
        selectionContainer.innerHTML = "";
      } else {
        renderSelectedOutlines();
      }
      return interactionMode;
    },
    setSelectionMode(enabled) {
      return this.setInteractionMode(enabled ? "inspect" : "off");
    },
    setCommentSelectedSelector(selector) {
      commentSelectedSelector =
        typeof selector === "string" && selector.length > 0 ? selector : null;
      if (!commentSelectedSelector) {
        commentSelectedEl = null;
      } else {
        try {
          const matched = document.querySelector(commentSelectedSelector);
          if (matched) {
            if (!commentSelectedEl || !commentSelectedEl.isConnected || matched !== commentSelectedEl) {
              commentSelectedEl = matched;
            }
          }
        } catch {
          commentSelectedEl = null;
        }
      }
      if (commentSelectedSelector) {
        hoverBox.style.display = "none";
        hoverLabel.style.display = "none";
      }
      renderSelectedOutlines();
      return commentSelectedSelector;
    },
    setOverlayVisible(visible) {
      const display = visible ? "" : "none";
      hoverBoxModelContainer.style.display = display;
      selectionContainer.style.display = display;
      hoverBox.style.display = visible ? hoverBox.style.display : "none";
      hoverLabel.style.display = visible ? hoverLabel.style.display : "none";
      regionBox.style.display = visible ? regionBox.style.display : "none";
      return Boolean(visible);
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
        box.setAttribute("data-murasaki-overlay", "diff-item");
        box.setAttribute("data-murasaki-diff-kind", item.kind);
        box.setAttribute("data-murasaki-diff-selector", item.selector);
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
 * Runtime script served by Vite's /@murasaki-bridge.js middleware plugin for embedded
 * <iframe> previews. Attaches inspector overlays plus typed postMessage host <-> preview RPC.
 */
export function createPreviewBridgeScript(): string {
  return `${createInspectorOverlayScript({ selectionEnabled: false })}
(() => {
  if (window.__murasakiBridgeInstalled) {
    return;
  }
  window.__murasakiBridgeInstalled = true;

  let renderMode = "canvas";
  try {
    renderMode = new URLSearchParams(window.location.search).get("mode") || "canvas";
  } catch {
    renderMode = "canvas";
  }

  const postToHost = (payload) => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: "murasaki-preview", ...payload }, "*");
      }
    } catch {
      // Ignore detached parent frame errors
    }
  };

  // Intercept raw <a href> navigation in canvas/component mode so frames stay on their current screen
  document.addEventListener(
    "click",
    (event) => {
      if (renderMode === "present" || renderMode === "standalone") return;
      if (window.__murasakiInspector?.isSelectionMode?.()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!anchor) return;
      const href = (anchor.getAttribute("href") || "").trim();
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
      event.preventDefault();
      event.stopPropagation();
      postToHost({ type: "navigate-intent", to: href });
    },
    true,
  );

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

  window.addEventListener("murasaki:select", (event) => {
    postToHost({ type: "select", payload: event.detail });
  });

  window.addEventListener("murasaki:comment-element", (event) => {
    postToHost({ type: "comment-element", payload: event.detail });
  });

  window.addEventListener("murasaki:comment-region", (event) => {
    postToHost({ type: "comment-region", payload: event.detail });
  });

  const shouldForwardHostKey = (event) => {
    const target = event.target;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return event.key === "Escape";
    }
    const key = (event.key || "").toLowerCase();
    const code = event.code || "";
    if (code === "Space" || event.key === "Escape") return true;
    if (event.metaKey || event.ctrlKey) {
      return (
        key === "k" ||
        key === "," ||
        key === "z" ||
        key === "=" ||
        key === "+" ||
        key === "-" ||
        key === "0" ||
        code === "KeyK" ||
        code === "Comma" ||
        code === "KeyZ" ||
        code === "Equal" ||
        code === "NumpadAdd" ||
        code === "Minus" ||
        code === "NumpadSubtract" ||
        code === "Digit0" ||
        code === "Numpad0"
      );
    }
    if (event.shiftKey && (code === "Digit1" || code === "Digit0" || event.key === "!" || event.key === ")")) {
      return true;
    }
    return (
      key === "v" ||
      key === "h" ||
      key === "i" ||
      key === "c" ||
      key === "=" ||
      key === "+" ||
      key === "-" ||
      code === "KeyV" ||
      code === "KeyH" ||
      code === "KeyI" ||
      code === "KeyC" ||
      code === "Equal" ||
      code === "NumpadAdd" ||
      code === "Minus" ||
      code === "NumpadSubtract"
    );
  };

  // D19: Human-Attention Auto-Freeze controller (pauses CSS/WAAPI/rAF/timers seamlessly on demand)
  let isFrozen = false;
  const pausedAnimations = new Set();
  const queuedRafCallbacks = [];
  const deferredTimerCallbacks = [];
  const origRaf = window.requestAnimationFrame.bind(window);
  const origCancelRaf = window.cancelAnimationFrame.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origSetInterval = window.setInterval.bind(window);
  const freezeStyleId = "__murasaki_freeze_style__";

  const ensureFreezeStyle = () => {
    if (document.getElementById(freezeStyleId) || !document.head) return;
    const st = document.createElement("style");
    st.id = freezeStyleId;
    st.textContent =
      ".murasaki-frozen, .murasaki-frozen *, .murasaki-frozen *::before, .murasaki-frozen *::after { animation-play-state: paused !important; transition-duration: 0s !important; scroll-behavior: auto !important; }";
    document.head.appendChild(st);
  };

  window.requestAnimationFrame = (cb) => {
    if (isFrozen) {
      const entry = { cb, cancelled: false };
      queuedRafCallbacks.push(entry);
      return -queuedRafCallbacks.length;
    }
    return origRaf(cb);
  };
  window.cancelAnimationFrame = (id) => {
    if (typeof id === "number" && id < 0) {
      const entry = queuedRafCallbacks[-id - 1];
      if (entry) entry.cancelled = true;
      return;
    }
    origCancelRaf(id);
  };
  window.setTimeout = (fn, delay, ...args) => {
    if (typeof fn !== "function") return origSetTimeout(fn, delay, ...args);
    return origSetTimeout(() => {
      if (isFrozen) {
        deferredTimerCallbacks.push(() => fn(...args));
      } else {
        fn(...args);
      }
    }, delay);
  };
  window.setInterval = (fn, delay, ...args) => {
    if (typeof fn !== "function") return origSetInterval(fn, delay, ...args);
    return origSetInterval(() => {
      if (!isFrozen) fn(...args);
    }, delay);
  };

  const setFrozenState = (nextFrozen) => {
    const target = Boolean(nextFrozen);
    if (target === isFrozen) return;
    isFrozen = target;
    ensureFreezeStyle();
    if (isFrozen) {
      document.documentElement?.classList.add("murasaki-frozen");
      if (typeof document.getAnimations === "function") {
        for (const anim of document.getAnimations()) {
          try {
            if (anim.playState === "running") {
              anim.pause();
              pausedAnimations.add(anim);
            }
          } catch {}
        }
      }
    } else {
      document.documentElement?.classList.remove("murasaki-frozen");
      for (const anim of pausedAnimations) {
        try {
          if (anim.playState === "paused") anim.play();
        } catch {}
      }
      pausedAnimations.clear();
      const pendingRafs = queuedRafCallbacks.splice(0, queuedRafCallbacks.length);
      for (const entry of pendingRafs) {
        if (!entry.cancelled) origRaf(entry.cb);
      }
      const pendingTimers = deferredTimerCallbacks.splice(0, deferredTimerCallbacks.length);
      for (const fn of pendingTimers) {
        try {
          fn();
        } catch {}
      }
      scheduleAnchorSync();
    }
  };

  // D18: Live element-comment anchor rect & viewport visibility sync
  let trackedAnchors = [];
  let lastAnchorPayloadJson = "";
  let anchorLoopRaf = null;
  let anchorMutationObserver = null;

  const measureAndPostAnchors = () => {
    if (trackedAnchors.length === 0) return;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1;
    const results = {};
    for (const item of trackedAnchors) {
      let el = null;
      try {
        el = document.querySelector(item.selector);
      } catch {
        el = null;
      }
      if (!el || !el.isConnected) {
        results[item.id] = { visible: false, inViewport: false, rect: null };
        continue;
      }
      const cs = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const hidden =
        cs.display === "none" ||
        cs.visibility === "hidden" ||
        Number.parseFloat(cs.opacity || "1") <= 0.02 ||
        (rect.width <= 0 && rect.height <= 0);
      const inViewport =
        !hidden &&
        rect.right > 0 &&
        rect.left < vw &&
        rect.bottom > 0 &&
        rect.top < vh;
      results[item.id] = {
        visible: !hidden,
        inViewport,
        rect: hidden
          ? null
          : {
              x: Math.round(rect.left),
              y: Math.round(rect.top),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
      };
    }
    const serialized = JSON.stringify(results);
    if (serialized !== lastAnchorPayloadJson) {
      lastAnchorPayloadJson = serialized;
      postToHost({ type: "comment-anchor-rects", rects: results });
    }
  };

  const scheduleAnchorSync = () => {
    if (trackedAnchors.length === 0) return;
    measureAndPostAnchors();
    if (anchorLoopRaf !== null) return;
    let lastTick = 0;
    const tick = (ts) => {
      anchorLoopRaf = null;
      if (trackedAnchors.length === 0 || isFrozen) return;
      if (ts - lastTick >= 60) {
        lastTick = ts;
        measureAndPostAnchors();
      }
      anchorLoopRaf = origRaf(tick);
    };
    if (!isFrozen) {
      anchorLoopRaf = origRaf(tick);
    }
  };

  const setTrackedCommentAnchors = (anchors) => {
    trackedAnchors = Array.isArray(anchors)
      ? anchors.filter((a) => a && typeof a.id === "string" && typeof a.selector === "string")
      : [];
    lastAnchorPayloadJson = "";
    if (trackedAnchors.length === 0) {
      if (anchorLoopRaf !== null) {
        origCancelRaf(anchorLoopRaf);
        anchorLoopRaf = null;
      }
      anchorMutationObserver?.disconnect();
      anchorMutationObserver = null;
      return;
    }
    if (!anchorMutationObserver && typeof MutationObserver !== "undefined" && document.body) {
      anchorMutationObserver = new MutationObserver(() => measureAndPostAnchors());
      anchorMutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden", "data-state"],
      });
    }
    scheduleAnchorSync();
  };

  window.addEventListener("scroll", () => measureAndPostAnchors(), { passive: true, capture: true });
  window.addEventListener("resize", () => measureAndPostAnchors(), { passive: true });

  // D19: Forward Space, Esc, and canvas shortcuts even in live interact mode (skipping text inputs)
  window.addEventListener(
    "keydown",
    (event) => {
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

  // D19: Forward pinch-zoom (Ctrl/Cmd+wheel) always, and forward all wheel in selection mode
  window.addEventListener(
    "wheel",
    (event) => {
      const isZoomGesture = event.ctrlKey || event.metaKey;
      const inPickMode = Boolean(window.__murasakiInspector?.isSelectionMode?.());
      if (!isZoomGesture && !inPickMode) return;
      event.preventDefault();
      postToHost({
        type: "host-wheel",
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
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
    if (!msg || typeof msg !== "object" || msg.source !== "murasaki-host") return;
    const inspector = window.__murasakiInspector;
    switch (msg.type) {
      case "set-mode":
        if (typeof msg.mode === "string" && msg.mode) renderMode = msg.mode;
        break;
      case "set-interaction-mode":
        inspector?.setInteractionMode?.(msg.mode);
        break;
      case "set-comment-selected-selector":
        inspector?.setCommentSelectedSelector?.(msg.selector ?? null);
        break;
      case "set-selection-mode":
        inspector?.setSelectionMode(!!msg.enabled);
        break;
      case "set-overlay-visible":
        inspector?.setOverlayVisible?.(Boolean(msg.visible));
        break;
      case "set-selected-selectors":
        inspector?.setSelectedSelectors?.(Array.isArray(msg.selectors) ? msg.selectors : []);
        break;
      case "set-frozen":
        setFrozenState(Boolean(msg.frozen));
        break;
      case "set-comment-anchors":
        setTrackedCommentAnchors(msg.anchors);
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
        const agent = window.__MURASAKI_AGENT__;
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
        const agent = window.__MURASAKI_AGENT__;
        if (!agent || typeof agent.act !== "function") {
          postToHost({
            type: "agent-act-result",
            requestId: msg.requestId,
            ok: false,
            error: "window.__MURASAKI_AGENT__ is not available in this frame.",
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
