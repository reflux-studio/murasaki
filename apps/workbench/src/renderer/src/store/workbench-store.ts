import { create } from "zustand";
import type {
  AcpContextPayload,
  AcpDraftSessionSnapshot,
  AcpSessionEvent,
  AgentAdapterSpec,
  AuditReport,
  CaptureRouteResult,
  CreateDraftInput,
  DesignComment,
  DesignSystemSummary,
  DevServerStatusItem,
  DiscoveredAgentAdapter,
  DraftRecord,
  ExceptionRecord,
  Foundation,
  InitDesignSystemInput,
  InitProjectInput,
  InspectDesignSystemResult,
  ListExceptionsResult,
  PalladioSkillEntry,
  PalladioSkillId,
  ProductComponent,
  ProjectInspection,
  ProjectSummary,
  PromoteGovernanceInput,
  RecordExceptionInput,
  ReleaseRecord,
  ReviewSessionInfo,
  SelectedElementAnchor,
  ThemePreference,
  TokenExportFormat,
  VariationSetRecord,
  WorkbenchSettings,
  WorkbenchSystemInfo,
} from "../../../shared/ipc-types.js";

export type WorkbenchTab = "canvas" | "design-system" | "review" | "settings";
export type CanvasViewport = "desktop" | "narrow" | "fit";

const DEFAULT_CLIENT_SETTINGS: WorkbenchSettings = {
  theme: "system",
  defaultViewport: "desktop",
  defaultUiLibrary: "shadcn",
  autoReleaseInitialDs: true,
  defaultAdapterId: "claude-code",
  defaultSkillIds: ["design-page"],
  customAdapters: [],
};

export function applyThemePreference(theme: ThemePreference): void {
  if (typeof document === "undefined") return;
  const prefersDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  document.documentElement.classList.toggle("dark", isDark);
}

interface WorkbenchState {
  initialized: boolean;
  busy: boolean;
  errorMessage: string | null;
  statusBanner: string | null;
  activeTab: WorkbenchTab;
  sidebarOpen: boolean;

  designSystems: DesignSystemSummary[];
  selectedDsId: string | null;
  selectedDsVersion: string | undefined;
  dsVersions: ReleaseRecord[];
  dsInspection: InspectDesignSystemResult | null;

  projects: ProjectSummary[];
  selectedProjectId: string | null;
  projectInspection: ProjectInspection | null;
  exceptionsResult: ListExceptionsResult | null;

  drafts: DraftRecord[];
  activeDraftId: string | null;

  servers: DevServerStatusItem[];
  lastCapture: CaptureRouteResult | null;

  viewport: CanvasViewport;
  activeRoute: string;
  selectionMode: boolean;
  selectedElement: SelectedElementAnchor | null;

  comments: DesignComment[];
  variations: VariationSetRecord[];
  auditReport: AuditReport | null;
  reviewSession: ReviewSessionInfo | null;

  adapters: DiscoveredAgentAdapter[];
  selectedAdapterId: string;
  acpSessions: Record<string, AcpDraftSessionSnapshot>;
  skills: PalladioSkillEntry[];
  activeSkillIds: PalladioSkillId[];

  systemInfo: WorkbenchSystemInfo | null;
  settings: WorkbenchSettings;

  clearMessages: () => void;
  setActiveTab: (tab: WorkbenchTab) => void;
  setSidebarOpen: (open: boolean) => void;
  setViewport: (viewport: CanvasViewport) => void;
  setActiveRoute: (route: string) => void;
  setSelectionMode: (enabled: boolean) => void;
  setSelectedElement: (anchor: SelectedElementAnchor | null) => void;
  setSelectedAdapterId: (adapterId: string) => void;
  toggleSkill: (skillId: PalladioSkillId) => void;

  bootstrapAll: () => Promise<void>;
  refreshDesignSystem: (dsId?: string, version?: string) => Promise<void>;
  refreshProjectAndDrafts: (projectId?: string) => Promise<void>;
  refreshDraftScopedAssets: () => Promise<void>;
  refreshServers: () => Promise<void>;

