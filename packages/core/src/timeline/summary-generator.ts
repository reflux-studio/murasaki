import path from "node:path";
import type { DesignSystemDiff, ReleaseBumpKind } from "../design-system/diff.js";
import type { MilestoneType } from "./service.js";

export interface GeneratedMilestoneSummary {
  type: MilestoneType;
  title: string;
  summary: string;
  pages: string[];
  systemUpdates: string[];
}

export interface GeneratedReleaseSummary {
  recommendedBump: ReleaseBumpKind;
  title: string;
  breaking: string[];
  tokens: string[];
  components: string[];
  motions: string[];
  notes: string[];
}

function classifyChangedFiles(files: string[]) {
  const pages = new Set<string>();
  const components = new Set<string>();
  const tokens: string[] = [];
  const motions: string[] = [];
  const designSystemFiles: string[] = [];
  const packages = new Set<string>();
  const other: string[] = [];

  for (const raw of files) {
    const rel = raw.replace(/\\/g, "/");
    if (
      /(?:^|\/)tokens\//.test(rel) ||
      rel.endsWith("tokens.dtcg.json") ||
      rel.endsWith("tokens.css")
    ) {
      tokens.push(path.basename(rel));
    } else if (/(?:^|\/)motions\//.test(rel)) {
      motions.push(path.basename(rel));
    } else if (/(?:^|\/)components\/([^/]+)/.test(rel)) {
      const m = /(?:^|\/)components\/([^/]+)/.exec(rel);
      if (m?.[1]) {
        components.add(m[1].replace(/\.(component\.json|json|tsx|ts)$/, ""));
      }
    } else if (/^design-systems\//.test(rel)) {
      designSystemFiles.push(rel);
    } else if (/(?:^|\/)pages\/([^/]+)/.test(rel)) {
      const m = /(?:^|\/)pages\/([^/]+)/.exec(rel);
      if (m?.[1]) {
        pages.add(m[1].replace(/\.(tsx|jsx|ts)$/, ""));
      }
    } else if (/^packages\/([^/]+)/.test(rel)) {
      const m = /^packages\/([^/]+)/.exec(rel);
      if (m?.[1]) packages.add(m[1]);
    } else {
      other.push(rel);
    }
  }

  return {
    pages: Array.from(pages).sort(),
    components: Array.from(components).sort(),
    tokens: Array.from(new Set(tokens)).sort(),
    motions: Array.from(new Set(motions)).sort(),
    designSystemFiles: Array.from(new Set(designSystemFiles)).sort(),
    packages: Array.from(packages).sort(),
    other,
  };
}

/**
 * Pure deterministic commit summary derived from the working-tree file changes only.
 */
export function generateCommitSummary(input: {
  changedFiles: string[];
}): GeneratedMilestoneSummary {
  const groups = classifyChangedFiles(input.changedFiles);

  const systemUpdates = [
    ...groups.tokens.map((t) => `Token: ${t}`),
    ...groups.components.map((c) => `组件: ${c}`),
    ...groups.motions.map((m) => `动效: ${m}`),
    ...groups.designSystemFiles.map((f) => `设计体系文件: ${f}`),
    ...groups.packages.map((p) => `共享包: ${p}`),
  ];

  let type: MilestoneType = "milestone";
  let title = "更新工作区设计稿";
  if (systemUpdates.length > 0 && groups.pages.length === 0) {
    type = "system";
    title =
      groups.components.length > 0
        ? `更新设计体系组件（${groups.components.slice(0, 2).join("、")}）`
        : "更新设计体系 Token 与规范";
  } else if (groups.pages.length > 0 && systemUpdates.length === 0) {
    type = "page";
    title = `迭代页面（${groups.pages.slice(0, 2).join("、")}）`;
  } else if (groups.pages.length > 0 && systemUpdates.length > 0) {
    type = "milestone";
    title = `同步页面与设计体系（共 ${input.changedFiles.length} 处改动）`;
  }

  const summaryParts: string[] = [];
  if (groups.pages.length > 0) summaryParts.push(`涉及页面：${groups.pages.join("、")}`);
  if (systemUpdates.length > 0) summaryParts.push(`体系更新：${systemUpdates.join("、")}`);
  if (summaryParts.length === 0 && input.changedFiles.length > 0) {
    summaryParts.push(`共修改 ${input.changedFiles.length} 个工作区文件`);
  }

  return {
    type,
    title,
    summary: summaryParts.join("；"),
    pages: groups.pages,
    systemUpdates,
  };
}

/**
 * Pure deterministic release summary derived from a snapshot diff.
 */
export function generateReleaseSummary(input: {
  dsName: string;
  diff: DesignSystemDiff;
  isFirstRelease?: boolean;
}): GeneratedReleaseSummary {
  const { diff, dsName } = input;
  const removedTokenCount = diff.tokens.removed.length;
  const removedAssetCount = diff.assets.removed.length;
  const addedAssetCount = diff.assets.added.length;

  const breaking = [
    ...diff.tokens.removed.map((t) => `移除 Token: ${t}`),
    ...diff.assets.removed.map((a) => `移除资产: ${a}`),
  ];
  const title = input.isFirstRelease
    ? `${dsName} 首次发布`
    : addedAssetCount > 0
      ? `新增资产（${diff.assets.added.slice(0, 3).join("、")}）`
      : removedAssetCount > 0 || removedTokenCount > 0
        ? `含移除变更（${breaking.length} 项）`
        : diff.tokens.changed.length > 0
          ? `更新设计 Token（${diff.tokens.changed.slice(0, 2).join("、")}）`
          : "维护更新";

  return {
    recommendedBump: diff.recommendedBump,
    title,
    breaking,
    tokens: [...diff.tokens.added, ...diff.tokens.changed],
    components: [
      ...diff.assets.added.filter((a) => a.startsWith("components:")),
      ...diff.assets.changed.filter((a) => a.startsWith("components:")),
    ],
    motions: [
      ...diff.assets.added.filter((a) => a.startsWith("motions:")),
      ...diff.assets.changed.filter((a) => a.startsWith("motions:")),
    ],
    notes:
      addedAssetCount > 0 || removedAssetCount > 0 || diff.tokens.changed.length > 0
        ? [
            `新增资产 ${diff.assets.added.length} 项`,
            `修改资产 ${diff.assets.changed.length} 项`,
            `移除资产 ${diff.assets.removed.length} 项`,
            `Token 变更 ${diff.tokens.changed.length} 项`,
          ].filter((n) => !/ 0 项$/.test(n))
        : [],
  };
}
