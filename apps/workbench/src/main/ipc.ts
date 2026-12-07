import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  AcpSessionManager,
  AgentAdapterRegistry,
  type AgentAdapterSpec,
  AuditService,
  CanvasService,
  CommentService,
  capturePreviewRoute,
  computeDomDiff,
  createInspectorOverlayScript,
  DesignSystemEditorService,
  DesignSystemService,
  DraftService,
  exportDtcgTokens,
  GovernanceService,
  LivePreviewDiagnostics,
  MAX_ATTACHMENT_IMAGE_BYTES,
  PreviewRuntimeManager,
  ProjectService,
  persistAttachmentImage,
  ReviewDiffService,
  readJsonFile,
  resolveChromiumExecutablePath,
  resolveElementToWorkspaceSource,
  resolvePalladioHome,
  type SkillMaterializeItem,
  VariationService,
  writeJsonAtomic,
} from "@palladio/core";
import { type PalladioLoopbackMcpServer, startPalladioLoopbackMcpServer } from "@palladio/mcp";
import { listBundledSkills, type PalladioSkillId, readBundledSkill } from "@palladio/skills";
import { type BrowserWindow, ipcMain } from "electron";
import type { CommentsChangedEvent, WorkbenchSettings } from "../shared/ipc-types.js";

const DEFAULT_SETTINGS: WorkbenchSettings = {
  locale: "zh-CN",
  theme: "system",
  defaultViewport: "desktop",
  autoReleaseInitialDs: true,
  defaultExpandWorkSteps: false,
  sendShortcut: "enter",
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
    autoReleaseInitialDs:
      typeof raw?.autoReleaseInitialDs === "boolean"
        ? raw.autoReleaseInitialDs
        : DEFAULT_SETTINGS.autoReleaseInitialDs,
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
    const pkgJsonPath = nodeRequire.resolve("@palladio/mcp/package.json");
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
      const content = await readBundledSkill(entry.id as PalladioSkillId);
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

export interface WorkbenchCoreRuntime {
  homeDir: string;
  previewManager: PreviewRuntimeManager;
  reviewDiffService: ReviewDiffService;
  acpSessionManager: AcpSessionManager;
  ensureLoopbackMcp: () => Promise<PalladioLoopbackMcpServer>;
  cleanup: () => Promise<void>;
}

/**
 * Bind all Workbench Electron IPC channels directly to @palladio/core and @palladio/skills,
 * maintaining zero duplicated state logic outside Core.
 */
export function registerWorkbenchIpc(
  getWindow: () => BrowserWindow | null,
  explicitHomeDir?: string,
): WorkbenchCoreRuntime {
  const homeDir = resolvePalladioHome(explicitHomeDir);
  const designSystemService = new DesignSystemService({ homeDir });
  const projectService = new ProjectService({ homeDir, designSystemService });
  const draftService = new DraftService({ homeDir, projectService });
  const dsEditorService = new DesignSystemEditorService({
    homeDir,
    designSystemService,
    projectService,
    draftService,
  });
  const auditService = new AuditService({ homeDir, projectService, draftService });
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
  const canvasService = new CanvasService({ homeDir, projectService, draftService });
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
    adapterRegistry,
    resolveSkills: resolveBundledSkillItems,
  });

  const emitCommentsChanged = (event: CommentsChangedEvent) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("palladio:comments-changed", event);
    }
  };

  let loopbackMcp: PalladioLoopbackMcpServer | null = null;
  let loopbackMcpStartPromise: Promise<PalladioLoopbackMcpServer> | null = null;
  const ensureLoopbackMcp = async (): Promise<PalladioLoopbackMcpServer> => {
    if (loopbackMcp) return loopbackMcp;
    if (!loopbackMcpStartPromise) {
      loopbackMcpStartPromise = startPalladioLoopbackMcpServer({
        homeDir,
        previewManager,
        commentService,
        diagnostics,
        onCommentsChanged: emitCommentsChanged,
      }).then((server) => {
        loopbackMcp = server;
        acpSessionManager.setDefaultMcpServer({
          name: "palladio",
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
      win.webContents.send("palladio:acp-event", event);
    }
  });

  // DesignSystem channels
  ipcMain.handle("palladio:ds:list", () => designSystemService.list());
  ipcMain.handle("palladio:ds:listTrashed", () => designSystemService.list({ trashed: "trashed" }));
  ipcMain.handle("palladio:ds:init", (_e, input) => designSystemService.init(input));
  ipcMain.handle("palladio:ds:trash", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    return designSystemService.trash(id);
  });
  ipcMain.handle("palladio:ds:restore", (_e, id: string) => designSystemService.restore(id));
  ipcMain.handle("palladio:ds:deletePermanently", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    return designSystemService.deletePermanently(id);
  });
  ipcMain.handle("palladio:ds:inspect", (_e, id, options) =>
    designSystemService.inspect(id, options),
  );
  ipcMain.handle("palladio:ds:validate", (_e, id) => designSystemService.validate(id));
  ipcMain.handle("palladio:ds:listVersions", (_e, id) => designSystemService.listVersions(id));
  ipcMain.handle("palladio:ds:release", (_e, id, input) => designSystemService.release(id, input));
  ipcMain.handle("palladio:ds:diffVersions", (_e, id, fromV, toV) =>
    designSystemService.diffVersions(id, fromV, toV),
  );
  ipcMain.handle("palladio:ds:exportTokens", async (_e, id, format, version) => {
    const inspected = await designSystemService.inspect(id, { version });
    return {
      format,
      output: exportDtcgTokens(inspected.snapshot.tokens, format),
    };
  });
  ipcMain.handle("palladio:ds:saveFoundation", (_e, input) =>
    dsEditorService.saveFoundation(input),
  );
  ipcMain.handle("palladio:ds:saveComponentAndSync", (_e, input) =>
    dsEditorService.saveComponentAndSync(input),
  );

  // Project channels
  ipcMain.handle("palladio:project:list", () => projectService.list());
  ipcMain.handle("palladio:project:listTrashed", () => projectService.list({ trashed: "trashed" }));
  ipcMain.handle("palladio:project:init", (_e, input) => projectService.init(input));
  ipcMain.handle("palladio:project:trash", async (_e, id: string) => {
    await cleanupProjectRuntime(id);
    return projectService.trash(id);
  });
  ipcMain.handle("palladio:project:restore", (_e, id: string) => projectService.restore(id));
  ipcMain.handle("palladio:project:deletePermanently", async (_e, id: string) => {
    await cleanupProjectRuntime(id);
    return projectService.deletePermanently(id);
  });
  ipcMain.handle("palladio:project:inspect", (_e, id, override) =>
    projectService.inspect(id, override),
  );
  ipcMain.handle("palladio:project:inspectResolvedDs", async (_e, id, draftId) => {
    const resolved = await draftService.resolveTargetDir(id, draftId);
    return projectService.inspectResolvedDesignSystem(id, resolved.dir);
  });
  ipcMain.handle("palladio:project:exportResolvedTokens", async (_e, id, format, draftId) => {
    const resolved = await draftService.resolveTargetDir(id, draftId);
    const ds = await projectService.inspectResolvedDesignSystem(id, resolved.dir);
    return {
      format,
      output: exportDtcgTokens(ds.snapshot.tokens as never, format),
    };
  });
  ipcMain.handle("palladio:project:bindDesignSystem", (_e, id, dsId, version) =>
    projectService.bindDesignSystem(id, dsId, version),
  );
  ipcMain.handle("palladio:project:unbindDesignSystem", (_e, id, dsId) =>
    projectService.unbindDesignSystem(id, dsId),
  );
  ipcMain.handle("palladio:project:previewUpgrade", (_e, id, targetVersion) =>
    projectService.previewUpgrade(id, targetVersion),
  );
  ipcMain.handle("palladio:project:upgradeDesignSystem", (_e, id, targetVersion) =>
    projectService.upgradeDesignSystem(id, targetVersion),
  );
  ipcMain.handle("palladio:project:exportProject", (_e, id, outputDir) =>
    projectService.exportProject(id, outputDir),
  );

  // Draft channels
  ipcMain.handle("palladio:draft:list", (_e, projectId, options) =>
    draftService.list(projectId, options),
  );
  ipcMain.handle("palladio:draft:create", (_e, projectId, input) =>
    draftService.create(projectId, input),
  );
  ipcMain.handle("palladio:draft:switch", (_e, projectId, draftId) =>
    draftService.switch(projectId, draftId),
  );
  ipcMain.handle("palladio:draft:discard", async (_e, projectId, draftId) => {
    await previewManager.stop({ projectId, draftId }).catch(() => undefined);
    await acpSessionManager.disposeSession(projectId, draftId).catch(() => undefined);
    return draftService.discard(projectId, draftId);
  });

  // Invisible Native ESM Preview Server channels
  ipcMain.handle("palladio:runtime:start", (_e, projectId, draftId) =>
    previewManager.start({ projectId, draftId }),
  );
  ipcMain.handle("palladio:runtime:startDesignSystem", (_e, designSystemId) =>
    previewManager.startDesignSystem({ designSystemId }),
  );
  ipcMain.handle("palladio:runtime:stop", (_e, projectId, draftId) =>
    previewManager.stop({ projectId, draftId }),
  );
  ipcMain.handle("palladio:runtime:status", () => previewManager.status());
  ipcMain.handle("palladio:runtime:captureRoute", async (_e, input) => {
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
  ipcMain.handle("palladio:canvas:load", (_e, projectId, draftId) =>
    canvasService.load({ projectId, draftId }),
  );
  ipcMain.handle("palladio:canvas:save", (_e, input) => canvasService.save(input));
  ipcMain.handle("palladio:canvas:listModules", (_e, projectId, draftId) =>
    canvasService.listModules({ projectId, draftId }),
  );
  ipcMain.handle("palladio:canvas:loadFlows", (_e, projectId, draftId) =>
    canvasService.loadFlows({ projectId, draftId }),
  );
  ipcMain.handle("palladio:canvas:getOverlayScript", (_e, selectionEnabled) =>
    createInspectorOverlayScript({ selectionEnabled: Boolean(selectionEnabled) }),
  );
  ipcMain.handle("palladio:canvas:resolveElement", async (_e, input) => {
    const resolved = await draftService.resolveTargetDir(input.projectId, input.draftId);
    return resolveElementToWorkspaceSource(resolved.dir, input);
  });
  ipcMain.handle("palladio:canvas:captureCrop", async (_e, input) => {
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
  ipcMain.handle("palladio:comments:list", (_e, projectId, draftId) =>
    commentService.list(projectId, draftId),
  );
  ipcMain.handle("palladio:comments:create", async (_e, projectId, draftId, input) => {
    const created = await commentService.create(projectId, draftId, input);
    emitCommentsChanged({ projectId, draftId, commentId: created.id });
    return created;
  });
  ipcMain.handle("palladio:comments:reply", async (_e, projectId, draftId, commentId, input) => {
    const updated = await commentService.reply(projectId, draftId, commentId, input);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("palladio:comments:update", async (_e, projectId, draftId, commentId, input) => {
    const updated = await commentService.update(projectId, draftId, commentId, input);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle(
    "palladio:comments:updateStatus",
    async (_e, projectId, draftId, commentId, status) => {
      const updated = await commentService.updateStatus(projectId, draftId, commentId, status);
      emitCommentsChanged({ projectId, draftId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle("palladio:comments:resolve", async (_e, projectId, draftId, commentId) => {
    const updated = await commentService.resolve(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("palladio:comments:reopen", async (_e, projectId, draftId, commentId) => {
    const updated = await commentService.reopen(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("palladio:comments:remove", async (_e, projectId, draftId, commentId) => {
    const result = await commentService.remove(projectId, draftId, commentId);
    emitCommentsChanged({ projectId, draftId, commentId });
    return result;
  });

  // Local multi-candidate Variations channels
  ipcMain.handle("palladio:variations:list", (_e, projectId, draftId) =>
    variationService.list(projectId, draftId),
  );
  ipcMain.handle("palladio:variations:createSet", (_e, projectId, draftId, input) =>
    variationService.createSet(projectId, draftId, input),
  );
  ipcMain.handle("palladio:variations:activate", (_e, projectId, draftId, setId, variantId) =>
    variationService.activate(projectId, draftId, setId, variantId),
  );
  ipcMain.handle("palladio:variations:keep", (_e, projectId, draftId, setId, variantId) =>
    variationService.keep(projectId, draftId, setId, variantId),
  );
  ipcMain.handle("palladio:variations:discard", (_e, projectId, draftId, setId) =>
    variationService.discard(projectId, draftId, setId),
  );

  // Audit & Governance channels
  ipcMain.handle("palladio:audit:runAudit", (_e, projectId, options) =>
    auditService.runAudit(projectId, options),
  );
  ipcMain.handle("palladio:audit:recordException", (_e, projectId, input) =>
    governanceService.recordException(projectId, input),
  );
  ipcMain.handle("palladio:audit:listExceptions", (_e, projectId, draftId) =>
    governanceService.listExceptions(projectId, { draftId }),
  );
  ipcMain.handle("palladio:audit:propose", (_e, projectId, input) =>
    governanceService.propose(projectId, input),
  );
  ipcMain.handle("palladio:audit:promote", (_e, projectId, input) =>
    governanceService.promote(projectId, input),
  );

  // Side-by-side Review & Diff channels
  ipcMain.handle("palladio:review:listRefs", (_e, projectId) =>
    reviewDiffService.listReviewRefs(projectId),
  );
  ipcMain.handle("palladio:review:startSession", async (_e, input) => {
    const info = await reviewDiffService.startReviewSession(input);
    const slotKey = `${input.projectId}::${input.draftId ?? "project"}`;
    activeReviewSessions.set(slotKey, {
      projectId: input.projectId,
      draftId: input.draftId ?? null,
    });
    return info;
  });
  ipcMain.handle("palladio:review:stopSession", async (_e, input) => {
    activeReviewSessions.delete(`${input.projectId}::${input.draftId ?? "project"}`);
    return reviewDiffService.stopReviewSession(input);
  });
  ipcMain.handle("palladio:review:computeDomDiff", (_e, v1Nodes, v2Nodes) =>
    computeDomDiff(v1Nodes, v2Nodes),
  );
  ipcMain.handle("palladio:review:completeAndMerge", async (_e, input) => {
    activeReviewSessions.delete(`${input.projectId}::${input.draftId}`);
    await acpSessionManager.disposeSession(input.projectId, input.draftId).catch(() => undefined);
    return reviewDiffService.completeReviewAndMerge(input);
  });

  // ACP / Agent Integration channels
  ipcMain.handle("palladio:acp:discoverAdapters", () => acpSessionManager.discoverAdapters());
  ipcMain.handle("palladio:acp:probeAdapters", (_e, options) =>
    acpSessionManager.probeAdapters(options),
  );
  ipcMain.handle("palladio:acp:updateProviderOverride", async (_e, adapterId: string, patch) => {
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
  ipcMain.handle("palladio:acp:registerAdapter", async (_e, spec: AgentAdapterSpec) => {
    acpSessionManager.registerAdapter(spec);
    const current = await loadSettings();
    const filtered = current.customAdapters.filter((a) => a.id !== spec.id);
    await saveSettings({ customAdapters: [...filtered, { ...spec, builtin: false }] });
    return acpSessionManager.probeAdapters({ force: true, adapterIds: [spec.id] });
  });
  ipcMain.handle("palladio:acp:removeAdapter", async (_e, id: string) => {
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
  ipcMain.handle("palladio:acp:loadSession", (_e, projectId, draftId) =>
    acpSessionManager.loadPersistedSession(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:listThreads", (_e, projectId, draftId) =>
    acpSessionManager.listThreads(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:createThread", (_e, input) => acpSessionManager.createThread(input));
  ipcMain.handle("palladio:acp:switchThread", (_e, input) => acpSessionManager.switchThread(input));
  ipcMain.handle("palladio:acp:deleteThread", (_e, input) => acpSessionManager.deleteThread(input));
  ipcMain.handle("palladio:acp:selectPreference", (_e, input) =>
    acpSessionManager.selectAdapterPreference(input),
  );
  ipcMain.handle("palladio:acp:ensureSession", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.ensureSession(input);
  });
  ipcMain.handle("palladio:acp:syncSkills", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.syncSkills(input);
  });
  ipcMain.handle("palladio:acp:getSession", (_e, projectId, draftId) =>
    acpSessionManager.getSessionSnapshot(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:setConfigOption", (_e, projectId, draftId, configId, value) =>
    acpSessionManager.setConfigOption({ projectId, draftId, configId, value }),
  );
  ipcMain.handle("palladio:acp:sendPrompt", (_e, userText, context) =>
    acpSessionManager.sendPrompt(userText, context),
  );
  ipcMain.handle("palladio:acp:removeQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.removeQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("palladio:acp:promoteQueuedPrompt", (_e, projectId, draftId, queueId) =>
    acpSessionManager.promoteQueuedPrompt(projectId, draftId, queueId),
  );
  ipcMain.handle("palladio:acp:resolvePermission", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolvePermission(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("palladio:acp:cancelTurn", (_e, projectId, draftId) =>
    acpSessionManager.cancelTurn(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:rollbackToMessage", (_e, projectId, draftId, messageId) =>
    acpSessionManager.rollbackToMessage({ projectId, draftId, messageId }),
  );
  ipcMain.handle("palladio:acp:disposeSession", (_e, projectId, draftId) =>
    acpSessionManager.disposeSession(projectId, draftId),
  );

  // Skills channels
  ipcMain.handle("palladio:skills:list", () => listBundledSkills());
  ipcMain.handle("palladio:skills:read", (_e, id) => readBundledSkill(id));

  // Trash channels
  ipcMain.handle("palladio:trash:empty", async () => {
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

  // System & Settings channels
  ipcMain.handle("palladio:system:getInfo", async () => {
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
  ipcMain.handle("palladio:system:getSettings", () => loadSettings());
  ipcMain.handle("palladio:system:saveSettings", (_e, patch: Partial<WorkbenchSettings>) =>
    saveSettings(patch),
  );
  ipcMain.handle("palladio:system:cleanupOrphans", () => previewManager.cleanupOrphans());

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
