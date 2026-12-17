import { exportDtcgTokens, makeDesignSystemBaselineProjectId } from "@murasaki/core";
import { ipcMain } from "electron";
import type { IpcHandlerContext } from "./context.js";

export function registerDesignSystemIpcHandlers(ctx: IpcHandlerContext): void {
  const {
    designSystemService,
    dsRegistryService,
    dsEditorService,
    previewManager,
    acpSessionManager,
  } = ctx;

  ipcMain.handle("murasaki:ds:list", () => designSystemService.list());
  ipcMain.handle("murasaki:ds:listTrashed", () => designSystemService.list({ trashed: "trashed" }));
  ipcMain.handle("murasaki:ds:init", (_e, input) => designSystemService.init(input));
  ipcMain.handle("murasaki:ds:rename", (_e, id: string, name: string) =>
    designSystemService.rename(id, name),
  );
  ipcMain.handle("murasaki:ds:duplicate", (_e, id: string, name?: string) =>
    designSystemService.duplicate(id, { name }),
  );
  ipcMain.handle("murasaki:ds:trash", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    return designSystemService.trash(id);
  });
  ipcMain.handle("murasaki:ds:restore", (_e, id: string) => designSystemService.restore(id));
  ipcMain.handle("murasaki:ds:deletePermanently", async (_e, id: string) => {
    await previewManager.stopDesignSystem(id).catch(() => undefined);
    const dsAssetKey = makeDesignSystemBaselineProjectId(id);
    await acpSessionManager.disposeProjectSessions(dsAssetKey).catch(() => undefined);
    acpSessionManager.stateDb?.deleteProjectData(dsAssetKey);
    return designSystemService.deletePermanently(id);
  });
  ipcMain.handle("murasaki:ds:inspect", async (_e, id: string, options?: { version?: string }) =>
    designSystemService.inspect(id, options),
  );
  ipcMain.handle(
    "murasaki:ds:readSourceFile",
    async (_e, id: string, relPath: string, options?: { version?: string }) =>
      designSystemService.readSourceFile(id, relPath, options),
  );
  ipcMain.handle("murasaki:ds:validate", (_e, id) => designSystemService.validate(id));
  ipcMain.handle("murasaki:ds:listVersions", (_e, id) => designSystemService.listVersions(id));
  ipcMain.handle("murasaki:ds:release", (_e, id, input) => designSystemService.release(id, input));
  ipcMain.handle("murasaki:ds:diffVersions", (_e, id, fromV, toV) =>
    designSystemService.diffVersions(id, fromV, toV),
  );
  ipcMain.handle("murasaki:ds:exportTokens", async (_e, id, format, version) => {
    const inspected = await designSystemService.inspect(id, { version });
    return {
      format,
      output: exportDtcgTokens(inspected.snapshot.tokens, format),
    };
  });
  ipcMain.handle("murasaki:ds:saveFoundation", (_e, input) =>
    dsEditorService.saveFoundation(input),
  );
  ipcMain.handle("murasaki:ds:saveComponentAndSync", (_e, input) =>
    dsEditorService.saveComponentAndSync(input),
  );
  ipcMain.handle("murasaki:ds:deleteDdr", (_e, id: string, ddrId: string) =>
    designSystemService.deleteDdr(id, ddrId),
  );
  ipcMain.handle(
    "murasaki:ds:publishRegistry",
    async (_e, id: string, input?: { bump?: "patch" | "minor" | "major"; summary?: string }) => {
      const entry = await designSystemService.requireDesignSystemEntry(id);
      return dsRegistryService.publish({
        dsId: id,
        sourceDir: entry.sandboxPath,
        bump: input?.bump ?? "patch",
        ...(input?.summary
          ? {
              summary: {
                recommendedBump: input.bump ?? "patch",
                title: `${entry.name} release`,
                breaking: [],
                tokens: [],
                components: [],
                motions: [],
                notes: [input.summary],
                source: "deterministic",
              },
            }
          : {}),
      });
    },
  );
  ipcMain.handle("murasaki:ds:checkUpdateStatus", (_e, id: string, currentVersion: string) =>
    dsRegistryService.checkUpdateStatus(id, currentVersion),
  );
}
