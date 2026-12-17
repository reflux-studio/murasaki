import {
  copyFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  capturePreviewRoute,
  makeDesignSystemBaselineProjectId,
  resolveChromiumExecutablePath,
} from "@murasaki/core";
import { dialog, ipcMain, shell } from "electron";
import type { WorkbenchSettings } from "../../shared/ipc-types.js";
import type { IpcHandlerContext } from "./context.js";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
};

function resolveSafeHomePath(homeDir: string, targetPath: string): string | null {
  if (typeof targetPath !== "string" || !targetPath.trim()) return null;
  const homeReal = realpathSync(homeDir);
  const candidate = path.resolve(targetPath);
  if (!existsSync(candidate)) return null;
  const resolved = realpathSync(candidate);
  const rel = path.relative(homeReal, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return resolved;
}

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

  ipcMain.handle("murasaki:system:readFileDataUrl", async (_e, targetPath: string) => {
    try {
      const resolved = resolveSafeHomePath(homeDir, targetPath);
      if (!resolved) {
        return { ok: false, error: "File not found or access denied." };
      }
      const stats = statSync(resolved);
      if (stats.size > 20 * 1024 * 1024) {
        return { ok: false, error: "File exceeds 20MB preview limit." };
      }
      const ext = path.extname(resolved).toLowerCase();
      const mimeType = MIME_BY_EXT[ext] ?? "application/octet-stream";
      const base64 = readFileSync(resolved).toString("base64");
      return {
        ok: true,
        dataUrl: `data:${mimeType};base64,${base64}`,
        mimeType,
        fileName: path.basename(resolved),
        sizeBytes: stats.size,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(
    "murasaki:system:saveFileAs",
    async (_e, input: { sourcePath?: string; dataUrl?: string; suggestedName?: string }) => {
      try {
        const defaultName =
          input.suggestedName?.trim() ||
          (input.sourcePath ? path.basename(input.sourcePath) : "attachment.png");
        const result = await dialog.showSaveDialog({
          defaultPath: defaultName,
        });
        if (result.canceled || !result.filePath) {
          return { ok: false, canceled: true };
        }
        if (input.sourcePath) {
          const resolved = resolveSafeHomePath(homeDir, input.sourcePath);
          if (!resolved) {
            return { ok: false, error: "Source file not found or access denied." };
          }
          copyFileSync(resolved, result.filePath);
          return { ok: true, savedPath: result.filePath };
        }
        if (input.dataUrl) {
          const match = /^data:([^;]+);base64,(.+)$/.exec(input.dataUrl);
          if (!match?.[2]) {
            return { ok: false, error: "Invalid data URL." };
          }
          writeFileSync(result.filePath, Buffer.from(match[2], "base64"));
          return { ok: true, savedPath: result.filePath };
        }
        return { ok: false, error: "No sourcePath or dataUrl provided." };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
}
