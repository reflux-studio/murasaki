import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CanvasDocumentSchema,
  type CanvasFrame,
  type PreviewRuntimeManager,
  readJsonFile,
  type WorkspaceService,
} from "@murasaki/core";
import { BrowserWindow } from "electron";

const PREVIEW_RESOURCE_BUDGET_MS = 5_500;
const PREVIEW_RENDER_BUDGET_MS = 8_500;
const PREVIEW_BLANK_RETRY_LIMIT = 2;

const STATIC_CAPTURE_CSS = [
  "*,*::before,*::after{",
  "animation-duration:0s!important;",
  "animation-delay:0s!important;",
  "transition-duration:0s!important;",
  "transition-delay:0s!important;",
  "scroll-behavior:auto!important;",
  "}",
  "*{cursor:none!important;caret-color:transparent!important;}",
].join("");

const inFlightCaptures = new Map<string, Promise<{ saved: boolean; previewDataUrl?: string }>>();

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bitmapHasNonUniformPaint(bitmap: Buffer): boolean {
  if (bitmap.length < 4) return false;
  const b0 = bitmap[0];
  const g0 = bitmap[1];
  const r0 = bitmap[2];
  const a0 = bitmap[3];
  let hasAlpha = false;
  let hasContrast = false;
  // Stride by 8 pixels for fast scan over 800-1440px bitmaps
  for (let i = 0; i + 3 < bitmap.length; i += 32) {
    const a = bitmap[i + 3] ?? 0;
    if (a > 0) hasAlpha = true;
    if (
      Math.abs((bitmap[i] ?? 0) - (b0 ?? 0)) > 6 ||
      Math.abs((bitmap[i + 1] ?? 0) - (g0 ?? 0)) > 6 ||
      Math.abs((bitmap[i + 2] ?? 0) - (r0 ?? 0)) > 6 ||
      Math.abs(a - (a0 ?? 0)) > 6
    ) {
      hasContrast = true;
      break;
    }
  }
  return hasAlpha && hasContrast;
}

async function selectCoverFrame(sandboxPath: string): Promise<CanvasFrame | null> {
  const canvasPath = path.join(sandboxPath, "canvas.json");
  if (!existsSync(canvasPath)) return null;
  try {
    const doc = CanvasDocumentSchema.parse(await readJsonFile(canvasPath));
    const activePageId = doc.activePage ?? doc.pages[0]?.id;
    const allFrames = Object.values(doc.frames);
    if (allFrames.length === 0) return null;
    const pageFrames = activePageId
      ? allFrames.filter((frame) => frame.page === activePageId)
      : allFrames;
    const candidates = pageFrames.length > 0 ? pageFrames : allFrames;
    const primaryWide = candidates.find((frame) => frame.w >= 700);
    return primaryWide ?? candidates[0] ?? null;
  } catch {
    return null;
  }
}

async function waitForRenderedContent(win: BrowserWindow, budgetMs: number): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    try {
      const ready = (await win.webContents.executeJavaScript(
        `(async function() {
          var root = document.getElementById('root');
          if (!root || root.childElementCount === 0) return false;
          var rect = root.getBoundingClientRect();
          if (rect.height < 16 || (root.innerText.trim().length === 0 && root.querySelectorAll('svg,img,canvas,input,button').length === 0)) {
            return false;
          }
          if (document.fonts && document.fonts.ready) {
            await Promise.race([document.fonts.ready, new Promise(function(r){ setTimeout(r, 400); })]);
          }
          var imgs = Array.prototype.slice.call(document.images || []);
          for (var i = 0; i < imgs.length; i += 1) {
            if (!imgs[i].complete) return false;
          }
          return true;
        })()`,
        true,
      )) as boolean;
      if (ready) {
        await win.webContents.executeJavaScript(
          `new Promise(function(resolve){requestAnimationFrame(function(){requestAnimationFrame(function(){resolve(true)})})})`,
          true,
        );
        return;
      }
    } catch {
      // Renderer still loading
    }
    await delayMs(140);
  }
}

async function freezeForThumbnail(
  win: BrowserWindow,
  options: { isMobile: boolean; mobileWidth?: number; captureHeight: number },
): Promise<void> {
  const mobileCss =
    options.isMobile && options.mobileWidth
      ? `html,body{background:#f4f4f5!important;display:flex!important;justify-content:center!important;align-items:flex-start!important;padding-top:24px!important;margin:0!important;overflow:hidden!important;}#root{width:${options.mobileWidth}px!important;min-height:${options.captureHeight - 24}px!important;border-radius:18px!important;overflow:hidden!important;background:#ffffff!important;box-shadow:0 16px 36px rgba(15,23,42,0.12)!important;border:1px solid rgba(15,23,42,0.08)!important;}`
      : `html,body{overflow:hidden!important;}`;
  const fullCss = `${STATIC_CAPTURE_CSS}${mobileCss}`;

  try {
    await win.webContents.executeJavaScript(
      `(function(){
        var style = document.createElement('style');
        style.setAttribute('data-murasaki-thumbnail-freeze', '1');
        style.textContent = ${JSON.stringify(fullCss)};
        (document.head || document.documentElement).appendChild(style);
        try {
          var anims = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
          for (var i = 0; i < anims.length; i += 1) {
            try { anims[i].finish(); } catch (e) { try { anims[i].pause(); } catch (e2) {} }
          }
        } catch (e) {}
        try { window.scrollTo(0, 0); } catch (e) {}
        try {
          document.documentElement.scrollTop = 0;
          if (document.body) document.body.scrollTop = 0;
        } catch (e) {}
      })()`,
      true,
    );
  } catch {
    // Best effort
  }
}

