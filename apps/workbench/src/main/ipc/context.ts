import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  AcpSessionManager,
  CanvasService,
  CommentService,
  DesignSystemRegistryService,
  PageCheckService,
  PreviewRuntimeManager,
  SkillMaterializeItem,
  TimelineService,
  WorkspaceService,
} from "@murasaki/core";
import type { MurasakiLoopbackMcpServer } from "@murasaki/mcp";
import { listBundledSkills, type MurasakiSkillId, readBundledSkill } from "@murasaki/skills";
import type { BrowserWindow } from "electron";
import type {
  CommentsChangedEvent,
  TimelineChangedEvent,
  WorkbenchSettings,
} from "../../shared/ipc-types.js";
import type { WorkspaceWatcher } from "../workspace-watcher.js";

export const MAX_DIALOG_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export const DEFAULT_SETTINGS: WorkbenchSettings = {
  locale: "zh-CN",
  theme: "system",
  defaultViewport: "desktop",
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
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
    defaultAdapterId:
      typeof raw?.defaultAdapterId === "string" && raw.defaultAdapterId.trim()
        ? raw.defaultAdapterId.trim()
        : DEFAULT_SETTINGS.defaultAdapterId,
    defaultSkillIds: Array.isArray(raw?.defaultSkillIds)
      ? raw.defaultSkillIds
      : [...DEFAULT_SETTINGS.defaultSkillIds],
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

export interface IpcHandlerContext {
  homeDir: string;
  mcpBin: string | undefined;
  getWindow: () => BrowserWindow | null;
  workspaceService: WorkspaceService;
  dsRegistryService: DesignSystemRegistryService;
  timelineService: TimelineService;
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
  cleanupWorkspaceRuntime: (workspaceId: string) => Promise<void>;
  emitCommentsChanged: (event: CommentsChangedEvent) => void;
  emitTimelineChanged: (event: TimelineChangedEvent) => void;
}
