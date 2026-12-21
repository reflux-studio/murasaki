import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CanvasDocumentSchema,
  type LoadedCanvasResult,
  MAX_ATTACHMENT_IMAGE_BYTES,
  persistAttachmentImage,
  readJsonFile,
  readResolvedDsSourceFile,
  resolveElementToWorkspaceSource,
  TurnBusyError,
  writeJsonAtomic,
} from "@murasaki/core";
import { dialog, ipcMain } from "electron";
import type { ChatAttachmentDraft, WorkspaceTokensExportOptions } from "../../shared/ipc-types.js";
import { captureWorkspacePreview } from "../preview-capture.js";
import {
  IMAGE_MIME_BY_EXT,
  type IpcHandlerContext,
  MAX_DIALOG_ATTACHMENT_BYTES,
} from "./context.js";

function safeWorkspaceAttachmentKey(workspaceId: string): string {
  return workspaceId.replace(/[^a-zA-Z0-9._-]+/g, "_") || "shared";
}

async function readCanvasPageGroups(filePath: string): Promise<Map<string, string>> {
  const raw = await readJsonFile<{ pages?: unknown }>(filePath);
  const groups = new Map<string, string>();
  if (!Array.isArray(raw.pages)) return groups;
  for (const page of raw.pages) {
    if (!page || typeof page !== "object") continue;
    const record = page as { id?: unknown; group?: unknown };
    if (typeof record.id === "string" && typeof record.group === "string" && record.group.trim()) {
      groups.set(record.id, record.group);
    }
  }
  return groups;
}

function applyCanvasPageGroups(
  loaded: LoadedCanvasResult,
  groups: Map<string, string>,
): LoadedCanvasResult {
  if (groups.size === 0) return loaded;
  return {
    ...loaded,
    canvas: {
      ...loaded.canvas,
      pages: loaded.canvas.pages.map((page) => {
        const group = groups.get(page.id);
        return group ? { ...page, group } : page;
      }),
    } as LoadedCanvasResult["canvas"],
  };
}

