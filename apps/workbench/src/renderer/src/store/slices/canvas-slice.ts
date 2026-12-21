import { tCurrent } from "../../i18n/core";
import {
  inFlightServerStarts,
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
    ensureServerRunning: async (options = { silent: true }) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) return;
      const key = workspaceId;
      const launchSeq = ++serverSeqState.workspaceServerSeq;

      const existing = state.servers.find(
        (s) => s.kind === "workspace" && s.workspaceId === workspaceId && s.alive,
      );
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
            launchSeq !== serverSeqState.workspaceServerSeq ||
            get().activeWorkspaceId !== workspaceId
          ) {
            return;
          }
          const server = await window.murasaki.runtime.start(workspaceId);
          await get().refreshServers();
          if (!options.silent) {
            set({ statusBanner: tCurrent("store.serverReady", { port: server.port }) });
          }
        } catch (error) {
          const msg = toErrMessage(error);
          if (get().activeWorkspaceId === workspaceId) {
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

    captureCurrentRoute: async () => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) return;
      set({ serverBusy: true, errorMessage: null });
      try {
        const capture = await window.murasaki.runtime.captureRoute({
          workspaceId,
          route: state.activeRoute,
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
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) {
        throw new Error(tCurrent("store.selectWorkspaceFirst"));
      }
      const { frameId, append, clientBounds, computedStyles, domSnippet, ...resolveInput } =
        payload;
      let cropImagePath: string | undefined;
      if (
        clientBounds &&
        clientBounds.width >= 4 &&
        clientBounds.height >= 4 &&
        typeof window.murasaki.canvas.captureCrop === "function"
      ) {
        // Hide inspect overlay before captureCrop so element snapshots are clean (D12)
        window.dispatchEvent(
          new CustomEvent("murasaki:set-overlay-visible", { detail: { visible: false } }),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        try {
          const cropped = await window.murasaki.canvas
            .captureCrop({
              workspaceId,
              label: resolveInput.componentName ?? resolveInput.tagName ?? "element",
              rect: {
                x: Math.max(0, Math.floor(clientBounds.x - 24)),
                y: Math.max(0, Math.floor(clientBounds.y - 24)),
                width: Math.ceil(clientBounds.width + 48),
                height: Math.ceil(clientBounds.height + 48),
              },
            })
            .catch((error) => {
              set({ errorMessage: toErrMessage(error) });
              return null;
            });
          cropImagePath = cropped?.path;
        } finally {
          window.dispatchEvent(
            new CustomEvent("murasaki:set-overlay-visible", { detail: { visible: true } }),
          );
        }
      }
      const resolved = await window.murasaki.canvas.resolveElement({
        workspaceId,
        ...resolveInput,
        computedStyles,
        domSnippet,
        cropImagePath,
      });
      const enriched: SelectedCanvasElement = { ...resolved, frameId };
      get().toggleOrSelectElement(enriched, Boolean(append));
      return enriched;
    },

    refreshComments: async (workspaceIdOverride) => {
      const state = get();
      const workspaceId = workspaceIdOverride ?? state.activeWorkspaceId;
      if (!workspaceId) {
        set({ comments: [], checkedCommentIds: [], activeCommentId: null });
        return;
      }
      try {
        const comments = await window.murasaki.comments.list(workspaceId);
        const activeIds = new Set(comments.filter((c) => c.status !== "closed").map((c) => c.id));
        set((prev) => ({
          comments,
          checkedCommentIds: prev.checkedCommentIds.filter((id) => activeIds.has(id)),
          activeCommentId:
            prev.activeCommentId && comments.some((c) => c.id === prev.activeCommentId)
              ? prev.activeCommentId
              : null,
        }));
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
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
      const { activeWorkspaceId: workspaceId, activeRoute } = state;
      if (!workspaceId) {
        return undefined;
      }
      try {
        const created = await window.murasaki.comments.create(workspaceId, {
          route: activeRoute,
          anchor: input.anchor,
          body: input.body,
          attachments: input.attachments,
        });
        await get().refreshComments(workspaceId);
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
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.comments.reply(workspaceId, commentId, {
          authorRole: "human",
          body: input.body,
          attachments: input.attachments,
          nextStatus: "open",
        });
        await get().refreshComments(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    editComment: async (commentId, body) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.comments.update(workspaceId, commentId, { body });
        await get().refreshComments(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    setCommentStatus: async (commentId, status) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.comments.updateStatus(workspaceId, commentId, status);
        await get().refreshComments(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    toggleCommentStatus: async (comment) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        if (comment.status === "closed") {
          await window.murasaki.comments.reopen(workspaceId, comment.id);
        } else {
          await window.murasaki.comments.resolve(workspaceId, comment.id);
        }
        await get().refreshComments(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    deleteComment: async (commentId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.comments.remove(workspaceId, commentId);
        await get().refreshComments(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },
  };
}
