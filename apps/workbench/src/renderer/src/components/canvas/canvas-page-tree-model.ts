import type { CanvasPageKind } from "../../../../shared/ipc-types";

export type DsLanguageSection = "overview" | "colors" | "typography" | "spacing" | "motion";

export const DS_LANGUAGE_SECTIONS: DsLanguageSection[] = [
  "overview",
  "colors",
  "typography",
  "spacing",
  "motion",
];

export const DS_LANGUAGE_SECTION_LABELS: Record<DsLanguageSection, string> = {
  overview: "概览",
  colors: "色彩",
  typography: "排版与图标",
  spacing: "间距与形态",
  motion: "动效与交互",
};

export function makeDsLanguagePageId(dsId: string, section: DsLanguageSection): string {
  return `__ds_lang__:${dsId}:${section}`;
}

export function makeDsCollectionPageId(
  dsId: string,
  collectionId: string,
  assetId: string,
): string {
  return `__ds_col__:${dsId}:${collectionId}:${assetId}`;
}

export function parseDsLanguagePageId(
  pageId: string,
): { dsId: string; section: DsLanguageSection } | null {
  if (!pageId.startsWith("__ds_lang__:")) return null;
  const parts = pageId.slice("__ds_lang__:".length).split(":");
  if (parts.length < 2) return null;
  const dsId = parts[0];
  const section = parts[1];
  if (!dsId || !section) return null;
  if (!DS_LANGUAGE_SECTIONS.includes(section as DsLanguageSection)) return null;
  return { dsId, section: section as DsLanguageSection };
}

export function parseDsCollectionPageId(
  pageId: string,
): { dsId: string; collectionId: string; assetId: string } | null {
  if (!pageId.startsWith("__ds_col__:")) return null;
  const parts = pageId.slice("__ds_col__:".length).split(":");
  if (parts.length < 3) return null;
  const [dsId, collectionId, assetId] = parts;
  if (!dsId || !collectionId || !assetId) return null;
  return { dsId, collectionId, assetId };
}

export interface CanvasTreeChildItem {
  id: string;
  name: string;
  subtitle?: string;
}

export interface CanvasTreePageItem {
  id: string;
  name: string;
  kind: CanvasPageKind;
  /** Optional JSON-driven page group name; pages sharing a group collapse together. */
  group?: string;
  /** Optional App id this page belongs to; omitted for cross-app flow pages */
  appId?: string;
  subtitle?: string;
  sourceLabel?: string;
  frameCount?: number;
  /** Optional nested items (e.g. frames under a page in Focused Preview mode) */
  children?: CanvasTreeChildItem[];
  /** Extensible collection id & display name */
  collectionId?: string;
  collectionName?: string;
  /** Owning DesignSystem id/name for unified design-language and collection pages */
  dsId?: string;
  dsName?: string;
  dsSection?: DsLanguageSection;
}

export interface CanvasTreeCollectionGroup {
  id: string;
  name: string;
  order: number;
  items: CanvasTreePageItem[];
}

export interface CanvasTreeDsGroup {
  dsId: string;
  dsName: string;
  languagePages: CanvasTreePageItem[];
  collectionGroups: CanvasTreeCollectionGroup[];
  totalCount: number;
}

export interface CanvasTreeDsSections {
  mode: "single" | "multiple";
  groups: CanvasTreeDsGroup[];
}

export type CanvasTreePageNode =
  | { type: "page"; page: CanvasTreePageItem }
  | { type: "group"; name: string; pages: CanvasTreePageItem[] };

/**
 * Group regular pages by their optional JSON-driven `group` field while
 * preserving declaration order of both flat pages and first-seen groups.
 */
export function groupCanvasTreePages(pages: CanvasTreePageItem[]): CanvasTreePageNode[] {
  const nodes: CanvasTreePageNode[] = [];
  const groups = new Map<string, Extract<CanvasTreePageNode, { type: "group" }>>();
  for (const page of pages) {
    const groupName = page.group?.trim();
    if (!groupName) {
      nodes.push({ type: "page", page });
      continue;
    }
    let group = groups.get(groupName);
    if (!group) {
      group = { type: "group", name: groupName, pages: [] };
      groups.set(groupName, group);
      nodes.push(group);
    }
    group.pages.push(page);
  }
  return nodes;
}

export function isCanvasDsPage(page: CanvasTreePageItem): boolean {
  return page.kind === "ds-language" || page.kind === "ds-collection";
}

export interface CanvasBootPageResolution {
  isEmptyCanvas: boolean;
  fallbackPageId: string | null;
}

/**
 * Resolve initial page / empty state for the canvas view:
 * - explicit canvas pages exist -> normal behavior
 * - no explicit pages but DS pages exist -> auto-select first DS overview (or first DS page)
 * - neither exists -> empty canvas state
 */
