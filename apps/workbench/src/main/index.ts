import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from "electron";
import { registerWorkbenchIpc, type WorkbenchCoreRuntime } from "./ipc.js";

const APP_ICON_PATH = path.join(import.meta.dirname, "../../resources/icon.png");

let mainWindow: BrowserWindow | null = null;
let runtime: WorkbenchCoreRuntime | null = null;
let isShuttingDown = false;

function installApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): BrowserWindow {
  const isMac = process.platform === "darwin";
  const hasIcon = fs.existsSync(APP_ICON_PATH);
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: "#F7F7F6",
    title: "Palladio",
    ...(hasIcon ? { icon: APP_ICON_PATH } : {}),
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

  void win.webContents.setVisualZoomLevelLimits(1, 1);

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
  installApplicationMenu();
  if (process.platform === "darwin" && fs.existsSync(APP_ICON_PATH)) {
    app.dock?.setIcon(APP_ICON_PATH);
  }
  runtime = registerWorkbenchIpc(() => mainWindow);
  await runtime.ensureLoopbackMcp().catch(() => undefined);
  await runtime.previewManager.cleanupOrphans().catch(() => undefined);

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
