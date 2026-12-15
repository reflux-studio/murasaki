import { tCurrent } from "@/i18n/core";
import {
  inFlightServerStarts,
  matchesProjectServer,
  resolveProjectEditId,
  type SelectedCanvasElement,
  serverSeqState,
  toErrMessage,
  type WorkbenchSliceGet,
  type WorkbenchSliceSet,
  type WorkbenchState,
} from "../store-types";

export function createCanvasSlice(
  set: WorkbenchSliceSet,
  get: WorkbenchSliceGet,
): Pick<
  WorkbenchState,
  | "ensureServerRunning"
  | "ensureDesignSystemServerRunning"
  | "captureCurrentRoute"
  | "resolveSelectedElement"
  | "refreshComments"
  | "setActiveCommentId"
  | "toggleCommentChecked"
  | "setCheckedCommentIds"
  | "clearCheckedComments"
  | "addComment"
  | "replyComment"
  | "editComment"
  | "setCommentStatus"
  | "toggleCommentStatus"
  | "deleteComment"
> {
  return {
    ensureServerRunning: async (draftIdArg, options = { silent: true }) => {
      const state = get();
      const projectId = state.selectedProjectId;
      if (!projectId) return;
      const editRefId =
        draftIdArg !== undefined ? draftIdArg : (resolveProjectEditId(state) ?? undefined);
      const key = `${projectId}::${editRefId ?? "main"}`;
      const launchSeq = ++serverSeqState.projectServerSeq;

      const existing = state.servers.find((s) => matchesProjectServer(s, projectId, editRefId));
      if (existing) {
        return;
      }

      const activePromise = inFlightServerStarts.get(key);
      if (activePromise) {
        await activePromise;
        return;
      }

      const startTask = (async () => {
        set({ serverBusy: true, serverError: null });
        try {
          if (
            launchSeq !== serverSeqState.projectServerSeq ||
            get().selectedProjectId !== projectId ||
            (resolveProjectEditId(get()) ?? undefined) !== editRefId
          ) {
            return;
          }
          const server = await window.murasaki.runtime.start(projectId, editRefId);
          await get().refreshServers();
          if (!options.silent) {
            set({ statusBanner: tCurrent("store.serverReady", { port: server.port }) });
          }
        } catch (error) {
          const msg = toErrMessage(error);
          const staleDraft =
            (resolveProjectEditId(get()) ?? undefined) !== editRefId ||
            get().selectedProjectId !== projectId;
          if (!staleDraft) {
            set({
              serverError: msg,
              ...(options.silent ? {} : { errorMessage: msg }),
            });
          }
        } finally {
          inFlightServerStarts.delete(key);
          set({ serverBusy: inFlightServerStarts.size > 0 });
        }
      })();

      inFlightServerStarts.set(key, startTask);
      await startTask;
    },

    ensureDesignSystemServerRunning: async (dsIdArg, draftIdArg) => {
      const state = get();
      const dsId = dsIdArg ?? state.selectedDsId;
      if (!dsId) return;
      const draftId =
        draftIdArg !== undefined
          ? draftIdArg
          : state.workspaceMode === "design-system" && state.selectedDsId === dsId
            ? (state.activeDraftId ?? undefined)
            : undefined;
      const key = draftId ? `ds::${dsId}::${draftId}` : `ds::${dsId}`;

      const existing = state.servers.find((s) => s.alive && s.key === key);
      if (existing) {
        return;
      }

      const activePromise = inFlightServerStarts.get(key);
      if (activePromise) {
        await activePromise;
        return;
      }

      const startTask = (async () => {
        try {
          await window.murasaki.runtime.startDesignSystem(dsId, draftId);
          await get().refreshServers();
        } catch {
          // Silent background start
        } finally {
          inFlightServerStarts.delete(key);
        }
      })();

      inFlightServerStarts.set(key, startTask);
      await startTask;
    },

    captureCurrentRoute: async () => {
      const state = get();
      const { selectedProjectId, activeRoute } = state;
      if (!selectedProjectId) return;
      const editRefId = resolveProjectEditId(state);
      set({ serverBusy: true, errorMessage: null });
      try {
        const capture = await window.murasaki.runtime.captureRoute({
          projectId: selectedProjectId,
          draftId: editRefId ?? undefined,
          route: activeRoute,
        });
        await get().refreshServers();
        set({
          lastCapture: capture,
          statusBanner: tCurrent("store.captureReady", { count: capture.consoleErrors.length }),
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ serverBusy: false });
      }
    },

    resolveSelectedElement: async (payload) => {
      const state = get();
      const { selectedProjectId } = state;
      if (!selectedProjectId) {
        throw new Error(tCurrent("store.selectProjectFirst"));
      }
      const editRefId = resolveProjectEditId(state);
      const { frameId, append, clientBounds, computedStyles, domSnippet, ...resolveInput } =
        payload;
      let cropImagePath: string | undefined;
      if (
        editRefId &&
        clientBounds &&
        clientBounds.width >= 4 &&
        clientBounds.height >= 4 &&
        typeof window.murasaki.canvas.captureCrop === "function"
      ) {
        const cropped = await window.murasaki.canvas
          .captureCrop({
            projectId: selectedProjectId,
            draftId: editRefId,
            label: resolveInput.componentName ?? resolveInput.tagName ?? "element",
            rect: {
              x: Math.max(0, Math.floor(clientBounds.x - 24)),
              y: Math.max(0, Math.floor(clientBounds.y - 24)),
              width: Math.ceil(clientBounds.width + 48),
              height: Math.ceil(clientBounds.height + 48),
            },
          })
          .catch(() => null);
        cropImagePath = cropped?.path;
      }
      const resolved = await window.murasaki.canvas.resolveElement({
        projectId: selectedProjectId,
        draftId: editRefId ?? undefined,
        ...resolveInput,
        computedStyles,
        domSnippet,
        cropImagePath,
      });
      const enriched: SelectedCanvasElement = { ...resolved, frameId };
      get().toggleOrSelectElement(enriched, Boolean(append));
      return enriched;
    },

    refreshComments: async (projectIdOverride, draftIdOverride) => {
      const state = get();
      const selectedProjectId = projectIdOverride ?? state.selectedProjectId;
      const currentEditId = resolveProjectEditId(state);
      const editRefId = draftIdOverride ?? currentEditId;
      if (!selectedProjectId || !editRefId) return;
      if (selectedProjectId !== state.selectedProjectId || editRefId !== currentEditId) {
        return;
      }
      try {
        const comments = await window.murasaki.comments.list(selectedProjectId, editRefId);
        const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
        set((prev) => ({
          comments,
          checkedCommentIds: prev.checkedCommentIds.filter((id) => activeIds.has(id)),
          activeCommentId:
            prev.activeCommentId && comments.some((c) => c.id === prev.activeCommentId)
              ? prev.activeCommentId
              : null,
        }));
      } catch {
        // Ignore transient refresh failure
      }
    },

    setActiveCommentId: (activeCommentId) => set({ activeCommentId }),

    toggleCommentChecked: (commentId) =>
      set((state) => {
        const target = state.comments.find((c) => c.id === commentId);
        if (!target || target.status === "closed") return state;
        const exists = state.checkedCommentIds.includes(commentId);
        return {
          checkedCommentIds: exists
            ? state.checkedCommentIds.filter((id) => id !== commentId)
            : [...state.checkedCommentIds, commentId],
        };
      }),

    setCheckedCommentIds: (checkedCommentIds) => set({ checkedCommentIds }),
    clearCheckedComments: () => set({ checkedCommentIds: [] }),

    addComment: async (input) => {
      const state = get();
      const { selectedProjectId, activeRoute } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) {
        set({ errorMessage: tCurrent("store.selectDraftForComment") });
        return undefined;
      }
      try {
        const created = await window.murasaki.comments.create(selectedProjectId, editRefId, {
          route: activeRoute,
          anchor: input.anchor,
          body: input.body,
          attachments: input.attachments,
        });
        await get().refreshComments(selectedProjectId, editRefId);
        set((prev) => ({
          activeCommentId: created.id,
          checkedCommentIds: input.autoCheck
            ? Array.from(new Set([...prev.checkedCommentIds, created.id]))
            : prev.checkedCommentIds,
        }));
        return created;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return undefined;
      }
    },

    replyComment: async (commentId, input) => {
      const state = get();
      const { selectedProjectId } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) return;
      try {
        await window.murasaki.comments.reply(selectedProjectId, editRefId, commentId, {
          authorRole: "human",
          body: input.body,
          attachments: input.attachments,
          nextStatus: "open",
        });
        await get().refreshComments(selectedProjectId, editRefId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    editComment: async (commentId, body) => {
      const state = get();
      const { selectedProjectId } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) return;
      await window.murasaki.comments.update(selectedProjectId, editRefId, commentId, { body });
      await get().refreshComments(selectedProjectId, editRefId);
    },

    setCommentStatus: async (commentId, status) => {
      const state = get();
      const { selectedProjectId } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) return;
      await window.murasaki.comments.updateStatus(selectedProjectId, editRefId, commentId, status);
      await get().refreshComments(selectedProjectId, editRefId);
    },

    toggleCommentStatus: async (comment) => {
      const state = get();
      const { selectedProjectId } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) return;
      if (comment.status === "closed") {
        await window.murasaki.comments.reopen(selectedProjectId, editRefId, comment.id);
      } else {
        await window.murasaki.comments.resolve(selectedProjectId, editRefId, comment.id);
      }
      await get().refreshComments(selectedProjectId, editRefId);
    },

    deleteComment: async (commentId) => {
      const state = get();
      const { selectedProjectId } = state;
      const editRefId = resolveProjectEditId(state);
      if (!selectedProjectId || !editRefId) return;
      await window.murasaki.comments.remove(selectedProjectId, editRefId, commentId);
      await get().refreshComments(selectedProjectId, editRefId);
    },
  };
}
