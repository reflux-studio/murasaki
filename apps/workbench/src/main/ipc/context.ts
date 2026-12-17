import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  AcpSessionManager,
  AgentPermissionMode,
  CanvasService,
  CommentService,
  DesignSystemEditorService,
  DesignSystemRegistryService,
  DesignSystemService,
  PageCheckService,
  PreviewRuntimeManager,
  ProjectService,
  SkillMaterializeItem,
  TimelineService,
} from "@murasaki/core";
import { ProjectIdSchema } from "@murasaki/core";
import type { McpTimelineChangedEvent, MurasakiLoopbackMcpServer } from "@murasaki/mcp";
import { listBundledSkills, type MurasakiSkillId, readBundledSkill } from "@murasaki/skills";
import type { BrowserWindow } from "electron";
import type { CommentsChangedEvent, WorkbenchSettings } from "../../shared/ipc-types.js";
import type { WorkspaceWatcher } from "../workspace-watcher.js";

export const MAX_DIALOG_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const VALID_PERMISSION_MODES = new Set<AgentPermissionMode>(["ask", "supervised", "auto"]);

export const DEFAULT_SETTINGS: WorkbenchSettings = {
  locale: "zh-CN",
  theme: "system",
  defaultViewport: "desktop",
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
  defaultPermissionMode: "auto",
  defaultAdapterId: "codex",
  defaultSkillIds: listBundledSkills().map((s) => s.id),
  customAdapters: [],
  providerOverrides: {},
};

export function mergeSettings(
  raw: Partial<WorkbenchSettings> | null | undefined,
): WorkbenchSettings {
  return {
    locale: raw?.locale === "zh-CN" || raw?.locale === "en" ? raw.locale : DEFAULT_SETTINGS.locale,
    theme:
      raw?.theme === "light" || raw?.theme === "dark" || raw?.theme === "system"
        ? raw.theme
        : DEFAULT_SETTINGS.theme,
    defaultViewport:
      raw?.defaultViewport === "desktop" ||
      raw?.defaultViewport === "narrow" ||
      raw?.defaultViewport === "fit"
        ? raw.defaultViewport
        : DEFAULT_SETTINGS.defaultViewport,
    defaultExpandWorkSteps:
      typeof raw?.defaultExpandWorkSteps === "boolean"
        ? raw.defaultExpandWorkSteps
        : DEFAULT_SETTINGS.defaultExpandWorkSteps,
    sendShortcut:
      raw?.sendShortcut === "enter" || raw?.sendShortcut === "cmd-enter"
        ? raw.sendShortcut
        : DEFAULT_SETTINGS.sendShortcut,
    defaultPermissionMode:
      raw?.defaultPermissionMode && VALID_PERMISSION_MODES.has(raw.defaultPermissionMode)
        ? raw.defaultPermissionMode
        : DEFAULT_SETTINGS.defaultPermissionMode,
    defaultAdapterId:
      typeof raw?.defaultAdapterId === "string" && raw.defaultAdapterId.trim()
        ? raw.defaultAdapterId.trim()
        : DEFAULT_SETTINGS.defaultAdapterId,
    defaultSkillIds: Array.isArray(raw?.defaultSkillIds)
      ? raw.defaultSkillIds
      : [...DEFAULT_SETTINGS.defaultSkillIds],
    ...(typeof raw?.utilityAdapterId === "string" && raw.utilityAdapterId.trim()
      ? { utilityAdapterId: raw.utilityAdapterId.trim() }
      : {}),
    ...(typeof raw?.utilityModel === "string" && raw.utilityModel.trim()
      ? { utilityModel: raw.utilityModel.trim() }
      : {}),
    ...(typeof raw?.utilityEffort === "string" && raw.utilityEffort.trim()
      ? { utilityEffort: raw.utilityEffort.trim() }
      : {}),
    customAdapters: Array.isArray(raw?.customAdapters) ? raw.customAdapters : [],
    providerOverrides:
      raw?.providerOverrides && typeof raw.providerOverrides === "object"
        ? raw.providerOverrides
        : {},
  };
}

