import type { AcpContextPayload, AcpMessagePart } from "../../../../shared/ipc-types";
import { applyLocalePreference, tCurrent } from "../../i18n/core";
import { buildAgentActionPayload } from "../agent-actions";
import {
  applyThemePreference,
  inFlightAcpConnects,
  toErrMessage,
  type WorkbenchSliceGet,
  type WorkbenchSliceSet,
  type WorkbenchState,
} from "../store-types";

export function createAcpSlice(
  set: WorkbenchSliceSet,
  get: WorkbenchSliceGet,
): Pick<
  WorkbenchState,
  | "discoverAdapters"
  | "probeAdapters"
  | "updateProviderOverride"
  | "registerCustomAdapter"
  | "removeCustomAdapter"
  | "updateSettings"
  | "cleanupOrphanServers"
  | "ensureAcpSession"
  | "setAcpConfigOption"
  | "refreshAcpThreads"
  | "createAcpThread"
  | "switchAcpThread"
  | "deleteAcpThread"
  | "addReferenceDir"
  | "removeReferenceDir"
  | "addChatAttachments"
  | "removeChatAttachment"
  | "clearChatAttachments"
  | "sendAcpPrompt"
  | "dispatchAgentAction"
  | "removeQueuedPrompt"
  | "promoteQueuedPrompt"
  | "resolveAcpPermission"
  | "resolveAcpQuestion"
  | "focusCanvasFrame"
  | "cancelAcpTurn"
  | "rollbackAcpToMessage"
  | "retryAcpTurn"
  | "handleAcpEvent"
