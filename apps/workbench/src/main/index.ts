import path from "node:path";
import { app, BrowserWindow } from "electron";
import { registerWorkbenchIpc, type WorkbenchCoreRuntime } from "./ipc.js";

let mainWindow: BrowserWindow | null = null;
let runtime: WorkbenchCoreRuntime | null = null;
let isShuttingDown = false;

function createWindow(): BrowserWindow {
  const isMac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: "#F7F7F6",
    title: "Palladio",
    ...(isMac
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 16, y: 15 },
        }
      : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(path.join(import.meta.dirname, "../renderer/index.html"));
  }

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

async function performCleanShutdown(): Promise<void> {
  if (isShuttingDown || !runtime) {
    return;
  }
  isShuttingDown = true;
  await runtime.cleanup();
}

app.whenReady().then(async () => {
  runtime = registerWorkbenchIpc(() => mainWindow);
  await runtime.devServerManager.cleanupOrphans().catch(() => undefined);

  mainWindow = createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on("before-quit", (event) => {
  if (!isShuttingDown && runtime) {
    event.preventDefault();
    void performCleanShutdown().finally(() => {
      app.quit();
    });
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void performCleanShutdown().finally(() => {
      process.exit(0);
    });
  });
}
