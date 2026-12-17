import { contextBridge, ipcRenderer } from "electron";
import type {
  AcpSessionEvent,
  CommentsChangedEvent,
  MurasakiDesktopApi,
  TimelineChangedEvent,
  WorkspaceDeltaEvent,
} from "../shared/ipc-types.js";

const murasakiApi: MurasakiDesktopApi = {
  ds: {
    list: () => ipcRenderer.invoke("murasaki:ds:list"),
    listTrashed: () => ipcRenderer.invoke("murasaki:ds:listTrashed"),
    init: (input) => ipcRenderer.invoke("murasaki:ds:init", input),
    rename: (id, name) => ipcRenderer.invoke("murasaki:ds:rename", id, name),
    duplicate: (id, name) => ipcRenderer.invoke("murasaki:ds:duplicate", id, name),
    trash: (id) => ipcRenderer.invoke("murasaki:ds:trash", id),
    restore: (id) => ipcRenderer.invoke("murasaki:ds:restore", id),
    deletePermanently: (id) => ipcRenderer.invoke("murasaki:ds:deletePermanently", id),
    inspect: (id, options) => ipcRenderer.invoke("murasaki:ds:inspect", id, options),
    readSourceFile: (id, relPath, options) =>
      ipcRenderer.invoke("murasaki:ds:readSourceFile", id, relPath, options),
    validate: (id) => ipcRenderer.invoke("murasaki:ds:validate", id),
    listVersions: (id) => ipcRenderer.invoke("murasaki:ds:listVersions", id),
    release: (id, input) => ipcRenderer.invoke("murasaki:ds:release", id, input),
    diffVersions: (id, fromVersion, toVersion) =>
      ipcRenderer.invoke("murasaki:ds:diffVersions", id, fromVersion, toVersion),
    exportTokens: (id, format, version) =>
      ipcRenderer.invoke("murasaki:ds:exportTokens", id, format, version),
    saveFoundation: (input) => ipcRenderer.invoke("murasaki:ds:saveFoundation", input),
    saveComponentAndSync: (input) => ipcRenderer.invoke("murasaki:ds:saveComponentAndSync", input),
    deleteDdr: (id, ddrId) => ipcRenderer.invoke("murasaki:ds:deleteDdr", id, ddrId),
    publishRegistry: (id, input) => ipcRenderer.invoke("murasaki:ds:publishRegistry", id, input),
    checkUpdateStatus: (id, currentVersion) =>
      ipcRenderer.invoke("murasaki:ds:checkUpdateStatus", id, currentVersion),
  },
  project: {
    list: () => ipcRenderer.invoke("murasaki:project:list"),
    listTrashed: () => ipcRenderer.invoke("murasaki:project:listTrashed"),
    init: (input) => ipcRenderer.invoke("murasaki:project:init", input),
    rename: (id, name) => ipcRenderer.invoke("murasaki:project:rename", id, name),
    duplicate: (id, name) => ipcRenderer.invoke("murasaki:project:duplicate", id, name),
    trash: (id) => ipcRenderer.invoke("murasaki:project:trash", id),
    restore: (id) => ipcRenderer.invoke("murasaki:project:restore", id),
    deletePermanently: (id) => ipcRenderer.invoke("murasaki:project:deletePermanently", id),
    inspect: (id, targetDirOverride) =>
      ipcRenderer.invoke("murasaki:project:inspect", id, targetDirOverride),
    inspectResolvedDs: (id, draftId) =>
      ipcRenderer.invoke("murasaki:project:inspectResolvedDs", id, draftId),
    readResolvedDsSourceFile: (id, sourceId, relPath) =>
      ipcRenderer.invoke("murasaki:project:readResolvedDsSourceFile", id, sourceId, relPath),
    exportResolvedTokens: (id, format, draftId) =>
      ipcRenderer.invoke("murasaki:project:exportResolvedTokens", id, format, draftId),
    bindDesignSystem: (id, designSystemId, version) =>
      ipcRenderer.invoke("murasaki:project:bindDesignSystem", id, designSystemId, version),
    unbindDesignSystem: (id, designSystemId) =>
      ipcRenderer.invoke("murasaki:project:unbindDesignSystem", id, designSystemId),
    previewUpgrade: (id, targetVersion, designSystemId) =>
      ipcRenderer.invoke("murasaki:project:previewUpgrade", id, targetVersion, designSystemId),
    upgradeDesignSystem: (id, targetVersion, designSystemId) =>
      ipcRenderer.invoke("murasaki:project:upgradeDesignSystem", id, targetVersion, designSystemId),
    createApp: (projectId, input) =>
      ipcRenderer.invoke("murasaki:project:createApp", projectId, input),
    updateApp: (projectId, appId, patch) =>
      ipcRenderer.invoke("murasaki:project:updateApp", projectId, appId, patch),
    deleteApp: (projectId, appId) =>
      ipcRenderer.invoke("murasaki:project:deleteApp", projectId, appId),
    capturePreview: (projectId, options) =>
      ipcRenderer.invoke("murasaki:project:capturePreview", projectId, options),
    exportProject: (id, outputDir) =>
      ipcRenderer.invoke("murasaki:project:exportProject", id, outputDir),
  },
  dialog: {
    pickFiles: (assetId) => ipcRenderer.invoke("murasaki:dialog:pickFiles", assetId),
    pickDirectory: () => ipcRenderer.invoke("murasaki:dialog:pickDirectory"),
    savePastedAttachment: (input) =>
      ipcRenderer.invoke("murasaki:dialog:savePastedAttachment", input),
  },
  timeline: {
    list: (assetKind, assetId, limit) =>
      ipcRenderer.invoke("murasaki:timeline:list", assetKind, assetId, limit),
    commit: (input) => ipcRenderer.invoke("murasaki:timeline:commit", input),
    captureCheckpoint: (assetKind, assetId, label) =>
      ipcRenderer.invoke("murasaki:timeline:captureCheckpoint", assetKind, assetId, label),
    restore: (assetKind, assetId, ref) =>
      ipcRenderer.invoke("murasaki:timeline:restore", assetKind, assetId, ref),
    fork: (assetKind, assetId, ref, name) =>
      ipcRenderer.invoke("murasaki:timeline:fork", assetKind, assetId, ref, name),
    generateSummary: (assetKind, assetId, type) =>
      ipcRenderer.invoke("murasaki:timeline:generateSummary", assetKind, assetId, type),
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
  workspace: {
    watchStart: (assetKind, assetId) =>
      ipcRenderer.invoke("murasaki:workspace:watchStart", assetKind, assetId),
    watchStop: (assetKind, assetId) =>
      ipcRenderer.invoke("murasaki:workspace:watchStop", assetKind, assetId),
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
  runtime: {
    start: (projectId, draftId) => ipcRenderer.invoke("murasaki:runtime:start", projectId, draftId),
    startDesignSystem: (designSystemId, draftId) =>
      ipcRenderer.invoke("murasaki:runtime:startDesignSystem", designSystemId, draftId),
    stop: (projectId, draftId) => ipcRenderer.invoke("murasaki:runtime:stop", projectId, draftId),
    stopDesignSystem: (designSystemId, draftId) =>
      ipcRenderer.invoke("murasaki:runtime:stopDesignSystem", designSystemId, draftId),
    status: () => ipcRenderer.invoke("murasaki:runtime:status"),
    captureRoute: (input) => ipcRenderer.invoke("murasaki:runtime:captureRoute", input),
  },
  canvas: {
    load: (projectId, draftId) => ipcRenderer.invoke("murasaki:canvas:load", projectId, draftId),
    save: (input) => ipcRenderer.invoke("murasaki:canvas:save", input),
    listModules: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:canvas:listModules", projectId, draftId),
    loadFlows: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:canvas:loadFlows", projectId, draftId),
    getInspectorOverlayScript: (selectionEnabled) =>
      ipcRenderer.invoke("murasaki:canvas:getOverlayScript", selectionEnabled),
    resolveElement: (input) => ipcRenderer.invoke("murasaki:canvas:resolveElement", input),
    captureCrop: (input) => ipcRenderer.invoke("murasaki:canvas:captureCrop", input),
  },
  comments: {
    list: (projectId, draftId) => ipcRenderer.invoke("murasaki:comments:list", projectId, draftId),
    create: (projectId, draftId, input) =>
      ipcRenderer.invoke("murasaki:comments:create", projectId, draftId, input),
    reply: (projectId, draftId, commentId, input) =>
      ipcRenderer.invoke("murasaki:comments:reply", projectId, draftId, commentId, input),
    update: (projectId, draftId, commentId, input) =>
      ipcRenderer.invoke("murasaki:comments:update", projectId, draftId, commentId, input),
    updateStatus: (projectId, draftId, commentId, status) =>
      ipcRenderer.invoke("murasaki:comments:updateStatus", projectId, draftId, commentId, status),
    resolve: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:resolve", projectId, draftId, commentId),
    reopen: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:reopen", projectId, draftId, commentId),
    remove: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("murasaki:comments:remove", projectId, draftId, commentId),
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
    loadSession: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:acp:loadSession", projectId, draftId),
    listThreads: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:acp:listThreads", projectId, draftId),
    createThread: (input) => ipcRenderer.invoke("murasaki:acp:createThread", input),
    switchThread: (input) => ipcRenderer.invoke("murasaki:acp:switchThread", input),
    deleteThread: (input) => ipcRenderer.invoke("murasaki:acp:deleteThread", input),
    selectPreference: (input) => ipcRenderer.invoke("murasaki:acp:selectPreference", input),
    ensureSession: (input) => ipcRenderer.invoke("murasaki:acp:ensureSession", input),
    syncSkills: (input) => ipcRenderer.invoke("murasaki:acp:syncSkills", input),
    getSession: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:acp:getSession", projectId, draftId),
    setConfigOption: (projectId, draftId, configId, value) =>
      ipcRenderer.invoke("murasaki:acp:setConfigOption", projectId, draftId, configId, value),
    sendPrompt: (userText, context) =>
      ipcRenderer.invoke("murasaki:acp:sendPrompt", userText, context),
    removeQueuedPrompt: (projectId, draftId, queueId) =>
      ipcRenderer.invoke("murasaki:acp:removeQueuedPrompt", projectId, draftId, queueId),
    promoteQueuedPrompt: (projectId, draftId, queueId) =>
      ipcRenderer.invoke("murasaki:acp:promoteQueuedPrompt", projectId, draftId, queueId),
    resolvePermission: (projectId, draftId, requestId, decision) =>
      ipcRenderer.invoke("murasaki:acp:resolvePermission", projectId, draftId, requestId, decision),
    resolveQuestion: (projectId, draftId, requestId, decision) =>
      ipcRenderer.invoke("murasaki:acp:resolveQuestion", projectId, draftId, requestId, decision),
    cancelTurn: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:acp:cancelTurn", projectId, draftId),
    rollbackToMessage: (projectId, draftId, messageId) =>
      ipcRenderer.invoke("murasaki:acp:rollbackToMessage", projectId, draftId, messageId),
    disposeSession: (projectId, draftId) =>
      ipcRenderer.invoke("murasaki:acp:disposeSession", projectId, draftId),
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
  utility: {
    deriveMeta: (input) => ipcRenderer.invoke("murasaki:utility:deriveMeta", input),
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
