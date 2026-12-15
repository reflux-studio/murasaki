import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import {
  capturePreviewRoute,
  makeDesignSystemBaselineProjectId,
  resolveChromiumExecutablePath,
} from "@murasaki/core";
import { ipcMain, shell } from "electron";
import type { WorkbenchSettings } from "../../shared/ipc-types.js";
import type { IpcHandlerContext } from "./context.js";

export function registerSystemIpcHandlers(ctx: IpcHandlerContext): void {
  const {
    homeDir,
    mcpBin,
    projectService,
    designSystemService,
    previewManager,
    acpSessionManager,
    getLoopbackMcp,
    ensureLoopbackMcp,
    loadSettings,
    saveSettings,
    cleanupProjectRuntime,
  } = ctx;

  // Runtime Preview Server channels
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
      const dsAssetKey = makeDesignSystemBaselineProjectId(ds.id);
      await acpSessionManager.disposeProjectSessions(dsAssetKey).catch(() => undefined);
      acpSessionManager.stateDb?.deleteProjectData(dsAssetKey);
      await designSystemService.deletePermanently(ds.id);
    }
    return {
      deletedProjects: trashedProjects.length,
      deletedDesignSystems: trashedDesignSystems.length,
    };
  });

  // System & Settings channels
  ipcMain.handle("murasaki:system:getInfo", async () => {
    const server = await ensureLoopbackMcp().catch(() => getLoopbackMcp());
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
}