export function registerWorkspaceIpcHandlers(ctx: IpcHandlerContext): void {
  const {
    homeDir,
    getWindow,
    workspaceService,
    timelineService,
    workspaceWatcher,
    previewManager,
    canvasService,
    commentService,
    pageCheckService,
    acpSessionManager,
    cleanupWorkspaceRuntime,
    emitCommentsChanged,
    emitTimelineChanged,
  } = ctx;

  // Workspace lifecycle channels
  ipcMain.handle("murasaki:workspace:list", () => workspaceService.list());
  ipcMain.handle("murasaki:workspace:listTrashed", () =>
    workspaceService.list({ trashed: "trashed" }),
  );
  ipcMain.handle("murasaki:workspace:init", (_e, input) => workspaceService.init(input));
  ipcMain.handle("murasaki:workspace:rename", (_e, id: string, name: string) =>
    workspaceService.rename(id, name),
  );
  ipcMain.handle("murasaki:workspace:duplicate", (_e, id: string, name?: string) =>
    workspaceService.duplicate(id, { name }),
  );
  ipcMain.handle("murasaki:workspace:trash", async (_e, id: string) => {
    await cleanupWorkspaceRuntime(id);
    return workspaceService.trash(id);
  });
  ipcMain.handle("murasaki:workspace:restore", (_e, id: string) => workspaceService.restore(id));
  ipcMain.handle("murasaki:workspace:deletePermanently", async (_e, id: string) => {
    await cleanupWorkspaceRuntime(id);
    return workspaceService.deletePermanently(id);
  });
  ipcMain.handle("murasaki:workspace:inspect", (_e, id: string, override?: string) =>
    workspaceService.inspect(id, override),
  );
  ipcMain.handle("murasaki:workspace:inspectResolvedDs", async (_e, id: string, appId?: string) =>
    workspaceService.inspectResolvedDesignSystem(id, appId),
  );
  ipcMain.handle(
    "murasaki:workspace:readResolvedDsSourceFile",
    async (_e, id: string, sourceId: string, relPath: string) => {
      const entry = await workspaceService.requireWorkspaceEntry(id);
      return readResolvedDsSourceFile(entry.sandboxPath, sourceId, relPath, homeDir);
    },
  );
  ipcMain.handle(
    "murasaki:workspace:bindDesignSystem",
    async (_e, id: string, designSystemId: string, version?: string) => {
      const result = await workspaceService.bindDesignSystem(id, designSystemId, version);
      previewManager.invalidateWorkspacePaths(id, ["workspace.json"]);
      return result;
    },
  );
  ipcMain.handle(
    "murasaki:workspace:unbindDesignSystem",
    async (_e, id: string, designSystemId: string) => {
      const result = await workspaceService.unbindDesignSystem(id, designSystemId);
      previewManager.invalidateWorkspacePaths(id, ["workspace.json"]);
      return result;
    },
  );
  ipcMain.handle(
    "murasaki:workspace:previewUpgrade",
    (_e, id: string, designSystemId: string, targetVersion: string) =>
      workspaceService.previewUpgrade(id, designSystemId, targetVersion),
  );
  ipcMain.handle(
    "murasaki:workspace:upgradeDesignSystem",
    async (_e, id: string, designSystemId: string, targetVersion: string) => {
      const result = await workspaceService.upgradeDesignSystem(id, designSystemId, targetVersion);
      previewManager.invalidateWorkspacePaths(id, ["workspace.json"]);
      return result;
    },
  );
  ipcMain.handle("murasaki:workspace:createApp", (_e, workspaceId: string, input) =>
    workspaceService.createApp(workspaceId, input),
  );
  ipcMain.handle("murasaki:workspace:updateApp", (_e, workspaceId: string, appId: string, patch) =>
    workspaceService.updateApp(workspaceId, appId, patch),
  );
  ipcMain.handle("murasaki:workspace:deleteApp", (_e, workspaceId: string, appId: string) =>
    workspaceService.deleteApp(workspaceId, appId),
  );
  ipcMain.handle(
    "murasaki:workspace:capturePreview",
    async (_e, workspaceId: string, options?: { force?: boolean }) =>
      captureWorkspacePreview({
        workspaceId,
        workspaceService,
        previewManager,
        force: options?.force,
      }),
  );
  ipcMain.handle("murasaki:workspace:exportWorkspace", (_e, id: string, outputDir: string) =>
    workspaceService.exportWorkspace(id, outputDir),
  );
  ipcMain.handle(
    "murasaki:workspace:exportTokens",
    async (_e, id: string, format, options?: WorkspaceTokensExportOptions) => {
      const output = await workspaceService.exportTokens(id, format, options ?? {});
      return { format, output };
    },
  );
  ipcMain.handle("murasaki:workspace:validateLocalDs", (_e, id: string, dsId?: string) =>
    workspaceService.validateLocalDesignSystem(id, dsId),
  );
  ipcMain.handle(
    "murasaki:workspace:previewLocalDsRelease",
    (_e, workspaceId: string, dsId?: string, bump?: "patch" | "minor" | "major") =>
      workspaceService.previewLocalDesignSystemRelease(workspaceId, dsId, bump),
  );
  ipcMain.handle(
    "murasaki:workspace:publishLocalDs",
    (
      _e,
      workspaceId: string,
      dsId: string,
      input: { bump: "patch" | "minor" | "major"; title?: string; notes?: string },
    ) =>
      workspaceService.publishLocalDesignSystem(workspaceId, dsId, input.bump, {
        title: input.title,
        notes: input.notes,
      }),
  );

  // Dialog & Attachment channels
  ipcMain.handle("murasaki:dialog:pickFiles", async (_e, workspaceId: string) => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ["openFile", "multiSelections"] })
      : await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
    if (res.canceled || res.filePaths.length === 0) {
      return [] as ChatAttachmentDraft[];
    }
    const destDir = path.join(
      homeDir,
      "state",
      "attachments",
      safeWorkspaceAttachmentKey(workspaceId),
    );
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
        sizeBytes: info.size,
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
      input: { workspaceId: string; name: string; mimeType: string; dataUrl: string },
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
      const destDir = path.join(
        homeDir,
        "state",
        "attachments",
        safeWorkspaceAttachmentKey(input.workspaceId),
      );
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
        sizeBytes: buffer.byteLength,
        ...(isImage && buffer.byteLength <= 4 * 1024 * 1024
          ? { previewDataUrl: input.dataUrl }
          : {}),
      };
    },
  );

  // Linear Timeline channels
  ipcMain.handle("murasaki:timeline:list", (_e, workspaceId: string, limit?: number) =>
    timelineService.listTimeline({ workspaceId, limit }),
  );
  ipcMain.handle("murasaki:timeline:commit", async (_e, input) => {
    const result = await timelineService.commitMilestone(input);
    emitTimelineChanged({
      action: "committed",
      workspaceId: input.workspaceId,
      sha: result.sha,
      title: result.title,
    });
    return result;
  });
  ipcMain.handle("murasaki:timeline:captureCheckpoint", (_e, workspaceId: string, label: string) =>
    timelineService.captureAutoCheckpoint({ workspaceId, label }),
  );
  ipcMain.handle("murasaki:timeline:restore", async (_e, workspaceId: string, ref: string) => {
    const activeSession = acpSessionManager.getSessionSnapshot(workspaceId);
    if (activeSession?.isRunning) {
      throw new TurnBusyError(workspaceId);
    }
    const result = await timelineService.restoreSnapshot({ workspaceId, ref });
    emitTimelineChanged({
      action: "restored",
      workspaceId,
      sha: result.restoredSha,
    });
    return result;
  });
  ipcMain.handle(
    "murasaki:timeline:fork",
    async (_e, workspaceId: string, ref: string, name?: string) =>
      timelineService.forkFromSnapshot({ workspaceId, ref, name }),
  );
  ipcMain.handle("murasaki:timeline:generateSummary", async (_e, workspaceId: string) =>
    timelineService.generateCommitSummary(workspaceId),
  );
  ipcMain.handle("murasaki:workspace:watchStart", async (_e, workspaceId: string) => {
    const entry = await workspaceService.requireWorkspaceEntry(workspaceId);
    return { watching: workspaceWatcher.start(workspaceId, entry.sandboxPath) };
  });
  ipcMain.handle("murasaki:workspace:watchStop", async (_e, workspaceId: string) => ({
    stopped: workspaceWatcher.stop(workspaceId),
  }));

  // Canvas channels
  ipcMain.handle("murasaki:canvas:load", async (_e, workspaceId: string) => {
    const entry = await workspaceService.requireWorkspaceEntry(workspaceId);
    const canvasPath = path.join(entry.sandboxPath, "canvas.json");
    let loaded: LoadedCanvasResult;
    try {
      loaded = await canvasService.load({ workspaceId });
    } catch (error) {
      if (!existsSync(canvasPath)) throw error;
      const raw: unknown = await readJsonFile(canvasPath);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw error;
      const rawRecord = raw as Record<string, unknown>;
      if (!Array.isArray(rawRecord.pages) || rawRecord.pages.length > 0) throw error;
      // Core's CanvasDocumentSchema requires min(1) page; allow an explicitly
      // empty pages array so Workbench can render its empty-canvas state.
      const probe = CanvasDocumentSchema.parse({
        ...rawRecord,
        pages: [{ id: "__empty__", name: "__empty__" }],
      });
      loaded = {
        canvas: { ...probe, pages: [] },
        persisted: true,
        filePath: canvasPath,
        discoveredModules: await canvasService.listModules({ workspaceId }),
      };
    }
    if (!loaded.persisted) return loaded;
    const groups = await readCanvasPageGroups(loaded.filePath);
    return applyCanvasPageGroups(loaded, groups);
  });
  ipcMain.handle("murasaki:canvas:save", async (_e, input) => {
    const pageGroups = new Map<string, string>();
    const inputPages = input?.canvas?.pages;
    if (Array.isArray(inputPages)) {
      for (const page of inputPages) {
        if (
          page &&
          typeof page === "object" &&
          typeof page.id === "string" &&
          typeof page.group === "string" &&
          page.group.trim()
        ) {
          pageGroups.set(page.id, page.group);
        }
      }
    }
    const saved = await canvasService.save(input);
    if (pageGroups.size === 0) return saved;
    const merged = applyCanvasPageGroups(saved, pageGroups);
    await writeJsonAtomic(saved.filePath, merged.canvas);
    return merged;
  });
  ipcMain.handle("murasaki:canvas:listModules", (_e, workspaceId: string) =>
    canvasService.listModules({ workspaceId }),
  );
  ipcMain.handle("murasaki:canvas:loadFlows", (_e, workspaceId: string) =>
    canvasService.loadFlows({ workspaceId }),
  );
  ipcMain.handle("murasaki:canvas:saveFlows", (_e, input) => canvasService.saveFlows(input));
  ipcMain.handle("murasaki:canvas:resolveElement", async (_e, input) => {
    const { workspaceId, ...payload } = input;
    const entry = await workspaceService.requireWorkspaceEntry(workspaceId);
    return resolveElementToWorkspaceSource(entry.sandboxPath, payload);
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
      workspaceId: input.workspaceId,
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
  ipcMain.handle("murasaki:comments:list", (_e, workspaceId: string) =>
    commentService.list(workspaceId),
  );
  ipcMain.handle("murasaki:comments:create", async (_e, workspaceId: string, input) => {
    const created = await commentService.create(workspaceId, input);
    emitCommentsChanged({ workspaceId, commentId: created.id });
    return created;
  });
  ipcMain.handle(
    "murasaki:comments:reply",
    async (_e, workspaceId: string, commentId: string, input) => {
      const updated = await commentService.reply(workspaceId, commentId, input);
      emitCommentsChanged({ workspaceId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle(
    "murasaki:comments:update",
    async (_e, workspaceId: string, commentId: string, input) => {
      const updated = await commentService.update(workspaceId, commentId, input);
      emitCommentsChanged({ workspaceId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle(
    "murasaki:comments:updateStatus",
    async (_e, workspaceId: string, commentId: string, status) => {
      const updated = await commentService.updateStatus(workspaceId, commentId, status);
      emitCommentsChanged({ workspaceId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle(
    "murasaki:comments:resolve",
    async (_e, workspaceId: string, commentId: string) => {
      const updated = await commentService.resolve(workspaceId, commentId);
      emitCommentsChanged({ workspaceId, commentId: updated.id });
      return updated;
    },
  );
  ipcMain.handle("murasaki:comments:reopen", async (_e, workspaceId: string, commentId: string) => {
    const updated = await commentService.reopen(workspaceId, commentId);
    emitCommentsChanged({ workspaceId, commentId: updated.id });
    return updated;
  });
  ipcMain.handle("murasaki:comments:remove", async (_e, workspaceId: string, commentId: string) => {
    const result = await commentService.remove(workspaceId, commentId);
    emitCommentsChanged({ workspaceId, commentId });
    return result;
  });

  // Page Health Sensor channel
  ipcMain.handle("murasaki:pageCheck:run", (_e, input) => pageCheckService.checkPage(input));
}