  initDesignSystem: (
    input: InitDesignSystemInput,
    options?: { autoReleaseInitial?: boolean },
  ) => Promise<boolean>;
  releaseDesignSystem: (
    id: string,
    bump: "patch" | "minor" | "major",
    notes: string,
  ) => Promise<boolean>;
  exportTokens: (format: TokenExportFormat) => Promise<string>;
  saveFoundation: (foundation: Foundation, principlesMarkdown?: string) => Promise<void>;
  saveComponentAndSync: (component: ProductComponent, tsxSource?: string) => Promise<void>;

  initProject: (input: InitProjectInput & { releaseInitialIfNeeded?: boolean }) => Promise<boolean>;
  createDraft: (input: CreateDraftInput) => Promise<boolean>;
  switchDraft: (draftId: string) => Promise<void>;
  discardDraft: (draftId: string) => Promise<void>;

  startServer: (draftId?: string) => Promise<void>;
  stopServer: (draftId?: string) => Promise<void>;
  captureCurrentRoute: () => Promise<void>;

  resolveSelectedElement: (payload: {
    selector: string;
    tagName?: string;
    componentName?: string;
    productComponentId?: string;
    textSnippet?: string;
    bounds?: { x: number; y: number; width: number; height: number };
    dataSource?: string;
    debugStack?: string;
  }) => Promise<SelectedElementAnchor>;

  addComment: (
    body: string,
    attachments?: Array<{ label: string; dataUrl: string; mimeType?: string }>,
  ) => Promise<void>;
  editComment: (commentId: string, body: string) => Promise<void>;
  toggleCommentStatus: (comment: DesignComment) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;

  activateVariation: (setId: string, variantId: string) => Promise<void>;
  keepVariation: (setId: string, variantId?: string) => Promise<void>;
  discardVariation: (setId: string) => Promise<void>;

  runBaselineAudit: () => Promise<void>;
  startReview: () => Promise<void>;
  stopReview: (stopDraftServer?: boolean) => Promise<void>;
  recordException: (input: RecordExceptionInput) => Promise<ExceptionRecord | undefined>;
  completeReviewAndMerge: (
    promotions: PromoteGovernanceInput[],
    mergeMessage?: string,
  ) => Promise<void>;

  discoverAdapters: () => Promise<void>;
  registerCustomAdapter: (spec: AgentAdapterSpec) => Promise<void>;
  removeCustomAdapter: (id: string) => Promise<void>;
  updateSettings: (patch: Partial<WorkbenchSettings>) => Promise<void>;
  cleanupOrphanServers: () => Promise<void>;
  ensureAcpSession: () => Promise<boolean>;
  sendAcpPrompt: (userText: string) => Promise<void>;
  resolveAcpPermission: (
    requestId: string,
    decision: { optionId?: string; cancelled?: boolean },
  ) => Promise<void>;
  cancelAcpTurn: () => Promise<void>;
  handleAcpEvent: (event: AcpSessionEvent) => void;
}

function getDraftKey(projectId: string | null, draftId: string | null): string | null {
  return projectId && draftId ? `${projectId}::${draftId}` : null;
}

function toErrMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^[A-Z][A-Za-z0-9]*Error:\s*/, "");
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => ({
  initialized: false,
  busy: false,
  errorMessage: null,
  statusBanner: null,
  activeTab: "canvas",
  sidebarOpen: true,

  designSystems: [],
  selectedDsId: null,
  selectedDsVersion: undefined,
  dsVersions: [],
  dsInspection: null,

  projects: [],
  selectedProjectId: null,
  projectInspection: null,
  exceptionsResult: null,

  drafts: [],
  activeDraftId: null,

  servers: [],
  lastCapture: null,

  viewport: "desktop",
  activeRoute: "/",
  selectionMode: false,
  selectedElement: null,

  comments: [],
  variations: [],
  auditReport: null,
  reviewSession: null,

  adapters: [],
  selectedAdapterId: "claude-code",
  acpSessions: {},
  skills: [],
  activeSkillIds: ["design-page"],

  systemInfo: null,
  settings: DEFAULT_CLIENT_SETTINGS,

  clearMessages: () => set({ errorMessage: null, statusBanner: null }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setViewport: (viewport) => set({ viewport }),
  setActiveRoute: (activeRoute) => set({ activeRoute }),
  setSelectionMode: (selectionMode) => set({ selectionMode }),
  setSelectedElement: (selectedElement) => set({ selectedElement }),
  setSelectedAdapterId: (selectedAdapterId) => set({ selectedAdapterId }),
  toggleSkill: (skillId) =>
    set((state) => ({
      activeSkillIds: state.activeSkillIds.includes(skillId)
        ? state.activeSkillIds.filter((s) => s !== skillId)
        : [...state.activeSkillIds, skillId],
    })),

  bootstrapAll: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const wasInitialized = get().initialized;
      const [designSystems, projects, servers, adapters, skills, systemInfo, settings] =
        await Promise.all([
          window.palladio.ds.list(),
          window.palladio.project.list(),
          window.palladio.runtime.status(),
          window.palladio.acp.discoverAdapters(),
          window.palladio.skills.list(),
          window.palladio.system.getInfo(),
          window.palladio.system.getSettings(),
        ]);

      applyThemePreference(settings.theme);

      const preferredAdapter = adapters.find(
        (a) => a.id === settings.defaultAdapterId && a.available,
      );
      const bestReadyAdapter =
        preferredAdapter &&
        (preferredAdapter.localAuthDetected || preferredAdapter.resolutionMode === "binary")
          ? preferredAdapter
          : (adapters.find(
              (a) => a.available && (a.localAuthDetected || a.resolutionMode === "binary"),
            ) ??
            preferredAdapter ??
            adapters.find((a) => a.available) ??
            adapters.find((a) => a.id === settings.defaultAdapterId) ??
            adapters[0]);
      const firstAvailable = bestReadyAdapter?.id ?? "claude-code";
      const nextDsId = get().selectedDsId ?? designSystems[0]?.id ?? null;
      const nextProjectId = get().selectedProjectId ?? projects[0]?.id ?? null;

      set({
        initialized: true,
        designSystems,
        projects,
        servers,
        adapters,
        selectedAdapterId: wasInitialized ? get().selectedAdapterId : firstAvailable,
        skills,
        systemInfo,
        settings,
        viewport: wasInitialized ? get().viewport : settings.defaultViewport,
        activeSkillIds: wasInitialized ? get().activeSkillIds : settings.defaultSkillIds,
        selectedDsId: nextDsId,
        selectedProjectId: nextProjectId,
      });

      if (nextDsId) {
        await get().refreshDesignSystem(nextDsId, get().selectedDsVersion);
      }
      if (nextProjectId) {
        await get().refreshProjectAndDrafts(nextProjectId);
      }
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  refreshDesignSystem: async (dsIdArg, versionArg) => {
    const dsId = dsIdArg ?? get().selectedDsId;
    if (!dsId) {
      set({ dsInspection: null, dsVersions: [], selectedDsId: null });
      return;
    }
    try {
      const [versions, inspection] = await Promise.all([
        window.palladio.ds.listVersions(dsId),
        window.palladio.ds.inspect(dsId, versionArg ? { version: versionArg } : undefined),
      ]);
      set({
        selectedDsId: dsId,
        selectedDsVersion: versionArg,
        dsVersions: versions,
        dsInspection: inspection,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshProjectAndDrafts: async (projectIdArg) => {
    const projectId = projectIdArg ?? get().selectedProjectId;
    if (!projectId) {
      set({ projectInspection: null, drafts: [], activeDraftId: null, exceptionsResult: null });
      return;
    }
    try {
      const [projectInspection, draftList] = await Promise.all([
        window.palladio.project.inspect(projectId),
        window.palladio.draft.list(projectId),
      ]);
      const activeDraftId = draftList.activeDraftId ?? draftList.drafts[0]?.id ?? null;
      const exceptionsResult = await window.palladio.audit.listExceptions(
        projectId,
        activeDraftId ?? undefined,
      );

      set({
        selectedProjectId: projectId,
        projectInspection,
        drafts: draftList.drafts,
        activeDraftId,
        exceptionsResult,
        selectedElement: null,
      });

      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshDraftScopedAssets: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ comments: [], variations: [] });
      return;
    }
    try {
      const [comments, variations, acpSession] = await Promise.all([
        window.palladio.comments.list(selectedProjectId, activeDraftId),
        window.palladio.variations.list(selectedProjectId, activeDraftId),
        window.palladio.acp.getSession(selectedProjectId, activeDraftId),
      ]);
      const key = getDraftKey(selectedProjectId, activeDraftId);
      set((state) => ({
        comments,
        variations,
        acpSessions:
          key && acpSession ? { ...state.acpSessions, [key]: acpSession } : state.acpSessions,
      }));
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  refreshServers: async () => {
    const servers = await window.palladio.runtime.status();
    set({ servers });
  },

  initDesignSystem: async (input, options = { autoReleaseInitial: true }) => {
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.ds.init(input);
      let releasedTag: string | undefined;
      if (options.autoReleaseInitial !== false) {
        const rel = await window.palladio.ds.release(input.id, {
          version: "0.1.0",
          notes: "Initial DesignSystem release",
        });
        releasedTag = rel.tag;
      }
      const designSystems = await window.palladio.ds.list();
      const targetVersion = releasedTag ? "0.1.0" : undefined;
      set({ designSystems, selectedDsId: input.id, selectedDsVersion: targetVersion });
      await get().refreshDesignSystem(input.id, targetVersion);
      set({
        statusBanner: releasedTag
          ? `Created DesignSystem "${input.id}" and published ${releasedTag}.`
          : `Created DesignSystem sandbox "${input.id}" (unreleased).`,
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
      const res = await window.palladio.ds.release(id, { bump, notes });
      const designSystems = await window.palladio.ds.list();
      set({ designSystems, statusBanner: `Released ${id} ${res.tag}` });
      await get().refreshDesignSystem(id, res.version);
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
    const res = await window.palladio.ds.exportTokens(selectedDsId, format, selectedDsVersion);
    return res.output;
  },

  saveFoundation: async (foundation, principlesMarkdown) => {
    const dsId = get().selectedDsId;
    if (!dsId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.ds.saveFoundation({
        designSystemId: dsId,
        foundation,
        principlesMarkdown,
      });
      await get().refreshDesignSystem(dsId);
      set({ statusBanner: `Updated Foundation in "${dsId}".` });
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
      const result = await window.palladio.ds.saveComponentAndSync({
        designSystemId: dsId,
        component,
        tsxSource,
        syncToProjects: true,
      });
      await Promise.all([get().refreshDesignSystem(dsId), get().refreshProjectAndDrafts()]);
      set({
        statusBanner: `Saved "${component.name}" and propagated to ${result.syncedProjects.length} referencing Project(s).`,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  initProject: async ({ releaseInitialIfNeeded, ...input }) => {
    set({ busy: true, errorMessage: null });
    try {
      let currentSystems = await window.palladio.ds.list();
      const targetDs = currentSystems.find((item) => item.id === input.designSystemId);
      let resolvedVersion = input.designSystemVersion;

      if (targetDs && targetDs.currentVersion === null && releaseInitialIfNeeded) {
        const rel = await window.palladio.ds.release(targetDs.id, {
          version: "0.1.0",
          notes: "Initial SemVer release for Project binding",
        });
        resolvedVersion = rel.version;
        currentSystems = await window.palladio.ds.list();
      }

      const created = await window.palladio.project.init({
        ...input,
        designSystemVersion: resolvedVersion,
      });
      const projects = await window.palladio.project.list();
      set({
        designSystems: currentSystems,
        projects,
        selectedDsId: created.designSystem.id,
        selectedDsVersion: created.designSystem.version,
        selectedProjectId: created.id,
      });
      await Promise.all([
        get().refreshDesignSystem(created.designSystem.id, created.designSystem.version),
        get().refreshProjectAndDrafts(created.id),
      ]);
      set({
        statusBanner: `Created pure-UI Project "${created.id}" pinned to ${created.designSystem.id}@${created.designSystem.version}.`,
      });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  createDraft: async (input) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return false;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.draft.create(projectId, input);
      await get().refreshProjectAndDrafts(projectId);
      set({ statusBanner: `Created isolated Draft "${input.id}".` });
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  switchDraft: async (draftId) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.draft.switchDraft(projectId, draftId);
      await get().refreshProjectAndDrafts(projectId);
      set({ statusBanner: `Switched active Draft to "${draftId}".` });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  discardDraft: async (draftId) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.draft.discard(projectId, draftId);
      await Promise.all([get().refreshProjectAndDrafts(projectId), get().refreshServers()]);
      set({ statusBanner: `Discarded Draft "${draftId}" and cleaned its worktree.` });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  startServer: async (draftIdArg) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      const server = await window.palladio.runtime.start(projectId, draftIdArg);
      await get().refreshServers();
      set({ statusBanner: `Started Dev Server on port ${server.port} (${server.url}).` });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  stopServer: async (draftIdArg) => {
    const projectId = get().selectedProjectId;
    if (!projectId) return;
    set({ busy: true, errorMessage: null });
    try {
      await window.palladio.runtime.stop(projectId, draftIdArg);
      await get().refreshServers();
      set({ statusBanner: `Stopped Dev Server for ${draftIdArg ?? projectId}.` });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  captureCurrentRoute: async () => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId) return;
    set({ busy: true, errorMessage: null });
    try {
      const capture = await window.palladio.runtime.captureRoute({
        projectId: selectedProjectId,
        draftId: activeDraftId ?? undefined,
        route: activeRoute,
      });
      await get().refreshServers();
      set({
        lastCapture: capture,
        statusBanner: `Captured desktop & narrow viewports (${capture.consoleErrors.length} console error(s)).`,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  resolveSelectedElement: async (payload) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) {
      throw new Error("Select a Project first.");
    }
    const anchor = await window.palladio.canvas.resolveElement({
      projectId: selectedProjectId,
      draftId: activeDraftId ?? undefined,
      ...payload,
    });
    set({ selectedElement: anchor });
    return anchor;
  },

  addComment: async (body, attachments) => {
    const { selectedProjectId, activeDraftId, selectedElement, activeRoute } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: "Create/select an active Draft to anchor comments." });
      return;
    }
    if (!selectedElement) {
      set({ errorMessage: "Select a canvas element before posting a comment." });
      return;
    }
    try {
      await window.palladio.comments.create(selectedProjectId, activeDraftId, {
        route: activeRoute,
        anchor: {
          selector: selectedElement.selector,
          tagName: selectedElement.tagName,
          componentName: selectedElement.componentName,
          productComponentId: selectedElement.productComponentId,
          sourceFile: selectedElement.sourceFile,
          sourceLine: selectedElement.sourceLine,
          sourceColumn: selectedElement.sourceColumn,
          textSnippet: selectedElement.textSnippet,
          bounds: selectedElement.bounds,
        },
        body,
        attachments,
      });
      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  editComment: async (commentId, body) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.comments.update(selectedProjectId, activeDraftId, commentId, { body });
    await get().refreshDraftScopedAssets();
  },

  toggleCommentStatus: async (comment) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    if (comment.status === "open") {
      await window.palladio.comments.resolve(selectedProjectId, activeDraftId, comment.id);
    } else {
      await window.palladio.comments.reopen(selectedProjectId, activeDraftId, comment.id);
    }
    await get().refreshDraftScopedAssets();
  },

  deleteComment: async (commentId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.comments.remove(selectedProjectId, activeDraftId, commentId);
    await get().refreshDraftScopedAssets();
  },

  activateVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.variations.activate(selectedProjectId, activeDraftId, setId, variantId);
    await get().refreshDraftScopedAssets();
  },

  keepVariation: async (setId, variantId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const res = await window.palladio.variations.keep(
      selectedProjectId,
      activeDraftId,
      setId,
      variantId,
    );
    await get().refreshDraftScopedAssets();
    set({ statusBanner: `Applied variation "${res.keptVariantId}" to ${res.targetFile}.` });
  },

  discardVariation: async (setId) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    const res = await window.palladio.variations.discard(selectedProjectId, activeDraftId, setId);
    await get().refreshDraftScopedAssets();
    set({ statusBanner: `Discarded candidate variations and restored ${res.restoredTargetFile}.` });
  },

  runBaselineAudit: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) return;
    set({ busy: true, errorMessage: null });
    try {
      const report = await window.palladio.audit.runAudit(selectedProjectId, {
        draftId: activeDraftId ?? undefined,
        runTypecheck: true,
      });
      set({
        auditReport: report,
        statusBanner: report.passed
          ? "Baseline Audit passed (0 blocking issues)."
          : `Baseline Audit flagged ${report.blockingIssues.length} blocking issue(s).`,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  startReview: async () => {
    const { selectedProjectId, activeDraftId, activeRoute } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: "Select an active Draft to start V1/V2 Review." });
      return;
    }
    set({ busy: true, errorMessage: null });
    try {
      const session = await window.palladio.review.startSession({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        route: activeRoute,
      });
      await get().refreshServers();
      set({
        reviewSession: session,
        auditReport: session.auditReport,
        activeTab: "review",
        statusBanner: `Side-by-Side V1 (${session.v1Port}) vs V2 (${session.v2Port}) ready.`,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  stopReview: async (stopDraftServer = false) => {
    const { reviewSession } = get();
    if (!reviewSession) return;
    set({ busy: true });
    try {
      await window.palladio.review.stopSession({
        projectId: reviewSession.projectId,
        draftId: reviewSession.draftId,
        stopDraftServer,
      });
      await get().refreshServers();
      set({ reviewSession: null, statusBanner: "Closed V1 comparison worktree and server." });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  recordException: async (input) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId) return undefined;
    try {
      const record = await window.palladio.audit.recordException(selectedProjectId, {
        ...input,
        draftId: activeDraftId ?? undefined,
      });
      const report = await window.palladio.audit.runAudit(selectedProjectId, {
        draftId: activeDraftId ?? undefined,
        runTypecheck: true,
      });
      await get().refreshProjectAndDrafts(selectedProjectId);
      set((state) => ({
        auditReport: report,
        reviewSession: state.reviewSession ? { ...state.reviewSession, auditReport: report } : null,
        statusBanner: `Recorded controlled Exception "${record.id}" in Exception Ledger.`,
      }));
      return record;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return undefined;
    }
  },

  completeReviewAndMerge: async (promotions, mergeMessage) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    set({ busy: true, errorMessage: null });
    try {
      const result = await window.palladio.review.completeAndMerge({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        promotions,
        mergeMessage,
        stopServers: true,
      });
      set({ reviewSession: null, auditReport: null, activeTab: "canvas" });
      await Promise.all([
        get().refreshProjectAndDrafts(selectedProjectId),
        get().refreshDesignSystem(),
        get().refreshServers(),
      ]);
      set({
        statusBanner: `Promoted ${result.promotionResults.length} governance item(s) and merged Draft "${activeDraftId}".`,
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  discoverAdapters: async () => {
    const adapters = await window.palladio.acp.discoverAdapters();
    set({ adapters });
  },

  registerCustomAdapter: async (spec) => {
    const [adapters, settings] = await Promise.all([
      window.palladio.acp.registerAdapter(spec),
      window.palladio.system.getSettings(),
    ]);
    set({
      adapters,
      settings,
      selectedAdapterId: spec.id,
      statusBanner: `Registered local ACP adapter "${spec.name}".`,
    });
  },

  removeCustomAdapter: async (id) => {
    const [adapters, settings] = await Promise.all([
      window.palladio.acp.removeAdapter(id),
      window.palladio.system.getSettings(),
    ]);
    set((state) => ({
      adapters,
      settings,
      selectedAdapterId:
        state.selectedAdapterId === id ? settings.defaultAdapterId : state.selectedAdapterId,
      statusBanner: `Removed custom ACP adapter "${id}".`,
    }));
  },

  updateSettings: async (patch) => {
    try {
      const settings = await window.palladio.system.saveSettings(patch);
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
        statusBanner: "Saved workbench settings.",
      }));
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  cleanupOrphanServers: async () => {
    set({ busy: true, errorMessage: null });
    try {
      const res = await window.palladio.system.cleanupOrphans();
      await get().refreshServers();
      set({
        statusBanner:
          res.cleanedPids.length > 0
            ? `Terminated ${res.cleanedPids.length} orphaned dev server process(es) and cleared stale runtime records.`
            : "No orphaned dev servers found; cleared stale runtime records.",
      });
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    } finally {
      set({ busy: false });
    }
  },

  ensureAcpSession: async () => {
    const { selectedProjectId, activeDraftId, selectedAdapterId } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: "Select or create a Draft first (ACP sessions bind 1:1 to a Draft)." });
      return false;
    }
    set({ busy: true, errorMessage: null });
    try {
      const snapshot = await window.palladio.acp.ensureSession({
        projectId: selectedProjectId,
        draftId: activeDraftId,
        adapterId: selectedAdapterId,
      });
      set((state) => ({
        acpSessions: { ...state.acpSessions, [snapshot.draftKey]: snapshot },
        statusBanner: `Connected ACP agent (${snapshot.adapterId}) isolated to "${activeDraftId}".`,
      }));
      return true;
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  sendAcpPrompt: async (userText) => {
    const {
      selectedProjectId,
      activeDraftId,
      activeRoute,
      selectedElement,
      comments,
      lastCapture,
      skills,
      activeSkillIds,
    } = get();
    if (!selectedProjectId || !activeDraftId) {
      set({ errorMessage: "Select or create an active Draft first." });
      return;
    }
    const key = getDraftKey(selectedProjectId, activeDraftId);
    if (!key || !get().acpSessions[key]) {
      const connected = await get().ensureAcpSession();
      if (!connected || !key || !get().acpSessions[key]) {
        return;
      }
    }
    const context: AcpContextPayload = {
      projectId: selectedProjectId,
      draftId: activeDraftId,
      route: activeRoute,
      selectedElement,
      comments,
      screenshots: lastCapture?.screenshots,
      skillHints: skills
        .filter((s) => activeSkillIds.includes(s.id))
        .map((s) => ({ id: s.id, summary: s.description })),
    };

    try {
      await window.palladio.acp.sendPrompt(userText, context);
      await get().refreshDraftScopedAssets();
    } catch (error) {
      set({ errorMessage: toErrMessage(error) });
    }
  },

  resolveAcpPermission: async (requestId, decision) => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.acp.resolvePermission(
      selectedProjectId,
      activeDraftId,
      requestId,
      decision,
    );
  },

  cancelAcpTurn: async () => {
    const { selectedProjectId, activeDraftId } = get();
    if (!selectedProjectId || !activeDraftId) return;
    await window.palladio.acp.cancelTurn(selectedProjectId, activeDraftId);
  },

  handleAcpEvent: (event) => {
    if (event.type === "session_state") {
      set((state) => ({
        acpSessions: {
          ...state.acpSessions,
          [event.snapshot.draftKey]: event.snapshot,
        },
      }));
    }
  },
}));
