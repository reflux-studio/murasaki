import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type AssetKind,
  createInspectorOverlayScript,
  exportDtcgTokens,
  MAX_ATTACHMENT_IMAGE_BYTES,
  makeDesignSystemBaselineProjectId,
  persistAttachmentImage,
  readResolvedDsSourceFile,
  resolveElementToWorkspaceSource,
  TurnBusyError,
} from "@murasaki/core";
import { dialog, ipcMain } from "electron";
import type { ChatAttachmentDraft } from "../../shared/ipc-types.js";
import { captureProjectPreview } from "../preview-capture.js";
import {
  IMAGE_MIME_BY_EXT,
  type IpcHandlerContext,
  MAX_DIALOG_ATTACHMENT_BYTES,
} from "./context.js";

export function registerProjectIpcHandlers(ctx: IpcHandlerContext): void {
  const {
    homeDir,
    getWindow,
    designSystemService,
    projectService,
    timelineService,
    workspaceWatcher,
    previewManager,
    canvasService,
    commentService,
    pageCheckService,
    acpSessionManager,
    cleanupProjectRuntime,
    emitCommentsChanged,
    emitTimelineChanged,
  } = ctx;

  // Project channels
  ipcMain.handle("murasaki:project:list", () => projectService.list());
  ipcMain.handle("murasaki:project:listTrashed", () => projectService.list({ trashed: "trashed" }));
  ipcMain.handle("murasaki:project:init", (_e, input) => projectService.init(input));
  ipcMain.handle("murasaki:project:rename", (_e, id: string, name: string) =>
    projectService.rename(id, name),
  );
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
  ipcMain.handle("murasaki:project:inspectResolvedDs", async (_e, id) => {
    return projectService.inspectResolvedDesignSystem(id);
  });
  ipcMain.handle(
    "murasaki:project:readResolvedDsSourceFile",
    async (_e, id: string, sourceId: string, relPath: string) => {
      const inspected = await projectService.inspect(id);
      return readResolvedDsSourceFile(inspected.sandboxPath, sourceId, relPath, homeDir);
    },
  );
  ipcMain.handle("murasaki:project:exportResolvedTokens", async (_e, id, format) => {
    const ds = await projectService.inspectResolvedDesignSystem(id);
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
  ipcMain.handle("murasaki:project:createApp", (_e, projectId, input) =>
    projectService.createApp(projectId, input),
  );
  ipcMain.handle("murasaki:project:updateApp", (_e, projectId, appId, patch) =>
    projectService.updateApp(projectId, appId, patch),
  );
  ipcMain.handle("murasaki:project:deleteApp", (_e, projectId, appId) =>
    projectService.deleteApp(projectId, appId),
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
      ? await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"] })
      : await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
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
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"] })
      : await dialog.showOpenDialog({ properties: ["openDirectory"] });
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

  // Linear Timeline channels
  ipcMain.handle(
    "murasaki:timeline:list",
    (_e, assetKind: AssetKind, assetId: string, limit?: number) =>
      timelineService.listTimeline({ assetKind, assetId, limit }),
  );
  ipcMain.handle("murasaki:timeline:commit", async (_e, input) => {
    const result = await timelineService.commitMilestone(input);
    emitTimelineChanged({
      action: "committed",
      assetKind: input.assetKind,
      assetId: input.assetId,
      sha: result.sha,
      title: result.title,
      releasedVersion: result.releasedVersion,
    });
    return result;
  });
  ipcMain.handle(
    "murasaki:timeline:captureCheckpoint",
    (_e, assetKind: AssetKind, assetId: string, label: string) =>
      timelineService.captureAutoCheckpoint({ assetKind, assetId, label }),
  );
  ipcMain.handle(
    "murasaki:timeline:restore",
    async (_e, assetKind: AssetKind, assetId: string, ref: string) => {
      const sessionAssetId =
        assetKind === "design-system" ? makeDesignSystemBaselineProjectId(assetId) : assetId;
      const activeSession = acpSessionManager.getSessionSnapshot(sessionAssetId);
      if (activeSession?.isRunning) {
        throw new TurnBusyError(assetId);
      }
      const result = await timelineService.restoreSnapshot({ assetKind, assetId, ref });
      emitTimelineChanged({
        action: "restored",
        assetKind,
        assetId,
        sha: result.restoredSha,
      });
      return result;
    },
  );
  ipcMain.handle(
    "murasaki:timeline:fork",
    async (_e, assetKind: AssetKind, assetId: string, ref: string, name?: string) =>
      timelineService.forkFromSnapshot({ assetKind, assetId, ref, name }),
  );
  ipcMain.handle(
    "murasaki:timeline:generateSummary",
    async (_e, assetKind: AssetKind, assetId: string) =>
      timelineService.generateCommitSummary({ assetKind, assetId }),
  );
  ipcMain.handle(
    "murasaki:workspace:watchStart",
    async (_e, assetKind: AssetKind, assetId: string) => {
      const rootDir =
        assetKind === "design-system"
          ? (await designSystemService.requireDesignSystemEntry(assetId)).sandboxPath
          : (await projectService.requireProjectEntry(assetId)).sandboxPath;
      return { watching: workspaceWatcher.start(assetKind, assetId, rootDir) };
    },
  );
  ipcMain.handle(
    "murasaki:workspace:watchStop",
    async (_e, assetKind: AssetKind, assetId: string) => ({
      stopped: workspaceWatcher.stop(assetKind, assetId),
    }),
  );

  // Canvas channels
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
    const entry = await projectService.requireProjectEntry(input.projectId);
    return resolveElementToWorkspaceSource(entry.sandboxPath, input);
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
    const rawImg = await win.webContents.capturePage({
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    });
    const size = rawImg.getSize();
    const img = size.width > 1024 ? rawImg.resize({ width: 1024 }) : rawImg;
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

  // Page Health Sensor channel
  ipcMain.handle("murasaki:pageCheck:run", (_e, input) => pageCheckService.checkPage(input));
}