> {
  return {
    discoverAdapters: async () => {
      try {
        const adapters = await window.murasaki.acp.discoverAdapters();
        set({ adapters });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    probeAdapters: async (options) => {
      set({ probingAdapters: true });
      try {
        const adapters = await window.murasaki.acp.probeAdapters(options);
        set((state) => {
          const nextModels = { ...state.selectedModelByAdapter };
          const nextEfforts = { ...state.selectedEffortByAdapter };
          for (const adapter of adapters) {
            if (adapter.defaultModel && !nextModels[adapter.id]) {
              nextModels[adapter.id] = adapter.defaultModel;
            }
            if (adapter.defaultEffort && !nextEfforts[adapter.id]) {
              nextEfforts[adapter.id] = adapter.defaultEffort;
            }
          }
          const currentSelected = adapters.find((a) => a.id === state.selectedAdapterId);
          const fallbackSelected = currentSelected?.enabled
            ? state.selectedAdapterId
            : (adapters.find((a) => a.enabled && a.available)?.id ??
              adapters.find((a) => a.enabled)?.id ??
              state.selectedAdapterId);
          return {
            adapters,
            selectedModelByAdapter: nextModels,
            selectedEffortByAdapter: nextEfforts,
            selectedAdapterId: fallbackSelected,
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ probingAdapters: false });
      }
    },

    updateProviderOverride: async (adapterId, patch) => {
      set({ probingAdapters: true });
      try {
        const [adapters, settings] = await Promise.all([
          window.murasaki.acp.updateProviderOverride(adapterId, patch),
          window.murasaki.system.getSettings(),
        ]);
        set((state) => {
          const nextModels = { ...state.selectedModelByAdapter };
          const nextEfforts = { ...state.selectedEffortByAdapter };
          const updated = adapters.find((a) => a.id === adapterId);
          if (updated?.defaultModel) {
            nextModels[adapterId] = updated.defaultModel;
          }
          if (updated?.defaultEffort) {
            nextEfforts[adapterId] = updated.defaultEffort;
          }
          const currentSelected = adapters.find((a) => a.id === state.selectedAdapterId);
          const nextSelected = currentSelected?.enabled
            ? state.selectedAdapterId
            : (adapters.find((a) => a.enabled && a.available)?.id ??
              adapters.find((a) => a.enabled)?.id ??
              state.selectedAdapterId);
          return {
            adapters,
            settings,
            selectedModelByAdapter: nextModels,
            selectedEffortByAdapter: nextEfforts,
            selectedAdapterId: nextSelected,
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ probingAdapters: false });
      }
    },

    registerCustomAdapter: async (spec) => {
      try {
        const [adapters, settings] = await Promise.all([
          window.murasaki.acp.registerAdapter(spec),
          window.murasaki.system.getSettings(),
        ]);
        set({
          adapters,
          settings,
          selectedAdapterId: spec.id,
          statusBanner: tCurrent("store.adapterRegistered", { name: spec.name }),
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    removeCustomAdapter: async (id) => {
      try {
        const [adapters, settings] = await Promise.all([
          window.murasaki.acp.removeAdapter(id),
          window.murasaki.system.getSettings(),
        ]);
        set((state) => ({
          adapters,
          settings,
          selectedAdapterId:
            state.selectedAdapterId === id ? settings.defaultAdapterId : state.selectedAdapterId,
          statusBanner: tCurrent("store.adapterRemoved", { id }),
        }));
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    updateSettings: async (patch) => {
      try {
        const settings = await window.murasaki.system.saveSettings(patch);
        applyLocalePreference(settings.locale);
        applyThemePreference(settings.theme);
        set((state) => ({
          settings,
          viewport: patch.defaultViewport !== undefined ? settings.defaultViewport : state.viewport,
          selectedAdapterId:
            patch.defaultAdapterId !== undefined
              ? settings.defaultAdapterId
              : state.selectedAdapterId,
          activeSkillIds:
            patch.defaultSkillIds !== undefined ? settings.defaultSkillIds : state.activeSkillIds,
          statusBanner: tCurrent("store.settingsSaved"),
        }));
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    cleanupOrphanServers: async () => {
      set({ serverBusy: true, errorMessage: null });
      try {
        const res = await window.murasaki.system.cleanupOrphans();
        await get().refreshServers();
        set({
          statusBanner:
            res.cleanedPids.length > 0
              ? tCurrent("store.orphansCleaned", { count: res.cleanedPids.length })
              : tCurrent("store.orphansNone"),
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      } finally {
        set({ serverBusy: false });
      }
    },

    ensureAcpSession: async (options = {}) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      const targetAdapterId = options.adapterId ?? state.selectedAdapterId;
      if (!workspaceId) {
        if (!options.silent) {
          set({ errorMessage: tCurrent("store.selectWorkspaceForAcp") });
        }
        return false;
      }

      const existing = state.acpSessions[workspaceId];
      if (existing && existing.adapterId === targetAdapterId) {
        return true;
      }

      const connectKey = `${workspaceId}::${targetAdapterId}`;
      const pending = inFlightAcpConnects.get(connectKey);
      if (pending) {
        return pending;
      }

      const task = (async () => {
        set({ acpConnecting: true, acpError: null });
        try {
          const snapshot = await window.murasaki.acp.ensureSession({
            workspaceId,
            adapterId: targetAdapterId,
            skillIds: get().skills.map((s) => s.id),
          });
          set((prev) => ({
            acpSessions: {
              ...prev.acpSessions,
              [snapshot.workspaceId || workspaceId]: snapshot,
            },
            acpError: null,
          }));
          return true;
        } catch (error) {
          const msg = toErrMessage(error);
          set({
            acpError: msg,
            ...(options.silent ? {} : { errorMessage: msg }),
          });
          return false;
        } finally {
          inFlightAcpConnects.delete(connectKey);
          set({ acpConnecting: inFlightAcpConnects.size > 0 });
        }
      })();

      inFlightAcpConnects.set(connectKey, task);
      return task;
    },

    setAcpConfigOption: async (configId, value) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      const { selectedAdapterId, adapters, acpConnecting, acpSessions } = state;
      if (workspaceId && (acpConnecting || acpSessions[workspaceId]?.isRunning)) {
        return;
      }
      const strVal = String(value);
      const activeAdapter = adapters.find((a) => a.id === selectedAdapterId);

      set((prev) => {
        const nextModels = { ...prev.selectedModelByAdapter };
        const nextEfforts = { ...prev.selectedEffortByAdapter };
        if (configId === "model") {
          nextModels[selectedAdapterId] = strVal;
          const modelInfo = activeAdapter?.models.find((m) => m.value === strVal);
          if (modelInfo?.defaultEffort) {
            const validEfforts = new Set((modelInfo.efforts ?? []).map((e) => e.value));
            if (!validEfforts.has(nextEfforts[selectedAdapterId] ?? "")) {
              nextEfforts[selectedAdapterId] = modelInfo.defaultEffort;
            }
          }
        } else if (
          configId === "reasoning_effort" ||
          configId === "thinking" ||
          configId === "thinkingEffort" ||
          configId === "thought_level"
        ) {
          nextEfforts[selectedAdapterId] = strVal;
        }

        const current = workspaceId ? prev.acpSessions[workspaceId] : undefined;
        return {
          selectedModelByAdapter: nextModels,
          selectedEffortByAdapter: nextEfforts,
          ...(workspaceId && current
            ? {
                acpSessions: {
                  ...prev.acpSessions,
                  [workspaceId]: {
                    ...current,
                    activeModel: nextModels[selectedAdapterId],
                    activeEffort: nextEfforts[selectedAdapterId],
                    configOptions: current.configOptions.map((opt) =>
                      opt.id === configId ? { ...opt, currentValue: value } : opt,
                    ),
                  },
                },
              }
            : {}),
        };
      });

      if (!workspaceId) {
        return;
      }

      try {
        const snapshot = await window.murasaki.acp.selectPreference({
          workspaceId,
          adapterId: selectedAdapterId,
          model: get().selectedModelByAdapter[selectedAdapterId],
          effort: get().selectedEffortByAdapter[selectedAdapterId],
        });
        if (snapshot) {
          set((prev) => ({
            acpSessions: {
              ...prev.acpSessions,
              [snapshot.workspaceId || workspaceId]: snapshot,
            },
          }));
        }
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    refreshAcpThreads: async (workspaceIdOverride) => {
      const workspaceId = workspaceIdOverride ?? get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        const threads = await window.murasaki.acp.listThreads(workspaceId);
        set((state) => ({
          acpThreads: { ...state.acpThreads, [workspaceId]: threads },
        }));
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    createAcpThread: async (title) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      const { selectedAdapterId, selectedModelByAdapter, selectedEffortByAdapter } = state;
      if (!workspaceId) return;
      try {
        const res = await window.murasaki.acp.createThread({
          workspaceId,
          title,
          adapterId: selectedAdapterId,
          model: selectedModelByAdapter[selectedAdapterId],
          effort: selectedEffortByAdapter[selectedAdapterId],
        });
        set((prev) => {
          const nextSessions = { ...prev.acpSessions };
          if (res.snapshot) {
            nextSessions[workspaceId] = res.snapshot;
          } else {
            delete nextSessions[workspaceId];
          }
          return {
            acpError: null,
            acpSessions: nextSessions,
            acpThreads: { ...prev.acpThreads, [workspaceId]: res.threads },
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    switchAcpThread: async (threadId) => {
      const prevState = get();
      const workspaceId = prevState.activeWorkspaceId;
      if (!workspaceId) return;
      try {
        const res = await window.murasaki.acp.switchThread({
          workspaceId,
          threadId,
        });
        const snap = res.snapshot;
        set((state) => {
          const nextSessions = { ...state.acpSessions };
          if (snap) {
            nextSessions[workspaceId] = snap;
          }
          const enabledMatch =
            snap && state.adapters.some((a) => a.id === snap.adapterId && a.enabled);
          return {
            acpError: null,
            acpSessions: nextSessions,
            acpThreads: { ...state.acpThreads, [workspaceId]: res.threads },
            ...(enabledMatch && snap ? { selectedAdapterId: snap.adapterId } : {}),
            ...(snap?.activeModel
              ? {
                  selectedModelByAdapter: {
                    ...state.selectedModelByAdapter,
                    [snap.adapterId]: snap.activeModel,
                  },
                }
              : {}),
            ...(snap?.activeEffort
              ? {
                  selectedEffortByAdapter: {
                    ...state.selectedEffortByAdapter,
                    [snap.adapterId]: snap.activeEffort,
                  },
                }
              : {}),
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    deleteAcpThread: async (threadId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        const res = await window.murasaki.acp.deleteThread({
          workspaceId,
          threadId,
        });
        set((state) => {
          const nextSessions = { ...state.acpSessions };
          if (res.snapshot) {
            nextSessions[workspaceId] = res.snapshot;
          } else {
            delete nextSessions[workspaceId];
          }
          return {
            acpSessions: nextSessions,
            acpThreads: { ...state.acpThreads, [workspaceId]: res.threads },
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    addReferenceDir: (dir) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      const clean = dir.trim();
      if (!clean) return;
      set((state) => {
        const existing = state.referenceDirsByWorkspace[workspaceId] ?? [];
        if (existing.includes(clean)) return state;
        return {
          referenceDirsByWorkspace: {
            ...state.referenceDirsByWorkspace,
            [workspaceId]: [...existing, clean],
          },
        };
      });
    },

    removeReferenceDir: (dir) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      set((state) => {
        const existing = state.referenceDirsByWorkspace[workspaceId] ?? [];
        return {
          referenceDirsByWorkspace: {
            ...state.referenceDirsByWorkspace,
            [workspaceId]: existing.filter((d) => d !== dir),
          },
        };
      });
    },

    addChatAttachments: (items) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId || items.length === 0) return;
      set((state) => {
        const existing = state.pendingAttachmentsByWorkspace[workspaceId] ?? [];
        const existingIds = new Set(existing.map((a) => a.id));
        const deduped = items.filter((a) => !existingIds.has(a.id));
        if (deduped.length === 0) return state;
        return {
          pendingAttachmentsByWorkspace: {
            ...state.pendingAttachmentsByWorkspace,
            [workspaceId]: [...existing, ...deduped],
          },
        };
      });
    },

    removeChatAttachment: (id) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      set((state) => {
        const existing = state.pendingAttachmentsByWorkspace[workspaceId] ?? [];
        return {
          pendingAttachmentsByWorkspace: {
            ...state.pendingAttachmentsByWorkspace,
            [workspaceId]: existing.filter((a) => a.id !== id),
          },
        };
      });
    },

    clearChatAttachments: () => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      set((state) => ({
        pendingAttachmentsByWorkspace: {
          ...state.pendingAttachmentsByWorkspace,
          [workspaceId]: [],
        },
      }));
    },

    sendAcpPrompt: async (userText, options) => {
      const state = get();
      const workspaceId = state.activeWorkspaceId;
      if (!workspaceId) {
        set({ errorMessage: tCurrent("store.selectWorkspaceFirst") });
        return;
      }
      const {
        activeRoute,
        selectedElement,
        selectedElements,
        elementContextOptions,
        comments,
        checkedCommentIds,
        lastCapture,
        skills,
        selectedAdapterId,
        selectedModelByAdapter,
        selectedEffortByAdapter,
        workspaceInspection,
        workspaceResolvedDs,
        canvasDoc,
        activeCanvasPageId,
        selectedFrameId,
      } = state;
      const targetWorkspaceId = workspaceId;
      const isStructuredAction = Boolean(options?.intent && options.intent.type !== "chat");

      // Only composer submissions harvest and clear composer drafts (attachments, selected elements, checked comments).
      // External kernel actions carry only their own scoped payload so they never clobber the user's in-progress draft.
      const requestedCommentIds =
        options?.intent?.type === "review-comments"
          ? options.intent.commentIds.length > 0
            ? options.intent.commentIds
            : checkedCommentIds
          : isStructuredAction
            ? []
            : checkedCommentIds;
      const checkedComments = comments.filter(
        (c) => requestedCommentIds.includes(c.id) && c.status !== "closed",
      );
      const allSkillIds = skills.map((s) => s.id);
      const pendingAttachments = isStructuredAction
        ? []
        : (state.pendingAttachmentsByWorkspace[targetWorkspaceId] ?? []);
      const scopedSelectedElement = isStructuredAction ? null : selectedElement;
      const scopedSelectedElements = isStructuredAction ? [] : selectedElements;
      const referenceDirs = state.referenceDirsByWorkspace[targetWorkspaceId] ?? [];
      const resolvedText =
        userText.trim() ||
        (checkedComments.length > 0
          ? `请处理已勾选的 ${checkedComments.length} 条画布评论。`
          : scopedSelectedElements.length > 0
            ? "请根据已选中的画布元素进行优化调整。"
            : pendingAttachments.length > 0
              ? "请参考附带的图片/文件进行设计调整。"
              : "");
      if (!resolvedText) return;

      const workspaceApps = workspaceInspection?.manifest.apps ?? [];
      const activeFrame = selectedFrameId ? canvasDoc?.frames[selectedFrameId] : undefined;
      const activePage = activeCanvasPageId
        ? canvasDoc?.pages.find((p) => p.id === activeCanvasPageId)
        : undefined;
      const activeAppId =
        activeFrame?.appId ??
        /^apps\/([^/]+)\//.exec(activeFrame?.file ?? "")?.[1] ??
        activePage?.appId ??
        workspaceApps[0]?.id;
      const boundDsRefs = workspaceInspection?.manifest.designSystems ?? [];
      const primaryDsId = boundDsRefs[0]?.id ?? workspaceResolvedDs?.sources?.[0]?.id;
      const hasDesignSystem =
        boundDsRefs.length > 0 || (workspaceResolvedDs?.sources.length ?? 0) > 0;

      const context: AcpContextPayload = {
        workspaceId: targetWorkspaceId,
        hasDesignSystem,
        ...(primaryDsId ? { designSystemId: primaryDsId } : {}),
        ...(activeAppId ? { activeAppId } : {}),
        ...(workspaceApps.length > 0
          ? {
              workspaceApps: workspaceApps.map((app) => ({
                id: app.id,
                name: app.name,
                targets: app.targets,
                designSystems: app.designSystems,
              })),
            }
          : {}),
        adapterId: selectedAdapterId,
        model: selectedModelByAdapter[selectedAdapterId],
        effort: selectedEffortByAdapter[selectedAdapterId],
        skillIds: allSkillIds,
        route: activeRoute,
        selectedElement: scopedSelectedElement,
        selectedElements: scopedSelectedElements.length > 0 ? scopedSelectedElements : undefined,
        elementContextOptions,
        ...(options?.intent ? { intent: options.intent } : {}),
        comments: checkedComments,
        screenshots: lastCapture?.screenshots,
        ...(pendingAttachments.length > 0
          ? {
              attachments: pendingAttachments.map(({ previewDataUrl: _preview, ...rest }) => rest),
            }
          : {}),
        ...(referenceDirs.length > 0 ? { referenceDirs } : {}),
        skillHints: skills.map((s) => ({ id: s.id, summary: s.description })),
      };

      const existingSnap = state.acpSessions[targetWorkspaceId];
      const hasLiveMatchingSession =
        Boolean(existingSnap?.connected) && existingSnap?.adapterId === selectedAdapterId;
      const isAlreadyRunning = Boolean(existingSnap?.isRunning);

      // Clear composer draft only for composer submissions (or only consumed commentIds for review-comments).
      set((prev) => ({
        acpError: null,
        ...(!isStructuredAction
          ? {
              checkedCommentIds: [],
              selectedElement: null,
              selectedElements: [],
              pendingAttachmentsByWorkspace: {
                ...prev.pendingAttachmentsByWorkspace,
                [targetWorkspaceId]: [],
              },
            }
          : options?.intent?.type === "review-comments"
            ? {
                checkedCommentIds: prev.checkedCommentIds.filter(
                  (id) => !requestedCommentIds.includes(id),
                ),
              }
            : {}),
        ...(!hasLiveMatchingSession && !isAlreadyRunning
          ? { acpConnecting: true, connectingAdapterId: selectedAdapterId }
          : {}),
      }));

      try {
        const res = await window.murasaki.acp.sendPrompt(resolvedText, context);
        const stillOnTarget = get().activeWorkspaceId === targetWorkspaceId;
        if (!res.queued) {
          if (stillOnTarget) {
            await get().refreshWorkspaceScopedAssets();
          }
        } else if (stillOnTarget) {
          void get().refreshAcpThreads(targetWorkspaceId);
        }
      } catch (error) {
        const msg = toErrMessage(error);
        set({ acpError: msg, errorMessage: msg });
        await get().refreshWorkspaceScopedAssets();
      } finally {
        set({ acpConnecting: false, connectingAdapterId: null });
      }
    },

    dispatchAgentAction: async (intent, options) => {
      const payload = buildAgentActionPayload(intent, options?.text);
      if (payload.coreIntent) {
        await get().sendAcpPrompt(payload.text, { intent: payload.coreIntent });
      } else {
        await get().sendAcpPrompt(payload.text);
      }
    },

    removeQueuedPrompt: async (queueId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        const snap = await window.murasaki.acp.removeQueuedPrompt(workspaceId, queueId);
        if (snap) {
          set((state) => ({
            acpSessions: { ...state.acpSessions, [workspaceId]: snap },
          }));
        }
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    promoteQueuedPrompt: async (queueId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        const snap = await window.murasaki.acp.promoteQueuedPrompt(workspaceId, queueId);
        if (snap) {
          set((state) => ({
            acpSessions: { ...state.acpSessions, [workspaceId]: snap },
          }));
        }
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    resolveAcpPermission: async (requestId, decision) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.acp.resolvePermission(workspaceId, requestId, decision);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    resolveAcpQuestion: async (requestId, decision) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return;
      try {
        await window.murasaki.acp.resolveQuestion(workspaceId, requestId, decision);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    focusCanvasFrame: (frameId) => {
      set({ activeTab: "canvas", selectedFrameId: frameId });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("murasaki:focus-frame", { detail: { frameId } }));
      }
    },

    cancelAcpTurn: async () => {
      const workspaceId = get().activeWorkspaceId;
      set({ acpConnecting: false, connectingAdapterId: null });
      if (!workspaceId) return;
      try {
        await window.murasaki.acp.cancelTurn(workspaceId);
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    rollbackAcpToMessage: async (messageId) => {
      const workspaceId = get().activeWorkspaceId;
      if (!workspaceId) return "";
      try {
        const res = await window.murasaki.acp.rollbackToMessage(workspaceId, messageId);
        const nextSnapshot = res.snapshot;
        if (nextSnapshot) {
          set((state) => ({
            acpError: null,
            acpSessions: { ...state.acpSessions, [workspaceId]: nextSnapshot },
          }));
        }
        return res.restoredText;
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
        return "";
      }
    },

    retryAcpTurn: async (userMessageId) => {
      const restoredText = await get().rollbackAcpToMessage(userMessageId);
      if (restoredText.trim()) {
        await get().sendAcpPrompt(restoredText);
      }
    },

    handleAcpEvent: (event) => {
      if (event.type === "session_state") {
        let shouldRefreshThreadsFor: string | null = null;
        set((state) => {
          const snap = event.snapshot;
          const workspaceId = snap.workspaceId;
          const currentWorkspaceId = state.activeWorkspaceId;
          const workspaceThreads = state.acpThreads[workspaceId] ?? [];
          const existingThread = workspaceThreads.find((t) => t.id === snap.threadId);
          const existingSnap = state.acpSessions[workspaceId];
          const isBackgroundInactiveThread =
            Boolean(existingThread && !existingThread.isActive) &&
            existingSnap?.threadId !== snap.threadId;

          if (currentWorkspaceId === workspaceId && snap.messages.length > 0 && !existingThread) {
            shouldRefreshThreadsFor = workspaceId;
          }

          const nextThreads = existingThread
            ? workspaceThreads.map((t) =>
                t.id === snap.threadId
                  ? {
                      ...t,
                      isRunning: snap.isRunning,
                      pendingPermissionCount: snap.pendingPermissions.length,
                    }
                  : t,
              )
            : workspaceThreads;

          const clearConnecting =
            currentWorkspaceId === workspaceId &&
            !isBackgroundInactiveThread &&
            (snap.connected || snap.isRunning);

          return {
            ...(existingThread
              ? { acpThreads: { ...state.acpThreads, [workspaceId]: nextThreads } }
              : {}),
            ...(!isBackgroundInactiveThread
              ? {
                  acpSessions: {
                    ...state.acpSessions,
                    [workspaceId]: snap,
                  },
                }
              : {}),
            ...(clearConnecting ? { acpConnecting: false, connectingAdapterId: null } : {}),
          };
        });
        if (shouldRefreshThreadsFor) {
          void get().refreshAcpThreads(shouldRefreshThreadsFor);
        }
        return;
      }

      if (event.type === "thought_chunk") {
        set((state) => {
          const snap = state.acpSessions[event.workspaceId];
          if (!snap) return state;
          if (event.threadId && snap.threadId !== event.threadId) return state;
          let touched = false;
          const nextMessages = snap.messages.map((m) => {
            if (m.id !== event.messageId) return m;
            touched = true;
            const prevParts = m.parts ?? [];
            const last = prevParts[prevParts.length - 1];
            const nextParts: AcpMessagePart[] =
              last && last.type === "thinking"
                ? [...prevParts.slice(0, -1), { ...last, text: last.text + event.delta }]
                : [
                    ...prevParts,
                    {
                      type: "thinking",
                      id: `th-${m.id}-${prevParts.length}`,
                      text: event.delta,
                    },
                  ];
            return {
              ...m,
              thoughtText: (m.thoughtText ?? "") + event.delta,
              parts: nextParts,
            };
          });
          if (!touched) return state;
          return {
            acpSessions: {
              ...state.acpSessions,
              [event.workspaceId]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "chunk") {
        set((state) => {
          const snap = state.acpSessions[event.workspaceId];
          if (!snap) return state;
          if (event.threadId && snap.threadId !== event.threadId) return state;
          let touched = false;
          const nextMessages = snap.messages.map((m) => {
            if (m.id !== event.messageId) return m;
            touched = true;
            const prevParts = m.parts ?? [];
            const last = prevParts[prevParts.length - 1];
            const nextParts: AcpMessagePart[] =
              last && last.type === "text"
                ? [...prevParts.slice(0, -1), { ...last, text: last.text + event.delta }]
                : [
                    ...prevParts,
                    {
                      type: "text",
                      id: `tx-${m.id}-${prevParts.length}`,
                      text: event.delta,
                    },
                  ];
            return { ...m, text: m.text + event.delta, parts: nextParts };
          });
          if (!touched) return state;
          return {
            acpSessions: {
              ...state.acpSessions,
              [event.workspaceId]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "tool_call") {
        set((state) => {
          const snap = state.acpSessions[event.workspaceId];
          if (!snap) return state;
          if (event.threadId && snap.threadId !== event.threadId) return state;
          const targetMsgId =
            event.messageId ?? [...snap.messages].reverse().find((m) => m.role === "assistant")?.id;
          if (!targetMsgId) return state;
          let touched = false;
          const nextMessages = snap.messages.map((m) => {
            if (m.id !== targetMsgId) return m;
            touched = true;
            const prevCalls = m.toolCalls ?? [];
            const idx = prevCalls.findIndex((tc) => tc.toolCallId === event.toolCall.toolCallId);
            const nextCalls =
              idx >= 0
                ? prevCalls.map((tc, i) => (i === idx ? event.toolCall : tc))
                : [...prevCalls, event.toolCall];

            const prevParts = m.parts ?? [];
            const partIdx = prevParts.findIndex(
              (p) => p.type === "tool" && p.id === event.toolCall.toolCallId,
            );
            const nextParts: AcpMessagePart[] =
              partIdx >= 0
                ? prevParts.map((p, i) =>
                    i === partIdx
                      ? { type: "tool", id: event.toolCall.toolCallId, toolCall: event.toolCall }
                      : p,
                  )
                : [
                    ...prevParts,
                    { type: "tool", id: event.toolCall.toolCallId, toolCall: event.toolCall },
                  ];
            return { ...m, toolCalls: nextCalls, parts: nextParts };
          });
          if (!touched) return state;
          return {
            acpSessions: {
              ...state.acpSessions,
              [event.workspaceId]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "turn_finished") {
        const state = get();
        if (state.activeWorkspaceId === event.workspaceId) {
          void get().refreshAcpThreads(event.workspaceId);
          void get().loadCanvas();
          void get().refreshWorkspaceResolvedDs();
          void get().refreshActiveAcpSession();
        }
      }
    },
  };
}
