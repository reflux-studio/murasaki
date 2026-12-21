import { tCurrent } from "../../i18n/core";
import {
  serverSeqState,
  toErrMessage,
  type WorkbenchSliceGet,
  type WorkbenchSliceSet,
  type WorkbenchState,
} from "../store-types";

export function createWorkspaceSlice(
  set: WorkbenchSliceSet,
  get: WorkbenchSliceGet,
): Pick<
  WorkbenchState,
  | "initWorkspace"
  | "renameWorkspace"
  | "duplicateWorkspace"
  | "trashWorkspace"
  | "trashWorkspacesBatch"
  | "restoreWorkspace"
  | "deleteWorkspacePermanently"
  | "emptyTrash"
  | "bindDesignSystem"
  | "unbindDesignSystem"
  | "rebindDesignSystem"
  | "previewWorkspaceDsUpgrade"
  | "upgradeWorkspaceDesignSystem"
  | "createWorkspaceApp"
  | "updateWorkspaceApp"
  | "deleteWorkspaceApp"
  | "exportWorkspaceTokens"
  | "publishLocalDesignSystem"
  | "refreshTimeline"
  | "commitTimelineMilestone"
  | "restoreTimelineSnapshot"
  | "forkTimelineSnapshot"
  | "handleTimelineChangedEvent"
  | "runPageCheck"
