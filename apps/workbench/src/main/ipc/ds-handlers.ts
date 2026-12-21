import { ipcMain } from "electron";
import type { IpcHandlerContext } from "./context.js";

/**
 * Global read-only SemVer DesignSystem Registry IPC channels.
 * Workspace-local publish, upgrade, binding and token export live on the `workspace` domain.
 */
export function registerRegistryIpcHandlers(ctx: IpcHandlerContext): void {
  const { dsRegistryService } = ctx;

  ipcMain.handle("murasaki:registry:list", () => dsRegistryService.listRegistryDesignSystems());
  ipcMain.handle("murasaki:registry:listVersions", (_e, dsId: string) =>
    dsRegistryService.listPublishedVersions(dsId),
  );
  ipcMain.handle("murasaki:registry:checkUpdateStatus", (_e, dsId: string, pinnedVersion: string) =>
    dsRegistryService.checkUpdateStatus(dsId, pinnedVersion),
  );
}
