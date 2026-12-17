import { applyLocalePreference, tCurrent } from "@/i18n/core";
import type { AcpContextPayload, AcpMessagePart } from "../../../../shared/ipc-types";
import {
  applyThemePreference,
  inFlightAcpConnects,
  resolveActiveAcpTarget,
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
      const adapters = await window.murasaki.acp.discoverAdapters();
      set({ adapters });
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
      } finally {
        set({ probingAdapters: false });
      }
    },

    registerCustomAdapter: async (spec) => {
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
    },

    removeCustomAdapter: async (id) => {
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
      const target = resolveActiveAcpTarget(state);
      const targetAdapterId = options.adapterId ?? state.selectedAdapterId;
      if (!target) {
        if (!options.silent) {
          set({ errorMessage: tCurrent("store.selectDraftForAcp") });
        }
        return false;
      }

      const existing = state.acpSessions[target.draftKey];
      if (existing && existing.adapterId === targetAdapterId) {
        return true;
      }

      const connectKey = `${target.draftKey}::${targetAdapterId}`;
      const pending = inFlightAcpConnects.get(connectKey);
      if (pending) {
        return pending;
      }

      const task = (async () => {
        set({ acpConnecting: true, acpError: null });
        try {
          const snapshot = await window.murasaki.acp.ensureSession({
            projectId: target.projectId,
            draftId: target.draftId,
            adapterId: targetAdapterId,
            skillIds: get().skills.map((s) => s.id),
          });
          set((prev) => ({
            acpSessions: { ...prev.acpSessions, [snapshot.draftKey]: snapshot },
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
      const target = resolveActiveAcpTarget(state);
      const { selectedAdapterId, adapters, acpConnecting, acpSessions } = state;
      if (acpConnecting || (target && acpSessions[target.draftKey]?.isRunning)) {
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
        } else if (configId === "reasoning_effort" || configId === "thinking") {
          nextEfforts[selectedAdapterId] = strVal;
        }

        const draftKey = target?.draftKey ?? null;
        const current = draftKey ? prev.acpSessions[draftKey] : undefined;
        return {
          selectedModelByAdapter: nextModels,
          selectedEffortByAdapter: nextEfforts,
          ...(draftKey && current
            ? {
                acpSessions: {
                  ...prev.acpSessions,
                  [draftKey]: {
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

      if (!target) return;
      try {
        const snapshot = await window.murasaki.acp.selectPreference({
          projectId: target.projectId,
          draftId: target.draftId,
          adapterId: selectedAdapterId,
          model: get().selectedModelByAdapter[selectedAdapterId],
          effort: get().selectedEffortByAdapter[selectedAdapterId],
        });
        if (snapshot) {
          set((prev) => ({
            acpSessions: { ...prev.acpSessions, [snapshot.draftKey]: snapshot },
          }));
        }
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    refreshAcpThreads: async (projectIdOverride, _draftIdOverride) => {
      const target = resolveActiveAcpTarget(get());
      const projectId = projectIdOverride ?? target?.projectId;
      if (!projectId) return;
      if (typeof window.murasaki.acp.listThreads !== "function") return;
      try {
        const threads = await window.murasaki.acp.listThreads(projectId);
        set((state) => ({
          acpThreads: { ...state.acpThreads, [projectId]: threads },
        }));
      } catch {
        // ignore transient error
      }
    },

    createAcpThread: async (title) => {
      const state = get();
      const target = resolveActiveAcpTarget(state);
      const { selectedAdapterId, selectedModelByAdapter, selectedEffortByAdapter } = state;
      if (!target) return;
      try {
        const res = await window.murasaki.acp.createThread({
          projectId: target.projectId,
          draftId: target.draftId,
          title,
          adapterId: selectedAdapterId,
          model: selectedModelByAdapter[selectedAdapterId],
          effort: selectedEffortByAdapter[selectedAdapterId],
        });
        set((prev) => {
          const nextSessions = { ...prev.acpSessions };
          if (res.snapshot) {
            nextSessions[target.draftKey] = res.snapshot;
          } else {
            delete nextSessions[target.draftKey];
          }
          return {
            acpError: null,
            acpSessions: nextSessions,
            acpThreads: { ...prev.acpThreads, [target.draftKey]: res.threads },
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    switchAcpThread: async (threadId) => {
      const prevState = get();
      const target = resolveActiveAcpTarget(prevState);
      if (!target) return;
      try {
        const res = await window.murasaki.acp.switchThread({
          projectId: target.projectId,
          draftId: target.draftId,
          threadId,
        });
        const snap = res.snapshot;
        set((state) => {
          const nextSessions = { ...state.acpSessions };
          if (snap) {
            nextSessions[target.draftKey] = snap;
          }
          const enabledMatch =
            snap && state.adapters.some((a) => a.id === snap.adapterId && a.enabled);
          return {
            acpError: null,
            acpSessions: nextSessions,
            acpThreads: { ...state.acpThreads, [target.draftKey]: res.threads },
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
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      try {
        const res = await window.murasaki.acp.deleteThread({
          projectId: target.projectId,
          draftId: target.draftId,
          threadId,
        });
        set((state) => {
          const nextSessions = { ...state.acpSessions };
          if (res.snapshot) {
            nextSessions[target.draftKey] = res.snapshot;
          } else {
            delete nextSessions[target.draftKey];
          }
          return {
            acpSessions: nextSessions,
            acpThreads: { ...state.acpThreads, [target.draftKey]: res.threads },
          };
        });
      } catch (error) {
        set({ errorMessage: toErrMessage(error) });
      }
    },

    addReferenceDir: (dir) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      const clean = dir.trim();
      if (!clean) return;
      set((state) => {
        const existing = state.referenceDirsByAsset[target.draftKey] ?? [];
        if (existing.includes(clean)) return state;
        return {
          referenceDirsByAsset: {
            ...state.referenceDirsByAsset,
            [target.draftKey]: [...existing, clean],
          },
        };
      });
    },

    removeReferenceDir: (dir) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      set((state) => {
        const existing = state.referenceDirsByAsset[target.draftKey] ?? [];
        return {
          referenceDirsByAsset: {
            ...state.referenceDirsByAsset,
            [target.draftKey]: existing.filter((d) => d !== dir),
          },
        };
      });
    },

    addChatAttachments: (items) => {
      const target = resolveActiveAcpTarget(get());
      if (!target || items.length === 0) return;
      set((state) => {
        const existing = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
        const existingIds = new Set(existing.map((a) => a.id));
        const deduped = items.filter((a) => !existingIds.has(a.id));
        if (deduped.length === 0) return state;
        return {
          pendingAttachmentsByAsset: {
            ...state.pendingAttachmentsByAsset,
            [target.draftKey]: [...existing, ...deduped],
          },
        };
      });
    },

    removeChatAttachment: (id) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      set((state) => {
        const existing = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
        return {
          pendingAttachmentsByAsset: {
            ...state.pendingAttachmentsByAsset,
            [target.draftKey]: existing.filter((a) => a.id !== id),
          },
        };
      });
    },

    clearChatAttachments: () => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      set((state) => ({
        pendingAttachmentsByAsset: {
          ...state.pendingAttachmentsByAsset,
          [target.draftKey]: [],
        },
      }));
    },

    sendAcpPrompt: async (userText, options) => {
      const state = get();
      const target = resolveActiveAcpTarget(state);
      const {
        workspaceMode,
        selectedDsId,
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
      } = state;
      if (!target) {
        set({ errorMessage: tCurrent("store.selectDraftFirst") });
        return;
      }

      const checkedComments = comments.filter(
        (c) => checkedCommentIds.includes(c.id) && c.status !== "closed",
      );
      const allSkillIds = skills.map((s) => s.id);
      const pendingAttachments = state.pendingAttachmentsByAsset[target.draftKey] ?? [];
      const referenceDirs = state.referenceDirsByAsset[target.draftKey] ?? [];
      const resolvedText =
        userText.trim() ||
        (checkedComments.length > 0
          ? `请处理已勾选的 ${checkedComments.length} 条画布评论。`
          : selectedElements.length > 0
            ? "请根据已选中的画布元素进行优化调整。"
            : pendingAttachments.length > 0
              ? "请参考附带的图片/文件进行设计调整。"
              : "");
      if (!resolvedText) return;

      const projectApps =
        workspaceMode === "project"
          ? (state.projectInspection?.manifest.apps ?? []).map((app) => ({
              id: app.id,
              name: app.name,
              targets: app.targets,
              designSystems: app.designSystems,
            }))
          : undefined;
      const activeFrame = state.selectedFrameId
        ? state.canvasDoc?.frames[state.selectedFrameId]
        : undefined;
      const activePage = state.activeCanvasPageId
        ? state.canvasDoc?.pages.find((p) => p.id === state.activeCanvasPageId)
        : undefined;
      const activeAppId =
        workspaceMode === "project"
          ? (activeFrame?.appId ??
            (/^apps\/([^/]+)\//.exec(activeFrame?.file ?? "")?.[1] || undefined) ??
            activePage?.appId ??
            projectApps?.[0]?.id)
          : undefined;

      const context: AcpContextPayload = {
        projectId: target.projectId,
        draftId: target.draftId,
        readOnlyBaseline: false,
        permissionMode: "auto",
        ...(workspaceMode === "design-system" && selectedDsId
          ? { designSystemId: selectedDsId }
          : {}),
        ...(activeAppId ? { activeAppId } : {}),
        ...(projectApps && projectApps.length > 0 ? { projectApps } : {}),
        adapterId: selectedAdapterId,
        model: selectedModelByAdapter[selectedAdapterId],
        effort: selectedEffortByAdapter[selectedAdapterId],
        skillIds: allSkillIds,
        route: activeRoute,
        selectedElement,
        selectedElements: selectedElements.length > 0 ? selectedElements : undefined,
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

      const existingSnap = get().acpSessions[target.draftKey];
      const hasLiveMatchingSession =
        Boolean(existingSnap?.connected) && existingSnap?.adapterId === selectedAdapterId;
      const isAlreadyRunning = Boolean(existingSnap?.isRunning);

      // Atomic clear of attachments, checked comments, and selected elements on send (D8)
      set((prev) => ({
        acpError: null,
        checkedCommentIds: [],
        selectedElement: null,
        selectedElements: [],
        pendingAttachmentsByAsset: {
          ...prev.pendingAttachmentsByAsset,
          [target.draftKey]: [],
        },
        ...(!hasLiveMatchingSession && !isAlreadyRunning
          ? { acpConnecting: true, connectingAdapterId: selectedAdapterId }
          : {}),
      }));

      try {
        const res = await window.murasaki.acp.sendPrompt(resolvedText, context);
        const stillOnTarget = resolveActiveAcpTarget(get())?.draftKey === target.draftKey;
        if (!res.queued) {
          if (stillOnTarget && get().workspaceMode === "project") {
            await get().refreshDraftScopedAssets();
          } else if (stillOnTarget) {
            await get().refreshActiveAcpSession();
          }
          if (stillOnTarget && get().workspaceMode === "design-system") {
            void get().refreshDesignSystem();
          }
        } else if (stillOnTarget) {
          void get().refreshAcpThreads(target.projectId, target.draftId);
        }
      } catch (error) {
        const msg = toErrMessage(error);
        set({ acpError: msg, errorMessage: msg });
        await get()
          .refreshDraftScopedAssets()
          .catch(() => undefined);
      } finally {
        set({ acpConnecting: false, connectingAdapterId: null });
      }
    },

    dispatchAgentAction: async ({ intent, text }) => {
      const defaultPrompt =
        text?.trim() ||
        (intent.type === "review-comments"
          ? `请处理以下 ${intent.commentIds.length} 条画布评论并更新对应界面。`
          : intent.type === "commit-milestone"
            ? "请整理本次改动并调用 murasaki_commit 发起定稿确认。"
            : intent.type === "publish-ds"
              ? "请检查设计体系改动并调用 murasaki_ds_publish 发布新版本。"
              : intent.type === "fix-issue"
                ? intent.errorSummary
                  ? `请修复问题：${intent.errorSummary}`
                  : "请修复页面体检发现的问题并重新验证。"
                : "");
      await get().sendAcpPrompt(defaultPrompt, { intent });
    },

    removeQueuedPrompt: async (queueId) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      const snap = await window.murasaki.acp.removeQueuedPrompt(
        target.projectId,
        target.draftId,
        queueId,
      );
      if (snap) {
        set((state) => ({
          acpSessions: { ...state.acpSessions, [target.draftKey]: snap },
        }));
      }
    },

    promoteQueuedPrompt: async (queueId) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      const snap = await window.murasaki.acp.promoteQueuedPrompt(
        target.projectId,
        target.draftId,
        queueId,
      );
      if (snap) {
        set((state) => ({
          acpSessions: { ...state.acpSessions, [target.draftKey]: snap },
        }));
      }
    },

    resolveAcpPermission: async (requestId, decision) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      await window.murasaki.acp.resolvePermission(
        target.projectId,
        target.draftId,
        requestId,
        decision,
      );
    },

    resolveAcpQuestion: async (requestId, decision) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return;
      await window.murasaki.acp.resolveQuestion(
        target.projectId,
        target.draftId,
        requestId,
        decision,
      );
    },

    focusCanvasFrame: (frameId) => {
      set((state) => ({
        ...(state.workspaceMode === "project" ? { activeTab: "canvas" as const } : {}),
        selectedFrameId: frameId,
      }));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("murasaki:focus-frame", { detail: { frameId } }));
      }
    },

    cancelAcpTurn: async () => {
      const target = resolveActiveAcpTarget(get());
      set({ acpConnecting: false, connectingAdapterId: null });
      if (!target) return;
      await window.murasaki.acp.cancelTurn(target.projectId, target.draftId);
    },

    rollbackAcpToMessage: async (messageId) => {
      const target = resolveActiveAcpTarget(get());
      if (!target) return "";
      try {
        const res = await window.murasaki.acp.rollbackToMessage(
          target.projectId,
          target.draftId,
          messageId,
        );
        const nextSnapshot = res.snapshot;
        if (nextSnapshot) {
          set((state) => ({
            acpError: null,
            acpSessions: { ...state.acpSessions, [target.draftKey]: nextSnapshot },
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
        let shouldRefreshThreads = false;
        set((state) => {
          const snap = event.snapshot;
          const currentKey = resolveActiveAcpTarget(state)?.draftKey ?? null;
          const draftThreads = state.acpThreads[snap.draftKey] ?? [];
          const existingThread = draftThreads.find((t) => t.id === snap.threadId);
          const existingSnap = state.acpSessions[snap.draftKey];
          const isBackgroundInactiveThread =
            Boolean(existingThread && !existingThread.isActive) &&
            existingSnap?.threadId !== snap.threadId;

          if (currentKey === snap.draftKey && snap.messages.length > 0 && !existingThread) {
            shouldRefreshThreads = true;
          }

          const nextThreads = existingThread
            ? draftThreads.map((t) =>
                t.id === snap.threadId
                  ? {
                      ...t,
                      isRunning: snap.isRunning,
                      pendingPermissionCount: snap.pendingPermissions.length,
                    }
                  : t,
              )
            : draftThreads;

          const clearConnecting =
            currentKey === snap.draftKey &&
            !isBackgroundInactiveThread &&
            (snap.connected || snap.isRunning);

          return {
            ...(existingThread
              ? { acpThreads: { ...state.acpThreads, [snap.draftKey]: nextThreads } }
              : {}),
            ...(!isBackgroundInactiveThread
              ? {
                  acpSessions: {
                    ...state.acpSessions,
                    [snap.draftKey]: snap,
                  },
                }
              : {}),
            ...(clearConnecting ? { acpConnecting: false, connectingAdapterId: null } : {}),
          };
        });
        if (shouldRefreshThreads) {
          void get().refreshAcpThreads();
        }
        return;
      }

      if (event.type === "thought_chunk") {
        set((state) => {
          const snap = state.acpSessions[event.draftKey];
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
              [event.draftKey]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "chunk") {
        set((state) => {
          const snap = state.acpSessions[event.draftKey];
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
              [event.draftKey]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "tool_call") {
        set((state) => {
          const snap = state.acpSessions[event.draftKey];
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
              [event.draftKey]: { ...snap, messages: nextMessages },
            },
          };
        });
        return;
      }

      if (event.type === "turn_finished") {
        const state = get();
        const currentTarget = resolveActiveAcpTarget(state);
        if (currentTarget?.draftKey === event.draftKey) {
          void get().refreshAcpThreads();
          if (state.workspaceMode === "project") {
            void get().loadCanvas();
            void get().refreshProjectResolvedDs();
          } else if (state.workspaceMode === "design-system") {
            void get().refreshDesignSystem();
          }
        }
      }
    },
  };
}
