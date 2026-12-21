import { describe, expect, it } from "vitest";
import {
  buildCanvasTreeDsSections,
  type CanvasTreePageItem,
  dsGroupBodyWrapperClass,
  groupCanvasTreePages,
  makeDsCollectionPageId,
  makeDsLanguagePageId,
  parseDsCollectionPageId,
  parseDsLanguagePageId,
  resolveCanvasBootPage,
} from "../src/renderer/src/components/canvas/canvas-page-tree-model.js";

const SECTIONS = ["overview", "colors", "typography", "spacing", "motion"] as const;

function makeDsPages(
  dsId: string,
  dsName: string,
  collections: Array<{ collectionId: string; name: string; assets: string[] }>,
): CanvasTreePageItem[] {
  const pages: CanvasTreePageItem[] = SECTIONS.map((section) => ({
    id: makeDsLanguagePageId(dsId, section),
    name: section,
    kind: "ds-language" as const,
    dsId,
    dsName,
    dsSection: section,
  }));
  for (const collection of collections) {
    for (const assetId of collection.assets) {
      pages.push({
        id: makeDsCollectionPageId(dsId, collection.collectionId, assetId),
        name: assetId,
        kind: "ds-collection",
        collectionId: collection.collectionId,
        collectionName: collection.name,
        dsId,
        dsName,
      });
    }
  }
  return pages;
}

describe("CanvasPageTreeMenu DS grouping model (TC-16)", () => {
  it("builds flat collection groups for a single Design System", () => {
    const pages = makeDsPages("ext-ds", "Ink UI", [
      { collectionId: "components", name: "组件", assets: ["button", "card"] },
      { collectionId: "patterns", name: "页面模式", assets: ["login-flow"] },
      { collectionId: "charts", name: "图表", assets: ["bar-chart"] },
    ]);

    const result = buildCanvasTreeDsSections(pages);
    expect(result.mode).toBe("single");
    expect(result.groups).toHaveLength(1);
    const group = result.groups[0];
    expect(group?.dsId).toBe("ext-ds");
    expect(group?.dsName).toBe("Ink UI");
    expect(group?.languagePages.map((p) => p.id)).toEqual(
      SECTIONS.map((section) => makeDsLanguagePageId("ext-ds", section)),
    );
    expect(group?.collectionGroups.map((collection) => collection.id)).toEqual([
      "components",
      "patterns",
      "charts",
    ]);
    expect(group?.collectionGroups[0]?.items).toHaveLength(2);
    expect(group?.collectionGroups[2]?.name).toBe("图表");
  });

  it("groups by manifest.name when two Design Systems are present", () => {
    const pages = [
      ...makeDsPages("ext-ds", "Ink UI", [
        { collectionId: "components", name: "组件", assets: ["button"] },
      ]),
      ...makeDsPages("local-ds", "Local Brand", [
        { collectionId: "exemplars", name: "参考页", assets: ["pricing-page"] },
      ]),
    ];

    const result = buildCanvasTreeDsSections(pages);
    expect(result.mode).toBe("multiple");
    expect(result.groups.map((group) => group.dsId)).toEqual(["ext-ds", "local-ds"]);
    expect(result.groups.map((group) => group.dsName)).toEqual(["Ink UI", "Local Brand"]);
    for (const group of result.groups) {
      expect(group.languagePages).toHaveLength(5);
      expect(group.totalCount).toBeGreaterThanOrEqual(6);
    }
    expect(result.groups[1]?.collectionGroups[0]?.items[0]?.id).toBe(
      makeDsCollectionPageId("local-ds", "exemplars", "pricing-page"),
    );
  });

  it("parses both DS language and collection page ids", () => {
    expect(parseDsLanguagePageId("__ds_lang__:ds-a8dc16:colors")).toEqual({
      dsId: "ds-a8dc16",
      section: "colors",
    });
    expect(parseDsCollectionPageId("__ds_col__:ext-ds:components:button")).toEqual({
      dsId: "ext-ds",
      collectionId: "components",
      assetId: "button",
    });
    expect(parseDsLanguagePageId("overview")).toBeNull();
    expect(parseDsCollectionPageId("__ds_lang__:ext-ds:colors")).toBeNull();
  });

  it("renders flat single-DS bodies at level 1 and indents only multi-DS groups", () => {
    const single = buildCanvasTreeDsSections(
      makeDsPages("ext-ds", "Ink UI", [
        { collectionId: "components", name: "组件", assets: ["button"] },
      ]),
    );
    expect(single.mode).toBe("single");
    expect(dsGroupBodyWrapperClass(single.mode === "single")).toBeUndefined();

    const multiple = buildCanvasTreeDsSections([
      ...makeDsPages("ext-ds", "Ink UI", []),
      ...makeDsPages("local-ds", "Local Brand", []),
    ]);
    expect(multiple.mode).toBe("multiple");
    expect(dsGroupBodyWrapperClass(false)).toContain("ml-3.5");
  });

  it("groups JSON-driven pages by group while preserving declaration order", () => {
    const pages: CanvasTreePageItem[] = [
      { id: "home", name: "首页", kind: "page" },
      { id: "billing", name: "账单", kind: "page", group: "财务" },
      { id: "settings", name: "设置", kind: "page" },
      { id: "invoice", name: "发票", kind: "page", group: "财务" },
      { id: "workspace", name: "工作区", kind: "page", group: "系统" },
      { id: "blank", name: "无分组", kind: "page", group: "  " },
    ];

    const nodes = groupCanvasTreePages(pages);
    expect(
      nodes.map((node) => (node.type === "page" ? node.page.id : `group:${node.name}`)),
    ).toEqual(["home", "group:财务", "settings", "group:系统", "blank"]);
    const finance = nodes[1];
    expect(finance?.type).toBe("group");
    if (finance?.type === "group") {
      expect(finance.pages.map((page) => page.id)).toEqual(["billing", "invoice"]);
    }
  });

  it("auto-selects the first DS overview page and detects an empty canvas state", () => {
    const dsPages = makeDsPages("ext-ds", "Ink UI", []);
    const dsOnly = resolveCanvasBootPage({ explicitPageCount: 0, pages: dsPages });
    expect(dsOnly.isEmptyCanvas).toBe(false);
    expect(dsOnly.fallbackPageId).toBe(makeDsLanguagePageId("ext-ds", "overview"));

    const withoutOverview = dsPages.filter(
      (page) => parseDsLanguagePageId(page.id)?.section !== "overview",
    );
    const fallback = resolveCanvasBootPage({ explicitPageCount: 0, pages: withoutOverview });
    expect(fallback.isEmptyCanvas).toBe(false);
    expect(fallback.fallbackPageId).toBe(withoutOverview[0]?.id);

    const empty = resolveCanvasBootPage({ explicitPageCount: 0, pages: [] });
    expect(empty.isEmptyCanvas).toBe(true);
    expect(empty.fallbackPageId).toBeNull();

    const normal = resolveCanvasBootPage({
      explicitPageCount: 1,
      pages: [{ id: "overview", name: "概览", kind: "page" }],
    });
    expect(normal.isEmptyCanvas).toBe(false);
    expect(normal.fallbackPageId).toBeNull();
  });
});