async function runWorkspacePreviewCapture(options: {
  workspaceId: string;
  workspaceService: WorkspaceService;
  previewManager: PreviewRuntimeManager;
  force?: boolean;
}): Promise<{ saved: boolean; previewDataUrl?: string }> {
  const { workspaceId, workspaceService, previewManager, force = false } = options;
  const entry = await workspaceService.requireWorkspaceEntry(workspaceId);
  const previewPath = workspaceService.homeStore.getWorkspacePreviewPath(workspaceId);

  if (!force && existsSync(previewPath)) {
    try {
      const info = await stat(previewPath);
      if (info.size > 0 && info.size <= 512 * 1024) {
        const buf = await readFile(previewPath);
        return {
          saved: true,
          previewDataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
        };
      }
    } catch {
      // Regenerate below
    }
  }

  const statuses = await previewManager.status();
  const existingServer = statuses.find(
    (s) => s.kind === "workspace" && s.workspaceId === workspaceId && s.alive,
  );
  const server = existingServer ?? (await previewManager.start({ workspaceId }));
  const startedTemporarily = !existingServer;

  let win: BrowserWindow | null = null;
  const startedAt = Date.now();
  const remainingMs = () => Math.max(0, PREVIEW_RENDER_BUDGET_MS - (Date.now() - startedAt));

  try {
    const frame = await selectCoverFrame(entry.sandboxPath);
    const params = new URLSearchParams();
    let targetUrl = `${server.url}/`;
    if (frame) {
      params.set("file", frame.file);
      params.set("mode", "present");
      if (frame.appId) params.set("appId", frame.appId);
      if (frame.export) params.set("export", frame.export);
      if (frame.props) params.set("props", JSON.stringify(frame.props));
      targetUrl = `${server.url}/__murasaki/render?${params.toString()}`;
    }

    const isMobile = Boolean(frame && frame.w < 700);
    const captureWidth = isMobile
      ? 960
      : Math.min(1440, Math.max(1024, Math.round(frame?.w ?? 1440)));
    const captureHeight = Math.round((captureWidth * 10) / 16);
    const mobileWidth =
      isMobile && frame ? Math.max(320, Math.min(440, Math.round(frame.w))) : undefined;

    win = new BrowserWindow({
      width: captureWidth,
      height: captureHeight,
      show: false,
      backgroundColor: "#ffffff",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith(server.url)) {
        event.preventDefault();
      }
    });
    win.setContentSize(captureWidth, captureHeight);

    await win.loadURL(targetUrl);
    await waitForRenderedContent(
      win,
      Math.max(1_000, Math.min(PREVIEW_RESOURCE_BUDGET_MS, remainingMs())),
    );
    await freezeForThumbnail(win, { isMobile, mobileWidth, captureHeight });

    const rect = { x: 0, y: 0, width: captureWidth, height: captureHeight };
    for (let attempt = 0; attempt <= PREVIEW_BLANK_RETRY_LIMIT; attempt += 1) {
      const image = await win.webContents.capturePage(rect);
      if (!image.isEmpty() && bitmapHasNonUniformPaint(image.toBitmap())) {
        const resized = image.resize({ width: 800 });
        const jpeg = resized.toJPEG(86);
        await mkdir(path.dirname(previewPath), { recursive: true });
        await writeFile(previewPath, jpeg);
        return {
          saved: true,
          previewDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
        };
      }
      if (attempt === PREVIEW_BLANK_RETRY_LIMIT || remainingMs() <= 0) break;
      await delayMs(160);
      await win.webContents
        .executeJavaScript(
          `new Promise(function(resolve){requestAnimationFrame(function(){requestAnimationFrame(function(){resolve(true)})})})`,
          true,
        )
        .catch(() => undefined);
    }

    return { saved: false };
  } finally {
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    if (startedTemporarily) {
      await previewManager.stop({ workspaceId }).catch(() => undefined);
    }
  }
}

export function captureWorkspacePreview(options: {
  workspaceId: string;
  workspaceService: WorkspaceService;
  previewManager: PreviewRuntimeManager;
  force?: boolean;
}): Promise<{ saved: boolean; previewDataUrl?: string }> {
  const existing = inFlightCaptures.get(options.workspaceId);
  if (existing && !options.force) {
    return existing;
  }
  const job = runWorkspacePreviewCapture(options).finally(() => {
    if (inFlightCaptures.get(options.workspaceId) === job) {
      inFlightCaptures.delete(options.workspaceId);
    }
  });
  inFlightCaptures.set(options.workspaceId, job);
  return job;
}