export function resolveCanvasBootPage(input: {
  explicitPageCount: number;
  pages: CanvasTreePageItem[];
}): CanvasBootPageResolution {
  if (input.explicitPageCount > 0) {
    return { isEmptyCanvas: false, fallbackPageId: null };
  }
  const dsPages = input.pages.filter(isCanvasDsPage);
  if (dsPages.length === 0) {
    return { isEmptyCanvas: true, fallbackPageId: null };
  }
  const overviewPage = dsPages.find(
    (page) => parseDsLanguagePageId(page.id)?.section === "overview",
  );
  return {
    isEmptyCanvas: false,
    fallbackPageId: (overviewPage ?? dsPages[0])?.id ?? null,
  };
}

export const DS_GROUP_BODY_INDENT_CLASS =
  "ml-3.5 flex flex-col gap-0.5 border-l border-border/60 pl-2";

/**
 * Single-DS (`flat === true`) renders language/collection groups directly at
 * level 1 under the 设计体系 header; multi-DS indents under each DS header.
 */
export function dsGroupBodyWrapperClass(flat: boolean): string | undefined {
  return flat ? undefined : DS_GROUP_BODY_INDENT_CLASS;
}

const DEFAULT_COLLECTION_LABELS: Record<string, { name: string; order: number }> = {
  components: { name: "组件", order: 1 },
  patterns: { name: "页面模式", order: 2 },
  exemplars: { name: "参考页", order: 3 },
  motions: { name: "动效", order: 4 },
};

function sectionOrder(page: CanvasTreePageItem): number {
  const section = page.dsSection ?? parseDsLanguagePageId(page.id)?.section;
  if (!section) return 99;
  const idx = DS_LANGUAGE_SECTIONS.indexOf(section);
  return idx >= 0 ? idx : 99;
}

/**
 * Build the single-DS vs multi-DS page-tree structure:
 * - 1 DS: flat ("single") — language pages + collection groups render directly.
 * - >=2 DS: grouped ("multiple") — collapsed by human-readable `manifest.name`.
 */
export function buildCanvasTreeDsSections(pages: CanvasTreePageItem[]): CanvasTreeDsSections {
  const dsPages = pages.filter(
    (page) => page.kind === "ds-language" || page.kind === "ds-collection",
  );
  if (dsPages.length === 0) {
    return { mode: "single", groups: [] };
  }

  const order: string[] = [];
  const byDsId = new Map<
    string,
    {
      dsId: string;
      dsName: string;
      languagePages: CanvasTreePageItem[];
      collections: Map<string, CanvasTreeCollectionGroup>;
    }
  >();

  for (const page of dsPages) {
    const parsed = parseDsLanguagePageId(page.id) ?? parseDsCollectionPageId(page.id);
    const dsId = page.dsId ?? parsed?.dsId ?? "default";
    let group = byDsId.get(dsId);
    if (!group) {
      order.push(dsId);
      group = {
        dsId,
        dsName: page.dsName?.trim() || dsId,
        languagePages: [],
        collections: new Map(),
      };
      byDsId.set(dsId, group);
    } else if (page.dsName?.trim() && group.dsName === dsId) {
      group.dsName = page.dsName.trim();
    }

    if (page.kind === "ds-language") {
      group.languagePages.push(page);
      continue;
    }

    const collectionId = page.collectionId ?? "other";
    const builtin = DEFAULT_COLLECTION_LABELS[collectionId];
    const existing = group.collections.get(collectionId);
    if (existing) {
      existing.items.push(page);
    } else {
      group.collections.set(collectionId, {
        id: collectionId,
        name: page.collectionName || builtin?.name || collectionId,
        order: builtin?.order ?? 10,
        items: [page],
      });
    }
  }

  const groups: CanvasTreeDsGroup[] = order.flatMap((dsId) => {
    const entry = byDsId.get(dsId);
    if (!entry) return [];
    const languagePages = [...entry.languagePages].sort(
      (a, b) => sectionOrder(a) - sectionOrder(b) || a.name.localeCompare(b.name),
    );
    const collectionGroups = Array.from(entry.collections.values()).sort(
      (a, b) => a.order - b.order || a.name.localeCompare(b.name),
    );
    const totalCount =
      languagePages.length +
      collectionGroups.reduce((count, collection) => count + collection.items.length, 0);
    return [
      {
        dsId: entry.dsId,
        dsName: entry.dsName,
        languagePages,
        collectionGroups,
        totalCount,
      },
    ];
  });

  return {
    mode: groups.length >= 2 ? "multiple" : "single",
    groups,
  };
}
