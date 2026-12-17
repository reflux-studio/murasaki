import { tCurrent } from "@/i18n/core";
import type { AssetKind } from "../../../../shared/ipc-types";
import {
  matchesProjectServer,
  toErrMessage,
  type WorkbenchSliceGet,
  type WorkbenchSliceSet,
  type WorkbenchState,
} from "../store-types";

export function createProjectSlice(
  set: WorkbenchSliceSet,
  get: WorkbenchSliceGet,
): Pick<
  WorkbenchState,
  | "initProject"
  | "renameProject"
  | "duplicateProject"
  | "trashProject"
  | "trashAssetsBatch"
  | "restoreProject"
  | "deleteProjectPermanently"
  | "emptyTrash"
  | "bindProjectDesignSystem"
  | "unbindProjectDesignSystem"
  | "rebindProjectDesignSystem"
  | "previewProjectDsUpgrade"
  | "upgradeProjectDesignSystem"
  | "createProjectApp"
  | "updateProjectApp"
  | "deleteProjectApp"
  | "setTimelineOpen"
  | "refreshTimeline"
  | "commitTimelineMilestone"
  | "restoreTimelineSnapshot"
  | "forkTimelineSnapshot"
  | "handleTimelineChangedEvent"
  | "runPageCheck"
> {
  return {
    initProject: async (input) => {
      set({ busy: true, errorMessage: null });
      try {
        const currentSystems = await window.murasaki.ds.list();
        const created = await window.murasaki.project.init(input);
        const projects = await window.murasaki.project.list();
        const primaryRef = created.designSystems[0];
        set({
          designSystems: currentSystems,
          projects,
          selectedDsId: primaryRef?.id ?? get().selectedDsId,
          selectedDsVersion: primaryRef?.version,
          selectedProjectId: created.id,
        });
        await Promise.all([
          primaryRef
            ? get().refreshDesignSystem(primaryRef.id, primaryRef.version)
            : Promise.resolve(),
          get().refreshProjectAndDrafts(created.id),
        ]);
        set({
          statusBanner: tCurrent("store.projectCreated", {
            id: created.id,
            dsId: primaryRef?.id ?? "standalone",
            dsVersion: primaryRef?.version ?? "0.0.0",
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

    renameProject: async (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.rename(id, trimmed);
        const projects = await window.murasaki.project.list();
        set({ projects });
        if (get().selectedProjectId === id) {
          const inspection = await window.murasaki.project.inspect(id).catch(() => null);
          if (inspection) set({ projectInspection: inspection });
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    duplicateProject: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        const created = await window.murasaki.project.duplicate(id);
        const projects = await window.murasaki.project.list();
        set({
          projects,
          statusBanner: tCurrent("store.projectDuplicated", { name: created.name }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    trashProject: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.trash(id);
        const [projects, trashedProjects, servers] = await Promise.all([
          window.murasaki.project.list(),
          window.murasaki.project.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        const isSelected = get().selectedProjectId === id;
        set({
          projects,
          trashedProjects,
          servers,
          ...(isSelected
            ? {
                selectedProjectId: null,
                projectInspection: null,
                projectResolvedDs: null,
                exceptionsResult: null,
                drafts: [],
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
                variations: [],
                auditReport: null,
                reviewRefs: [],
                reviewSession: null,
                rightDrawer: null,
                activeTab: "home" as const,
                workspaceMode: "home" as const,
              }
            : {}),
          statusBanner: tCurrent("store.projectTrashed", { id }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    trashAssetsBatch: async (items) => {
      if (items.length === 0) return true;
      set({ busy: true, errorMessage: null });
      try {
        for (const item of items) {
          if (item.kind === "project") {
            await window.murasaki.project.trash(item.id);
          } else {
            await window.murasaki.ds.trash(item.id);
          }
        }
        const [projects, trashedProjects, designSystems, trashedDesignSystems, servers] =
          await Promise.all([
            window.murasaki.project.list(),
            window.murasaki.project.listTrashed(),
            window.murasaki.ds.list(),
            window.murasaki.ds.listTrashed(),
            window.murasaki.runtime.status(),
          ]);
        set({
          projects,
          trashedProjects,
          designSystems,
          trashedDesignSystems,
          servers,
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    restoreProject: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.restore(id);
        const [projects, trashedProjects] = await Promise.all([
          window.murasaki.project.list(),
          window.murasaki.project.listTrashed(),
        ]);
        set({
          projects,
          trashedProjects,
          statusBanner: tCurrent("store.projectRestored", { id }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    deleteProjectPermanently: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.deletePermanently(id);
        const [trashedProjects, servers] = await Promise.all([
          window.murasaki.project.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        set({
          trashedProjects,
          servers,
          statusBanner: tCurrent("store.projectDeleted", { id }),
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
        const [trashedProjects, trashedDesignSystems, servers] = await Promise.all([
          window.murasaki.project.listTrashed(),
          window.murasaki.ds.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        set({
          trashedProjects,
          trashedDesignSystems,
          servers,
          statusBanner: tCurrent("store.trashEmptied", {
            projects: res.deletedProjects,
            designSystems: res.deletedDesignSystems,
          }),
        });
        if (get().workspaceMode === "project") {
          await get().refreshProjectResolvedDs();
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    bindProjectDesignSystem: async (projectId, designSystemId, version) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.bindDesignSystem(projectId, designSystemId, version);
        const running = get().servers.some((s) => matchesProjectServer(s, projectId));
        if (running) {
          await window.murasaki.runtime.stop(projectId).catch(() => undefined);
          await window.murasaki.runtime.start(projectId).catch(() => undefined);
        }
        const projects = await window.murasaki.project.list();
        set({
          projects,
          statusBanner: tCurrent("store.dsBound", { id: designSystemId }),
        });
        await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    unbindProjectDesignSystem: async (designSystemId) => {
      const state = get();
      const projectId = state.selectedProjectId;
      if (!projectId) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.unbindDesignSystem(projectId, designSystemId);
        const running = get().servers.some((s) => matchesProjectServer(s, projectId));
        if (running) {
          await window.murasaki.runtime.stop(projectId).catch(() => undefined);
          await window.murasaki.runtime.start(projectId).catch(() => undefined);
        }
        const projects = await window.murasaki.project.list();
        set({
          projects,
          statusBanner: tCurrent("store.dsUnbound", { id: designSystemId }),
        });
        await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    rebindProjectDesignSystem: async (oldDsId, newDsId, version) => {
      const state = get();
      const projectId = state.selectedProjectId;
      if (!projectId) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.unbindDesignSystem(projectId, oldDsId);
        await window.murasaki.project.bindDesignSystem(projectId, newDsId, version);
        const running = get().servers.some((s) => matchesProjectServer(s, projectId));
        if (running) {
          await window.murasaki.runtime.stop(projectId).catch(() => undefined);
          await window.murasaki.runtime.start(projectId).catch(() => undefined);
        }
        const projects = await window.murasaki.project.list();
        set({
          projects,
          statusBanner: tCurrent("store.dsRebound", { fromId: oldDsId, toId: newDsId }),
        });
        await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    previewProjectDsUpgrade: async (projectId, targetVersion, designSystemId) => {
      return window.murasaki.project.previewUpgrade(projectId, targetVersion, designSystemId);
    },

    upgradeProjectDesignSystem: async (projectId, targetVersion, designSystemId) => {
      set({ busy: true, errorMessage: null });
      try {
        const res = await window.murasaki.project.upgradeDesignSystem(
          projectId,
          targetVersion,
          designSystemId,
        );
        const running = get().servers.some((s) => matchesProjectServer(s, projectId));
        if (running) {
          await window.murasaki.runtime.stop(projectId).catch(() => undefined);
          await window.murasaki.runtime.start(projectId).catch(() => undefined);
        }
        const projects = await window.murasaki.project.list();
        set({
          projects,
          statusBanner: tCurrent("store.dsUpgraded", {
            id: res.designSystemId,
            version: res.toVersion,
          }),
        });
        await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
        return res;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return null;
      } finally {
        set({ busy: false });
      }
    },

    createProjectApp: async (projectId, input) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.createApp(projectId, input);
        const projects = await window.murasaki.project.list();
        set({ projects });
        if (get().selectedProjectId === projectId) {
          await get().refreshProjectAndDrafts(projectId);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    updateProjectApp: async (projectId, appId, patch) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.updateApp(projectId, appId, patch);
        const projects = await window.murasaki.project.list();
        set({ projects });
        if (get().selectedProjectId === projectId) {
          const inspection = await window.murasaki.project.inspect(projectId).catch(() => null);
          if (inspection) {
            set({
              projectInspection: inspection,
              projectResolvedDs: inspection.resolvedDesignSystem,
            });
          }
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    deleteProjectApp: async (projectId, appId) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.project.deleteApp(projectId, appId);
        const projects = await window.murasaki.project.list();
        set({ projects });
        if (get().selectedProjectId === projectId) {
          await get().refreshProjectAndDrafts(projectId);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    setTimelineOpen: (timelineOpen) => set({ timelineOpen }),

    refreshTimeline: async () => {
      const state = get();
      const assetKind: AssetKind =
        state.workspaceMode === "design-system" ? "design-system" : "project";
      const assetId = assetKind === "design-system" ? state.selectedDsId : state.selectedProjectId;
      if (!assetId) {
        set({ timeline: null });
        return;
      }
      set({ timelineBusy: true });
      try {
        const timeline = await window.murasaki.timeline.list(assetKind, assetId, 30);
        set({ timeline });
      } catch {
        // ignore transient errors
      } finally {
        set({ timelineBusy: false });
      }
    },

    commitTimelineMilestone: async (input) => {
      const state = get();
      const assetKind: AssetKind =
        state.workspaceMode === "design-system" ? "design-system" : "project";
      const assetId = assetKind === "design-system" ? state.selectedDsId : state.selectedProjectId;
      if (!assetId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const result = await window.murasaki.timeline.commit({
          assetKind,
          assetId,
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
      const state = get();
      const assetKind: AssetKind =
        state.workspaceMode === "design-system" ? "design-system" : "project";
      const assetId = assetKind === "design-system" ? state.selectedDsId : state.selectedProjectId;
      if (!assetId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const result = await window.murasaki.timeline.restore(assetKind, assetId, ref);
        await get().refreshTimeline();
        if (assetKind === "project") {
          await get().refreshProjectAndDrafts(assetId);
          await get().loadCanvas();
        } else {
          await get().refreshDesignSystem(assetId);
        }
        set({ statusBanner: `已恢复到快照 ${result.restoredSha.slice(0, 7)}（原状态已自动备份）` });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    forkTimelineSnapshot: async (ref, name) => {
      const state = get();
      const assetKind: AssetKind =
        state.workspaceMode === "design-system" ? "design-system" : "project";
      const assetId = assetKind === "design-system" ? state.selectedDsId : state.selectedProjectId;
      if (!assetId) return false;
      set({ busy: true, errorMessage: null });
      try {
        const forked = await window.murasaki.timeline.fork(assetKind, assetId, ref, name);
        if (assetKind === "design-system") {
          const designSystems = await window.murasaki.ds.list();
          set({ designSystems });
          await get().openDesignSystemWorkspace(forked.newAssetId);
        } else {
          const projects = await window.murasaki.project.list();
          set({ projects });
          await get().openProjectWorkspace(forked.newAssetId);
        }
        set({ statusBanner: `已从历史里程碑分叉出「${forked.newAssetName}」` });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    handleTimelineChangedEvent: async (event) => {
      const state = get();
      const matchesCurrentProject =
        state.workspaceMode === "project" &&
        event.assetKind === "project" &&
        state.selectedProjectId === event.assetId;
      const matchesCurrentDs =
        state.workspaceMode === "design-system" &&
        event.assetKind === "design-system" &&
        state.selectedDsId === event.assetId;
      if (matchesCurrentProject || matchesCurrentDs) {
        await get().refreshTimeline();
        if (matchesCurrentProject) {
          await get().loadCanvas();
        } else if (matchesCurrentDs) {
          await get().refreshDesignSystem(event.assetId);
        }
      }
    },

    runPageCheck: async (options) => {
      const state = get();
      const { selectedProjectId, activeRoute } = state;
      if (!selectedProjectId) return;
      set({ auditBusy: true, errorMessage: null });
      try {
        const report = await window.murasaki.pageCheck.run({
          projectId: selectedProjectId,
          route: options?.route ?? activeRoute,
          frameId: options?.frameId,
        });
        const floorCount =
          report.floor.syntaxErrors.length +
          report.floor.consoleErrors.length +
          report.floor.pageErrors.length +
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
