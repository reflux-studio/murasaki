import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import {
  AcpSessionManager,
  AgentAdapterRegistry,
  type AgentAdapterSpec,
  type AgentPermissionMode,
  AuditService,
  buildAugmentedChildEnv,
  CanvasService,
  CommentService,
  capturePreviewRoute,
  computeDomDiff,
  createInspectorOverlayScript,
  DesignSystemEditorService,
  DesignSystemService,
  type DraftAssetKind,
  DraftIdSchema,
  DraftService,
  exportDtcgTokens,
  GenericAcpDriverSession,
  GovernanceService,
  LivePreviewDiagnostics,
  MAX_ATTACHMENT_IMAGE_BYTES,
  makeDesignSystemBaselineProjectId,
  PreviewRuntimeManager,
  ProjectIdSchema,
  ProjectService,
  persistAttachmentImage,
  ReviewDiffService,
  readJsonFile,
  resolveChromiumExecutablePath,
  resolveElementToWorkspaceSource,
  resolveMurasakiHome,
  type SkillMaterializeItem,
  VariationService,
  writeJsonAtomic,
} from "@murasaki/core";
import {
  type McpAskUserQuestionInput,
  type McpAskUserQuestionResult,
  type McpDraftLifecycleEvent,
  type McpInlineApprovalRequest,
  type MurasakiLoopbackMcpServer,
  startMurasakiLoopbackMcpServer,
} from "@murasaki/mcp";
import { listBundledSkills, type MurasakiSkillId, readBundledSkill } from "@murasaki/skills";
import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import type {
  ChatAttachmentDraft,
  CommentsChangedEvent,
  UtilityDeriveMetaResult,
  WorkbenchSettings,
} from "../shared/ipc-types.js";
import { captureProjectPreview } from "./preview-capture.js";

const MAX_DIALOG_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const execFileAsync = promisify(execFile);

const VALID_PERMISSION_MODES = new Set<AgentPermissionMode>(["ask", "supervised", "auto"]);

const DEFAULT_SETTINGS: WorkbenchSettings = {
  locale: "zh-CN",
  theme: "system",
  defaultViewport: "desktop",
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
  defaultPermissionMode: "supervised",
  defaultAdapterId: "codex",
  defaultSkillIds: listBundledSkills().map((s) => s.id),
  customAdapters: [],
  providerOverrides: {},
};

