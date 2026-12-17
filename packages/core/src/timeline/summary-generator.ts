import path from "node:path";
import type { MilestoneType } from "./service.js";

export type ReleaseBumpKind = "patch" | "minor" | "major";

export interface GeneratedMilestoneSummary {
  type: MilestoneType;
  title: string;
  summary: string;
  pages: string[];
  systemUpdates: string[];
  source: "utility-model" | "deterministic";
}

export interface GeneratedReleaseSummary {
  recommendedBump: ReleaseBumpKind;
  title: string;
  breaking: string[];
  tokens: string[];
  components: string[];
  motions: string[];
  notes: string[];
  source: "utility-model" | "deterministic";
}

export type UtilityModelCompleter = (prompt: string) => Promise<string>;

export interface SummaryGeneratorOptions {
  /** Optional lightweight utility model completer (Zed-style commit/release note generator). */
  complete?: UtilityModelCompleter;
}

function classifyChangedFiles(files: string[]) {
  const pages = new Set<string>();
  const components = new Set<string>();
  const tokens: string[] = [];
  const motions: string[] = [];
  const other: string[] = [];

  for (const raw of files) {
    const rel = raw.replace(/\\/g, "/");
    if (/(?:^|\/)tokens\//.test(rel) || rel.endsWith("tokens.css")) {
      tokens.push(path.basename(rel));
    } else if (/(?:^|\/)motions\//.test(rel)) {
      motions.push(path.basename(rel));
    } else if (/(?:^|\/)components\/([^/]+)/.test(rel)) {
      const m = /(?:^|\/)components\/([^/]+)/.exec(rel);
      if (m?.[1]) {
        components.add(m[1].replace(/\.(component\.json|tsx|ts)$/, ""));
      }
    } else if (/(?:^|\/)pages\/([^/]+)/.test(rel)) {
      const m = /(?:^|\/)pages\/([^/]+)/.exec(rel);
      if (m?.[1]) {
        pages.add(m[1].replace(/\.(tsx|jsx|ts)$/, ""));
      }
    } else {
      other.push(rel);
    }
  }

  return {
    pages: Array.from(pages).sort(),
    components: Array.from(components).sort(),
    tokens: Array.from(new Set(tokens)).sort(),
    motions: Array.from(new Set(motions)).sort(),
    other,
  };
}

function tryParseJson<T>(raw: string): T | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

/**
 * Generates structured milestone commit summaries and SemVer Design System release notes
 * from real workspace diffs via an optional lightweight utility model, with a fast
 * deterministic diff-based fallback so users never have to write release notes by hand.
 */
export class SummaryGeneratorService {
  private readonly complete?: UtilityModelCompleter;

  constructor(options: SummaryGeneratorOptions = {}) {
    this.complete = options.complete;
  }

  async generateMilestoneSummary(input: {
    changedFiles: string[];
    diffText?: string;
  }): Promise<GeneratedMilestoneSummary> {
    const groups = classifyChangedFiles(input.changedFiles);

    if (this.complete && input.diffText) {
      const prompt = [
        "You generate concise, structured Chinese design milestone summaries from a workspace diff.",
        'Return ONLY valid JSON: {"type":"milestone|page|system|polish|refactor","title":"<=24 chars","summary":"1-2 concise sentences","pages":[],"systemUpdates":[]}',
        `Changed files:\n${input.changedFiles.slice(0, 40).join("\n")}`,
        `Diff:\n${input.diffText.slice(0, 4500)}`,
      ].join("\n\n");
      try {
        const raw = await this.complete(prompt);
        const parsed = tryParseJson<Partial<GeneratedMilestoneSummary>>(raw);
        if (parsed?.title && parsed.title.trim()) {
          return {
            type: parsed.type ?? "milestone",
            title: parsed.title.trim().slice(0, 60),
            summary: (parsed.summary ?? "").trim(),
            pages: Array.isArray(parsed.pages) ? parsed.pages.map(String) : groups.pages,
            systemUpdates: Array.isArray(parsed.systemUpdates)
              ? parsed.systemUpdates.map(String)
              : [...groups.components, ...groups.tokens],
            source: "utility-model",
          };
        }
      } catch {
        // Fall through to deterministic summary
      }
    }

    const systemUpdates = [
      ...groups.tokens.map((t) => `Token: ${t}`),
      ...groups.components.map((c) => `组件: ${c}`),
      ...groups.motions.map((m) => `动效: ${m}`),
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
      source: "deterministic",
    };
  }

  async generateReleaseSummary(input: {
    dsName: string;
    changedFiles: string[];
    diffText?: string;
    isFirstRelease?: boolean;
  }): Promise<GeneratedReleaseSummary> {
    const groups = classifyChangedFiles(input.changedFiles);

    if (this.complete && input.diffText) {
      const prompt = [
        `You generate structured Chinese SemVer release notes for Design System "${input.dsName}".`,
        'Return ONLY valid JSON: {"recommendedBump":"patch|minor|major","title":"<=28 chars","breaking":[],"tokens":[],"components":[],"motions":[],"notes":[]}',
        `Changed files:\n${input.changedFiles.slice(0, 40).join("\n")}`,
        `Diff:\n${input.diffText.slice(0, 4500)}`,
      ].join("\n\n");
      try {
        const raw = await this.complete(prompt);
        const parsed = tryParseJson<Partial<GeneratedReleaseSummary>>(raw);
        if (parsed?.title && parsed.title.trim()) {
          return {
            recommendedBump: parsed.recommendedBump ?? "patch",
            title: parsed.title.trim().slice(0, 80),
            breaking: Array.isArray(parsed.breaking) ? parsed.breaking.map(String) : [],
            tokens: Array.isArray(parsed.tokens) ? parsed.tokens.map(String) : groups.tokens,
            components: Array.isArray(parsed.components)
              ? parsed.components.map(String)
              : groups.components,
            motions: Array.isArray(parsed.motions) ? parsed.motions.map(String) : groups.motions,
            notes: Array.isArray(parsed.notes) ? parsed.notes.map(String) : [],
            source: "utility-model",
          };
        }
      } catch {
        // Fall through to deterministic summary
      }
    }

    const recommendedBump: ReleaseBumpKind = input.isFirstRelease
      ? "minor"
      : groups.components.length > 0
        ? "minor"
        : "patch";

    const title = input.isFirstRelease
      ? `${input.dsName} 首次发布`
      : groups.components.length > 0
        ? `更新组件（${groups.components.slice(0, 3).join("、")}）`
        : groups.tokens.length > 0
          ? `更新设计 Token（${groups.tokens.slice(0, 2).join("、")}）`
          : `维护更新（${input.changedFiles.length} 项文件变更）`;

    return {
      recommendedBump,
      title,
      breaking: [],
      tokens: groups.tokens,
      components: groups.components,
      motions: groups.motions,
      notes: input.changedFiles.length > 0 ? [`包含 ${input.changedFiles.length} 个文件更新`] : [],
      source: "deterministic",
    };
  }
}
