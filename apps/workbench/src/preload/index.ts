import { contextBridge, ipcRenderer } from "electron";
import type {
  AcpSessionEvent,
  CommentsChangedEvent,
  MurasakiDesktopApi,
  TimelineChangedEvent,
  WorkspaceDeltaEvent,
} from "../shared/ipc-types.js";

const murasakiApi: MurasakiDesktopApi = {
  workspace: {
    list: () => ipcRenderer.invoke("murasaki:workspace:list"),
    listTrashed: () => ipcRenderer.invoke("murasaki:workspace:listTrashed"),
    init: (input) => ipcRenderer.invoke("murasaki:workspace:init", input),
    rename: (id, name) => ipcRenderer.invoke("murasaki:workspace:rename", id, name),
    duplicate: (id, name) => ipcRenderer.invoke("murasaki:workspace:duplicate", id, name),
    trash: (id) => ipcRenderer.invoke("murasaki:workspace:trash", id),
    restore: (id) => ipcRenderer.invoke("murasaki:workspace:restore", id),
    deletePermanently: (id) => ipcRenderer.invoke("murasaki:workspace:deletePermanently", id),
    inspect: (id, targetDirOverride) =>
      ipcRenderer.invoke("murasaki:workspace:inspect", id, targetDirOverride),
    inspectResolvedDs: (id, appId) =>
      ipcRenderer.invoke("murasaki:workspace:inspectResolvedDs", id, appId),
    readResolvedDsSourceFile: (id, sourceId, relPath) =>
      ipcRenderer.invoke("murasaki:workspace:readResolvedDsSourceFile", id, sourceId, relPath),
    bindDesignSystem: (id, designSystemId, version) =>
      ipcRenderer.invoke("murasaki:workspace:bindDesignSystem", id, designSystemId, version),
    unbindDesignSystem: (id, designSystemId) =>
      ipcRenderer.invoke("murasaki:workspace:unbindDesignSystem", id, designSystemId),
    previewUpgrade: (id, designSystemId, targetVersion) =>
      ipcRenderer.invoke("murasaki:workspace:previewUpgrade", id, designSystemId, targetVersion),
    upgradeDesignSystem: (id, designSystemId, targetVersion) =>
      ipcRenderer.invoke(
        "murasaki:workspace:upgradeDesignSystem",
        id,
        designSystemId,
        targetVersion,
      ),
    createApp: (workspaceId, input) =>
      ipcRenderer.invoke("murasaki:workspace:createApp", workspaceId, input),
    updateApp: (workspaceId, appId, patch) =>
      ipcRenderer.invoke("murasaki:workspace:updateApp", workspaceId, appId, patch),
    deleteApp: (workspaceId, appId) =>
      ipcRenderer.invoke("murasaki:workspace:deleteApp", workspaceId, appId),
    capturePreview: (workspaceId, options) =>
      ipcRenderer.invoke("murasaki:workspace:capturePreview", workspaceId, options),
    exportWorkspace: (id, outputDir) =>
      ipcRenderer.invoke("murasaki:workspace:exportWorkspace", id, outputDir),
    exportTokens: (id, format, options) =>
      ipcRenderer.invoke("murasaki:workspace:exportTokens", id, format, options),
    validateLocalDs: (id, dsId) =>
      ipcRenderer.invoke("murasaki:workspace:validateLocalDs", id, dsId),
    previewLocalDsRelease: (workspaceId, dsId, bump) =>
      ipcRenderer.invoke("murasaki:workspace:previewLocalDsRelease", workspaceId, dsId, bump),
    publishLocalDs: (workspaceId, dsId, input) =>
      ipcRenderer.invoke("murasaki:workspace:publishLocalDs", workspaceId, dsId, input),
    watchStart: (workspaceId) => ipcRenderer.invoke("murasaki:workspace:watchStart", workspaceId),
    watchStop: (workspaceId) => ipcRenderer.invoke("murasaki:workspace:watchStop", workspaceId),
    onDelta: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: WorkspaceDeltaEvent) => {
        listener(payload);
      };
      ipcRenderer.on("murasaki:workspace:delta", wrapped);
      return () => {
        ipcRenderer.removeListener("murasaki:workspace:delta", wrapped);
      };
    },
  },
  registry: {
    list: () => ipcRenderer.invoke("murasaki:registry:list"),
    listVersions: (dsId) => ipcRenderer.invoke("murasaki:registry:listVersions", dsId),
    checkUpdateStatus: (dsId, pinnedVersion) =>
      ipcRenderer.invoke("murasaki:registry:checkUpdateStatus", dsId, pinnedVersion),
  },
  dialog: {
    pickFiles: (workspaceId) => ipcRenderer.invoke("murasaki:dialog:pickFiles", workspaceId),
    pickDirectory: () => ipcRenderer.invoke("murasaki:dialog:pickDirectory"),
    savePastedAttachment: (input) =>
      ipcRenderer.invoke("murasaki:dialog:savePastedAttachment", input),
  },
  timeline: {
    list: (workspaceId, limit) => ipcRenderer.invoke("murasaki:timeline:list", workspaceId, limit),
    commit: (input) => ipcRenderer.invoke("murasaki:timeline:commit", input),
    captureCheckpoint: (workspaceId, label) =>
      ipcRenderer.invoke("murasaki:timeline:captureCheckpoint", workspaceId, label),
    restore: (workspaceId, ref) =>
      ipcRenderer.invoke("murasaki:timeline:restore", workspaceId, ref),
    fork: (workspaceId, ref, name) =>
      ipcRenderer.invoke("murasaki:timeline:fork", workspaceId, ref, name),
    generateSummary: (workspaceId) =>
      ipcRenderer.invoke("murasaki:timeline:generateSummary", workspaceId),
    onChanged: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: TimelineChangedEvent) => {
        listener(payload);
      };
      ipcRenderer.on("murasaki:timeline-changed", wrapped);
      return () => {
        ipcRenderer.removeListener("murasaki:timeline-changed", wrapped);
      };
    },
  },
  runtime: {
    start: (workspaceId) => ipcRenderer.invoke("murasaki:runtime:start", workspaceId),
    stop: (workspaceId) => ipcRenderer.invoke("murasaki:runtime:stop", workspaceId),
    status: () => ipcRenderer.invoke("murasaki:runtime:status"),
    captureRoute: (input) => ipcRenderer.invoke("murasaki:runtime:captureRoute", input),
  },
  canvas: {
    load: (workspaceId) => ipcRenderer.invoke("murasaki:canvas:load", workspaceId),
    save: (input) => ipcRenderer.invoke("murasaki:canvas:save", input),
    listModules: (workspaceId) => ipcRenderer.invoke("murasaki:canvas:listModules", workspaceId),
    loadFlows: (workspaceId) => ipcRenderer.invoke("murasaki:canvas:loadFlows", workspaceId),
    saveFlows: (input) => ipcRenderer.invoke("murasaki:canvas:saveFlows", input),
    resolveElement: (input) => ipcRenderer.invoke("murasaki:canvas:resolveElement", input),
    captureCrop: (input) => ipcRenderer.invoke("murasaki:canvas:captureCrop", input),
  },
  comments: {
    list: (workspaceId) => ipcRenderer.invoke("murasaki:comments:list", workspaceId),
    create: (workspaceId, input) =>
      ipcRenderer.invoke("murasaki:comments:create", workspaceId, input),
    reply: (workspaceId, commentId, input) =>
      ipcRenderer.invoke("murasaki:comments:reply", workspaceId, commentId, input),
    update: (workspaceId, commentId, input) =>
      ipcRenderer.invoke("murasaki:comments:update", workspaceId, commentId, input),
    updateStatus: (workspaceId, commentId, status) =>
      ipcRenderer.invoke("murasaki:comments:updateStatus", workspaceId, commentId, status),
    resolve: (workspaceId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:resolve", workspaceId, commentId),
    reopen: (workspaceId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:reopen", workspaceId, commentId),
    remove: (workspaceId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:remove", workspaceId, commentId),
    onChanged: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: CommentsChangedEvent) => {
        listener(payload);
      };
      ipcRenderer.on("murasaki:comments-changed", wrapped);
      return () => {
        ipcRenderer.removeListener("murasaki:comments-changed", wrapped);
      };
    },
  },
  pageCheck: {
    run: (input) => ipcRenderer.invoke("murasaki:pageCheck:run", input),
  },
  acp: {
    discoverAdapters: () => ipcRenderer.invoke("murasaki:acp:discoverAdapters"),
    probeAdapters: (options) => ipcRenderer.invoke("murasaki:acp:probeAdapters", options),
    updateProviderOverride: (adapterId, patch) =>
      ipcRenderer.invoke("murasaki:acp:updateProviderOverride", adapterId, patch),
    registerAdapter: (spec) => ipcRenderer.invoke("murasaki:acp:registerAdapter", spec),
    removeAdapter: (id) => ipcRenderer.invoke("murasaki:acp:removeAdapter", id),
    loadSession: (workspaceId) => ipcRenderer.invoke("murasaki:acp:loadSession", workspaceId),
    listThreads: (workspaceId) => ipcRenderer.invoke("murasaki:acp:listThreads", workspaceId),
    createThread: (input) => ipcRenderer.invoke("murasaki:acp:createThread", input),
    switchThread: (input) => ipcRenderer.invoke("murasaki:acp:switchThread", input),
    deleteThread: (input) => ipcRenderer.invoke("murasaki:acp:deleteThread", input),
    selectPreference: (input) => ipcRenderer.invoke("murasaki:acp:selectPreference", input),
    ensureSession: (input) => ipcRenderer.invoke("murasaki:acp:ensureSession", input),
    syncSkills: (input) => ipcRenderer.invoke("murasaki:acp:syncSkills", input),
    getSession: (workspaceId) => ipcRenderer.invoke("murasaki:acp:getSession", workspaceId),
    setConfigOption: (workspaceId, configId, value) =>
      ipcRenderer.invoke("murasaki:acp:setConfigOption", workspaceId, configId, value),
    sendPrompt: (userText, context) =>
      ipcRenderer.invoke("murasaki:acp:sendPrompt", userText, context),
    removeQueuedPrompt: (workspaceId, queueId) =>
      ipcRenderer.invoke("murasaki:acp:removeQueuedPrompt", workspaceId, queueId),
    promoteQueuedPrompt: (workspaceId, queueId) =>
      ipcRenderer.invoke("murasaki:acp:promoteQueuedPrompt", workspaceId, queueId),
    resolvePermission: (workspaceId, requestId, decision) =>
      ipcRenderer.invoke("murasaki:acp:resolvePermission", workspaceId, requestId, decision),
    resolveQuestion: (workspaceId, requestId, decision) =>
      ipcRenderer.invoke("murasaki:acp:resolveQuestion", workspaceId, requestId, decision),
    cancelTurn: (workspaceId, threadId) =>
      ipcRenderer.invoke("murasaki:acp:cancelTurn", workspaceId, threadId),
    rollbackToMessage: (workspaceId, messageId) =>
      ipcRenderer.invoke("murasaki:acp:rollbackToMessage", workspaceId, messageId),
    disposeSession: (workspaceId, threadId) =>
      ipcRenderer.invoke("murasaki:acp:disposeSession", workspaceId, threadId),
    onEvent: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: AcpSessionEvent) => {
        listener(payload);
      };
      ipcRenderer.on("murasaki:acp-event", wrapped);
      return () => {
        ipcRenderer.removeListener("murasaki:acp-event", wrapped);
      };
    },
  },
  skills: {
    list: () => ipcRenderer.invoke("murasaki:skills:list"),
    read: (id) => ipcRenderer.invoke("murasaki:skills:read", id),
  },
  trash: {
    empty: () => ipcRenderer.invoke("murasaki:trash:empty"),
  },
  system: {
    getInfo: () => ipcRenderer.invoke("murasaki:system:getInfo"),
    getSettings: () => ipcRenderer.invoke("murasaki:system:getSettings"),
    saveSettings: (patch) => ipcRenderer.invoke("murasaki:system:saveSettings", patch),
    cleanupOrphans: () => ipcRenderer.invoke("murasaki:system:cleanupOrphans"),
    openPath: (targetPath) => ipcRenderer.invoke("murasaki:system:openPath", targetPath),
    readFileDataUrl: (targetPath) =>
      ipcRenderer.invoke("murasaki:system:readFileDataUrl", targetPath),
    saveFileAs: (input) => ipcRenderer.invoke("murasaki:system:saveFileAs", input),
  },
};

contextBridge.exposeInMainWorld("murasaki", murasakiApi);
