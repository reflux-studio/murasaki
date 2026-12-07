import { contextBridge, ipcRenderer } from "electron";
import type {
  AcpSessionEvent,
  CommentsChangedEvent,
  PalladioDesktopApi,
} from "../shared/ipc-types.js";

const palladioApi: PalladioDesktopApi = {
  ds: {
    list: () => ipcRenderer.invoke("palladio:ds:list"),
    listTrashed: () => ipcRenderer.invoke("palladio:ds:listTrashed"),
    init: (input) => ipcRenderer.invoke("palladio:ds:init", input),
    trash: (id) => ipcRenderer.invoke("palladio:ds:trash", id),
    restore: (id) => ipcRenderer.invoke("palladio:ds:restore", id),
    deletePermanently: (id) => ipcRenderer.invoke("palladio:ds:deletePermanently", id),
    inspect: (id, options) => ipcRenderer.invoke("palladio:ds:inspect", id, options),
    validate: (id) => ipcRenderer.invoke("palladio:ds:validate", id),
    listVersions: (id) => ipcRenderer.invoke("palladio:ds:listVersions", id),
    release: (id, input) => ipcRenderer.invoke("palladio:ds:release", id, input),
    diffVersions: (id, fromVersion, toVersion) =>
      ipcRenderer.invoke("palladio:ds:diffVersions", id, fromVersion, toVersion),
    exportTokens: (id, format, version) =>
      ipcRenderer.invoke("palladio:ds:exportTokens", id, format, version),
    saveFoundation: (input) => ipcRenderer.invoke("palladio:ds:saveFoundation", input),
    saveComponentAndSync: (input) => ipcRenderer.invoke("palladio:ds:saveComponentAndSync", input),
  },
  project: {
    list: () => ipcRenderer.invoke("palladio:project:list"),
    listTrashed: () => ipcRenderer.invoke("palladio:project:listTrashed"),
    init: (input) => ipcRenderer.invoke("palladio:project:init", input),
    trash: (id) => ipcRenderer.invoke("palladio:project:trash", id),
    restore: (id) => ipcRenderer.invoke("palladio:project:restore", id),
    deletePermanently: (id) => ipcRenderer.invoke("palladio:project:deletePermanently", id),
    inspect: (id, targetDirOverride) =>
      ipcRenderer.invoke("palladio:project:inspect", id, targetDirOverride),
    inspectResolvedDs: (id, draftId) =>
      ipcRenderer.invoke("palladio:project:inspectResolvedDs", id, draftId),
    exportResolvedTokens: (id, format, draftId) =>
      ipcRenderer.invoke("palladio:project:exportResolvedTokens", id, format, draftId),
    bindDesignSystem: (id, designSystemId, version) =>
      ipcRenderer.invoke("palladio:project:bindDesignSystem", id, designSystemId, version),
    unbindDesignSystem: (id, designSystemId) =>
      ipcRenderer.invoke("palladio:project:unbindDesignSystem", id, designSystemId),
    previewUpgrade: (id, targetVersion) =>
      ipcRenderer.invoke("palladio:project:previewUpgrade", id, targetVersion),
    upgradeDesignSystem: (id, targetVersion) =>
      ipcRenderer.invoke("palladio:project:upgradeDesignSystem", id, targetVersion),
    exportProject: (id, outputDir) =>
      ipcRenderer.invoke("palladio:project:exportProject", id, outputDir),
  },
  draft: {
    list: (projectId, options) => ipcRenderer.invoke("palladio:draft:list", projectId, options),
    create: (projectId, input) => ipcRenderer.invoke("palladio:draft:create", projectId, input),
    switchDraft: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:draft:switch", projectId, draftId),
    discard: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:draft:discard", projectId, draftId),
  },
  runtime: {
    start: (projectId, draftId) => ipcRenderer.invoke("palladio:runtime:start", projectId, draftId),
    startDesignSystem: (designSystemId) =>
      ipcRenderer.invoke("palladio:runtime:startDesignSystem", designSystemId),
    stop: (projectId, draftId) => ipcRenderer.invoke("palladio:runtime:stop", projectId, draftId),
    status: () => ipcRenderer.invoke("palladio:runtime:status"),
    captureRoute: (input) => ipcRenderer.invoke("palladio:runtime:captureRoute", input),
  },
  canvas: {
    load: (projectId, draftId) => ipcRenderer.invoke("palladio:canvas:load", projectId, draftId),
    save: (input) => ipcRenderer.invoke("palladio:canvas:save", input),
    listModules: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:canvas:listModules", projectId, draftId),
    loadFlows: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:canvas:loadFlows", projectId, draftId),
    getInspectorOverlayScript: (selectionEnabled) =>
      ipcRenderer.invoke("palladio:canvas:getOverlayScript", selectionEnabled),
    resolveElement: (input) => ipcRenderer.invoke("palladio:canvas:resolveElement", input),
    captureCrop: (input) => ipcRenderer.invoke("palladio:canvas:captureCrop", input),
  },
  comments: {
    list: (projectId, draftId) => ipcRenderer.invoke("palladio:comments:list", projectId, draftId),
    create: (projectId, draftId, input) =>
      ipcRenderer.invoke("palladio:comments:create", projectId, draftId, input),
    reply: (projectId, draftId, commentId, input) =>
      ipcRenderer.invoke("palladio:comments:reply", projectId, draftId, commentId, input),
    update: (projectId, draftId, commentId, input) =>
      ipcRenderer.invoke("palladio:comments:update", projectId, draftId, commentId, input),
    updateStatus: (projectId, draftId, commentId, status) =>
      ipcRenderer.invoke("palladio:comments:updateStatus", projectId, draftId, commentId, status),
    resolve: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("palladio:comments:resolve", projectId, draftId, commentId),
    reopen: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("palladio:comments:reopen", projectId, draftId, commentId),
    remove: (projectId, draftId, commentId) =>
      ipcRenderer.invoke("palladio:comments:remove", projectId, draftId, commentId),
    onChanged: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: CommentsChangedEvent) => {
        listener(payload);
      };
      ipcRenderer.on("palladio:comments-changed", wrapped);
      return () => {
        ipcRenderer.removeListener("palladio:comments-changed", wrapped);
      };
    },
  },
  variations: {
    list: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:variations:list", projectId, draftId),
    createSet: (projectId, draftId, input) =>
      ipcRenderer.invoke("palladio:variations:createSet", projectId, draftId, input),
    activate: (projectId, draftId, setId, variantId) =>
      ipcRenderer.invoke("palladio:variations:activate", projectId, draftId, setId, variantId),
    keep: (projectId, draftId, setId, variantId) =>
      ipcRenderer.invoke("palladio:variations:keep", projectId, draftId, setId, variantId),
    discard: (projectId, draftId, setId) =>
      ipcRenderer.invoke("palladio:variations:discard", projectId, draftId, setId),
  },
  audit: {
    runAudit: (projectId, options) =>
      ipcRenderer.invoke("palladio:audit:runAudit", projectId, options),
    recordException: (projectId, input) =>
      ipcRenderer.invoke("palladio:audit:recordException", projectId, input),
    listExceptions: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:audit:listExceptions", projectId, draftId),
    propose: (projectId, input) => ipcRenderer.invoke("palladio:audit:propose", projectId, input),
    promote: (projectId, input) => ipcRenderer.invoke("palladio:audit:promote", projectId, input),
  },
  review: {
    listRefs: (projectId) => ipcRenderer.invoke("palladio:review:listRefs", projectId),
    startSession: (input) => ipcRenderer.invoke("palladio:review:startSession", input),
    stopSession: (input) => ipcRenderer.invoke("palladio:review:stopSession", input),
    computeDomDiff: (v1Nodes, v2Nodes) =>
      ipcRenderer.invoke("palladio:review:computeDomDiff", v1Nodes, v2Nodes),
    completeAndMerge: (input) => ipcRenderer.invoke("palladio:review:completeAndMerge", input),
  },
  acp: {
    discoverAdapters: () => ipcRenderer.invoke("palladio:acp:discoverAdapters"),
    probeAdapters: (options) => ipcRenderer.invoke("palladio:acp:probeAdapters", options),
    updateProviderOverride: (adapterId, patch) =>
      ipcRenderer.invoke("palladio:acp:updateProviderOverride", adapterId, patch),
    registerAdapter: (spec) => ipcRenderer.invoke("palladio:acp:registerAdapter", spec),
    removeAdapter: (id) => ipcRenderer.invoke("palladio:acp:removeAdapter", id),
    loadSession: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:acp:loadSession", projectId, draftId),
    listThreads: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:acp:listThreads", projectId, draftId),
    createThread: (input) => ipcRenderer.invoke("palladio:acp:createThread", input),
    switchThread: (input) => ipcRenderer.invoke("palladio:acp:switchThread", input),
    deleteThread: (input) => ipcRenderer.invoke("palladio:acp:deleteThread", input),
    selectPreference: (input) => ipcRenderer.invoke("palladio:acp:selectPreference", input),
    ensureSession: (input) => ipcRenderer.invoke("palladio:acp:ensureSession", input),
    syncSkills: (input) => ipcRenderer.invoke("palladio:acp:syncSkills", input),
    getSession: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:acp:getSession", projectId, draftId),
    setConfigOption: (projectId, draftId, configId, value) =>
      ipcRenderer.invoke("palladio:acp:setConfigOption", projectId, draftId, configId, value),
    sendPrompt: (userText, context) =>
      ipcRenderer.invoke("palladio:acp:sendPrompt", userText, context),
    removeQueuedPrompt: (projectId, draftId, queueId) =>
      ipcRenderer.invoke("palladio:acp:removeQueuedPrompt", projectId, draftId, queueId),
    promoteQueuedPrompt: (projectId, draftId, queueId) =>
      ipcRenderer.invoke("palladio:acp:promoteQueuedPrompt", projectId, draftId, queueId),
    resolvePermission: (projectId, draftId, requestId, decision) =>
      ipcRenderer.invoke("palladio:acp:resolvePermission", projectId, draftId, requestId, decision),
    cancelTurn: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:acp:cancelTurn", projectId, draftId),
    rollbackToMessage: (projectId, draftId, messageId) =>
      ipcRenderer.invoke("palladio:acp:rollbackToMessage", projectId, draftId, messageId),
    disposeSession: (projectId, draftId) =>
      ipcRenderer.invoke("palladio:acp:disposeSession", projectId, draftId),
    onEvent: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: AcpSessionEvent) => {
        listener(payload);
      };
      ipcRenderer.on("palladio:acp-event", wrapped);
      return () => {
        ipcRenderer.removeListener("palladio:acp-event", wrapped);
      };
    },
  },
  skills: {
    list: () => ipcRenderer.invoke("palladio:skills:list"),
    read: (id) => ipcRenderer.invoke("palladio:skills:read", id),
  },
  trash: {
    empty: () => ipcRenderer.invoke("palladio:trash:empty"),
  },
  system: {
    getInfo: () => ipcRenderer.invoke("palladio:system:getInfo"),
    getSettings: () => ipcRenderer.invoke("palladio:system:getSettings"),
    saveSettings: (patch) => ipcRenderer.invoke("palladio:system:saveSettings", patch),
    cleanupOrphans: () => ipcRenderer.invoke("palladio:system:cleanupOrphans"),
  },
};

contextBridge.exposeInMainWorld("palladio", palladioApi);
