import type { AgentAdapterSpec } from "@murasaki/core";
import { listBundledSkills, readBundledSkill } from "@murasaki/skills";
import { ipcMain } from "electron";
import type { IpcHandlerContext } from "./context.js";

export function registerAcpIpcHandlers(ctx: IpcHandlerContext): void {
  const { acpSessionManager, ensureLoopbackMcp, loadSettings, saveSettings } = ctx;

  ipcMain.handle("murasaki:acp:discoverAdapters", () => acpSessionManager.discoverAdapters());
  ipcMain.handle("murasaki:acp:probeAdapters", (_e, options) =>
    acpSessionManager.probeAdapters(options),
  );
  ipcMain.handle("murasaki:acp:updateProviderOverride", async (_e, adapterId: string, patch) => {
    const prev = await loadSettings();
    const nextOverride = {
      ...(prev.providerOverrides[adapterId] ?? {}),
      ...patch,
    };
    if (patch.binaryPath !== undefined && !patch.binaryPath.trim()) {
      delete nextOverride.binaryPath;
    }
    const nextOverrides = {
      ...prev.providerOverrides,
      [adapterId]: nextOverride,
    };
    const nextList = acpSessionManager.updateProviderOverride(adapterId, nextOverride);
    const updatedAdapter = nextList.find((a) => a.id === adapterId);
    const defaultChanged =
      prev.defaultAdapterId === adapterId && nextOverride.enabled === false
        ? (nextList.find((a) => a.enabled && a.available)?.id ??
          nextList.find((a) => a.enabled)?.id ??
          prev.defaultAdapterId)
        : prev.defaultAdapterId;
    await saveSettings({
      providerOverrides: nextOverrides,
      defaultAdapterId: defaultChanged,
    });
    if (
      patch.enabled === true ||
      patch.binaryPath !== undefined ||
      patch.extraArgs !== undefined ||
      patch.env !== undefined
    ) {
      if (updatedAdapter?.enabled) {
        return acpSessionManager.probeAdapters({ force: true, adapterIds: [adapterId] });
      }
    }
    return nextList;
  });
  ipcMain.handle("murasaki:acp:registerAdapter", async (_e, spec: AgentAdapterSpec) => {
    acpSessionManager.registerAdapter(spec);
    const current = await loadSettings();
    const filtered = current.customAdapters.filter((a) => a.id !== spec.id);
    await saveSettings({ customAdapters: [...filtered, { ...spec, builtin: false }] });
    return acpSessionManager.probeAdapters({ force: true, adapterIds: [spec.id] });
  });
  ipcMain.handle("murasaki:acp:removeAdapter", async (_e, id: string) => {
    acpSessionManager.adapterRegistry.removeCustomAdapter(id);
    const current = await loadSettings();
    const nextAdapters = current.customAdapters.filter((a) => a.id !== id);
    const nextOverrides = { ...current.providerOverrides };
    delete nextOverrides[id];
    const discovered = acpSessionManager.discoverAdapters();
    await saveSettings({
      customAdapters: nextAdapters,
      providerOverrides: nextOverrides,
      ...(current.defaultAdapterId === id
        ? {
            defaultAdapterId:
              discovered.find((a) => a.enabled && a.available)?.id ?? discovered[0]?.id ?? "codex",
          }
        : {}),
    });
    return discovered;
  });
  ipcMain.handle("murasaki:acp:loadSession", (_e, workspaceId: string) =>
    acpSessionManager.loadPersistedSession(workspaceId),
  );
  ipcMain.handle("murasaki:acp:listThreads", (_e, workspaceId: string) =>
    acpSessionManager.listThreads(workspaceId),
  );
  ipcMain.handle("murasaki:acp:createThread", (_e, input) => acpSessionManager.createThread(input));
  ipcMain.handle("murasaki:acp:switchThread", (_e, input) => acpSessionManager.switchThread(input));
  ipcMain.handle("murasaki:acp:deleteThread", (_e, input) => acpSessionManager.deleteThread(input));
  ipcMain.handle("murasaki:acp:selectPreference", (_e, input) =>
    acpSessionManager.selectAdapterPreference(input),
  );
  ipcMain.handle("murasaki:acp:ensureSession", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.ensureSession(input);
  });
  ipcMain.handle("murasaki:acp:syncSkills", async (_e, input) => {
    await ensureLoopbackMcp().catch(() => undefined);
    return acpSessionManager.syncSkills(input);
  });
  ipcMain.handle("murasaki:acp:getSession", (_e, workspaceId: string) =>
    acpSessionManager.getSessionSnapshot(workspaceId),
  );
  ipcMain.handle(
    "murasaki:acp:setConfigOption",
    (_e, workspaceId: string, configId: string, value) =>
      acpSessionManager.setConfigOption({ workspaceId, configId, value }),
  );
  ipcMain.handle("murasaki:acp:sendPrompt", (_e, userText, context) =>
    acpSessionManager.sendPrompt(userText, context),
  );
  ipcMain.handle("murasaki:acp:removeQueuedPrompt", (_e, workspaceId: string, queueId: string) =>
    acpSessionManager.removeQueuedPrompt(workspaceId, queueId),
  );
  ipcMain.handle("murasaki:acp:promoteQueuedPrompt", (_e, workspaceId: string, queueId: string) =>
    acpSessionManager.promoteQueuedPrompt(workspaceId, queueId),
  );
  ipcMain.handle(
    "murasaki:acp:resolvePermission",
    (_e, workspaceId: string, requestId: string, decision) =>
      acpSessionManager.resolvePermission(workspaceId, requestId, decision),
  );
  ipcMain.handle(
    "murasaki:acp:resolveQuestion",
    (_e, workspaceId: string, requestId: string, decision) =>
      acpSessionManager.resolveUserQuestion(workspaceId, requestId, decision),
  );
  ipcMain.handle("murasaki:acp:cancelTurn", (_e, workspaceId: string, threadId?: string) =>
    acpSessionManager.cancelTurn(workspaceId, threadId),
  );
  ipcMain.handle("murasaki:acp:rollbackToMessage", (_e, workspaceId: string, messageId: string) =>
    acpSessionManager.rollbackToMessage({ workspaceId, messageId }),
  );
  ipcMain.handle("murasaki:acp:disposeSession", (_e, workspaceId: string, threadId?: string) =>
    acpSessionManager.disposeSession(workspaceId, threadId),
  );

  // Skills channels
  ipcMain.handle("murasaki:skills:list", () => listBundledSkills());
  ipcMain.handle("murasaki:skills:read", (_e, id) => readBundledSkill(id));
}