function mergeSettings(raw: Partial<WorkbenchSettings> | null | undefined): WorkbenchSettings {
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

function readSettingsSync(settingsPath: string): WorkbenchSettings {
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

function resolveMcpServerBin(): string | undefined {
  try {
    const pkgJsonPath = nodeRequire.resolve("@murasaki/mcp/package.json");
    return path.join(path.dirname(pkgJsonPath), "dist", "bin.js");
  } catch {
    return undefined;
  }
}

async function resolveBundledSkillItems(_skillIds?: string[]): Promise<SkillMaterializeItem[]> {
  const selected = listBundledSkills();
  const items: SkillMaterializeItem[] = [];
  for (const entry of selected) {
    try {
      const content = await readBundledSkill(entry.id as MurasakiSkillId);
      items.push({
        id: entry.id,
        description: entry.description,
        content,
      });
    } catch {
      // Skip missing skill file
    }
  }
  return items;
}

function deriveHeuristicMeta(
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
    kind === "design-system" ? "新设计体系" : kind === "draft" ? "新改稿" : "新项目";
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

  const schema = kind === "draft" ? DraftIdSchema : ProjectIdSchema;
  let candidate = baseSlug;
  let idx = 2;
  while (existingIds.has(candidate) || !schema.safeParse(candidate).success) {
    candidate = `${baseSlug.slice(0, 48)}-${idx}`;
    idx += 1;
  }
  return { title, slug: candidate };
}

export interface WorkbenchCoreRuntime {
  homeDir: string;
  previewManager: PreviewRuntimeManager;
  reviewDiffService: ReviewDiffService;
  acpSessionManager: AcpSessionManager;
  ensureLoopbackMcp: () => Promise<MurasakiLoopbackMcpServer>;
  cleanup: () => Promise<void>;
}

/**
 * Bind all Workbench Electron IPC channels directly to @murasaki/core and @murasaki/skills,
 * maintaining zero duplicated state logic outside Core.
 */
export function registerWorkbenchIpc(
  getWindow: () => BrowserWindow | null,
  explicitHomeDir?: string,
): WorkbenchCoreRuntime {
  const homeDir = resolveMurasakiHome(explicitHomeDir);
  const designSystemService = new DesignSystemService({ homeDir });
  const projectService = new ProjectService({ homeDir, designSystemService });
  const draftService = new DraftService({ homeDir, projectService, designSystemService });
  const dsEditorService = new DesignSystemEditorService({
    homeDir,
    designSystemService,
    projectService,
    draftService,
  });
  const auditService = new AuditService({
    homeDir,
    projectService,
    draftService,
  });
  const governanceService = new GovernanceService({
    homeDir,
    designSystemService,
    projectService,
    draftService,
  });
  const previewManager = new PreviewRuntimeManager({
    homeDir,
    designSystemService,
    projectService,
    draftService,
  });
  const canvasService = new CanvasService({
    homeDir,
    projectService,
    draftService,
  });
  const commentService = new CommentService({ homeDir, draftService });
  const variationService = new VariationService({ homeDir, draftService });
  const reviewDiffService = new ReviewDiffService({
    homeDir,
    projectService,
    draftService,
    auditService,
    governanceService,
    previewManager,
  });

  const settingsPath = path.join(homeDir, "state", "workbench-settings.json");
  const initialSettings = readSettingsSync(settingsPath);
  const adapterRegistry = new AgentAdapterRegistry({
    initialCustomAdapters: initialSettings.customAdapters,
    initialOverrides: initialSettings.providerOverrides,
  });

  const mcpBin = resolveMcpServerBin();
  const diagnostics = new LivePreviewDiagnostics({ previewManager, homeDir });
  const acpSessionManager = new AcpSessionManager({
    homeDir,
    draftService,
    designSystemService,
    projectService,
    defaultPermissionMode: initialSettings.defaultPermissionMode,
    adapterRegistry,
    resolveSkills: resolveBundledSkillItems,
  });

  const emitCommentsChanged = (event: CommentsChangedEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:comments-changed", event);
    }
  };

  const emitDraftChanged = (event: McpDraftLifecycleEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:draft-changed", event);
    }
  };

  const requestInlineApproval = async (
    input: McpInlineApprovalRequest,
  ): Promise<{ approved: boolean; reason?: string }> => {
    const draftKey = acpSessionManager.findActiveDraftKeyForAsset(
      input.assetKind,
      input.assetId,
      input.draftId,
      input.sessionKey,
    );
    if (!draftKey) {
      return {
        approved: false,
        reason: "No active Workbench conversation session found for inline approval.",
      };
    }
    return acpSessionManager.requestInlineApproval(draftKey, {
      title: input.title,
      description: input.summary,
      kind: input.kind,
      highImpact: input.highImpact,
      signal: input.signal,
      rawInput: {
        assetKind: input.assetKind,
        assetId: input.assetId,
        ...(input.draftId ? { draftId: input.draftId } : {}),
      },
    });
  };

  const requestUserQuestions = async (
    input: McpAskUserQuestionInput,
  ): Promise<McpAskUserQuestionResult> => {
    const draftKey = acpSessionManager.findActiveDraftKeyForAsset(
      input.assetKind,
      input.assetId,
      input.draftId,
      input.sessionKey,
    );
    if (!draftKey) {
      return {
        answered: false,
        answers: [],
        reason: "No active Workbench conversation session found for user questions.",
      };
    }
    return acpSessionManager.requestUserQuestions(draftKey, {
      title: input.title,
      questions: input.questions,
      signal: input.signal,
    });
  };

  let loopbackMcp: MurasakiLoopbackMcpServer | null = null;
  let loopbackMcpStartPromise: Promise<MurasakiLoopbackMcpServer> | null = null;
  const ensureLoopbackMcp = async (): Promise<MurasakiLoopbackMcpServer> => {
    if (loopbackMcp) return loopbackMcp;
    if (!loopbackMcpStartPromise) {
      loopbackMcpStartPromise = startMurasakiLoopbackMcpServer({
        homeDir,
        draftService,
        previewManager,
        commentService,
        diagnostics,
        onCommentsChanged: emitCommentsChanged,
        requestInlineApproval,
        requestUserQuestions,
        onDraftLifecycleChanged: (event) => {
          if (event.action === "finalized" || event.action === "discarded") {
            if (event.assetKind === "project") {
              void previewManager
                .stop({ projectId: event.assetId, draftId: event.draftId })
                .catch(() => undefined);
            } else {
              void previewManager
                .stopDesignSystem(event.assetId, event.draftId)
                .catch(() => undefined);
            }
          }
          void acpSessionManager
            .handleDraftLifecycle(event)
            .catch(() => undefined)
            .finally(() => {
              emitDraftChanged(event);
            });
        },
      }).then((server) => {
        loopbackMcp = server;
        acpSessionManager.setDefaultMcpServer({
          name: "murasaki",
          transport: "http",
          url: server.url,
          bearerToken: server.bearerToken,
        });
        return server;
      });
    }
    return loopbackMcpStartPromise;
  };
  void ensureLoopbackMcp().catch(() => undefined);

  const loadSettings = async (): Promise<WorkbenchSettings> => {
    let resolved: WorkbenchSettings;
    if (!existsSync(settingsPath)) {
      resolved = {
        ...DEFAULT_SETTINGS,
        defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds],
        providerOverrides: {},
      };
    } else {
      try {
        const parsed = await readJsonFile<Partial<WorkbenchSettings>>(settingsPath);
        resolved = mergeSettings(parsed);
      } catch {
        resolved = {
          ...DEFAULT_SETTINGS,
          defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds],
          providerOverrides: {},
        };
      }
    }
    const discovered = acpSessionManager.discoverAdapters();
    const currentDefault = discovered.find((a) => a.id === resolved.defaultAdapterId);
    if (!currentDefault?.enabled || !currentDefault.available) {
      const firstReady =
        discovered.find((a) => a.enabled && a.available) ?? discovered.find((a) => a.enabled);
      if (firstReady) {
        resolved = { ...resolved, defaultAdapterId: firstReady.id };
      }
    }
    return resolved;
  };

  const saveSettings = async (patch: Partial<WorkbenchSettings>): Promise<WorkbenchSettings> => {
    const current = await loadSettings();
    const next = mergeSettings({ ...current, ...patch });
    if (patch.customAdapters) {
      for (const existing of current.customAdapters) {
        acpSessionManager.adapterRegistry.removeCustomAdapter(existing.id);
      }
      for (const adapter of next.customAdapters) {
        acpSessionManager.adapterRegistry.registerAdapter(adapter);
      }
    }
    if (patch.providerOverrides) {
      acpSessionManager.adapterRegistry.setOverrides(next.providerOverrides);
    }
    if (patch.defaultPermissionMode) {
      acpSessionManager.setDefaultPermissionMode(next.defaultPermissionMode);
    }
    await writeJsonAtomic(settingsPath, next);
    return next;
  };

  const activeReviewSessions = new Map<string, { projectId: string; draftId?: string | null }>();

  const cleanupProjectRuntime = async (projectId: string): Promise<void> => {
    for (const [slotKey, entry] of activeReviewSessions.entries()) {
      if (entry.projectId === projectId) {
        activeReviewSessions.delete(slotKey);
        await reviewDiffService
          .stopReviewSession({
            projectId: entry.projectId,
            draftId: entry.draftId,
            stopDraftServer: true,
          })
          .catch(() => undefined);
      }
    }
    await previewManager.stopAllForProject(projectId).catch(() => undefined);
    await acpSessionManager.disposeProjectSessions(projectId).catch(() => undefined);
  };

  acpSessionManager.onEvent((event) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("murasaki:acp-event", event);
    }
  });

  // DesignSystem channels
  ipcMain.handle("murasaki:ds:list", () => designSystemService.list());
  ipcMain.handle("murasaki:ds:listTrashed", () => designSystemService.list({ trashed: "trashed" }));
  ipcMain.handle("murasaki:ds:init", (_e, input) => designSystemService.init(input));
  ipcMain.handle("murasaki:ds:duplicate", (_e, id: string, name?: string) =>
    designSystemService.duplicate(id, { name }),
  );
  ipcMain.handle("murasaki:ds:trash", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    return designSystemService.trash(id);
  });
  ipcMain.handle("murasaki:ds:restore", (_e, id: string) => designSystemService.restore(id));
  ipcMain.handle("murasaki:ds:deletePermanently", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    const dsAssetKey = makeDesignSystemBaselineProjectId(id);
    await acpSessionManager.disposeProjectSessions(dsAssetKey).catch(() => undefined);
    acpSessionManager.stateDb?.deleteProjectData(dsAssetKey);
    return designSystemService.deletePermanently(id);
  });
  ipcMain.handle(
    "murasaki:ds:inspect",
    async (_e, id: string, options?: { version?: string; draftId?: string }) => {
      if (options?.draftId) {
        const resolved = await draftService.resolveAssetTargetDir(
          "design-system",
          id,
          options.draftId,
        );
        return designSystemService.inspect(id, { dirOverride: resolved.dir });
      }
      return designSystemService.inspect(id, options);
    },
  );
  ipcMain.handle("murasaki:ds:validate", (_e, id) => designSystemService.validate(id));
  ipcMain.handle("murasaki:ds:listVersions", (_e, id) => designSystemService.listVersions(id));
  ipcMain.handle("murasaki:ds:release", (_e, id, input) => designSystemService.release(id, input));
  ipcMain.handle("murasaki:ds:diffVersions", (_e, id, fromV, toV) =>
    designSystemService.diffVersions(id, fromV, toV),
  );
  ipcMain.handle("murasaki:ds:exportTokens", async (_e, id, format, version) => {
    const inspected = await designSystemService.inspect(id, { version });
    return {
      format,
      output: exportDtcgTokens(inspected.snapshot.tokens, format),
    };
  });
  ipcMain.handle("murasaki:ds:saveFoundation", (_e, input) =>
    dsEditorService.saveFoundation(input),
  );
  ipcMain.handle("murasaki:ds:saveComponentAndSync", (_e, input) =>
    dsEditorService.saveComponentAndSync(input),
  );

  // Project channels
  ipcMain.handle("murasaki:project:list", () => projectService.list());
  ipcMain.handle("murasaki:project:listTrashed", () => projectService.list({ trashed: "trashed" }));
  ipcMain.handle("murasaki:project:init", (_e, input) => projectService.init(input));
  ipcMain.handle("murasaki:project:duplicate", (_e, id: string, name?: string) =>
    projectService.duplicate(id, { name }),
  );
  ipcMain.handle("murasaki:project:trash", async (_e, id: string) => {
    await cleanupProjectRuntime(id);
    return projectService.trash(id);
  });
  ipcMain.handle("murasaki:project:restore", (_e, id: string) => projectService.restore(id));
  ipcMain.handle("murasaki:project:deletePermanently", async (_e, id: string) => {
    await cleanupProjectRuntime(id);
    return projectService.deletePermanently(id);
  });
  ipcMain.handle("murasaki:project:inspect", (_e, id, override) =>
    projectService.inspect(id, override),
  );
  ipcMain.handle("murasaki:project:inspectResolvedDs", async (_e, id, draftId) => {
    const resolved = await draftService.resolveTargetDir(id, draftId);
    return projectService.inspectResolvedDesignSystem(id, resolved.dir);
  });
  ipcMain.handle("murasaki:project:exportResolvedTokens", async (_e, id, format, draftId) => {
    const resolved = await draftService.resolveTargetDir(id, draftId);
    const ds = await projectService.inspectResolvedDesignSystem(id, resolved.dir);
    return {
      format,
      output: exportDtcgTokens(ds.snapshot.tokens as never, format),
    };
  });
  ipcMain.handle("murasaki:project:bindDesignSystem", (_e, id, dsId, version) =>
    projectService.bindDesignSystem(id, dsId, version),
  );
  ipcMain.handle("murasaki:project:unbindDesignSystem", (_e, id, dsId) =>
    projectService.unbindDesignSystem(id, dsId),
  );
  ipcMain.handle("murasaki:project:previewUpgrade", (_e, id, targetVersion, designSystemId) =>
    projectService.previewUpgrade(id, targetVersion, designSystemId),
  );
  ipcMain.handle("murasaki:project:upgradeDesignSystem", (_e, id, targetVersion, designSystemId) =>
    projectService.upgradeDesignSystem(id, targetVersion, designSystemId),
  );
  ipcMain.handle(
    "murasaki:project:capturePreview",
    async (_e, projectId: string, options?: { force?: boolean }) =>
      captureProjectPreview({
        projectId,
        projectService,
        previewManager,
        force: options?.force,
      }),
  );
  ipcMain.handle("murasaki:project:exportProject", (_e, id, outputDir) =>
    projectService.exportProject(id, outputDir),
  );

  // Dialog & Attachment channels
  ipcMain.handle("murasaki:dialog:pickFiles", async (_e, assetId: string) => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openFile", "multiSelections"],
        })
      : await dialog.showOpenDialog({
          properties: ["openFile", "multiSelections"],
        });
    if (res.canceled || res.filePaths.length === 0) {
      return [] as ChatAttachmentDraft[];
    }
    const safeAsset = assetId.replace(/[^a-zA-Z0-9._-]+/g, "_") || "shared";
    const destDir = path.join(homeDir, "state", "attachments", safeAsset);
    await mkdir(destDir, { recursive: true });

    const out: ChatAttachmentDraft[] = [];
    for (const srcPath of res.filePaths) {
      const info = await stat(srcPath);
      if (!info.isFile()) continue;
      if (info.size > MAX_DIALOG_ATTACHMENT_BYTES) {
        throw new Error(
          `File "${path.basename(srcPath)}" exceeds 10MB attachment limit (${info.size} bytes).`,
        );
      }
      const id = `att-${randomUUID().slice(0, 8)}`;
      const ext = path.extname(srcPath).toLowerCase();
      const baseName = path.basename(srcPath);
      const destPath = path.join(destDir, `${id}${ext || ".bin"}`);
      await copyFile(srcPath, destPath);
      const imageMime = IMAGE_MIME_BY_EXT[ext];
      let previewDataUrl: string | undefined;
      if (imageMime && info.size <= 4 * 1024 * 1024) {
        const buf = await readFile(destPath);
        previewDataUrl = `data:${imageMime};base64,${buf.toString("base64")}`;
      }
      out.push({
        id,
        name: baseName,
        kind: imageMime ? "image" : "file",
        mimeType: imageMime ?? "application/octet-stream",
        path: destPath,
        ...(previewDataUrl ? { previewDataUrl } : {}),
      });
    }
    return out;
  });

  ipcMain.handle("murasaki:dialog:pickDirectory", async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          properties: ["openDirectory"],
        })
      : await dialog.showOpenDialog({
          properties: ["openDirectory"],
        });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0] ?? null;
  });

  ipcMain.handle(
    "murasaki:dialog:savePastedAttachment",
    async (
      _e,
      input: { assetId: string; name: string; mimeType: string; dataUrl: string },
    ): Promise<ChatAttachmentDraft> => {
      const match = /^data:([^;]+);base64,(.+)$/.exec(input.dataUrl);
      if (!match?.[2]) {
        throw new Error("Invalid attachment data URL payload.");
      }
      const buffer = Buffer.from(match[2], "base64");
      if (buffer.byteLength > MAX_DIALOG_ATTACHMENT_BYTES) {
        throw new Error(
          `Attachment "${input.name}" exceeds 10MB limit (${buffer.byteLength} bytes).`,
        );
      }
      const safeAsset = input.assetId.replace(/[^a-zA-Z0-9._-]+/g, "_") || "shared";
      const destDir = path.join(homeDir, "state", "attachments", safeAsset);
      await mkdir(destDir, { recursive: true });
      const id = `att-${randomUUID().slice(0, 8)}`;
      const mimeType = (match[1] || input.mimeType || "application/octet-stream").toLowerCase();
      const extFromMime =
        mimeType === "image/png"
          ? ".png"
          : mimeType === "image/jpeg"
            ? ".jpg"
            : mimeType === "image/webp"
              ? ".webp"
              : mimeType === "image/gif"
                ? ".gif"
                : path.extname(input.name) || ".bin";
      const destPath = path.join(destDir, `${id}${extFromMime}`);
      await writeFile(destPath, buffer);
      const isImage = mimeType.startsWith("image/");
      return {
        id,
        name: input.name || `${id}${extFromMime}`,
        kind: isImage ? "image" : "file",
        mimeType,
        path: destPath,
        ...(isImage && buffer.byteLength <= 4 * 1024 * 1024
          ? { previewDataUrl: input.dataUrl }
          : {}),
      };
    },
  );

  // Draft channels (single-asset Project & DesignSystem)
  ipcMain.handle("murasaki:draft:list", (_e, projectId, options) =>
    draftService.list(projectId, options),
  );
  ipcMain.handle("murasaki:draft:create", (_e, projectId, input) =>
    draftService.create(projectId, input),
  );
  ipcMain.handle("murasaki:draft:switch", (_e, projectId, draftId) =>
    draftService.switch(projectId, draftId),
  );
  ipcMain.handle("murasaki:draft:discard", async (_e, projectId, draftId) => {
    await previewManager.stop({ projectId, draftId }).catch(() => undefined);
    const draft = await draftService.discard(projectId, draftId);
    await acpSessionManager
      .handleDraftLifecycle({
        action: "discarded",
        assetKind: "project",
        assetId: projectId,
        draftId,
        title: draft.title,
      })
      .catch(() => undefined);
    return draft;
  });
  ipcMain.handle("murasaki:draft:open", (_e, input) => draftService.openDraft(input));
  ipcMain.handle("murasaki:draft:listAsset", (_e, kind: DraftAssetKind, assetId: string, options) =>
    draftService.listDrafts(kind, assetId, options),
  );
  ipcMain.handle(
    "murasaki:draft:switchAsset",
    (_e, kind: DraftAssetKind, assetId: string, draftId: string | null) =>
      draftService.switchAssetDraft(kind, assetId, draftId),
  );
  ipcMain.handle("murasaki:draft:finalize", async (_e, input) => {
    const res = await draftService.finalizeDraft(input);
    if (res.status === "finalized") {
      if (input.kind === "project") {
        await previewManager
          .stop({ projectId: input.assetId, draftId: input.draftId })
          .catch(() => undefined);
        void captureProjectPreview({
          projectId: input.assetId,
          projectService,
          previewManager,
          force: true,
        }).catch(() => undefined);
      } else {
        await previewManager.stopDesignSystem(input.assetId, input.draftId).catch(() => undefined);
      }
      const event: McpDraftLifecycleEvent = {
        action: "finalized",
        assetKind: input.kind,
        assetId: input.assetId,
        draftId: input.draftId,
        versionTag: res.versionTag,
      };
      await acpSessionManager.handleDraftLifecycle(event).catch(() => undefined);
      emitDraftChanged(event);
    }
    return res;
  });
  ipcMain.handle(
    "murasaki:draft:discardAsset",
    async (_e, kind: DraftAssetKind, assetId: string, draftId: string) => {
      if (kind === "project") {
        await previewManager.stop({ projectId: assetId, draftId }).catch(() => undefined);
      } else {
        await previewManager.stopDesignSystem(assetId, draftId).catch(() => undefined);
      }
      const draft = await draftService.discardDraft({ kind, assetId, draftId });
      const event: McpDraftLifecycleEvent = {
        action: "discarded",
        assetKind: kind,
        assetId,
        draftId,
        title: draft.title,
      };
      await acpSessionManager.handleDraftLifecycle(event).catch(() => undefined);
      emitDraftChanged(event);
      return draft;
    },
  );
  ipcMain.handle("murasaki:draft:listVersions", (_e, kind: DraftAssetKind, assetId: string) =>
    draftService.listAssetVersions(kind, assetId),
  );

  // Invisible Native ESM Preview Server channels
  ipcMain.handle("murasaki:runtime:start", (_e, projectId, draftId) =>
    previewManager.start({ projectId, draftId }),
  );
  ipcMain.handle("murasaki:runtime:startDesignSystem", (_e, designSystemId, draftId) =>
    previewManager.startDesignSystem({ designSystemId, draftId }),
  );
  ipcMain.handle("murasaki:runtime:stop", (_e, projectId, draftId) =>
    previewManager.stop({ projectId, draftId }),
  );
  ipcMain.handle("murasaki:runtime:stopDesignSystem", (_e, designSystemId, draftId) =>
    previewManager.stopDesignSystem(designSystemId, draftId),
  );
  ipcMain.handle("murasaki:runtime:status", () => previewManager.status());
  ipcMain.handle("murasaki:runtime:captureRoute", async (_e, input) => {
    const running = (await previewManager.status()).find(
      (s) => s.projectId === input.projectId && s.draftId === (input.draftId ?? null) && s.alive,
    );
    const server =
      running ??
      (await previewManager.start({ projectId: input.projectId, draftId: input.draftId }));
    const outDir = path.join(
      homeDir,
      "runtime",
      "captures",
      input.projectId,
      input.draftId ?? "main",
    );
    return capturePreviewRoute({
      baseUrl: server.url,
      route: input.route ?? "/",
      outputDir: outDir,
    });
  });

  // Canvas manifest, modules, flows, inspection & source-map resolution channels
  ipcMain.handle("murasaki:canvas:load", (_e, projectId, draftId) =>
    canvasService.load({ projectId, draftId }),
  );
  ipcMain.handle("murasaki:canvas:save", (_e, input) => canvasService.save(input));
  ipcMain.handle("murasaki:canvas:listModules", (_e, projectId, draftId) =>
    canvasService.listModules({ projectId, draftId }),
  );
  ipcMain.handle("murasaki:canvas:loadFlows", (_e, projectId, draftId) =>
    canvasService.loadFlows({ projectId, draftId }),
  );
  ipcMain.handle("murasaki:canvas:getOverlayScript", (_e, selectionEnabled) =>
    createInspectorOverlayScript({ selectionEnabled: Boolean(selectionEnabled) }),
  );
  ipcMain.handle("murasaki:canvas:resolveElement", async (_e, input) => {
    const resolved = await draftService.resolveTargetDir(input.projectId, input.draftId);
    return resolveElementToWorkspaceSource(resolved.dir, input);
  });
  ipcMain.handle("murasaki:canvas:captureCrop", async (_e, input) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) {
      throw new Error("Workbench window is unavailable for captureCrop.");
    }
    const contentBounds = win.getContentBounds();
    const clampedX = Math.max(0, Math.floor(input.rect.x));
    const clampedY = Math.max(0, Math.floor(input.rect.y));
    const clampedW = Math.max(
      1,
      Math.min(Math.ceil(input.rect.width), Math.max(1, contentBounds.width - clampedX)),
    );
    const clampedH = Math.max(
      1,
      Math.min(Math.ceil(input.rect.height), Math.max(1, contentBounds.height - clampedY)),
    );
    const img = await win.webContents.capturePage({
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    });
    let buffer = img.toPNG();
    let mimeType = "image/png";
    if (buffer.byteLength > MAX_ATTACHMENT_IMAGE_BYTES) {
      for (const quality of [85, 70, 55, 40]) {
        buffer = img.toJPEG(quality);
        mimeType = "image/jpeg";
        if (buffer.byteLength <= MAX_ATTACHMENT_IMAGE_BYTES) {
          break;
        }
      }
    }
    const saved = await persistAttachmentImage({
      homeDir,
      projectId: input.projectId,
      draftId: input.draftId,
      label: input.label ?? "crop",
      mimeType,
      dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
    });
    return {
      path: saved.path,
      mimeType: saved.mimeType,
      bytes: saved.bytes,
    };
  });

  // 4-Anchor Design Comments channels
  ipcMain.handle("murasaki:comments:list", (_e, projectId, draftId) =>
    commentService.list(projectId, draftId),
  );
  ipcMain.handle("murasaki:comments:create", async (_e, projectId, draftId, input) => {
    const created = await commentService.create(projectId, draftId, input);
    emitCommentsChanged({ projectId, draftId, commentId: created.id });
    return created;
  });
  ipcMain.handle("murasaki:comments:reply", async (_e, projectId, draftId, commentId, input) => {
    const updated = await commentService.reply(projectId, draftId, commentId, input);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("murasaki:comments:update", async (_e, projectId, draftId, commentId, input) => {
    const updated = await commentService.update(projectId, draftId, commentId, input);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle(
    "murasaki:comments:updateStatus",
    async (_e, projectId, draftId, commentId, status) => {
      const updated = await commentService.updateStatus(projectId, draftId, commentId, status);
      emitCommentsChanged({ projectId, draftId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle("murasaki:comments:resolve", async (_e, projectId, draftId, commentId) => {
    const updated = await commentService.resolve(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("murasaki:comments:reopen", async (_e, projectId, draftId, commentId) => {
    const updated = await commentService.reopen(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("murasaki:comments:remove", async (_e, projectId, draftId, commentId) => {
    const result = await commentService.remove(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId });
    return result;
  });

  // Local multi-candidate Variations channels
  ipcMain.handle("murasaki:variations:list", (_e, projectId, draftId) =>
    variationService.list(projectId, draftId),
  );
  ipcMain.handle("murasaki:variations:createSet", (_e, projectId, draftId, input) =>
    variationService.createSet(projectId, draftId, input),
  );
  ipcMain.handle("murasaki:variations:activate", (_e, projectId, draftId, setId, variantId) =>
    variationService.activate(projectId, draftId, setId, variantId),
  );
  ipcMain.handle("murasaki:variations:keep", (_e, projectId, draftId, setId, variantId) =>
    variationService.keep(projectId, draftId, setId, variantId),
  );
  ipcMain.handle("murasaki:variations:discard", (_e, projectId, draftId, setId) =>
    variationService.discard(projectId, draftId, setId),
  );

  // Audit & Governance channels
  ipcMain.handle("murasaki:audit:runAudit", (_e, projectId, options) =>
    auditService.runAudit(projectId, options),
  );
  ipcMain.handle("murasaki:audit:recordException", (_e, projectId, input) =>
    governanceService.recordException(projectId, input),
  );
  ipcMain.handle("murasaki:audit:listExceptions", (_e, projectId, draftId) =>
    governanceService.listExceptions(projectId, { draftId }),
  );
  ipcMain.handle("murasaki:audit:propose", (_e, projectId, input) =>
    governanceService.propose(projectId, input),
  );
  ipcMain.handle("murasaki:audit:promote", (_e, projectId, input) =>
    governanceService.promote(projectId, input),
  );

  // Side-by-side Review & Diff channels
  ipcMain.handle("murasaki:review:listRefs", (_e, projectId) =>
    reviewDiffService.listReviewRefs(projectId),
  );
  ipcMain.handle("murasaki:review:startSession", async (_e, input) => {
    const info = await reviewDiffService.startReviewSession(input);
    const slotKey = `${input.projectId}::${input.draftId ?? "project"}`;
    activeReviewSessions.set(slotKey, {
      projectId: input.projectId,
      draftId: input.draftId ?? null,
    });
    return info;
  });
  ipcMain.handle("murasaki:review:stopSession", async (_e, input) => {
    activeReviewSessions.delete(`${input.projectId}::${input.draftId ?? "project"}`);
    return reviewDiffService.stopReviewSession(input);
  });
  ipcMain.handle("murasaki:review:computeDomDiff", (_e, v1Nodes, v2Nodes) =>
    computeDomDiff(v1Nodes, v2Nodes),
  );
  ipcMain.handle("murasaki:review:completeAndMerge", async (_e, input) => {
    activeReviewSessions.delete(`${input.projectId}::${input.draftId}`);
    const res = await reviewDiffService.completeReviewAndMerge(input);
    await acpSessionManager
      .handleDraftLifecycle({
        action: "finalized",
        assetKind: "project",
        assetId: input.projectId,
        draftId: input.draftId,
      })
      .catch(() => undefined);
    return res;
  });

  // ACP / Agent Integration channels
  ipcMain.handle("murasaki:acp:discoverAdapters", () => acpSessionManager.discoverAdapters());
  ipcMain.handle("murasaki:acp:probeAdapters", (_e, options) =>
    acpSessionManager.probeAdapters(options),
  );
  ipcMain.handle("murasaki:acp:updateProviderOverride", async (_e, adapterId: string, patch) => {
    const prev = await loadSettings();
    const nextOverride = {
      ...(prev.providerOverrides[adapterId] ?? {}),
      ...patch,
    };
    if (patch.binaryPath !== undefined && !patch.binaryPath.trim()) {
      delete nextOverride.binaryPath;
    }
    const nextOverrides = {
      ...prev.providerOverrides,
      [adapterId]: nextOverride,
    };
    const nextList = acpSessionManager.updateProviderOverride(adapterId, nextOverride);
    const updatedAdapter = nextList.find((a) => a.id === adapterId);
    const defaultChanged =
      prev.defaultAdapterId === adapterId && nextOverride.enabled === false
        ? (nextList.find((a) => a.enabled && a.available)?.id ??
          nextList.find((a) => a.enabled)?.id ??
          prev.defaultAdapterId)
        : prev.defaultAdapterId;
    await saveSettings({
      providerOverrides: nextOverrides,
      defaultAdapterId: defaultChanged,
    });
    if (
      patch.enabled === true ||
      patch.binaryPath !== undefined ||
      patch.extraArgs !== undefined ||
      patch.env !== undefined
    ) {
      if (updatedAdapter?.enabled) {
        return acpSessionManager.probeAdapters({ force: true, adapterIds: [adapterId] });
      }
    }
    return nextList;
  });
  ipcMain.handle("murasaki:acp:registerAdapter", async (_e, spec: AgentAdapterSpec) => {
    acpSessionManager.registerAdapter(spec);
    const current = await loadSettings();
    const filtered = current.customAdapters.filter((a) => a.id !== spec.id);
    await saveSettings({ customAdapters: [...filtered, { ...spec, builtin: false }] });
    return acpSessionManager.probeAdapters({ force: true, adapterIds: [spec.id] });
  });
  ipcMain.handle("murasaki:acp:removeAdapter", async (_e, id: string) => {
    acpSessionManager.adapterRegistry.removeCustomAdapter(id);
    const current = await loadSettings();
    const nextAdapters = current.customAdapters.filter((a) => a.id !== id);
    const nextOverrides = { ...current.providerOverrides };
    delete nextOverrides[id];
    const discovered = acpSessionManager.discoverAdapters();
    await saveSettings({
      customAdapters: nextAdapters,
      providerOverrides: nextOverrides,
      ...(current.defaultAdapterId === id
        ? {
            defaultAdapterId:
              discovered.find((a) => a.enabled && a.available)?.id ?? discovered[0]?.id ?? "codex",
          }
        : {}),
    });
    return discovered;
  });
  ipcMain.handle("murasaki:acp:loadSession", (_e, projectId, draftId) =>
    acpSessionManager.loadPersistedSession(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:listThreads", (_e, projectId, draftId) =>
    acpSessionManager.listThreads(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:createThread", (_e, input) => acpSessionManager.createThread(input));
  ipcMain.handle("murasaki:acp:switchThread", (_e, input) => acpSessionManager.switchThread(input));
  ipcMain.handle("murasaki:acp:switchThreadDraft", (_e, input) =>
    acpSessionManager.switchThreadDraft(input),
  );
  ipcMain.handle("murasaki:acp:deleteThread", (_e, input) => acpSessionManager.deleteThread(input));
  ipcMain.handle("murasaki:acp:selectPreference", (_e, input) =>
    acpSessionManager.selectAdapterPreference(input),
  );
  ipcMain.handle("murasaki:acp:ensureSession", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.ensureSession(input);
  });
  ipcMain.handle("murasaki:acp:syncSkills", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.syncSkills(input);
  });
  ipcMain.handle("murasaki:acp:getSession", (_e, projectId, draftId) =>
    acpSessionManager.getSessionSnapshot(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:setConfigOption", (_e, projectId, draftId, configId, value) =>
    acpSessionManager.setConfigOption({ projectId, draftId, configId, value }),
  );
  ipcMain.handle(
    "murasaki:acp:setPermissionMode",
    (_e, projectId: string, draftId: string, mode: AgentPermissionMode) =>
      acpSessionManager.setPermissionMode(projectId, draftId, mode),
  );
  ipcMain.handle("murasaki:acp:sendPrompt", (_e, userText, context) =>
    acpSessionManager.sendPrompt(userText, context),
  );
  ipcMain.handle("murasaki:acp:removeQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.removeQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("murasaki:acp:promoteQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.promoteQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("murasaki:acp:resolvePermission", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolvePermission(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("murasaki:acp:resolveQuestion", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolveUserQuestion(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("murasaki:acp:cancelTurn", (_e, projectId, draftId) =>
    acpSessionManager.cancelTurn(projectId, draftId),
  );
  ipcMain.handle("murasaki:acp:rollbackToMessage", (_e, projectId, draftId, messageId) =>
    acpSessionManager.rollbackToMessage({ projectId, draftId, messageId }),
  );
  ipcMain.handle("murasaki:acp:disposeSession", (_e, projectId, draftId) =>
    acpSessionManager.disposeSession(projectId, draftId),
  );

  // Skills channels
  ipcMain.handle("murasaki:skills:list", () => listBundledSkills());
  ipcMain.handle("murasaki:skills:read", (_e, id) => readBundledSkill(id));

  // Trash channels
  ipcMain.handle("murasaki:trash:empty", async () => {
    const [trashedProjects, trashedDesignSystems] = await Promise.all([
      projectService.list({ trashed: "trashed" }),
      designSystemService.list({ trashed: "trashed" }),
    ]);
    for (const project of trashedProjects) {
      await cleanupProjectRuntime(project.id);
      await projectService.deletePermanently(project.id);
    }
    for (const ds of trashedDesignSystems) {
      await previewManager.stopDesignSystem(ds.id).catch(() => undefined);
      await designSystemService.deletePermanently(ds.id);
    }
    return {
      deletedProjects: trashedProjects.length,
      deletedDesignSystems: trashedDesignSystems.length,
    };
  });

  // Stateless utility metadata derivation (optional Utility Model + heuristic fallback)
  ipcMain.handle(
    "murasaki:utility:deriveMeta",
    async (
      _e,
      input: { kind: "project" | "design-system" | "draft"; assetId?: string; prompt: string },
    ): Promise<UtilityDeriveMetaResult> => {
      const existingIds = new Set<string>();
      if (input.kind === "project") {
        const list = await projectService.list({ trashed: "all" }).catch(() => []);
        for (const item of list) existingIds.add(item.id);
      } else if (input.kind === "design-system") {
        const list = await designSystemService.list({ trashed: "all" }).catch(() => []);
        for (const item of list) existingIds.add(item.id);
      } else if (input.assetId) {
        const listed = await draftService
          .listDrafts("project", input.assetId, { includeClosed: true })
          .catch(() => ({ drafts: [] }));
        for (const item of listed.drafts) existingIds.add(item.id);
      }

      const heuristic = deriveHeuristicMeta(input.kind, input.prompt, existingIds);
      const settings = await loadSettings();
      if (!settings.utilityAdapterId) {
        return { ...heuristic, usedUtilityModel: false };
      }

      const adapter = acpSessionManager
        .discoverAdapters()
        .find((a) => a.id === settings.utilityAdapterId);
      if (!adapter?.enabled || !adapter.available || !adapter.command) {
        return { ...heuristic, usedUtilityModel: false };
      }

      const instruction = [
        `Generate a concise display title (2-14 chars) and a unique lowercase kebab-case slug (a-z0-9-, 2-32 chars) for a Murasaki ${input.kind}.`,
        `Respond ONLY with valid JSON: {"title":"...","slug":"..."}`,
        `Prompt: ${input.prompt.slice(0, 400)}`,
      ].join("\n");

      try {
        let rawOutput = "";
        if (adapter.protocol === "claude-cli") {
          const args = ["-p", instruction, "--output-format", "text", "--no-session-persistence"];
          if (settings.utilityModel) args.push("--model", settings.utilityModel);
          const { stdout } = await execFileAsync(adapter.command, args, {
            timeout: 4500,
            env: buildAugmentedChildEnv(adapter.env),
          });
          rawOutput = stdout;
        } else if (adapter.protocol === "codex-app-server") {
          const args = ["exec", "--skip-git-repo-check"];
          if (settings.utilityModel) args.push("-m", settings.utilityModel);
          if (settings.utilityEffort) {
            args.push("-c", `model_reasoning_effort=${settings.utilityEffort}`);
          }
          args.push(instruction);
          const { stdout } = await execFileAsync(adapter.command, args, {
            timeout: 4500,
            env: buildAugmentedChildEnv(adapter.env),
          });
          rawOutput = stdout;
        } else if (adapter.protocol === "acp") {
          let acpSession: GenericAcpDriverSession | null = null;
          let acpTimer: ReturnType<typeof setTimeout> | null = null;
          try {
            const acpRun = (async () => {
              acpSession = await GenericAcpDriverSession.create({
                adapter,
                cwd: homeDir,
                env: buildAugmentedChildEnv(adapter.env),
                model: settings.utilityModel,
                effort: settings.utilityEffort,
              });
              if (settings.utilityModel) {
                await acpSession.setConfigOption("model", settings.utilityModel).catch(() => {});
              }
              if (settings.utilityEffort) {
                await acpSession
                  .setConfigOption("reasoning_effort", settings.utilityEffort)
                  .catch(() => {});
              }
              let collected = "";
              await acpSession.sendTurn(
                {
                  userText: instruction,
                  renderedText: instruction,
                  blocks: [{ type: "text", text: instruction }],
                  imagePaths: [],
                },
                {
                  onDelta: (d) => {
                    collected += d;
                  },
                  onToolCall: () => {},
                  onPermissionRequest: async () => ({ outcome: { outcome: "cancelled" } }),
                  onConfigOptions: () => {},
                  onNativeThreadId: () => {},
                },
              );
              return collected;
            })();
            const timeoutPromise = new Promise<string>((resolve) => {
              acpTimer = setTimeout(() => resolve(""), 4500);
            });
            rawOutput = await Promise.race([acpRun, timeoutPromise]);
          } finally {
            if (acpTimer !== null) clearTimeout(acpTimer);
            if (acpSession) {
              await (acpSession as GenericAcpDriverSession).dispose().catch(() => undefined);
            }
          }
        }
        if (rawOutput) {
          const match = rawOutput.match(/\{[\s\S]*?"title"[\s\S]*?"slug"[\s\S]*?\}/);
          if (match) {
            const parsed = JSON.parse(match[0]) as { title?: string; slug?: string };
            const cleanTitle =
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim().slice(0, 28)
                : heuristic.title;
            const rawSlug =
              typeof parsed.slug === "string"
                ? parsed.slug
                    .toLowerCase()
                    .replace(/[^a-z0-9-]+/g, "-")
                    .replace(/^-+|-+$/g, "")
                    .slice(0, 40)
                : "";
            const schema = input.kind === "draft" ? DraftIdSchema : ProjectIdSchema;
            if (rawSlug && !existingIds.has(rawSlug) && schema.safeParse(rawSlug).success) {
              return { title: cleanTitle, slug: rawSlug, usedUtilityModel: true };
            }
            return { title: cleanTitle, slug: heuristic.slug, usedUtilityModel: true };
          }
        }
      } catch {
        // Fallback transparently to heuristic
      }
      return { ...heuristic, usedUtilityModel: false };
    },
  );

  // System & Settings channels
  ipcMain.handle("murasaki:system:getInfo", async () => {
    const server = await ensureLoopbackMcp().catch(() => loopbackMcp);
    let chromiumPath: string | null = null;
    try {
      chromiumPath = resolveChromiumExecutablePath() ?? null;
    } catch {
      chromiumPath = null;
    }
    return {
      homeDir,
      mcpBinPath: mcpBin ?? null,
      loopbackMcpUrl: server?.url,
      chromiumPath,
      nodeVersion: process.versions.node,
      electronVersion: process.versions.electron ?? "unknown",
      platform: process.platform,
    };
  });
  ipcMain.handle("murasaki:system:getSettings", () => loadSettings());
  ipcMain.handle("murasaki:system:saveSettings", (_e, patch: Partial<WorkbenchSettings>) =>
    saveSettings(patch),
  );
  ipcMain.handle("murasaki:system:cleanupOrphans", () => previewManager.cleanupOrphans());
  ipcMain.handle("murasaki:system:openPath", async (_e, targetPath: string) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) {
      return { ok: false, error: "Invalid path." };
    }
    const homeReal = realpathSync(homeDir);
    let candidate = path.resolve(targetPath);
    while (!existsSync(candidate)) {
      const parent = path.dirname(candidate);
      if (parent === candidate) break;
      candidate = parent;
    }
    if (!existsSync(candidate)) {
      return { ok: false, error: "Target path does not exist." };
    }
    const resolved = realpathSync(candidate);
    const rel = path.relative(homeReal, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return { ok: false, error: "Access denied outside Murasaki home directory." };
    }
    const errMsg = await shell.openPath(resolved);
    return errMsg ? { ok: false, error: errMsg } : { ok: true };
  });

  return {
    homeDir,
    previewManager,
    reviewDiffService,
    acpSessionManager,
    ensureLoopbackMcp,
    cleanup: async () => {
      for (const entry of activeReviewSessions.values()) {
        await reviewDiffService
          .stopReviewSession({
            projectId: entry.projectId,
            draftId: entry.draftId,
            stopDraftServer: true,
          })
          .catch(() => undefined);
      }
      activeReviewSessions.clear();
      await diagnostics.dispose().catch(() => undefined);
      await loopbackMcp?.close().catch(() => undefined);
      loopbackMcp = null;
      await previewManager.stopAll().catch(() => undefined);
      await acpSessionManager.disposeAll().catch(() => undefined);
    },
  };
}
