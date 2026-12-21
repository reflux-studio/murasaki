export {};

interface ReactMeta {
  componentName?: string;
  componentBreadcrumb: string[];
  productComponentId?: string;
  dataSource?: string;
}

interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  x: number;
  y: number;
}

interface ElementPayload {
  selector: string;
  tagName: string;
  componentName?: string;
  componentBreadcrumb: string[];
  productComponentId?: string;
  isDesignSystem: boolean;
  dataSource?: string;
  textSnippet: string;
  sizingMode: { width: "Fill" | "Hug" | "Fixed"; height: "Fill" | "Hug" | "Fixed" };
  boxModel: { margin: number[]; padding: number[]; border: number[] };
  ancestors: Array<{
    selector: string;
    label: string;
    tagName: string;
    componentName?: string;
    isDesignSystem: boolean;
  }>;
  computedStyles?: Record<string, string>;
  domSnippet?: string;
  bounds: { x: number; y: number; width: number; height: number };
  append?: boolean;
}

type InteractionMode = "off" | "inspect" | "comment";
type RedlineSide = "top" | "right" | "bottom" | "left";

interface CommentAnchorSpec {
  id: string;
  selector: string;
}

interface CommentAnchorRect {
  visible: boolean;
  inViewport: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
}

declare global {
  interface Window {
    __murasakiInspector?: Record<string, (...args: unknown[]) => unknown>;
    __murasakiBridgeInstalled?: boolean;
    __murasakiLastSelection?: unknown;
    __MURASAKI_AGENT_ELEMENT_OF__?: (ref: string) => Element | null | undefined;
  }
}

interface AgentHandle {
  snapshot?: () => unknown;
  act?: (input: { steps: unknown[] }) => unknown;
  resolveRef?: (ref: string) => Element | null | undefined;
  elementOf?: (ref: string) => Element | null | undefined;
}

function getMurasakiAgent(): (AgentHandle & Record<string, unknown>) | undefined {
  return (window as unknown as { __MURASAKI_AGENT__?: AgentHandle & Record<string, unknown> })
    .__MURASAKI_AGENT__;
}

