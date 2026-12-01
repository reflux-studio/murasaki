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
  PreviewRuntimeManager,
  ProjectService,
  ReviewDiffService,
  readJsonFile,
  resolveChromiumExecutablePath,
  resolveElementToWorkspaceSource,
  resolvePalladioHome,
  type SkillMaterializeItem,
  VariationService,
  writeJsonAtomic,
} from "@palladio/core";
import { listBundledSkills, type PalladioSkillId, readBundledSkill } from "@palladio/skills";
import { type BrowserWindow, ipcMain } from "electron";
import type { WorkbenchSettings } from "../shared/ipc-types.js";

const DEFAULT_SETTINGS: WorkbenchSettings = {
  locale: "zh-CN",
  theme: "system",
  defaultViewport: "desktop",
  autoReleaseInitialDs: true,
  defaultAdapterId: "claude-code",
  defaultSkillIds: ["design-page", "ds-author", "design-audit"],
  customAdapters: [],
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
    defaultAdapterId:
      typeof raw?.defaultAdapterId === "string" && raw.defaultAdapterId.trim()
        ? raw.defaultAdapterId.trim()
        : DEFAULT_SETTINGS.defaultAdapterId,
    defaultSkillIds: Array.isArray(raw?.defaultSkillIds)
      ? raw.defaultSkillIds
      : [...DEFAULT_SETTINGS.defaultSkillIds],
    customAdapters: Array.isArray(raw?.customAdapters) ? raw.customAdapters : [],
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

async function resolveBundledSkillItems(skillIds?: string[]): Promise<SkillMaterializeItem[]> {
  const all = listBundledSkills();
  const wanted = skillIds ? new Set(skillIds) : null;
  const selected = wanted ? all.filter((s) => wanted.has(s.id)) : all;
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
  });

  const mcpBin = resolveMcpServerBin();
  const acpSessionManager = new AcpSessionManager({
    homeDir,
    draftService,
    adapterRegistry,
    resolveSkills: resolveBundledSkillItems,
    defaultMcpServer: mcpBin
      ? {
          name: "palladio",
          command: process.execPath,
          args: [mcpBin],
          env: {
            ELECTRON_RUN_AS_NODE: "1",
            PALLADIO_HOME: homeDir,
          },
        }
      : undefined,
  });

  const loadSettings = async (): Promise<WorkbenchSettings> => {
    if (!existsSync(settingsPath)) {
      return { ...DEFAULT_SETTINGS, defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds] };
    }
    try {
      const parsed = await readJsonFile<Partial<WorkbenchSettings>>(settingsPath);
      return mergeSettings(parsed);
    } catch {
      return { ...DEFAULT_SETTINGS, defaultSkillIds: [...DEFAULT_SETTINGS.defaultSkillIds] };
    }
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
    await writeJsonAtomic(settingsPath, next);
    return next;
  };

  const activeReviewSessions = new Map<string, { projectId: string; draftId?: string | null }>();

  acpSessionManager.onEvent((event) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("palladio:acp-event", event);
    }
  });

  // DesignSystem channels
  ipcMain.handle("palladio:ds:list", () => designSystemService.list());
  ipcMain.handle("palladio:ds:init", (_e, input) => designSystemService.init(input));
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
  ipcMain.handle("palladio:project:init", (_e, input) => projectService.init(input));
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

  // Element-anchored Comments channels
  ipcMain.handle("palladio:comments:list", (_e, projectId, draftId) =>
    commentService.list(projectId, draftId),
  );
  ipcMain.handle("palladio:comments:create", (_e, projectId, draftId, input) =>
    commentService.create(projectId, draftId, input),
  );
  ipcMain.handle("palladio:comments:update", (_e, projectId, draftId, commentId, input) =>
    commentService.update(projectId, draftId, commentId, input),
  );
  ipcMain.handle("palladio:comments:resolve", (_e, projectId, draftId, commentId) =>
    commentService.resolve(projectId, draftId, commentId),
  );
  ipcMain.handle("palladio:comments:reopen", (_e, projectId, draftId, commentId) =>
    commentService.reopen(projectId, draftId, commentId),
  );
  ipcMain.handle("palladio:comments:remove", (_e, projectId, draftId, commentId) =>
    commentService.remove(projectId, draftId, commentId),
  );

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

  // ACP Agent Integration channels
  ipcMain.handle("palladio:acp:discoverAdapters", () => acpSessionManager.discoverAdapters());
  ipcMain.handle("palladio:acp:registerAdapter", async (_e, spec: AgentAdapterSpec) => {
    acpSessionManager.registerAdapter(spec);
    const current = await loadSettings();
    const filtered = current.customAdapters.filter((a) => a.id !== spec.id);
    await saveSettings({ customAdapters: [...filtered, { ...spec, builtin: false }] });
    return acpSessionManager.discoverAdapters();
  });
  ipcMain.handle("palladio:acp:removeAdapter", async (_e, id: string) => {
    acpSessionManager.adapterRegistry.removeCustomAdapter(id);
    const current = await loadSettings();
    const nextAdapters = current.customAdapters.filter((a) => a.id !== id);
    await saveSettings({
      customAdapters: nextAdapters,
      ...(current.defaultAdapterId === id ? { defaultAdapterId: "claude-code" } : {}),
    });
    return acpSessionManager.discoverAdapters();
  });
  ipcMain.handle("palladio:acp:ensureSession", (_e, input) =>
    acpSessionManager.ensureSession(input),
  );
  ipcMain.handle("palladio:acp:syncSkills", (_e, input) => acpSessionManager.syncSkills(input));
  ipcMain.handle("palladio:acp:getSession", (_e, projectId, draftId) =>
    acpSessionManager.getSessionSnapshot(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:setConfigOption", (_e, projectId, draftId, configId, value) =>
    acpSessionManager.setConfigOption({ projectId, draftId, configId, value }),
  );
  ipcMain.handle("palladio:acp:sendPrompt", (_e, userText, context) =>
    acpSessionManager.sendPrompt(userText, context),
  );
  ipcMain.handle("palladio:acp:resolvePermission", (_e, projectId, draftId, requestId, decision) =>
    acpSessionManager.resolvePermission(projectId, draftId, requestId, decision),
  );
  ipcMain.handle("palladio:acp:cancelTurn", (_e, projectId, draftId) =>
    acpSessionManager.cancelTurn(projectId, draftId),
  );
  ipcMain.handle("palladio:acp:disposeSession", (_e, projectId, draftId) =>
    acpSessionManager.disposeSession(projectId, draftId),
  );

  // Skills channels
  ipcMain.handle("palladio:skills:list", () => listBundledSkills());
  ipcMain.handle("palladio:skills:read", (_e, id) => readBundledSkill(id));

  // System & Settings channels
  ipcMain.handle("palladio:system:getInfo", () => {
    let chromiumPath: string | null = null;
    try {
      chromiumPath = resolveChromiumExecutablePath() ?? null;
    } catch {
      chromiumPath = null;
    }
    return {
      homeDir,
      mcpBinPath: mcpBin ?? null,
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
      await previewManager.stopAll().catch(() => undefined);
      await acpSessionManager.disposeAll().catch(() => undefined);
    },
  };
}
