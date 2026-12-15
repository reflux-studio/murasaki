import { tCurrent } from "@/i18n/core";
import {
  resolveProjectEditId,
  toErrMessage,
  type WorkbenchSliceGet,
  type WorkbenchSliceSet,
  type WorkbenchState,
} from "../store-types";

export function createDesignSystemSlice(
  set: WorkbenchSliceSet,
  get: WorkbenchSliceGet,
): Pick<
  WorkbenchState,
  | "initDesignSystem"
  | "renameDesignSystem"
  | "duplicateDesignSystem"
  | "releaseDesignSystem"
  | "trashDesignSystem"
  | "restoreDesignSystem"
  | "deleteDesignSystemPermanently"
  | "exportTokens"
  | "exportProjectTokens"
  | "saveFoundation"
  | "saveComponentAndSync"
> {
  return {
    initDesignSystem: async (input) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.init(input);
        const designSystems = await window.murasaki.ds.list();
        set({ designSystems, selectedDsId: input.id, selectedDsVersion: undefined });
        await get().refreshDesignSystem(input.id, undefined);
        set({
          statusBanner: tCurrent("store.dsCreatedDraft", { id: input.id }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    renameDesignSystem: async (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.rename(id, trimmed);
        const designSystems = await window.murasaki.ds.list();
        set({ designSystems });
        if (get().selectedDsId === id) {
          await get().refreshDesignSystem(id);
        }
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    duplicateDesignSystem: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        const created = await window.murasaki.ds.duplicate(id);
        const designSystems = await window.murasaki.ds.list();
        set({
          designSystems,
          statusBanner: tCurrent("store.dsDuplicated", { name: created.name }),
        });
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    releaseDesignSystem: async (id, bump, notes) => {
      set({ busy: true, errorMessage: null });
      try {
        const res = await window.murasaki.ds.release(id, { bump, notes });
        const designSystems = await window.murasaki.ds.list();
        set({ designSystems, statusBanner: tCurrent("store.dsReleased", { id, tag: res.tag }) });
        await get().refreshDesignSystem(id, res.version);
        return true;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    trashDesignSystem: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.trash(id);
        const [designSystems, trashedDesignSystems, servers] = await Promise.all([
          window.murasaki.ds.list(),
          window.murasaki.ds.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        const isActiveStandalone =
          get().workspaceMode === "design-system" && get().selectedDsId === id;
        set({
          designSystems,
          trashedDesignSystems,
          servers,
          ...(isActiveStandalone
            ? {
                selectedDsId: null,
                selectedDsVersion: undefined,
                dsVersions: [],
                dsInspection: null,
                activeTab: "home" as const,
                workspaceMode: "home" as const,
              }
            : {}),
          statusBanner: tCurrent("store.dsTrashed", { id }),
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

    restoreDesignSystem: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.restore(id);
        const [designSystems, trashedDesignSystems] = await Promise.all([
          window.murasaki.ds.list(),
          window.murasaki.ds.listTrashed(),
        ]);
        set({
          designSystems,
          trashedDesignSystems,
          statusBanner: tCurrent("store.dsRestored", { id }),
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

    deleteDesignSystemPermanently: async (id) => {
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.deletePermanently(id);
        const [trashedDesignSystems, servers] = await Promise.all([
          window.murasaki.ds.listTrashed(),
          window.murasaki.runtime.status(),
        ]);
        set({
          trashedDesignSystems,
          servers,
          statusBanner: tCurrent("store.dsDeleted", { id }),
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

    exportTokens: async (format) => {
      const { selectedDsId, selectedDsVersion } = get();
      if (!selectedDsId) {
        return "";
      }
      const res = await window.murasaki.ds.exportTokens(selectedDsId, format, selectedDsVersion);
      return res.output;
    },

    exportProjectTokens: async (format) => {
      const state = get();
      const { selectedProjectId } = state;
      if (!selectedProjectId) {
        return "";
      }
      const editRefId = resolveProjectEditId(state);
      const res = await window.murasaki.project.exportResolvedTokens(
        selectedProjectId,
        format,
        editRefId ?? undefined,
      );
      return res.output;
    },

    saveFoundation: async (foundation, principlesMarkdown) => {
      const dsId = get().selectedDsId;
      if (!dsId) return;
      set({ busy: true, errorMessage: null });
      try {
        await window.murasaki.ds.saveFoundation({
          designSystemId: dsId,
          foundation,
          principlesMarkdown,
        });
        await get().refreshDesignSystem(dsId);
        set({ statusBanner: tCurrent("store.foundationSaved", { id: dsId }) });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ busy: false });
      }
    },

    saveComponentAndSync: async (component, tsxSource) => {
      const dsId = get().selectedDsId;
      if (!dsId) return;
      set({ busy: true, errorMessage: null });
      try {
        const result = await window.murasaki.ds.saveComponentAndSync({
          designSystemId: dsId,
          component,
          tsxSource,
          syncToProjects: true,
        });
        await Promise.all([get().refreshDesignSystem(dsId), get().refreshProjectAndDrafts()]);
        set({
          statusBanner: tCurrent("store.componentSynced", {
            name: component.name,
            count: result.syncedProjects.length,
          }),
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ busy: false });
      }
    },
  };
}