if (typeof window !== "undefined" && !window.__murasakiBridgeInstalled) {
  window.__murasakiBridgeInstalled = true;

  let renderMode = "canvas";
  try {
    renderMode = new URLSearchParams(window.location.search).get("mode") || "canvas";
  } catch {
    renderMode = "canvas";
  }

  const postToHost = (payload: Record<string, unknown>): void => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: "murasaki-preview", ...payload }, "*");
      }
    } catch {
      // Ignore detached parent frame errors
    }
  };

  // ---------------------------------------------------------------------------
  // Interactive inspector overlays & element picking
  // ---------------------------------------------------------------------------

  let interactionMode: InteractionMode = "off";
  let selectedSelectors: string[] = [];
  let commentSelectedSelector: string | null = null;
  let commentSelectedEl: Element | null = null;
  let lastSelectedElement: Element | null = null;
  let hierarchyCurrent: Element | null = null;
  let hierarchyStack: Element[] = [];
  const pendingSelections: ElementPayload[] = [];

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

  function ensureOverlaysMounted(): void {
    if (!document.body) return;
    if (!hoverBoxModelContainer.isConnected) document.body.appendChild(hoverBoxModelContainer);
    if (!selectionContainer.isConnected) document.body.appendChild(selectionContainer);
    if (!hoverBox.isConnected) document.body.appendChild(hoverBox);
    if (!hoverLabel.isConnected) document.body.appendChild(hoverLabel);
    if (!regionBox.isConnected) document.body.appendChild(regionBox);
    if (!diffContainer.isConnected) document.body.appendChild(diffContainer);
  }

  function isOverlayEl(el: EventTarget | Node | null): boolean {
    if (!(el instanceof Element)) return false;
    return Boolean(el.closest("[data-murasaki-overlay]"));
  }

  function findReactFiber(el: Element): Record<string, unknown> | null {
    const record = el as unknown as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$")) {
        const value = record[key];
        if (value && typeof value === "object") return value as Record<string, unknown>;
      }
    }
    return null;
  }

  const FRAMEWORK_COMPONENT_NAMES = new Set([
    "Fragment",
    "Suspense",
    "StrictMode",
    "Profiler",
    "Provider",
    "Consumer",
    "StageHost",
    "StageErrorBoundary",
  ]);

  function componentNameFromType(type: unknown): string | undefined {
    if (typeof type === "function") {
      const fn = type as { displayName?: string; name?: string };
      const candidate = fn.displayName || fn.name;
      if (
        candidate &&
        /^[A-Z]/.test(candidate) &&
        !FRAMEWORK_COMPONENT_NAMES.has(candidate) &&
        !candidate.endsWith("Provider") &&
        !candidate.endsWith("Consumer")
      ) {
        return candidate;
      }
      return undefined;
    }
    if (type && typeof type === "object") {
      const record = type as Record<string, unknown>;
      if (typeof record.displayName === "string" && record.displayName) {
        const candidate = record.displayName;
        if (/^[A-Z]/.test(candidate) && !FRAMEWORK_COMPONENT_NAMES.has(candidate)) {
          return candidate;
        }
      }
      if (record.render) return componentNameFromType(record.render);
      if (record.type) return componentNameFromType(record.type);
    }
    return undefined;
  }

  function collectFiberComponentNames(el: Element): string[] {
    const names: string[] = [];
    let fiber = findReactFiber(el);
    let depth = 0;
    while (fiber && depth < 80) {
      const name = componentNameFromType(fiber.type);
      if (name && !names.includes(name)) {
        names.push(name);
      }
      const next = fiber.return;
      fiber = next && typeof next === "object" ? (next as Record<string, unknown>) : null;
      depth += 1;
    }
    return names.reverse();
  }

  function findSourceAttribute(el: Element): string | undefined {
    const direct = el.getAttribute("data-murasaki-source");
    if (direct) return direct;
    const closest = el.closest("[data-murasaki-source]");
    return closest?.getAttribute("data-murasaki-source") ?? undefined;
  }

  function extractReactMeta(el: Element): ReactMeta {
    const dataSource = findSourceAttribute(el);
    const compEl = el.closest("[data-murasaki-component]");
    const productComponentId = compEl?.getAttribute("data-murasaki-component") || undefined;
    const breadcrumb = collectFiberComponentNames(el);
    const componentName =
      breadcrumb.length > 0 ? breadcrumb[breadcrumb.length - 1] : productComponentId;
    return {
      componentName,
      componentBreadcrumb: breadcrumb,
      productComponentId,
      dataSource,
    };
  }

  function isUniqueSelector(selector: string, targetEl: Element): boolean {
    if (!selector) return false;
    try {
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === targetEl;
    } catch {
      return false;
    }
  }

  function buildSelector(el: Element): string {
    if (!(el instanceof Element)) return "body";
    if (el === document.body) return "body";
    if (el.id) {
      const idSel = `#${CSS.escape(el.id)}`;
      if (isUniqueSelector(idSel, el)) return idSel;
    }
    const comp = el.getAttribute("data-murasaki-component");
    if (comp) {
      const variant = el.getAttribute("data-variant");
      if (variant) {
        const variantSel = `[data-murasaki-component="${comp}"][data-variant="${variant}"]`;
        if (isUniqueSelector(variantSel, el)) return variantSel;
      }
      const compSel = `[data-murasaki-component="${comp}"]`;
      if (isUniqueSelector(compSel, el)) return compSel;
    }
    const pageAttr = el.getAttribute("data-murasaki-page");
    if (pageAttr) {
      const pageSel = `[data-murasaki-page="${pageAttr}"]`;
      if (isUniqueSelector(pageSel, el)) return pageSel;
    }

    const parts: string[] = [];
    let cur: Element | null = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      if (cur !== el && cur.id) {
        const curIdSel = `#${CSS.escape(cur.id)}`;
        if (isUniqueSelector(curIdSel, cur)) {
          parts.unshift(curIdSel);
          const candidate = parts.join(" > ");
          if (isUniqueSelector(candidate, el)) return candidate;
        }
      }
      let part = cur.tagName.toLowerCase();
      const curComp = cur.getAttribute("data-murasaki-component");
      if (curComp) {
        part += `[data-murasaki-component="${curComp}"]`;
      }
      const parent: Element | null = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === cur?.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(part);
      const candidate = parts.join(" > ");
      if (isUniqueSelector(candidate, el)) return candidate;
      cur = parent;
    }

    if (parts.length > 0) {
      const bodyCandidate = `body > ${parts.join(" > ")}`;
      if (isUniqueSelector(bodyCandidate, el)) return bodyCandidate;
      return bodyCandidate;
    }
    return el.tagName.toLowerCase();
  }

  function collapseBox4(t: string, r: string, b: string, l: string): string {
    const vals = [t, r, b, l].map((v) => String(v || "0px").trim());
    if (vals[0] === vals[1] && vals[1] === vals[2] && vals[2] === vals[3]) return vals[0] ?? "0px";
    if (vals[0] === vals[2] && vals[1] === vals[3]) return `${vals[0]} ${vals[1]}`;
    if (vals[1] === vals[3]) return `${vals[0]} ${vals[1]} ${vals[2]}`;
    return vals.join(" ");
  }

  function inferSizingMode(el: Element): ElementPayload["sizingMode"] {
    const cs = window.getComputedStyle(el);
    const style = (el as HTMLElement).style;
    const styleW = style?.width || "";
    const styleH = style?.height || "";
    const cls = typeof el.className === "string" ? el.className : "";
    const width: ElementPayload["sizingMode"]["width"] =
      styleW === "100%" || /\b(w-full|flex-1|grow)\b/.test(cls) || cs.flexGrow === "1"
        ? "Fill"
        : /\b(w-fit|w-auto)\b/.test(cls) || cs.display.startsWith("inline")
          ? "Hug"
          : "Fixed";
    const height: ElementPayload["sizingMode"]["height"] =
      styleH === "100%" || /\b(h-full)\b/.test(cls)
        ? "Fill"
        : /\b(h-fit|h-auto)\b/.test(cls) || !styleH
          ? "Hug"
          : "Fixed";
    return { width, height };
  }

  function extractBoxModel(el: Element): ElementPayload["boxModel"] {
    const cs = window.getComputedStyle(el);
    const n = (v: string): number => Math.round(Number.parseFloat(v) || 0);
    return {
      margin: [n(cs.marginTop), n(cs.marginRight), n(cs.marginBottom), n(cs.marginLeft)],
      padding: [n(cs.paddingTop), n(cs.paddingRight), n(cs.paddingBottom), n(cs.paddingLeft)],
      border: [
        n(cs.borderTopWidth),
        n(cs.borderRightWidth),
        n(cs.borderBottomWidth),
        n(cs.borderLeftWidth),
      ],
    };
  }

  function renderBoxModelStrips(
    parent: HTMLElement,
    rect: DOMRect,
    bm: ElementPayload["boxModel"] | undefined,
  ): void {
    if (!bm) return;
    const [mt = 0, mr = 0, mb = 0, ml = 0] = bm.margin;
    const [pt = 0, pr = 0, pb = 0, pl = 0] = bm.padding;
    const [bt = 0, br = 0, bb = 0, bl = 0] = bm.border;
    const addRect = (x: number, y: number, w: number, h: number, bg: string): void => {
      if (w <= 0 || h <= 0) return;
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "fixed",
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${h}px`,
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
    if (pr > 0) {
      addRect(innerL + innerW - pr, innerT + pt, pr, Math.max(0, innerH - pt - pb), paddingBg);
    }
  }

  function renderSelectedOutlines(): void {
    ensureOverlaysMounted();
    selectionContainer.innerHTML = "";
    if (interactionMode === "comment" && (commentSelectedEl || commentSelectedSelector)) {
      let el = commentSelectedEl?.isConnected ? commentSelectedEl : null;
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
      if (commentSelectedSelector) {
        box.setAttribute("data-murasaki-selected-selector", commentSelectedSelector);
      }
      Object.assign(box.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${Math.max(4, rect.width)}px`,
        height: `${Math.max(4, rect.height)}px`,
        border: "2px solid #D97706",
        background: "rgba(217, 119, 6, 0.08)",
        borderRadius: "3px",
        boxSizing: "border-box",
      });
      const meta = extractReactMeta(el);
      const badgeText = meta.productComponentId
        ? `<${meta.productComponentId}>`
        : meta.componentName
          ? `<${meta.componentName}>`
          : el.tagName.toLowerCase();
      const tag = document.createElement("div");
      tag.textContent = badgeText;
      Object.assign(tag.style, {
        position: "fixed",
        left: `${Math.max(4, rect.left)}px`,
        top: `${Math.max(4, rect.top - 22)}px`,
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
    for (let idx = 0; idx < selectedSelectors.length; idx += 1) {
      const selector = selectedSelectors[idx];
      if (!selector) continue;
      let el: Element | null = null;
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
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${Math.max(4, rect.width)}px`,
        height: `${Math.max(4, rect.height)}px`,
        border: `1.5px solid ${accent}`,
        background: bgTint,
        boxSizing: "border-box",
      });
      const corners: Array<Partial<CSSStyleDeclaration>> = [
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
          border: `1.5px solid ${accent}`,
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
      pill.textContent = `${Math.round(rect.width)} ${sizing.width} × ${Math.round(rect.height)} ${sizing.height}`;
      Object.assign(pill.style, {
        position: "fixed",
        left: `${Math.round(rect.left + rect.width / 2)}px`,
        top: `${Math.min(window.innerHeight - 24, Math.round(rect.bottom + 6))}px`,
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

  function extractAncestors(el: Element): ElementPayload["ancestors"] {
    const out: ElementPayload["ancestors"] = [];
    let cur: Element | null = el.parentElement;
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

  function extractDenoisedStyles(el: Element): Record<string, string> | undefined {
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
    ] as const;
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
    const out: Record<string, string> = {};
    for (const prop of props) {
      const val = String(cs[prop] || "").trim();
      if (!val || noisyValues.has(val)) continue;
      if (prop === "opacity" && val === "1") continue;
      if (prop === "border" && val.startsWith("0px ")) continue;
      if (prop === "flexDirection" && cs.display !== "flex" && cs.display !== "inline-flex") {
        continue;
      }
      if (
        (prop === "justifyContent" || prop === "alignItems" || prop === "gap") &&
        !String(cs.display).includes("flex") &&
        !String(cs.display).includes("grid")
      ) {
        continue;
      }
      out[prop] = val;
    }
    const foldedPadding = collapseBox4(
      cs.paddingTop,
      cs.paddingRight,
      cs.paddingBottom,
      cs.paddingLeft,
    );
    if (foldedPadding && foldedPadding !== "0px") out.padding = foldedPadding;
    const foldedMargin = collapseBox4(cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft);
    if (foldedMargin && foldedMargin !== "0px") out.margin = foldedMargin;
    const foldedRadius = collapseBox4(
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    );
    if (foldedRadius && foldedRadius !== "0px") out.borderRadius = foldedRadius;
    return Object.keys(out).length > 0 ? out : undefined;
  }

  function extractDomSnippet(el: Element): string | undefined {
    try {
      const clone = el.cloneNode(true);
      if (clone instanceof Element) {
        clone.querySelectorAll("script, style").forEach((n) => {
          n.remove();
        });
        clone.querySelectorAll("[src^='data:']").forEach((n) => {
          n.setAttribute("src", "data:redacted");
        });
        clone.querySelectorAll("svg").forEach((svg) => {
          const w = svg.getAttribute("width") || "";
          const h = svg.getAttribute("height") || "";
          svg.innerHTML = "";
          if (w) svg.setAttribute("width", w);
          if (h) svg.setAttribute("height", h);
        });
        const html = (clone.outerHTML || "").replace(/\s{2,}/g, " ").trim();
        if (html.length <= 2500) return html;
        const headLen = Math.floor(2500 * 0.8);
        const tailLen = 2500 - headLen - 16;
        return `${html.slice(0, headLen)}…[omitted]…${html.slice(-tailLen)}`;
      }
    } catch {
      // Ignore clone errors on exotic DOM nodes
    }
    return undefined;
  }

  function inspectDomElement(el: Element): ElementPayload {
    const rect = el.getBoundingClientRect();
    const meta = extractReactMeta(el);
    return {
      selector: buildSelector(el),
      tagName: el.tagName.toLowerCase(),
      componentName: meta.componentName || meta.productComponentId,
      componentBreadcrumb: meta.componentBreadcrumb,
      productComponentId: meta.productComponentId,
      isDesignSystem: Boolean(meta.productComponentId),
      dataSource: meta.dataSource,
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

  // ---------------------------------------------------------------------------
  // Alt redline measurement overlays
  // ---------------------------------------------------------------------------

  const REDLINE_COLOR = "#F24822";
  let redlineNodes: HTMLElement[] = [];

  function clearRedline(): void {
    for (const node of redlineNodes) {
      node.remove();
    }
    redlineNodes = [];
  }

  interface RedlineSpec {
    side: RedlineSide;
    distance: number;
    left: number;
    top: number;
    width: number;
    height: number;
    labelX: number;
    labelY: number;
  }

  function computeRedlineSpecs(selectedRect: DOMRect, hoveredRect: DOMRect): RedlineSpec[] {
    const rectOf = (r: DOMRect): RectLike => ({
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
      x: r.left,
      y: r.top,
    });
    const s = rectOf(selectedRect);
    const t = rectOf(hoveredRect);
    const specs: RedlineSpec[] = [];

    const insetDistances = (outer: RectLike, inner: RectLike): Record<RedlineSide, number> => ({
      top: Math.max(0, Math.round(inner.top - outer.top)),
      right: Math.max(0, Math.round(outer.right - inner.right)),
      bottom: Math.max(0, Math.round(outer.bottom - inner.bottom)),
      left: Math.max(0, Math.round(inner.left - outer.left)),
    });

    const gapDistances = (a: RectLike, b: RectLike): Record<RedlineSide, number> => {
      const right = b.left >= a.right ? Math.round(b.left - a.right) : 0;
      const left = b.right <= a.left ? Math.round(a.left - b.right) : 0;
      const bottom = b.top >= a.bottom ? Math.round(b.top - a.bottom) : 0;
      const top = b.bottom <= a.top ? Math.round(a.top - b.bottom) : 0;
      return { top, right, bottom, left };
    };

    let distances: Record<RedlineSide, number>;
    if (t.left <= s.left && t.top <= s.top && t.right >= s.right && t.bottom >= s.bottom) {
      distances = insetDistances(t, s);
    } else if (s.left <= t.left && s.top <= t.top && s.right >= t.right && s.bottom >= t.bottom) {
      distances = insetDistances(s, t);
    } else {
      distances = gapDistances(s, t);
    }

    const sCenterX = (s.left + s.right) / 2;
    const sCenterY = (s.top + s.bottom) / 2;
    const tCenterX = (t.left + t.right) / 2;
    const tCenterY = (t.top + t.bottom) / 2;

    // top
    specs.push({
      side: "top",
      distance: distances.top,
      left: sCenterX - 0.75,
      top: Math.min(s.top, t.top),
      width: 1.5,
      height: Math.abs(s.top - t.top),
      labelX: sCenterX,
      labelY: (s.top + t.top) / 2,
    });
    // right
    specs.push({
      side: "right",
      distance: distances.right,
      left: Math.min(s.right, t.right),
      top: sCenterY - 0.75,
      width: Math.abs(t.right - s.right),
      height: 1.5,
      labelX: (s.right + t.right) / 2,
      labelY: sCenterY,
    });
    // bottom
    specs.push({
      side: "bottom",
      distance: distances.bottom,
      left: sCenterX - 0.75,
      top: Math.min(s.bottom, t.bottom),
      width: 1.5,
      height: Math.abs(t.bottom - s.bottom),
      labelX: sCenterX,
      labelY: (s.bottom + t.bottom) / 2,
    });
    // left
    specs.push({
      side: "left",
      distance: distances.left,
      left: Math.min(s.left, t.left),
      top: sCenterY - 0.75,
      width: Math.abs(s.left - t.left),
      height: 1.5,
      labelX: (s.left + t.left) / 2,
      labelY: sCenterY,
    });

    if (t.left <= s.left && t.top <= s.top && t.right >= s.right && t.bottom >= s.bottom) {
      // hovered is ancestor container: draw each padding distance from inner edge to outer edge
      const topSpec = specs[0];
      if (topSpec) {
        topSpec.top = t.top;
        topSpec.height = Math.max(0, s.top - t.top);
        topSpec.labelY = (t.top + s.top) / 2;
      }
      const rightSpec = specs[1];
      if (rightSpec) {
        rightSpec.left = s.right;
        rightSpec.width = Math.max(0, t.right - s.right);
        rightSpec.labelX = (s.right + t.right) / 2;
      }
      const bottomSpec = specs[2];
      if (bottomSpec) {
        bottomSpec.top = s.bottom;
        bottomSpec.height = Math.max(0, t.bottom - s.bottom);
        bottomSpec.labelY = (s.bottom + t.bottom) / 2;
      }
      const leftSpec = specs[3];
      if (leftSpec) {
        leftSpec.left = t.left;
        leftSpec.width = Math.max(0, s.left - t.left);
        leftSpec.labelX = (t.left + s.left) / 2;
      }
    } else if (s.left <= t.left && s.top <= t.top && s.right >= t.right && s.bottom >= t.bottom) {
      const topSpec = specs[0];
      if (topSpec) {
        topSpec.top = s.top;
        topSpec.height = Math.max(0, t.top - s.top);
        topSpec.labelY = (s.top + t.top) / 2;
      }
      const rightSpec = specs[1];
      if (rightSpec) {
        rightSpec.left = t.right;
        rightSpec.width = Math.max(0, s.right - t.right);
        rightSpec.labelX = (s.right + t.right) / 2;
      }
      const bottomSpec = specs[2];
      if (bottomSpec) {
        bottomSpec.top = t.bottom;
        bottomSpec.height = Math.max(0, s.bottom - t.bottom);
        bottomSpec.labelY = (s.bottom + t.bottom) / 2;
      }
      const leftSpec = specs[3];
      if (leftSpec) {
        leftSpec.left = s.left;
        leftSpec.width = Math.max(0, t.left - s.left);
        leftSpec.labelX = (s.left + t.left) / 2;
      }
    } else {
      // siblings / unrelated: place lines along the actual gap between nearest edges
      const topSpec = specs[0];
      if (topSpec) {
        const above = t.bottom <= s.top;
        topSpec.top = above ? t.bottom : s.top;
        topSpec.height = distances.top;
        topSpec.labelY = above
          ? (t.bottom + s.top) / 2
          : Math.min(s.top, t.top) + Math.abs(s.top - t.top) / 2;
      }
      const bottomSpec = specs[2];
      if (bottomSpec) {
        const below = t.top >= s.bottom;
        bottomSpec.top = below ? s.bottom : Math.min(s.bottom, t.bottom);
        bottomSpec.height = distances.bottom;
        bottomSpec.labelY = below ? (s.bottom + t.top) / 2 : bottomSpec.top + distances.bottom / 2;
      }
      const rightSpec = specs[1];
      if (rightSpec) {
        const toRight = t.left >= s.right;
        rightSpec.left = toRight ? s.right : Math.min(s.right, t.right);
        rightSpec.width = distances.right;
        rightSpec.labelX = toRight ? (s.right + t.left) / 2 : rightSpec.left + distances.right / 2;
      }
      const leftSpec = specs[3];
      if (leftSpec) {
        const toLeft = t.right <= s.left;
        leftSpec.left = toLeft ? t.right : Math.min(s.left, t.left);
        leftSpec.width = distances.left;
        leftSpec.labelX = toLeft ? (t.right + s.left) / 2 : leftSpec.left + distances.left / 2;
      }
      // keep label centers aligned with the two element centers for zero-gap sides
      const midX = (sCenterX + tCenterX) / 2;
      const midY = (sCenterY + tCenterY) / 2;
      if (topSpec && distances.top === 0) {
        topSpec.left = midX - 0.75;
        topSpec.top = midY;
        topSpec.labelX = midX;
        topSpec.labelY = midY;
      }
      if (bottomSpec && distances.bottom === 0) {
        bottomSpec.left = midX - 0.75;
        bottomSpec.top = midY;
        bottomSpec.labelX = midX;
        bottomSpec.labelY = midY;
      }
      if (rightSpec && distances.right === 0) {
        rightSpec.left = midX;
        rightSpec.top = midY - 0.75;
        rightSpec.labelX = midX;
        rightSpec.labelY = midY;
      }
      if (leftSpec && distances.left === 0) {
        leftSpec.left = midX;
        leftSpec.top = midY - 0.75;
        leftSpec.labelX = midX;
        leftSpec.labelY = midY;
      }
    }

    return specs;
  }

  function renderRedline(selectedEl: Element, hoveredEl: Element): void {
    clearRedline();
    if (!document.body) return;
    const selectedRect = selectedEl.getBoundingClientRect();
    const hoveredRect = hoveredEl.getBoundingClientRect();
    const specs = computeRedlineSpecs(selectedRect, hoveredRect);
    for (const spec of specs) {
      const node = document.createElement("div");
      node.setAttribute("data-murasaki-overlay", "redline");
      node.setAttribute("data-murasaki-redline-side", spec.side);
      node.setAttribute("data-murasaki-redline-value", String(spec.distance));
      Object.assign(node.style, {
        position: "fixed",
        left: `${spec.left}px`,
        top: `${spec.top}px`,
        width: `${Math.max(2, spec.width)}px`,
        height: `${Math.max(2, spec.height)}px`,
        background: REDLINE_COLOR,
        opacity: "1",
        pointerEvents: "none",
        zIndex: "2147483647",
        boxSizing: "border-box",
      });
      const label = document.createElement("span");
      label.textContent = `${spec.distance}px`;
      Object.assign(label.style, {
        position: "fixed",
        left: `${spec.labelX}px`,
        top: `${spec.labelY}px`,
        transform: "translate(-50%, -50%)",
        background: "#ffffff",
        color: REDLINE_COLOR,
        border: `1px solid ${REDLINE_COLOR}`,
        borderRadius: "3px",
        padding: "1px 4px",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: "10px",
        fontWeight: "600",
        lineHeight: "1.2",
        whiteSpace: "nowrap",
        pointerEvents: "none",
      });
      node.appendChild(label);
      document.body.appendChild(node);
      redlineNodes.push(node);
    }
  }

  // ---------------------------------------------------------------------------
  // Hierarchy navigation (ArrowUp/Down & Alt + Wheel)
  // ---------------------------------------------------------------------------

  function getSingleSelectedElement(): Element | null {
    if (interactionMode !== "inspect" || selectedSelectors.length !== 1) return null;
    const selector = selectedSelectors[0];
    if (!selector) return null;
    try {
      const found = document.querySelector(selector);
      if (found) return found;
    } catch {
      // fall through to last selected element when selector is stale
    }
    return lastSelectedElement?.isConnected ? lastSelectedElement : null;
  }

  function isClampedAtRoot(el: Element): boolean {
    const root = document.getElementById("root");
    if (root?.contains(el)) {
      return el === root || el.parentElement === root;
    }
    return el.parentElement === document.body || el.parentElement === document.documentElement;
  }

  function emitHierarchySelection(next: Element): void {
    const selector = buildSelector(next);
    selectedSelectors = [selector];
    lastSelectedElement = next;
    hierarchyCurrent = next;
    renderSelectedOutlines();
    const payload: ElementPayload = { ...inspectDomElement(next), append: false };
    window.__murasakiLastSelection = payload;
    pendingSelections.push(payload);
    window.dispatchEvent(new CustomEvent("murasaki:select", { detail: payload }));
  }

  function navigateHierarchy(direction: "up" | "down"): boolean {
    if (interactionMode !== "inspect") return false;
    const current = hierarchyCurrent?.isConnected ? hierarchyCurrent : getSingleSelectedElement();
    if (!current) return false;

    if (direction === "up") {
      if (isClampedAtRoot(current)) return false;
      const parent = current.parentElement;
      if (!parent) return false;
      hierarchyStack.push(current);
      hierarchyCurrent = parent;
      emitHierarchySelection(parent);
      return true;
    }

    while (hierarchyStack.length > 0) {
      const next = hierarchyStack.pop();
      if (next?.isConnected) {
        hierarchyCurrent = next;
        emitHierarchySelection(next);
        return true;
      }
    }
    return false;
  }

  function getPrimarySelectedForRedline(): Element | null {
    if (interactionMode !== "inspect") return null;
    if (selectedSelectors.length !== 1) return null;
    return getSingleSelectedElement();
  }

  // ---------------------------------------------------------------------------
  // Comment region drag & DOM interactions
  // ---------------------------------------------------------------------------

  let commentDrag: { startX: number; startY: number; target: Element } | null = null;
  let suppressNextCommentClick = false;

  document.addEventListener(
    "mousemove",
    (event) => {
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
            left: `${left}px`,
            top: `${top}px`,
            width: `${width}px`,
            height: `${height}px`,
          });
          hoverBox.style.display = "none";
          hoverLabel.style.display = "none";
          clearRedline();
          return;
        }
      }
      const target = event.target;
      if (!(target instanceof Element) || isOverlayEl(target)) return;
      if (interactionMode === "comment" && commentSelectedSelector) {
        hoverBox.style.display = "none";
        hoverLabel.style.display = "none";
        clearRedline();
        return;
      }
      ensureOverlaysMounted();
      const rect = target.getBoundingClientRect();
      const meta = extractReactMeta(target);
      const labelText = meta.productComponentId
        ? `<${meta.productComponentId}>`
        : meta.componentName
          ? `<${meta.componentName}>`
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
        border: `1.5px solid ${accent}`,
        background: bgTint,
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${Math.max(4, rect.width)}px`,
        height: `${Math.max(4, rect.height)}px`,
      });
      hoverLabel.textContent = labelText;
      Object.assign(hoverLabel.style, {
        display: "block",
        background: accent,
        left: `${Math.max(4, rect.left)}px`,
        top: `${Math.max(4, rect.top - 22)}px`,
      });

      if (interactionMode === "inspect" && event.altKey) {
        const selected = getPrimarySelectedForRedline();
        if (selected && selected !== target) {
          renderRedline(selected, target);
        } else {
          clearRedline();
        }
      } else {
        clearRedline();
      }
    },
    true,
  );

  document.addEventListener("mouseleave", () => {
    hoverBoxModelContainer.innerHTML = "";
    hoverBox.style.display = "none";
    hoverLabel.style.display = "none";
    regionBox.style.display = "none";
    commentDrag = null;
    clearRedline();
  });

  document.addEventListener(
    "mousedown",
    (event) => {
      if (interactionMode === "off") return;
      if (event.button === 1) return;
      const target = event.target;
      if (!(target instanceof Element) || isOverlayEl(target)) return;
      event.preventDefault();
      if (interactionMode === "comment" && event.button === 0) {
        commentDrag = { startX: event.clientX, startY: event.clientY, target };
      }
    },
    true,
  );

  document.addEventListener(
    "mouseup",
    (event) => {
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
    },
    true,
  );

  document.addEventListener(
    "click",
    (event) => {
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
        window.dispatchEvent(
          new CustomEvent("murasaki:comment-element", { detail: commentPayload }),
        );
        return;
      }

      const payload: ElementPayload = {
        ...inspectDomElement(target),
        append: Boolean(event.shiftKey || event.metaKey || event.ctrlKey),
      };
      if (!payload.append) {
        selectedSelectors = [payload.selector];
        lastSelectedElement = target;
        hierarchyCurrent = target;
        hierarchyStack = [];
        renderSelectedOutlines();
      }
      window.__murasakiLastSelection = payload;
      pendingSelections.push(payload);
      window.dispatchEvent(new CustomEvent("murasaki:select", { detail: payload }));
    },
    true,
  );

  // Keyboard hierarchy navigation and Alt release redline cleanup
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        if (interactionMode !== "inspect") return;
        const target = event.target;
        if (
          target &&
          target instanceof HTMLElement &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        const moved = navigateHierarchy(event.key === "ArrowUp" ? "up" : "down");
        if (moved) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (event) => {
      if (event.key === "Alt") {
        clearRedline();
      }
    },
    true,
  );

  let outlineSyncRaf = false;
  const scheduleOutlineSync = (): void => {
    if (outlineSyncRaf || (selectedSelectors.length === 0 && !commentSelectedSelector)) return;
    outlineSyncRaf = true;
    window.requestAnimationFrame(() => {
      outlineSyncRaf = false;
      renderSelectedOutlines();
    });
  };
  window.addEventListener("scroll", scheduleOutlineSync, { passive: true });
  window.addEventListener("resize", scheduleOutlineSync, { passive: true });

  function collectDomSnapshot(): Array<Record<string, unknown>> {
    const root = document.getElementById("root") || document.body;
    if (!root) return [];
    const nodes: Array<Record<string, unknown>> = [];
    const seenSelectors = new Set<string>();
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
  }

  function highlightDiff(diff: {
    added?: string[];
    modified?: string[];
    removed?: string[];
  }): number {
    ensureOverlaysMounted();
    diffContainer.innerHTML = "";
    const entries = [
      ...(diff?.added || []).map((selector) => ({ selector, kind: "added", color: "#16a34a" })),
      ...(diff?.modified || []).map((selector) => ({
        selector,
        kind: "modified",
        color: "#d97706",
      })),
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
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${Math.max(6, rect.width)}px`,
        height: `${Math.max(6, rect.height)}px`,
        border: `2px dashed ${item.color}`,
        background:
          item.kind === "added"
            ? "rgba(22, 163, 74, 0.08)"
            : item.kind === "modified"
              ? "rgba(217, 119, 6, 0.08)"
              : "rgba(220, 38, 38, 0.08)",
        borderRadius: "4px",
      });
      diffContainer.appendChild(box);
    }
    return diffContainer.children.length;
  }

  function applyInteractionMode(nextMode: InteractionMode): InteractionMode {
    interactionMode = nextMode === "inspect" || nextMode === "comment" ? nextMode : "off";
    if (document.documentElement) {
      document.documentElement.style.cursor = interactionMode === "comment" ? "crosshair" : "";
    }
    if (interactionMode !== "comment") {
      commentSelectedSelector = null;
      commentSelectedEl = null;
    }
    if (interactionMode === "off") {
      hoverBoxModelContainer.innerHTML = "";
      hoverBox.style.display = "none";
      hoverLabel.style.display = "none";
      regionBox.style.display = "none";
      commentDrag = null;
      selectionContainer.innerHTML = "";
      clearRedline();
      hierarchyCurrent = null;
      hierarchyStack = [];
    } else {
      renderSelectedOutlines();
    }
    return interactionMode;
  }

  function setCommentSelected(selector: string | null): string | null {
    commentSelectedSelector = typeof selector === "string" && selector.length > 0 ? selector : null;
    if (!commentSelectedSelector) {
      commentSelectedEl = null;
    } else {
      try {
        const matched = document.querySelector(commentSelectedSelector);
        if (matched) {
          if (!commentSelectedEl?.isConnected || matched !== commentSelectedEl) {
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
  }

  window.__murasakiInspector = {
    isSelectionMode: () => interactionMode !== "off",
    setInteractionMode: (mode: unknown) =>
      applyInteractionMode(mode === "inspect" || mode === "comment" ? mode : "off"),
    setSelectionMode: (enabled: unknown) => applyInteractionMode(enabled ? "inspect" : "off"),
    setCommentSelectedSelector: (selector: unknown) =>
      setCommentSelected(typeof selector === "string" ? selector : null),
    setOverlayVisible: (visible: unknown) => {
      const show = Boolean(visible);
      const display = show ? "" : "none";
      hoverBoxModelContainer.style.display = display;
      selectionContainer.style.display = display;
      hoverBox.style.display = show ? hoverBox.style.display : "none";
      hoverLabel.style.display = show ? hoverLabel.style.display : "none";
      regionBox.style.display = show ? regionBox.style.display : "none";
      if (!show) clearRedline();
      return show;
    },
    setSelectedSelectors: (selectors: unknown) => {
      selectedSelectors = Array.isArray(selectors)
        ? selectors.filter((item): item is string => typeof item === "string" && item.length > 0)
        : [];
      if (selectedSelectors.length === 1 && selectedSelectors[0]) {
        try {
          const matched = document.querySelector(selectedSelectors[0]);
          if (matched) {
            if (!hierarchyCurrent || hierarchyCurrent !== matched) {
              hierarchyCurrent = matched;
              hierarchyStack = [];
            }
            lastSelectedElement = matched;
          }
        } catch {
          // Ignore invalid selector
        }
      } else if (selectedSelectors.length === 0) {
        hierarchyCurrent = null;
        hierarchyStack = [];
      }
      renderSelectedOutlines();
      return selectedSelectors.length;
    },
    consumePendingSelections: () => {
      const copy = pendingSelections.slice();
      pendingSelections.length = 0;
      return copy;
    },
    inspectSelector: (selector: unknown) => {
      if (typeof selector !== "string") return null;
      const el = document.querySelector(selector);
      return el ? inspectDomElement(el) : null;
    },
    collectDomSnapshot: () => collectDomSnapshot(),
    highlightDiff: (diff: unknown) =>
      highlightDiff((diff ?? {}) as { added?: string[]; modified?: string[]; removed?: string[] }),
    clearDiffHighlights: () => {
      diffContainer.innerHTML = "";
    },
  };

  // ---------------------------------------------------------------------------
  // Raw anchor interception, console/error forwarding & host key/wheel RPC
  // ---------------------------------------------------------------------------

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

  const formatArg = (arg: unknown): string => {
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
  console.error = (...args: unknown[]) => {
    origConsoleError(...args);
    postToHost({ type: "console-error", message: args.map(formatArg).join(" ") });
  };

  window.addEventListener("error", (event) => {
    const errText = event.error ? formatArg(event.error) : event.message;
    postToHost({
      type: "console-error",
      message: errText || "Uncaught error in preview frame",
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    postToHost({
      type: "console-error",
      message: `Unhandled rejection: ${formatArg(event.reason)}`,
    });
  });

  window.addEventListener("murasaki:select", (event) => {
    postToHost({ type: "select", payload: (event as CustomEvent).detail });
  });

  window.addEventListener("murasaki:comment-element", (event) => {
    postToHost({ type: "comment-element", payload: (event as CustomEvent).detail });
  });

  window.addEventListener("murasaki:comment-region", (event) => {
    postToHost({ type: "comment-region", payload: (event as CustomEvent).detail });
  });

  const shouldForwardHostKey = (event: KeyboardEvent): boolean => {
    const target = event.target;
    if (
      target &&
      target instanceof HTMLElement &&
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
    if (
      event.shiftKey &&
      (code === "Digit1" || code === "Digit0" || event.key === "!" || event.key === ")")
    ) {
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

  // ---------------------------------------------------------------------------
  // Animation freeze controller (pauses CSS/WAAPI/rAF/timers on demand)
  // ---------------------------------------------------------------------------

  let isFrozen = false;
  const pausedAnimations = new Set<Animation>();
  const queuedRafCallbacks: Array<{ cb: FrameRequestCallback; cancelled: boolean }> = [];
  const deferredTimerCallbacks: Array<() => void> = [];
  const origRaf = window.requestAnimationFrame.bind(window);
  const origCancelRaf = window.cancelAnimationFrame.bind(window);
  const origSetTimeout = window.setTimeout.bind(window);
  const origSetInterval = window.setInterval.bind(window);
  const freezeStyleId = "__murasaki_freeze_style__";

  const ensureFreezeStyle = (): void => {
    if (document.getElementById(freezeStyleId) || !document.head) return;
    const st = document.createElement("style");
    st.id = freezeStyleId;
    st.textContent =
      ".murasaki-frozen, .murasaki-frozen *, .murasaki-frozen *::before, .murasaki-frozen *::after { animation-play-state: paused !important; transition-duration: 0s !important; scroll-behavior: auto !important; }";
    document.head.appendChild(st);
  };

  const applyFrozenClass = (frozen: boolean): void => {
    const targets = [document.documentElement, document.getElementById("root")];
    for (const target of targets) {
      if (!target) continue;
      if (frozen) {
        target.classList.add("murasaki-frozen");
      } else {
        target.classList.remove("murasaki-frozen");
      }
    }
  };

  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    if (isFrozen) {
      const entry = { cb, cancelled: false };
      queuedRafCallbacks.push(entry);
      return -queuedRafCallbacks.length;
    }
    return origRaf(cb);
  };
  window.cancelAnimationFrame = (id: number): void => {
    if (typeof id === "number" && id < 0) {
      const entry = queuedRafCallbacks[-id - 1];
      if (entry) entry.cancelled = true;
      return;
    }
    origCancelRaf(id);
  };
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
    if (typeof handler !== "function") {
      return origSetTimeout(handler, timeout, ...args) as number;
    }
    return origSetTimeout(() => {
      if (isFrozen) {
        deferredTimerCallbacks.push(() => (handler as (...a: unknown[]) => void)(...args));
      } else {
        (handler as (...a: unknown[]) => void)(...args);
      }
    }, timeout) as number;
  }) as typeof window.setTimeout;
  window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
    if (typeof handler !== "function") {
      return origSetInterval(handler, timeout, ...args) as number;
    }
    return origSetInterval(() => {
      if (!isFrozen) (handler as (...a: unknown[]) => void)(...args);
    }, timeout) as number;
  }) as typeof window.setInterval;

  // ---------------------------------------------------------------------------
  // Comment anchor live tracking
  // ---------------------------------------------------------------------------

  let trackedAnchors: CommentAnchorSpec[] = [];
  let lastAnchorPayloadJson = "";
  let anchorLoopRaf: number | null = null;
  let anchorMutationObserver: MutationObserver | null = null;

  const measureAndPostAnchors = (): void => {
    if (trackedAnchors.length === 0) return;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1;
    const results: Record<string, CommentAnchorRect> = {};
    for (const item of trackedAnchors) {
      let el: Element | null = null;
      try {
        el = document.querySelector(item.selector);
      } catch {
        el = null;
      }
      if (!el?.isConnected) {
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
        !hidden && rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh;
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

  const scheduleAnchorSync = (): void => {
    if (trackedAnchors.length === 0) return;
    measureAndPostAnchors();
    if (anchorLoopRaf !== null) return;
    let lastTick = 0;
    const tick = (ts: number): void => {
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

  const setFrozenState = (nextFrozen: boolean): void => {
    const target = Boolean(nextFrozen);
    if (target === isFrozen) return;
    isFrozen = target;
    ensureFreezeStyle();
    if (isFrozen) {
      applyFrozenClass(true);
      const docWithAnimations = document as Document & { getAnimations?: () => Animation[] };
      if (typeof docWithAnimations.getAnimations === "function") {
        for (const anim of docWithAnimations.getAnimations()) {
          try {
            if (anim.playState === "running") {
              anim.pause();
              pausedAnimations.add(anim);
            }
          } catch {
            // Ignore animation pause failures
          }
        }
      }
    } else {
      applyFrozenClass(false);
      for (const anim of pausedAnimations) {
        try {
          if (anim.playState === "paused") anim.play();
        } catch {
          // Ignore animation play failures
        }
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
        } catch {
          // Timer callback failures should not break unfreeze
        }
      }
      scheduleAnchorSync();
      if (tourTargetEl?.isConnected) {
        startTourLoop();
      }
    }
  };

  const setTrackedCommentAnchors = (anchors: unknown): void => {
    trackedAnchors = Array.isArray(anchors)
      ? (anchors as unknown[]).filter(
          (a): a is CommentAnchorSpec =>
            Boolean(a) &&
            typeof a === "object" &&
            typeof (a as CommentAnchorSpec).id === "string" &&
            typeof (a as CommentAnchorSpec).selector === "string",
        )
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

  window.addEventListener("scroll", () => measureAndPostAnchors(), {
    passive: true,
    capture: true,
  });
  window.addEventListener("resize", () => measureAndPostAnchors(), { passive: true });

  // ---------------------------------------------------------------------------
  // In-frame Tour spotlight + virtual cursor
  // ---------------------------------------------------------------------------

  let tourSpotlight: HTMLDivElement | null = null;
  let tourCursor: HTMLDivElement | null = null;
  let tourTargetEl: Element | null = null;
  let tourLoopRaf: number | null = null;

  function resolveTourTarget(ref: string): Element | null {
    const agent = getMurasakiAgent();
    if (agent) {
      const resolver = agent.resolveRef ?? agent.elementOf;
      if (typeof resolver === "function") {
        try {
          const resolved = (resolver as (value: string) => unknown).call(agent, ref);
          if (resolved instanceof Element) return resolved;
        } catch {
          // Try next resolver
        }
      }
    }
    const globalResolver = window.__MURASAKI_AGENT_ELEMENT_OF__;
    if (typeof globalResolver === "function") {
      try {
        const resolved = globalResolver(ref);
        if (resolved instanceof Element) return resolved;
      } catch {
        // Fall back to attribute selector
      }
    }
    const candidates = Array.from(document.querySelectorAll("[data-agent-ref]"));
    const matchedByAttr =
      candidates.find((el) => el.getAttribute("data-agent-ref") === ref) ?? null;
    if (matchedByAttr) return matchedByAttr;
    // flows.json refs can also be standard CSS selectors targeting real DOM elements.
    try {
      return document.querySelector(ref);
    } catch {
      return null;
    }
  }

  function clearTour(): void {
    if (tourLoopRaf !== null) {
      origCancelRaf(tourLoopRaf);
      tourLoopRaf = null;
    }
    tourTargetEl = null;
    tourSpotlight?.remove();
    tourSpotlight = null;
    tourCursor?.remove();
    tourCursor = null;
  }

  function ensureTourNodes(): void {
    if (!tourSpotlight) {
      tourSpotlight = document.createElement("div");
      tourSpotlight.setAttribute("data-murasaki-overlay", "tour-spotlight");
      Object.assign(tourSpotlight.style, {
        position: "fixed",
        pointerEvents: "none",
        zIndex: "2147483640",
        border: "2px solid #2563eb",
        borderRadius: "10px",
        background: "transparent",
        boxSizing: "border-box",
        transition: "left 140ms ease, top 140ms ease, width 140ms ease, height 140ms ease",
      });
      document.body?.appendChild(tourSpotlight);
    }
    if (!tourCursor) {
      tourCursor = document.createElement("div");
      tourCursor.setAttribute("data-murasaki-overlay", "tour-cursor");
      Object.assign(tourCursor.style, {
        position: "fixed",
        pointerEvents: "none",
        zIndex: "2147483642",
        width: "18px",
        height: "18px",
        borderRadius: "999px",
        background: "radial-gradient(circle, #2563eb 0 4px, #ffffff 4.5px 100%)",
        border: "1px solid rgba(37, 99, 235, 0.55)",
        boxShadow: "0 2px 8px rgba(15, 23, 42, 0.25)",
        transform: "translate(-50%, -50%)",
        transition: "left 180ms ease, top 180ms ease",
      });
      document.body?.appendChild(tourCursor);
    }
  }

  function updateTourOverlay(): void {
    if (!tourTargetEl?.isConnected) return;
    ensureTourNodes();
    const rect = tourTargetEl.getBoundingClientRect();
    const pad = 4;
    const left = rect.left - pad;
    const top = rect.top - pad;
    const width = rect.width + pad * 2;
    const height = rect.height + pad * 2;
    if (tourSpotlight) {
      Object.assign(tourSpotlight.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${Math.max(0, width)}px`,
        height: `${Math.max(0, height)}px`,
        boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.55)",
      });
    }
    if (tourCursor) {
      Object.assign(tourCursor.style, {
        left: `${rect.left + rect.width / 2}px`,
        top: `${rect.top + rect.height / 2}px`,
      });
    }
  }

  function startTourLoop(): void {
    if (tourLoopRaf !== null) return;
    const tick = (): void => {
      tourLoopRaf = null;
      if (!tourTargetEl?.isConnected) {
        clearTour();
        return;
      }
      updateTourOverlay();
      tourLoopRaf = origRaf(tick);
    };
    updateTourOverlay();
    tourLoopRaf = origRaf(tick);
  }

  function highlightTourStep(ref: string, narrate?: string): void {
    clearTour();
    const target = resolveTourTarget(ref);
    if (!target) {
      postToHost({
        type: "step-error",
        ref,
        message: `Tour target "${ref}" was not found in the preview frame.`,
      });
      return;
    }
    tourTargetEl = target;
    try {
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    } catch {
      target.scrollIntoView();
    }
    ensureTourNodes();
    if (tourSpotlight && typeof narrate === "string") {
      tourSpotlight.setAttribute("data-narrate", narrate);
    }
    startTourLoop();
  }

  // ---------------------------------------------------------------------------
  // Host key / wheel / scroll forwarding
  // ---------------------------------------------------------------------------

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

  window.addEventListener(
    "wheel",
    (event) => {
      if (event.altKey && interactionMode === "inspect") {
        navigateHierarchy(event.deltaY < 0 ? "up" : "down");
        event.preventDefault();
        event.stopPropagation();
        return;
      }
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

  // ---------------------------------------------------------------------------
  // Host <-> preview message RPC
  // ---------------------------------------------------------------------------

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data;
    if (
      !msg ||
      typeof msg !== "object" ||
      (msg as Record<string, unknown>).source !== "murasaki-host"
    ) {
      return;
    }
    const message = msg as Record<string, unknown>;
    const inspector = window.__murasakiInspector;
    switch (message.type) {
      case "set-mode":
        if (typeof message.mode === "string" && message.mode) renderMode = message.mode;
        break;
      case "set-interaction-mode":
        inspector?.setInteractionMode?.(message.mode);
        break;
      case "set-comment-selected-selector":
        inspector?.setCommentSelectedSelector?.(message.selector ?? null);
        break;
      case "set-selection-mode":
        inspector?.setSelectionMode?.(Boolean(message.enabled));
        break;
      case "set-overlay-visible":
        inspector?.setOverlayVisible?.(Boolean(message.visible));
        break;
      case "set-selected-selectors":
        inspector?.setSelectedSelectors?.(
          Array.isArray(message.selectors) ? message.selectors : [],
        );
        break;
      case "set-frozen":
        setFrozenState(Boolean(message.frozen));
        break;
      case "set-comment-anchors":
        setTrackedCommentAnchors(message.anchors);
        break;
      case "collect-dom-snapshot":
        postToHost({
          type: "dom-snapshot",
          requestId: message.requestId,
          nodes: inspector ? inspector.collectDomSnapshot?.() : [],
        });
        break;
      case "highlight-diff":
        inspector?.highlightDiff?.(message.diff);
        break;
      case "clear-diff":
        inspector?.clearDiffHighlights?.();
        break;
      case "scroll-to":
        window.scrollTo(0, Number(message.scrollY) || 0);
        break;
      case "tour-highlight":
        highlightTourStep(
          typeof message.ref === "string" ? message.ref : "",
          typeof message.narrate === "string" ? message.narrate : undefined,
        );
        break;
      case "tour-clear":
        clearTour();
        break;
      case "agent-snapshot": {
        const agent = getMurasakiAgent();
        try {
          const items =
            agent && typeof agent.snapshot === "function"
              ? (agent.snapshot as () => unknown)()
              : [];
          postToHost({
            type: "agent-snapshot",
            requestId: message.requestId,
            available: Boolean(agent && typeof agent.snapshot === "function"),
            items: Array.isArray(items) ? items : [],
          });
        } catch (err) {
          postToHost({
            type: "agent-snapshot",
            requestId: message.requestId,
            available: false,
            items: [],
            error: err instanceof Error ? err.message : String(err),
          });
        }
        break;
      }
      case "agent-act": {
        const agent = getMurasakiAgent();
        if (!agent || typeof agent.act !== "function") {
          postToHost({
            type: "agent-act-result",
            requestId: message.requestId,
            ok: false,
            error: "window.__MURASAKI_AGENT__ is not available in this frame.",
          });
          break;
        }
        Promise.resolve(
          (agent.act as (input: { steps: unknown[] }) => unknown)({
            steps: Array.isArray(message.steps) ? message.steps : [],
          }),
        )
          .then((result) => {
            postToHost({
              type: "agent-act-result",
              requestId: message.requestId,
              ok: true,
              result: result ?? null,
            });
          })
          .catch((err: unknown) => {
            postToHost({
              type: "agent-act-result",
              requestId: message.requestId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        break;
      }
    }
  });

  const notifyReady = (): void => {
    window.requestAnimationFrame(() => {
      postToHost({ type: "ready" });
    });
  };

  if (document.readyState === "complete") {
    notifyReady();
  } else {
    window.addEventListener("load", notifyReady, { once: true });
  }

  window.addEventListener("pagehide", () => clearTour(), { once: true });
}