export function readSettingsSync(settingsPath: string): WorkbenchSettings {
  try {
    if (!existsSync(settingsPath)) {
      return { ...DEFAULT_SETTINGS, defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds] };
    }
    const parsed = JSON.parse(readFileSync(settingsPath, "utf8")) as Partial<WorkbenchSettings>;
    return mergeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS, defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds] };
  }
}

const nodeRequire = createRequire(import.meta.url);

export function resolveMcpServerBin(): string | undefined {
  try {
    const pkgJsonPath = nodeRequire.resolve("@murasaki/mcp/package.json");
    return path.join(path.dirname(pkgJsonPath), "dist", "bin.js");
  } catch {
    return undefined;
  }
}

export async function resolveBundledSkillItems(
  _skillIds?: string[],
): Promise<SkillMaterializeItem[]> {
  const selected = listBundledSkills();
  const items: SkillMaterializeItem[] = [];
  for (const entry of selected) {
    const content = await readBundledSkill(entry.id as MurasakiSkillId);
    items.push({
      id: entry.id,
      description: entry.description,
      content,
    });
  }
  return items;
}

export function deriveHeuristicMeta(
  kind: "project" | "design-system" | "draft",
  prompt: string,
  existingIds: Set<string>,
): { title: string; slug: string } {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  let stripped = normalized;
  const prefixRe =
    /^(?:请帮我|帮我|请你|麻烦你?|我想|想要|想|请|做一个|做个|创建一个|创建个|新建一个|新建个|设计一个|设计个|搭建一个|搭建个|开发一个|开发个|实现一个|实现个|i want to |i'd like to |help me |please |build an? |create an? |design an? |make an? )/i;
  while (prefixRe.test(stripped)) {
    const next = stripped.replace(prefixRe, "").trim();
    if (!next || next === stripped) break;
    stripped = next;
  }
  const firstClause = (stripped || normalized).split(/[。！？\n,.!?;]/)[0]?.trim() ?? "";
  const fallbackTitle =
    kind === "design-system" ? "新设计体系" : kind === "draft" ? "新工作区" : "新项目";
  const maxTitleLen = /[\u4e00-\u9fff]/.test(firstClause) ? 16 : 28;
  const title = (firstClause || fallbackTitle).slice(0, maxTitleLen).trim() || fallbackTitle;

  const prefix = kind === "design-system" ? "ds" : kind === "draft" ? "d" : "p";
  const asciiTokens = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  const shortHash = createHash("sha1")
    .update(`${kind}:${normalized || Date.now()}`)
    .digest("hex")
    .slice(0, 6);
  const baseSlug =
    asciiTokens.length >= 2 && !/^\d+$/.test(asciiTokens) ? asciiTokens : `${prefix}-${shortHash}`;

  const schema = ProjectIdSchema;
  let candidate = baseSlug;
  let idx = 2;
  while (existingIds.has(candidate) || !schema.safeParse(candidate).success) {
    candidate = `${baseSlug.slice(0, 48)}-${idx}`;
    idx += 1;
  }
  return { title, slug: candidate };
}

export interface IpcHandlerContext {
  homeDir: string;
  mcpBin: string | undefined;
  getWindow: () => BrowserWindow | null;
  designSystemService: DesignSystemService;
  dsRegistryService: DesignSystemRegistryService;
  projectService: ProjectService;
  timelineService: TimelineService;
  dsEditorService: DesignSystemEditorService;
  workspaceWatcher: WorkspaceWatcher;
  previewManager: PreviewRuntimeManager;
  pageCheckService: PageCheckService;
  canvasService: CanvasService;
  commentService: CommentService;
  acpSessionManager: AcpSessionManager;
  getLoopbackMcp: () => MurasakiLoopbackMcpServer | null;
  ensureLoopbackMcp: () => Promise<MurasakiLoopbackMcpServer>;
  loadSettings: () => Promise<WorkbenchSettings>;
  saveSettings: (patch: Partial<WorkbenchSettings>) => Promise<WorkbenchSettings>;
  cleanupProjectRuntime: (projectId: string) => Promise<void>;
  emitCommentsChanged: (event: CommentsChangedEvent) => void;
  emitTimelineChanged: (event: McpTimelineChangedEvent) => void;
}
