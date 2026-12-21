import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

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
  componentBreadcrumb?: string[];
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

function stripQueryAndHash(raw: string): string {
  const qIndex = raw.indexOf("?");
  const hIndex = raw.indexOf("#");
  const cut = qIndex === -1 ? hIndex : hIndex === -1 ? qIndex : Math.min(qIndex, hIndex);
  return cut === -1 ? raw : raw.slice(0, cut);
}

/**
 * Normalize a browser URL or filesystem path into a POSIX path relative to projectRoot.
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
    .replace(/^\/__murasaki\/module\//, "/")
    .replace(/^\/__murasaki\/ds\/[^/]+\//, "/");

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

function truncateSnippet(snippet: string, maxChars = 2500): string {
  if (snippet.length <= maxChars) return snippet;
  const headLen = Math.floor(maxChars * 0.8);
  const tailLen = Math.max(0, maxChars - headLen - 16);
  return `${snippet.slice(0, headLen)}…[omitted]…${tailLen > 0 ? snippet.slice(-tailLen) : ""}`;
}

function toPascalCase(id: string): string {
  return id
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
 * Resolve a browser-captured selected element anchor to an exact workspace file:line location.
 * Source positions come synchronously from the in-memory `data-murasaki-source` attribute injected
 * by the preview transform (see `injectJsxSourceLocations`) with a deterministic DS fallback.
 */
export async function resolveElementToWorkspaceSource(
  projectRoot: string,
  payload: {
    selector: string;
    tagName?: string;
    componentName?: string;
    componentBreadcrumb?: string[];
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
  },
): Promise<SelectedElementAnchor> {
  const anchor: SelectedElementAnchor = {
    selector: payload.selector,
    tagName: payload.tagName ?? "div",
    componentName: payload.componentName,
    ...(payload.componentBreadcrumb && payload.componentBreadcrumb.length > 0
      ? { componentBreadcrumb: payload.componentBreadcrumb }
      : {}),
    productComponentId: payload.productComponentId,
    isDesignSystem: payload.isDesignSystem ?? Boolean(payload.productComponentId),
    textSnippet: payload.textSnippet ?? "",
    bounds: payload.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
    sizingMode: payload.sizingMode,
    boxModel: payload.boxModel,
    ancestors: payload.ancestors,
    computedStyles: payload.computedStyles,
    domSnippet: payload.domSnippet ? truncateSnippet(payload.domSnippet, 2500) : undefined,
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

  // Deterministic fallback: resolve local DesignSystem component source, or bound @ds ref.
  if (payload.productComponentId) {
    const pascal = toPascalCase(payload.productComponentId);
    const localDsRoot = path.join(projectRoot, "design-systems");
    if (existsSync(localDsRoot)) {
      try {
        const dsDirs = (await readdir(localDsRoot, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
          .map((entry) => entry.name)
          .sort();
        for (const dsId of dsDirs) {
          for (const candidate of [
            `design-systems/${dsId}/code/react/${pascal}.tsx`,
            `design-systems/${dsId}/code/react/${payload.productComponentId}.tsx`,
          ]) {
            if (existsSync(path.join(projectRoot, candidate))) {
              anchor.sourceFile = candidate;
              anchor.sourceLine = 1;
              return anchor;
            }
          }
        }
      } catch {
        // Ignore unreadable design-systems directory during fallback probing
      }
    }
    for (const compRel of [
      `src/components/${pascal}.tsx`,
      `design-system/code/react/${pascal}.tsx`,
    ]) {
      if (existsSync(path.join(projectRoot, compRel))) {
        anchor.sourceFile = compRel;
        anchor.sourceLine = 1;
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