> {
  const restartPreviewIfRunning = async (workspaceId: string): Promise<void> => {
    const running = get().servers.some((s) => s.workspaceId === workspaceId && s.alive);
    if (!running) return;
    const restarted = await window.murasaki.runtime
      .stop(workspaceId)
      .then(() => window.murasaki.runtime.start(workspaceId))
      .then(() => true)
      .catch((error) => {
        set({ serverError: toErrMessage(error) });
        return false;
      });
    if (!restarted) {
      await get().refreshServers();
      return;
    }
    await get().refreshServers();
  };

  const refreshWorkspaceLists = async (): Promise<void> => {
    const [workspaces, trashedWorkspaces] = await Promise.all([
      window.murasaki.workspace.list(),
      window.murasaki.workspace.listTrashed(),
    ]);
    set({ workspaces, trashedWorkspaces });
  };

  return {
    initWorkspace: async (input) => {
      set({ busy: true, errorMessage: null });
      try {
        const created = await window.murasaki.workspace.init(input);
        const [workspaces, trashedWorkspaces] = await Promise.all([
          window.murasaki.workspace.list(),
          window.murasaki.workspace.listTrashed(),
        ]);
        serverSeqState.workspaceServerSeq += 1;
        set({
          workspaces,
          trashedWorkspaces,
          activeTab: "canvas",
          settingsOpen: false,
          workspaceSettingsOpen: false,
          presentationMode: "off",
          activeWorkspaceId: created.id,
          canvasDoc: null,
          canvasContextKey: null,
          workspaceInspection: null,
          workspaceResolvedDs: null,
          pageCheckReport: null,
          selectedFrameId: null,
          selectedElement: null,
          selectedElements: [],
          checkedCommentIds: [],
          activeCommentId: null,
          canvasTool: "interact",
          selectionMode: false,
          rightDrawer: null,
        });
        await get().refreshWorkspaceAndDrafts(created.id);
        void get().ensureServerRunning({ silent: true });
        set({
          statusBanner: tCurrent("store.workspaceCreated", { name: created.name }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    renameWorkspace: async (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.rename(id, trimmed);
        await refreshWorkspaceLists();
        if (get().activeWorkspaceId === id) {
          const workspaceInspection = await window.murasaki.workspace.inspect(id).catch(() => null);
          if (workspaceInspection) set({ workspaceInspection });
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    duplicateWorkspace: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        const created = await window.murasaki.workspace.duplicate(id);
        await refreshWorkspaceLists();
        set({
          statusBanner: tCurrent("store.workspaceDuplicated", { name: created.name }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    trashWorkspace: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.trash(id);
        const [workspaces, trashedWorkspaces, servers] = await Promise.all([
          window.murasaki.workspace.list(),
          window.murasaki.workspace.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        const isSelected = get().activeWorkspaceId === id;
        set({
          workspaces,
          trashedWorkspaces,
          servers,
          ...(isSelected
            ? {
                activeWorkspaceId: null,
                activeTab: "home" as const,
                workspaceSettingsOpen: false,
                presentationMode: "off" as const,
                workspaceInspection: null,
                workspaceResolvedDs: null,
                canvasDoc: null,
                canvasContextKey: null,
                canvasPersisted: false,
                discoveredModules: [],
                activeCanvasPageId: null,
                selectedFrameId: null,
                selectedElement: null,
                selectedElements: [],
                comments: [],
                checkedCommentIds: [],
                activeCommentId: null,
                rightDrawer: null,
              }
            : {}),
          statusBanner: tCurrent("store.workspaceTrashed", { id }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    trashWorkspacesBatch: async (ids) => {
      if (ids.length === 0) return true;
      set({ busy: true, errorMessage: null });
      try {
        for (const id of ids) {
          await window.murasaki.workspace.trash(id);
        }
        const [workspaces, trashedWorkspaces, servers] = await Promise.all([
          window.murasaki.workspace.list(),
          window.murasaki.workspace.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        const activeId = get().activeWorkspaceId;
        set({
          workspaces,
          trashedWorkspaces,
          servers,
          ...(activeId && ids.includes(activeId)
            ? {
                activeWorkspaceId: null,
                activeTab: "home" as const,
                workspaceSettingsOpen: false,
                presentationMode: "off" as const,
              }
            : {}),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    restoreWorkspace: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.restore(id);
        await refreshWorkspaceLists();
        set({ statusBanner: tCurrent("store.workspaceRestored", { id }) });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    deleteWorkspacePermanently: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.deletePermanently(id);
        const [workspaces, trashedWorkspaces, servers] = await Promise.all([
          window.murasaki.workspace.list(),
          window.murasaki.workspace.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        set({
          workspaces,
          trashedWorkspaces,
          servers,
          statusBanner: tCurrent("store.workspaceDeleted", { id }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    emptyTrash: async () => {
      set({ busy: true, errorMessage: null });
      try {
        const res = await window.murasaki.trash.empty();
        const [workspaces, trashedWorkspaces, servers] = await Promise.all([
          window.murasaki.workspace.list(),
          window.murasaki.workspace.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        set({
          workspaces,
          trashedWorkspaces,
          servers,
          statusBanner: tCurrent("store.trashEmptied", { count: res.deletedWorkspaces }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    bindDesignSystem: async (workspaceId, designSystemId, version) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.bindDesignSystem(workspaceId, designSystemId, version);
        await restartPreviewIfRunning(workspaceId);
        await refreshWorkspaceLists();
        set({ statusBanner: tCurrent("store.dsBound", { id: designSystemId }) });
        if (get().activeWorkspaceId === workspaceId) {
          await get().refreshWorkspaceAndDrafts(workspaceId);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    unbindDesignSystem: async (designSystemId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.unbindDesignSystem(workspaceId, designSystemId);
        await restartPreviewIfRunning(workspaceId);
        await refreshWorkspaceLists();
        set({ statusBanner: tCurrent("store.dsUnbound", { id: designSystemId }) });
        await get().refreshWorkspaceAndDrafts(workspaceId);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    rebindDesignSystem: async (oldDsId, newDsId, version) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.unbindDesignSystem(workspaceId, oldDsId);
        await window.murasaki.workspace.bindDesignSystem(workspaceId, newDsId, version);
        await restartPreviewIfRunning(workspaceId);
        await refreshWorkspaceLists();
        set({
          statusBanner: tCurrent("store.dsRebound", { fromId: oldDsId, toId: newDsId }),
        });
        await get().refreshWorkspaceAndDrafts(workspaceId);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    previewWorkspaceDsUpgrade: async (workspaceId, designSystemId, targetVersion) =>
      window.murasaki.workspace.previewUpgrade(workspaceId, designSystemId, targetVersion),

    upgradeWorkspaceDesignSystem: async (workspaceId, designSystemId, targetVersion) => {
      set({ busy: true, errorMessage: null });
      try {
        const res = await window.murasaki.workspace.upgradeDesignSystem(
          workspaceId,
          designSystemId,
          targetVersion,
        );
        await restartPreviewIfRunning(workspaceId);
        await refreshWorkspaceLists();
        set({
          statusBanner: tCurrent("store.dsUpgraded", {
            id: res.designSystemId,
            version: res.toVersion,
          }),
        });
        if (get().activeWorkspaceId === workspaceId) {
          await get().refreshWorkspaceAndDrafts(workspaceId);
        }
        return res;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return null;
      } finally {
        set({ busy: false });
      }
    },

    createWorkspaceApp: async (workspaceId, input) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.createApp(workspaceId, input);
        await refreshWorkspaceLists();
        if (get().activeWorkspaceId === workspaceId) {
          await get().refreshWorkspaceAndDrafts(workspaceId);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    updateWorkspaceApp: async (workspaceId, appId, patch) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.updateApp(workspaceId, appId, patch);
        await refreshWorkspaceLists();
        if (get().activeWorkspaceId === workspaceId) {
          const [workspaceInspection, workspaceResolvedDs] = await Promise.all([
            window.murasaki.workspace.inspect(workspaceId),
            window.murasaki.workspace.inspectResolvedDs(workspaceId),
          ]);
          set({ workspaceInspection, workspaceResolvedDs });
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    deleteWorkspaceApp: async (workspaceId, appId) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.workspace.deleteApp(workspaceId, appId);
        await refreshWorkspaceLists();
        if (get().activeWorkspaceId === workspaceId) {
          await get().refreshWorkspaceAndDrafts(workspaceId);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    exportWorkspaceTokens: async (format, options) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return "";
      const res = await window.murasaki.workspace.exportTokens(workspaceId, format, options);
      return res.output;
    },

    publishLocalDesignSystem: async (workspaceId, dsId, input) => {
      set({ busy: true, errorMessage: null });
      try {
        const published = await window.murasaki.workspace.publishLocalDs(workspaceId, dsId, input);
        await get().refreshRegistryDesignSystems();
        set({
          statusBanner: tCurrent("store.dsReleased", {
            id: published.dsId,
            tag: `v${published.version}`,
          }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    refreshTimeline: async () => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) {
        set({ timeline: null });
        return;
      }
      set({ timelineBusy: true });
      try {
        const timeline = await window.murasaki.timeline.list(workspaceId, 30);
        set({ timeline });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ timelineBusy: false });
      }
    },

    commitTimelineMilestone: async (input) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const result = await window.murasaki.timeline.commit({
          workspaceId,
          ...input,
        });
        await get().refreshTimeline();
        set({ statusBanner: `已定稿：${result.title} (${result.shortSha})` });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    restoreTimelineSnapshot: async (ref) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const result = await window.murasaki.timeline.restore(workspaceId, ref);
        await get().refreshTimeline();
        await get().refreshWorkspaceAndDrafts(workspaceId);
        set({
          statusBanner: `已恢复到快照 ${result.restoredSha.slice(0, 7)}（原状态已自动备份）`,
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    forkTimelineSnapshot: async (ref, name) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const forked = await window.murasaki.timeline.fork(workspaceId, ref, name);
        await refreshWorkspaceLists();
        await get().openWorkspace(forked.newWorkspaceId);
        set({ statusBanner: `已从历史里程碑分叉出「${forked.newWorkspaceName}」` });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    handleTimelineChangedEvent: async (event) => {
      if (get().activeWorkspaceId === event.workspaceId) {
        await get().refreshTimeline();
        await get().refreshWorkspaceAndDrafts(event.workspaceId);
      }
    },

    runPageCheck: async (options) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) return;
      set({ auditBusy: true, errorMessage: null });
      try {
        const report = await window.murasaki.pageCheck.run({
          workspaceId,
          route: options?.route ?? state.activeRoute,
          frameId: options?.frameId,
        });
        const floorCount =
          report.floor.typecheckErrors.length +
          report.floor.syntaxErrors.length +
          report.floor.consoleErrors.length +
          report.floor.pageErrors.length +
          report.floor.failedRequests.length +
          report.floor.brokenImages.length +
          report.floor.horizontalOverflows.length +
          report.floor.lowContrastTexts.length;
        set({
          pageCheckReport: report,
          statusBanner:
            floorCount === 0
              ? "页面体检完成：未发现渲染硬伤"
              : `页面体检发现 ${floorCount} 项渲染硬伤，详情见体检报告`,
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ auditBusy: false });
      }
    },
  };
}
