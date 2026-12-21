import {
  ArrowUpCircleIcon,
  BookOpenIcon,
  CheckIcon,
  CopyIcon,
  CopyPlusIcon,
  HistoryIcon,
  LayoutGridIcon,
  Loader2Icon,
  MonitorIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SparklesIcon,
  TabletIcon,
  Trash2Icon,
  UploadCloudIcon,
  WatchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { DesignSystemPicker } from "@/components/DesignSystemPicker";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { WorkspaceSettingsSection } from "@/store/store-types";
import { useWorkbenchStore } from "@/store/workbench-store";
import { ConfigRow, PageHead, SetCard } from "@/views/SettingsView";
import type {
  AppConfig,
  DsUpdateStatus,
  MilestoneType,
  TargetPlatform,
  TimelineEntry,
  TokenExportFormat,
  WorkspaceUpgradePreview,
} from "../../../shared/ipc-types";

const TOKEN_EXPORT_FORMATS: TokenExportFormat[] = ["css", "tailwind", "swiftui", "compose", "qss"];

const TARGET_PLATFORM_OPTIONS: Array<{
  id: TargetPlatform;
  label: string;
  desc: string;
  kind: "desktop" | "tablet" | "mobile" | "watch" | "responsive";
}> = [
  { id: "web-desktop", label: "Web 桌面端", desc: "浏览器自适应 / 1440×900", kind: "desktop" },
  {
    id: "macos-desktop",
    label: "macOS 桌面端",
    desc: "原生 macOS 窗口 / 沉浸标题栏",
    kind: "desktop",
  },
  { id: "win11-desktop", label: "Windows 11", desc: "Fluent 窗口外壳 / 1366×768", kind: "desktop" },
  {
    id: "ubuntu-desktop",
    label: "Ubuntu 桌面端",
    desc: "GNOME 窗口外壳 / 1440×900",
    kind: "desktop",
  },
  { id: "ios-mobile", label: "iOS 手机", desc: "iPhone 16 Pro / 393×852", kind: "mobile" },
  { id: "android-mobile", label: "Android 手机", desc: "Pixel / 412×915", kind: "mobile" },
  { id: "harmony-mobile", label: "HarmonyOS 手机", desc: "Mate / 390×844", kind: "mobile" },
  { id: "ipados-tablet", label: "iPadOS 平板", desc: "iPad Air / 820×1180", kind: "tablet" },
  { id: "watchos", label: "Apple Watch", desc: "watchOS 表盘 / 198×242", kind: "watch" },
  {
    id: "responsive",
    label: "自由画布（无壳）",
    desc: "PPT / 海报 / 纯响应式无设备框",
    kind: "responsive",
  },
];

const TYPE_LABEL: Record<MilestoneType, string> = {
  milestone: "里程碑",
  page: "页面",
  system: "设计体系",
  polish: "精修",
  refactor: "重构",
};

const TYPE_TONE: Record<MilestoneType, string> = {
  milestone: "bg-foreground/8 text-foreground/80",
  page: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  system: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  polish: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  refactor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
};

function formatTimelineDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleString("zh-CN", {
    ...(sameYear ? {} : { year: "numeric" }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shortenHomePath(fullPath: string, homeDir?: string): string {
  if (homeDir && fullPath.startsWith(homeDir)) {
    return `~${fullPath.slice(homeDir.length)}`;
  }
  return fullPath.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

export function WorkspaceSettingsView() {
  const { t } = useI18n();
  const {
    activeWorkspaceId,
    workspaces,
    workspaceInspection,
    workspaceResolvedDs,
    registryDesignSystems,
    busy,
    timeline,
    timelineBusy,
    acpSessions,
    systemInfo,
    workspaceSettingsSection,
    setWorkspaceSettingsSection,
    setWorkspaceSettingsOpen,
    bindDesignSystem,
    unbindDesignSystem,
    previewWorkspaceDsUpgrade,
    upgradeWorkspaceDesignSystem,
    createWorkspaceApp,
    updateWorkspaceApp,
    deleteWorkspaceApp,
    exportWorkspaceTokens,
    publishLocalDesignSystem,
    refreshRegistryDesignSystems,
    refreshWorkspaceResolvedDs,
    refreshTimeline,
    commitTimelineMilestone,
    restoreTimelineSnapshot,
    forkTimelineSnapshot,
  } = useWorkbenchStore();

  const activeWorkspace = useMemo(
    () => workspaces.find((item) => item.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );
  const boundRefs = useMemo(
    () => workspaceInspection?.manifest.designSystems ?? activeWorkspace?.designSystems ?? [],
    [workspaceInspection?.manifest.designSystems, activeWorkspace?.designSystems],
  );
  const workspaceApps: AppConfig[] = useMemo(
    () => workspaceInspection?.manifest.apps ?? activeWorkspace?.apps ?? [],
    [workspaceInspection?.manifest.apps, activeWorkspace?.apps],
  );
  const localDesignSystems = useMemo(
    () => workspaceResolvedDs?.localDesignSystems ?? [],
    [workspaceResolvedDs?.localDesignSystems],
  );
  const isTurnBusy = Object.values(acpSessions).some((s) => s.isRunning);

  const [selectedAppId, setSelectedAppId] = useState<string>("");
  const [addingApp, setAddingApp] = useState(false);
  const [newAppName, setNewAppName] = useState("");
  const [newAppTarget, setNewAppTarget] = useState<TargetPlatform>("web-desktop");
  const [editingAppName, setEditingAppName] = useState("");
  const [confirmDeleteApp, setConfirmDeleteApp] = useState<AppConfig | null>(null);

  const [exportFormat, setExportFormat] = useState<TokenExportFormat>("css");
  const [exportedCode, setExportedCode] = useState("");
  const [publishBump, setPublishBump] = useState<"patch" | "minor" | "major">("minor");
  const [publishChangelog, setPublishChangelog] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [generatingNotes, setGeneratingNotes] = useState(false);
  const [selectedLocalDsId, setSelectedLocalDsId] = useState("");
  const [updateStatusByDs, setUpdateStatusByDs] = useState<Record<string, DsUpdateStatus>>({});

  const [upgradeDialog, setUpgradeDialog] = useState<{
    dsId: string;
    dsName: string;
    currentVersion: string;
    targetVersion: string;
    availableVersions: string[];
  } | null>(null);
  const [upgradePreview, setUpgradePreview] = useState<WorkspaceUpgradePreview | null>(null);
  const [upgradePreviewLoading, setUpgradePreviewLoading] = useState(false);
  const [upgradePreviewError, setUpgradePreviewError] = useState<string | null>(null);
  const [confirmUnbindDs, setConfirmUnbindDs] = useState<{ id: string; name: string } | null>(null);

  const [confirmEntry, setConfirmEntry] = useState<TimelineEntry | null>(null);
  const [busyEntryRef, setBusyEntryRef] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"restore" | "fork" | "commit" | null>(null);
  const [commitTitle, setCommitTitle] = useState("");
  const [commitSummary, setCommitSummary] = useState("");
  const [commitType, setCommitType] = useState<MilestoneType>("milestone");
  const [generatingSummary, setGeneratingSummary] = useState(false);

  useEffect(() => {
    void refreshRegistryDesignSystems();
    if (activeWorkspaceId) {
      void refreshWorkspaceResolvedDs();
    }
    void refreshTimeline();
  }, [
    activeWorkspaceId,
    refreshRegistryDesignSystems,
    refreshWorkspaceResolvedDs,
    refreshTimeline,
  ]);

  const activeApp = useMemo(
    () => workspaceApps.find((a) => a.id === selectedAppId) ?? workspaceApps[0] ?? null,
    [workspaceApps, selectedAppId],
  );

  useEffect(() => {
    if (activeApp) {
      setSelectedAppId(activeApp.id);
      setEditingAppName(activeApp.name);
    }
  }, [activeApp]);

  useEffect(() => {
    const localIds = localDesignSystems.map((ds) => ds.id);
    setSelectedLocalDsId((prev) => {
      if (prev && localIds.includes(prev)) return prev;
      const boundLocal = boundRefs.find((ref) => localIds.includes(ref.id));
      return boundLocal?.id ?? localIds[0] ?? "";
    });
  }, [localDesignSystems, boundRefs]);

  // Silent update detection for bound external Design Systems (no toast).
  useEffect(() => {
    if (boundRefs.length === 0) return;
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        boundRefs.map(async (ref) => {
          try {
            const status = await window.murasaki.registry.checkUpdateStatus(ref.id, ref.version);
            return [ref.id, status] as const;
          } catch {
            return null;
          }
        }),
      );
      if (cancelled) return;
      setUpdateStatusByDs((prev) => {
        const next = { ...prev };
        for (const entry of entries) {
          if (entry) next[entry[0]] = entry[1];
        }
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [boundRefs]);

  useEffect(() => {
    if (workspaceSettingsSection !== "export" || !activeWorkspaceId) return;
    let cancelled = false;
    void exportWorkspaceTokens(exportFormat)
      .then((code) => {
        if (!cancelled) setExportedCode(code);
      })
      .catch((err) => {
        if (!cancelled) {
          setExportedCode("");
          toast.error(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceSettingsSection, exportFormat, activeWorkspaceId, exportWorkspaceTokens]);

  useEffect(() => {
    if (!upgradeDialog || !activeWorkspaceId || !upgradeDialog.targetVersion) {
      setUpgradePreview(null);
      setUpgradePreviewError(null);
      return;
    }
    let cancelled = false;
    setUpgradePreviewLoading(true);
    setUpgradePreviewError(null);
    void previewWorkspaceDsUpgrade(
      activeWorkspaceId,
      upgradeDialog.dsId,
      upgradeDialog.targetVersion,
    )
      .then((res) => {
        if (!cancelled) setUpgradePreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setUpgradePreview(null);
          setUpgradePreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setUpgradePreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [upgradeDialog, activeWorkspaceId, previewWorkspaceDsUpgrade]);

  const availableDsOptions = useMemo(() => {
    const out: Array<{ id: string; label: string; kind: "external" | "local"; version?: string }> =
      [];
    for (const ref of boundRefs) {
      const upstream = registryDesignSystems.find((d) => d.dsId === ref.id);
      out.push({
        id: ref.id,
        label: upstream?.name ?? ref.id,
        kind: "external",
        version: ref.version,
      });
    }
    for (const localDs of localDesignSystems) {
      if (!out.some((o) => o.id === localDs.id)) {
        out.push({
          id: localDs.id,
          label: localDs.name || localDs.id,
          kind: "local",
        });
      }
    }
    return out;
  }, [boundRefs, registryDesignSystems, localDesignSystems]);

  const handleToggleAppTarget = (app: AppConfig, targetId: TargetPlatform) => {
    if (!activeWorkspaceId) return;
    const exists = app.targets.includes(targetId);
    if (exists && app.targets.length <= 1) {
      toast.error("每个应用至少保留一个目标端");
      return;
    }
    const next = exists ? app.targets.filter((t) => t !== targetId) : [...app.targets, targetId];
    void updateWorkspaceApp(activeWorkspaceId, app.id, { targets: next });
  };

  const handleToggleAppDs = (app: AppConfig, targetDsId: string) => {
    if (!activeWorkspaceId) return;
    const exists = app.designSystems.includes(targetDsId);
    const next = exists
      ? app.designSystems.filter((id) => id !== targetDsId)
      : [...app.designSystems, targetDsId];
    void updateWorkspaceApp(activeWorkspaceId, app.id, { designSystems: next });
  };

  const handleCreateApp = async () => {
    if (!activeWorkspaceId || !newAppName.trim()) return;
    const ok = await createWorkspaceApp(activeWorkspaceId, {
      name: newAppName.trim(),
      targets: [newAppTarget],
      designSystems: [],
    });
    if (ok) {
      setNewAppName("");
      setAddingApp(false);
      toast.success("已新增应用");
    }
  };

  const handleRenameAppBlur = () => {
    if (!activeWorkspaceId || !activeApp) return;
    const trimmed = editingAppName.trim();
    if (!trimmed || trimmed === activeApp.name) {
      setEditingAppName(activeApp.name);
      return;
    }
    void updateWorkspaceApp(activeWorkspaceId, activeApp.id, { name: trimmed });
  };

  const handleGenerateTimelineSummary = async () => {
    if (!activeWorkspaceId || generatingSummary) return;
    setGeneratingSummary(true);
    try {
      const res = await window.murasaki.timeline.generateSummary(activeWorkspaceId);
      if (res) {
        setCommitTitle(res.title);
        setCommitSummary(res.summary);
        if (res.type) setCommitType(res.type);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingSummary(false);
    }
  };

  const handleCommit = async () => {
    if (busyAction) return;
    const trimmedTitle = commitTitle.trim() || "更新设计稿";
    setBusyAction("commit");
    try {
      const ok = await commitTimelineMilestone({
        title: trimmedTitle,
        summary: commitSummary.trim(),
        type: commitType,
      });
      if (ok) {
        setCommitTitle("");
        setCommitSummary("");
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmEntry) return;
    setBusyEntryRef(confirmEntry.ref);
    setBusyAction("restore");
    try {
      await restoreTimelineSnapshot(confirmEntry.ref);
      setConfirmEntry(null);
    } finally {
      setBusyAction(null);
      setBusyEntryRef(null);
    }
  };

  const handleFork = async (entry: TimelineEntry) => {
    if (busyAction) return;
    setBusyEntryRef(entry.ref);
    setBusyAction("fork");
    try {
      const ok = await forkTimelineSnapshot(entry.ref);
      if (ok) {
        setWorkspaceSettingsOpen(false);
      }
    } finally {
      setBusyAction(null);
      setBusyEntryRef(null);
    }
  };

  const navItems: Array<{
    id: WorkspaceSettingsSection;
    label: string;
    icon: typeof SlidersHorizontalIcon;
  }> = [
    { id: "general", label: t("workspaceSettings.navGeneral"), icon: SlidersHorizontalIcon },
    { id: "apps", label: t("workspaceSettings.tabApps"), icon: LayoutGridIcon },
    { id: "design-systems", label: t("workspaceSettings.tabOverview"), icon: BookOpenIcon },
    { id: "publish", label: t("workspaceSettings.tabPublish"), icon: UploadCloudIcon },
    { id: "export", label: t("workspaceSettings.tabExport"), icon: CopyIcon },
    { id: "timeline", label: t("workspaceSettings.navTimeline"), icon: HistoryIcon },
  ];

  const assetsCount = workspaceResolvedDs?.assets.length ?? 0;
  const tokenCount = workspaceResolvedDs
    ? Object.keys(workspaceResolvedDs.snapshot.tokens ?? {}).length
    : 0;
  const workspacePath = workspaceInspection?.sandboxPath ?? activeWorkspace?.sandboxPath ?? "";
  const workspaceName =
    workspaceInspection?.manifest.name ?? activeWorkspace?.name ?? activeWorkspaceId ?? "";
  const workspaceDescription =
    workspaceInspection?.manifest.description ?? activeWorkspace?.description ?? "";
  const workspaceIdValue = workspaceInspection?.manifest.id ?? activeWorkspaceId ?? "";
  const workspaceCreatedAt =
    workspaceInspection?.manifest.createdAt ?? activeWorkspace?.createdAt ?? "";
  const milestones = timeline?.milestones ?? [];

  return (
    <>
      <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
        {/* Left Navigation Rail */}
        <aside className="flex w-[210px] shrink-0 flex-col bg-background px-3 py-4">
          <div className="px-2.5 pb-3 text-[15px] font-semibold tracking-tight text-foreground">
            {t("workspaceSettings.title")}
          </div>
          <nav className="flex flex-col gap-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = workspaceSettingsSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setWorkspaceSettingsSection(item.id)}
                  className={cn(
                    "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors",
                    active
                      ? "bg-accent font-semibold text-foreground"
                      : "font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {item.id === "timeline" && timeline?.hasUncommittedChanges && (
                    <span className="ml-auto size-1.5 shrink-0 rounded-full bg-amber-500" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex-1" />

          <div className="min-w-0 px-2.5 pt-4">
            <div className="text-[10px] font-semibold tracking-wider text-muted-foreground/75 uppercase">
              当前工作区
            </div>
            <div
              title={workspacePath}
              className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
            >
              {workspaceIdValue || "-"}
            </div>
          </div>
        </aside>

        {/* Scrollable Right Content Pane */}
        <main className="studio-panel mb-2 mr-2 min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[820px] px-10 py-8 pb-16">
            {workspaceSettingsSection === "general" && (
              <>
                <PageHead
                  title={t("workspaceSettings.navGeneral")}
                  desc={t("workspaceSettings.generalDesc")}
                />
                {activeWorkspaceId ? (
                  <div className="flex flex-col gap-5">
                    <SetCard className="py-1.5">
                      <ConfigRow label="工作区名称">
                        <span className="text-[13px] font-medium text-foreground">
                          {workspaceName}
                        </span>
                      </ConfigRow>
                      <ConfigRow label="描述">
                        <span className="block max-w-md text-right text-xs leading-relaxed text-muted-foreground">
                          {workspaceDescription || "暂无描述"}
                        </span>
                      </ConfigRow>
                      <ConfigRow label="工作区 ID">
                        <code className="rounded-md bg-muted/70 px-2.5 py-1 font-mono text-xs text-foreground">
                          {workspaceIdValue}
                        </code>
                      </ConfigRow>
                      <ConfigRow label="工作区路径" isLast>
                        <code
                          title={workspacePath}
                          className="block max-w-sm truncate rounded-md bg-muted/70 px-2.5 py-1 font-mono text-xs text-foreground"
                        >
                          {workspacePath
                            ? shortenHomePath(workspacePath, systemInfo?.homeDir)
                            : "-"}
                        </code>
                      </ConfigRow>
                    </SetCard>

                    <SetCard className="py-1.5">
                      <ConfigRow label="创建时间">
                        <span className="font-mono text-xs text-muted-foreground">
                          {workspaceCreatedAt ? formatTimelineDate(workspaceCreatedAt) : "-"}
                        </span>
                      </ConfigRow>
                      <ConfigRow label="应用与设计体系">
                        <span className="text-xs text-muted-foreground">
                          {workspaceApps.length} 个应用 · {boundRefs.length} 个上游设计体系 ·{" "}
                          {localDesignSystems.length} 个本地设计体系
                        </span>
                      </ConfigRow>
                      <ConfigRow label="设计资产与 Tokens" isLast>
                        <span className="font-mono text-xs text-muted-foreground">
                          {assetsCount} 资产 · {tokenCount} 分组 Tokens
                        </span>
                      </ConfigRow>
                    </SetCard>
                  </div>
                ) : (
                  <div className="rounded-xl border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">
                    请先打开一个工作区。
                  </div>
                )}
              </>
            )}

            {workspaceSettingsSection === "apps" && (
              <>
                <PageHead
                  title={t("workspaceSettings.tabApps")}
                  desc={t("workspaceSettings.appsDesc")}
                  actions={
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setAddingApp((prev) => !prev)}
                    >
                      <PlusIcon data-icon="inline-start" />
                      <span>新增应用</span>
                    </Button>
                  }
                />
                {activeWorkspaceId ? (
                  <div className="flex flex-col gap-5">
                    <SetCard>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {workspaceApps.map((app) => {
                          const isSelected = activeApp?.id === app.id;
                          return (
                            <button
                              key={app.id}
                              type="button"
                              onClick={() => setSelectedAppId(app.id)}
                              className={cn(
                                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
                                isSelected
                                  ? "border-primary/60 bg-primary/8 font-medium text-foreground"
                                  : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                              )}
                            >
                              <span>{app.name}</span>
                              <span className="font-mono text-[10px] opacity-65">{app.id}</span>
                            </button>
                          );
                        })}
                        {workspaceApps.length === 0 && (
                          <span className="text-xs text-muted-foreground">
                            当前工作区还没有应用（apps: []）。
                          </span>
                        )}
                      </div>

                      {addingApp && (
                        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2.5">
                          <Input
                            value={newAppName}
                            onChange={(e) => setNewAppName(e.target.value)}
                            placeholder="应用名称（如 iOS 端、Watch 端）"
                            className="h-8 min-w-40 flex-1 bg-background text-xs"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleCreateApp();
                            }}
                          />
                          <Select
                            value={newAppTarget}
                            onValueChange={(v) => setNewAppTarget(v as TargetPlatform)}
                          >
                            <SelectTrigger size="sm" className="h-8 w-40 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                {TARGET_PLATFORM_OPTIONS.map((opt) => (
                                  <SelectItem key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                          <Button
                            size="xs"
                            disabled={busy || !newAppName.trim()}
                            onClick={() => void handleCreateApp()}
                            className="h-8"
                          >
                            创建
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              setAddingApp(false);
                              setNewAppName("");
                            }}
                            className="h-8"
                          >
                            取消
                          </Button>
                        </div>
                      )}
                    </SetCard>

                    {activeApp ? (
                      <SetCard className="flex flex-col gap-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="shrink-0 text-muted-foreground">应用名称</span>
                            <Input
                              value={editingAppName}
                              onChange={(e) => setEditingAppName(e.target.value)}
                              onBlur={handleRenameAppBlur}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                              }}
                              className="h-8 max-w-60 text-xs"
                            />
                            <span className="font-mono text-[11px] text-muted-foreground">
                              apps/{activeApp.id}/
                            </span>
                          </div>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            title="删除应用"
                            onClick={() => setConfirmDeleteApp(activeApp)}
                            className="h-8 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2Icon className="size-3" />
                            <span>删除</span>
                          </Button>
                        </div>

                        <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
                          <span className="font-medium text-foreground">
                            目标端（聚焦预览外壳范围）
                          </span>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {TARGET_PLATFORM_OPTIONS.map((opt) => {
                              const active = activeApp.targets.includes(opt.id);
                              const Icon =
                                opt.kind === "mobile"
                                  ? SmartphoneIcon
                                  : opt.kind === "tablet"
                                    ? TabletIcon
                                    : opt.kind === "watch"
                                      ? WatchIcon
                                      : opt.kind === "responsive"
                                        ? LayoutGridIcon
                                        : MonitorIcon;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggleAppTarget(activeApp, opt.id)}
                                  className={cn(
                                    "flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                                    active
                                      ? "border-primary/60 bg-primary/5 text-foreground"
                                      : "border-border bg-background text-foreground/85 hover:bg-muted/50",
                                  )}
                                >
                                  <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="truncate font-medium">{opt.label}</span>
                                      {active && (
                                        <CheckIcon className="size-3 shrink-0 text-primary" />
                                      )}
                                    </div>
                                    <div className="truncate text-[10.5px] text-muted-foreground">
                                      {opt.desc}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">显式绑定的设计体系</span>
                            <span className="text-[10.5px] text-muted-foreground">
                              未勾选则不应用任何设计体系 Token
                            </span>
                          </div>
                          {availableDsOptions.length === 0 ? (
                            <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-3 text-center text-[11px] text-muted-foreground">
                              工作区暂无可用设计体系，可先在「设计体系」中绑定上游设计体系或沉淀本地设计体系。
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {availableDsOptions.map((opt) => {
                                const checked = activeApp.designSystems.includes(opt.id);
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleAppDs(activeApp, opt.id)}
                                    className={cn(
                                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors",
                                      checked
                                        ? "border-primary/60 bg-primary/8 font-medium text-foreground"
                                        : "border-border bg-background text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                                    )}
                                  >
                                    {checked && <CheckIcon className="size-3 text-primary" />}
                                    <span>{opt.label}</span>
                                    <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                                      {opt.kind === "local" ? "本地" : `v${opt.version ?? ""}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </SetCard>
                    ) : (
                      <SetCard className="text-center text-sm text-muted-foreground">
                        当前工作区还没有应用（apps: []）。可在上方新增应用，或直接在对话中让 AI
                        按意图创建 apps/ 页面。
                      </SetCard>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">
                    请先打开一个工作区。
                  </div>
                )}
              </>
            )}

            {workspaceSettingsSection === "design-systems" && (
              <>
                <PageHead
                  title={t("workspaceSettings.tabOverview")}
                  desc={t("workspaceSettings.designSystemsDesc")}
                  actions={
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {assetsCount} 资产 · {tokenCount} 分组 Tokens
                    </span>
                  }
                />
                {activeWorkspaceId ? (
                  <div className="flex flex-col gap-5">
                    <SetCard>
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-medium text-foreground">
                          已绑定的上游设计体系
                        </span>
                        {registryDesignSystems.some(
                          (ds) => !boundRefs.some((ref) => ref.id === ds.dsId),
                        ) ? (
                          <DesignSystemPicker
                            designSystems={registryDesignSystems}
                            excludeIds={boundRefs.map((r) => r.id)}
                            value={null}
                            onChange={(next) => {
                              if (next) {
                                void bindDesignSystem(activeWorkspaceId, next.id, next.version);
                              }
                            }}
                            placeholder={t("ds.bindDsAction")}
                            triggerClassName="h-8 min-w-0"
                            disabled={busy}
                          />
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            暂无更多已发布设计体系可绑定
                          </span>
                        )}
                      </div>

                      {boundRefs.length === 0 ? (
                        <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-6 text-center text-xs leading-relaxed text-muted-foreground">
                          当前工作区未绑定外部设计体系，可随时点击右上角绑定全局 Registry
                          中的已发布版本，或在 design-systems/&lt;dsId&gt;/ 中沉淀本地设计体系。
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {boundRefs.map((ref) => {
                            const upstream = registryDesignSystems.find((d) => d.dsId === ref.id);
                            const versions = upstream?.versions ?? [];
                            const status = updateStatusByDs[ref.id];
                            const targetLatest = status?.latestVersion ?? versions[0];
                            const otherVersions = versions.filter((v) => v !== ref.version);
                            const swatch = upstream?.previewColors?.[0];
                            return (
                              <div
                                key={ref.id}
                                className="flex items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2.5"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  {swatch && (
                                    <span
                                      style={{ backgroundColor: swatch }}
                                      className="size-2.5 shrink-0 rounded-full ring-1 ring-border"
                                    />
                                  )}
                                  <span className="truncate text-[13px] font-medium text-foreground">
                                    {upstream?.name ?? ref.id}
                                  </span>
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    v{ref.version}
                                  </span>
                                  {status?.hasUpdate && (
                                    <span
                                      data-ds-update-badge={ref.id}
                                      className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                                    >
                                      有新版本
                                    </span>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {(status?.hasUpdate || otherVersions.length > 0) && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        setUpgradeDialog({
                                          dsId: ref.id,
                                          dsName: upstream?.name ?? ref.id,
                                          currentVersion: ref.version,
                                          targetVersion:
                                            status?.hasUpdate && targetLatest
                                              ? targetLatest
                                              : (otherVersions[0] ?? ref.version),
                                          availableVersions: otherVersions,
                                        })
                                      }
                                      className={cn(
                                        "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
                                        status?.hasUpdate
                                          ? "bg-primary/10 text-primary hover:bg-primary/20"
                                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                                      )}
                                    >
                                      {status?.hasUpdate && (
                                        <ArrowUpCircleIcon className="size-3" />
                                      )}
                                      <span>
                                        {status?.hasUpdate && targetLatest
                                          ? `升级至 v${targetLatest}`
                                          : "切换版本"}
                                      </span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    title={t("project.unbindDsAction")}
                                    onClick={() =>
                                      setConfirmUnbindDs({
                                        id: ref.id,
                                        name: upstream?.name ?? ref.id,
                                      })
                                    }
                                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                  >
                                    <XIcon className="size-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </SetCard>

                    <SetCard>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <span className="text-[13.5px] font-medium text-foreground">
                          工作区本地设计体系
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          design-systems/
                        </span>
                      </div>
                      {localDesignSystems.length === 0 ? (
                        <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-4 text-center text-xs text-muted-foreground">
                          当前工作区暂无本地 design-systems/* 目录，可在对话中沉淀一套设计体系。
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {localDesignSystems.map((localDs) => (
                            <span
                              key={localDs.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1 text-xs"
                            >
                              <BookOpenIcon className="size-3 text-muted-foreground" />
                              <span>{localDs.name || localDs.id}</span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {localDs.id}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </SetCard>
                  </div>
                ) : (
                  <div className="rounded-xl border bg-muted/20 px-4 py-6 text-sm text-muted-foreground">
                    请先打开一个工作区。
                  </div>
                )}
              </>
            )}

            {workspaceSettingsSection === "publish" && (
              <>
                <PageHead
                  title={t("workspaceSettings.tabPublish")}
                  desc={t("workspaceSettings.publishDesc")}
                />
                <SetCard className="flex flex-col gap-4 text-xs">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-muted-foreground">选择当前工作区本地设计体系</span>
                    {localDesignSystems.length === 0 ? (
                      <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-4 text-center text-muted-foreground">
                        当前工作区暂无本地 design-systems/* 目录，请先在对话中沉淀一套设计体系。
                      </div>
                    ) : (
                      <Select value={selectedLocalDsId} onValueChange={setSelectedLocalDsId}>
                        <SelectTrigger size="sm" className="h-9 w-full text-xs">
                          <SelectValue placeholder="选择本地设计体系" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {localDesignSystems.map((ds) => (
                              <SelectItem key={ds.id} value={ds.id} className="text-xs">
                                {ds.name || ds.id}（{ds.id}）
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">SemVer 递增级别</span>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      spacing={0}
                      value={publishBump}
                      onValueChange={(v) => {
                        if (v) setPublishBump(v as "patch" | "minor" | "major");
                      }}
                    >
                      <ToggleGroupItem value="patch" className="h-7 px-2.5 text-xs">
                        Patch
                      </ToggleGroupItem>
                      <ToggleGroupItem value="minor" className="h-7 px-2.5 text-xs">
                        Minor
                      </ToggleGroupItem>
                      <ToggleGroupItem value="major" className="h-7 px-2.5 text-xs">
                        Major
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">结构化发版说明</span>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={generatingNotes || !activeWorkspaceId || !selectedLocalDsId}
                        onClick={async () => {
                          if (!activeWorkspaceId || !selectedLocalDsId) return;
                          setGeneratingNotes(true);
                          try {
                            const res = await window.murasaki.workspace.previewLocalDsRelease(
                              activeWorkspaceId,
                              selectedLocalDsId,
                              publishBump,
                            );
                            setPublishChangelog(`${res.title}\n${res.notes}`.trim());
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          } finally {
                            setGeneratingNotes(false);
                          }
                        }}
                        className="h-6 gap-1 text-[11px]"
                      >
                        {generatingNotes ? (
                          <Loader2Icon className="size-3 animate-spin" />
                        ) : (
                          <SparklesIcon className="size-3" />
                        )}
                        <span>生成摘要</span>
                      </Button>
                    </div>
                    <Textarea
                      rows={4}
                      value={publishChangelog}
                      onChange={(e) => setPublishChangelog(e.target.value)}
                      placeholder="记录本次发版的 Token、组件或规范变更…"
                      className="min-h-24 resize-none text-xs"
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <Button
                      size="sm"
                      disabled={publishing || !activeWorkspaceId || !selectedLocalDsId}
                      onClick={async () => {
                        if (!activeWorkspaceId || !selectedLocalDsId) return;
                        setPublishing(true);
                        try {
                          const ok = await publishLocalDesignSystem(
                            activeWorkspaceId,
                            selectedLocalDsId,
                            {
                              bump: publishBump,
                              notes: publishChangelog.trim() || undefined,
                            },
                          );
                          if (ok) {
                            setPublishChangelog("");
                            await refreshWorkspaceResolvedDs();
                          }
                        } finally {
                          setPublishing(false);
                        }
                      }}
                    >
                      <UploadCloudIcon data-icon="inline-start" />
                      <span>{publishing ? "发布中…" : "确认发布"}</span>
                    </Button>
                  </div>
                </SetCard>
              </>
            )}

            {workspaceSettingsSection === "export" && (
              <>
                <PageHead
                  title={t("workspaceSettings.tabExport")}
                  desc={t("workspaceSettings.exportDesc")}
                />
                <SetCard className="flex min-w-0 flex-col gap-3">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      spacing={0}
                      value={exportFormat}
                      onValueChange={(v) => {
                        if (v) setExportFormat(v as TokenExportFormat);
                      }}
                    >
                      {TOKEN_EXPORT_FORMATS.map((fmt) => (
                        <ToggleGroupItem key={fmt} value={fmt}>
                          {fmt}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(exportedCode);
                        toast.success("已复制 Tokens");
                      }}
                    >
                      <CopyIcon data-icon="inline-start" /> {t("common.copy")}
                    </Button>
                  </div>
                  <div className="max-h-[420px] w-full min-w-0 overflow-auto rounded-lg border bg-muted/40 p-3.5">
                    <pre
                      data-selectable="true"
                      className="font-mono text-[11px] leading-relaxed select-text"
                    >
                      {exportedCode || "/* 暂无可导出的 Tokens */"}
                    </pre>
                  </div>
                </SetCard>
              </>
            )}

            {workspaceSettingsSection === "timeline" && (
              <>
                <PageHead
                  title={t("workspaceSettings.navTimeline")}
                  desc={t("workspaceSettings.timelineDesc")}
                  actions={
                    <>
                      {timeline && (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium",
                            timeline.hasUncommittedChanges
                              ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                          )}
                        >
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              timeline.hasUncommittedChanges ? "bg-amber-500" : "bg-emerald-500",
                            )}
                          />
                          {timeline.hasUncommittedChanges
                            ? `${timeline.changedFiles.length} 处未定稿`
                            : "已定稿"}
                        </span>
                      )}
                      {isTurnBusy && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                          <Loader2Icon className="size-3 animate-spin" />
                          <span>运行中</span>
                        </span>
                      )}
                    </>
                  }
                />

                <div className="flex flex-col gap-5">
                  {timeline?.hasUncommittedChanges && (
                    <SetCard className="flex flex-col gap-2.5 border-amber-500/30 bg-amber-500/5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">
                          当前有 {timeline.changedFiles.length} 处未定稿变更
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={generatingSummary || isTurnBusy || busyAction !== null}
                          onClick={() => void handleGenerateTimelineSummary()}
                          className="h-6 gap-1 text-[11px]"
                        >
                          {generatingSummary ? (
                            <Loader2Icon className="size-3 animate-spin" />
                          ) : (
                            <SparklesIcon className="size-3" />
                          )}
                          <span>{generatingSummary ? "生成中…" : "生成摘要"}</span>
                        </Button>
                      </div>
                      <Input
                        value={commitTitle}
                        onChange={(e) => setCommitTitle(e.target.value)}
                        placeholder="本次定稿标题（可点击生成摘要）"
                        className="h-8 bg-background text-xs"
                      />
                      <Textarea
                        rows={2}
                        value={commitSummary}
                        onChange={(e) => setCommitSummary(e.target.value)}
                        placeholder="结构化变更说明（可选）"
                        className="min-h-14 resize-none bg-background text-xs"
                      />
                      <div className="flex justify-end">
                        <Button
                          size="xs"
                          disabled={isTurnBusy || busyAction !== null}
                          onClick={() => void handleCommit()}
                        >
                          {busyAction === "commit" ? "定稿中…" : "确认定稿"}
                        </Button>
                      </div>
                    </SetCard>
                  )}

                  <SetCard className="p-0">
                    <div className="px-6 py-6">
                      {timelineBusy && milestones.length === 0 ? (
                        <div className="space-y-6">
                          {[0, 1, 2].map((i) => (
                            <div key={i} className="flex gap-4">
                              <div className="mt-1 size-4 shrink-0 animate-pulse rounded-full bg-muted" />
                              <div className="flex-1 space-y-2.5">
                                <div className="h-4 w-28 animate-pulse rounded bg-muted" />
                                <div className="h-4 w-3/4 animate-pulse rounded bg-muted/80" />
                                <div className="h-3 w-full animate-pulse rounded bg-muted/60" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : milestones.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-center">
                          <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-muted/70 text-muted-foreground">
                            <HistoryIcon className="size-4.5" />
                          </span>
                          <p className="text-[13px] font-medium text-foreground">暂无定稿里程碑</p>
                          <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-muted-foreground">
                            完成一轮设计后，在对话中确认定稿，每次演进都会沉淀为清晰的变更记录。
                          </p>
                        </div>
                      ) : (
                        <ol className="relative flex flex-col">
                          {milestones.map((entry, idx) => {
                            const isHead = idx === 0 && !timeline?.hasUncommittedChanges;
                            const isLast = idx === milestones.length - 1;
                            const typeKey = entry.type ?? "milestone";
                            const isEntryForking =
                              busyAction === "fork" && busyEntryRef === entry.ref;

                            return (
                              <li key={entry.sha} className="group relative flex gap-4">
                                {/* Left Editorial Rail */}
                                <div className="flex flex-col items-center" aria-hidden="true">
                                  <div className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                                    <span
                                      className={cn(
                                        "flex size-4 items-center justify-center rounded-full",
                                        isHead ? "bg-emerald-500/20" : "bg-foreground/10",
                                      )}
                                    >
                                      <span
                                        className={cn(
                                          "size-2 rounded-full",
                                          isHead ? "bg-emerald-500" : "bg-foreground/45",
                                        )}
                                      />
                                    </span>
                                  </div>
                                  {!isLast && <span className="mt-1.5 w-px flex-1 bg-border/80" />}
                                </div>

                                {/* Right Changelog Entry */}
                                <div className={cn("min-w-0 flex-1", isLast ? "pb-2" : "pb-8")}>
                                  {/* Meta Row */}
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={cn(
                                          "inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium",
                                          TYPE_TONE[typeKey],
                                        )}
                                      >
                                        {TYPE_LABEL[typeKey]}
                                      </span>
                                      {isHead && (
                                        <span className="inline-flex h-5 items-center rounded-md bg-emerald-500/10 px-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                          当前版本
                                        </span>
                                      )}
                                    </div>
                                    <time className="tabular-nums text-[11.5px] text-muted-foreground">
                                      {formatTimelineDate(entry.createdAt)}
                                    </time>
                                  </div>

                                  {/* Title */}
                                  <h3 className="mt-2 text-[14px] leading-snug font-semibold tracking-tight text-foreground">
                                    {entry.title}
                                  </h3>

                                  {/* Markdown Summary */}
                                  {entry.summary && (
                                    <div className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                                      <ChatMarkdown
                                        content={entry.summary}
                                        className="space-y-1.5 text-[12.5px] leading-relaxed text-muted-foreground [&_li]:my-0.5 [&_p]:my-0 [&_ul]:my-1 [&_ul]:pl-4"
                                      />
                                    </div>
                                  )}

                                  {/* Pages & Design System Updates */}
                                  {(entry.pages.length > 0 || entry.systemUpdates.length > 0) && (
                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                      {entry.pages.map((p) => (
                                        <span
                                          key={`p-${p}`}
                                          className="inline-flex items-center rounded-md border border-border/70 bg-muted/40 px-2 py-0.5 text-[11px] text-foreground/80"
                                        >
                                          {p}
                                        </span>
                                      ))}
                                      {entry.systemUpdates.map((s) => (
                                        <span
                                          key={`s-${s}`}
                                          className="inline-flex items-center gap-1 rounded-md border border-violet-500/20 bg-violet-500/8 px-2 py-0.5 text-[11px] text-violet-700 dark:text-violet-300"
                                        >
                                          <SparklesIcon className="size-2.5" />
                                          {s}
                                        </span>
                                      ))}
                                    </div>
                                  )}

                                  {/* Quiet Action Row */}
                                  <div className="mt-3 flex items-center gap-1">
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      className="h-6 gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                      disabled={isTurnBusy || busyAction !== null}
                                      onClick={() => void handleFork(entry)}
                                    >
                                      {isEntryForking ? (
                                        <Loader2Icon className="size-3 animate-spin" />
                                      ) : (
                                        <CopyPlusIcon className="size-3" />
                                      )}
                                      <span>{isEntryForking ? "分叉中…" : "分叉副本"}</span>
                                    </Button>
                                    {!isHead && (
                                      <Button
                                        variant="ghost"
                                        size="xs"
                                        className="h-6 gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
                                        disabled={isTurnBusy || busyAction !== null}
                                        onClick={() => setConfirmEntry(entry)}
                                      >
                                        <RotateCcwIcon className="size-3" />
                                        <span>回退到此版本</span>
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </div>
                  </SetCard>
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      {/* Upgrade / Switch Bound Design System Version Modal */}
      <Dialog
        open={Boolean(upgradeDialog)}
        onOpenChange={(isOpen) => !isOpen && setUpgradeDialog(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t("ds.upgradeModalTitle", { name: upgradeDialog?.dsName ?? "" })}
            </DialogTitle>
            <DialogDescription>
              {t("ds.upgradeModalDesc", {
                current: upgradeDialog?.currentVersion ?? "",
                target: upgradeDialog?.targetVersion ?? "",
              })}
            </DialogDescription>
          </DialogHeader>

          {upgradeDialog && (
            <div className="flex flex-col gap-4 text-xs">
              <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 px-3 py-2">
                <span className="text-muted-foreground">{t("ds.upgradeTargetLabel")}</span>
                <Select
                  value={upgradeDialog.targetVersion}
                  onValueChange={(nextVer) =>
                    setUpgradeDialog((prev) => (prev ? { ...prev, targetVersion: nextVer } : null))
                  }
                >
                  <SelectTrigger size="sm" className="h-7 w-36 font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {Array.from(
                        new Set([...upgradeDialog.availableVersions, upgradeDialog.targetVersion]),
                      ).map((ver) => (
                        <SelectItem key={ver} value={ver} className="font-mono text-xs">
                          v{ver}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              {upgradePreviewLoading ? (
                <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>{t("common.loading")}</span>
                </div>
              ) : upgradePreviewError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-destructive">
                  {upgradePreviewError}
                </div>
              ) : upgradePreview ? (
                <div className="grid grid-cols-4 gap-2">
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.navTokens")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.tokens.added.length} / ~
                      {upgradePreview.diff.tokens.changed.length} / -
                      {upgradePreview.diff.tokens.removed.length}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.diffAssets")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.assets.added.length} / ~
                      {upgradePreview.diff.assets.changed.length} / -
                      {upgradePreview.diff.assets.removed.length}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.diffDdrs")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.ddrs.added.length} / ~
                      {upgradePreview.diff.ddrs.changed.length} / -
                      {upgradePreview.diff.ddrs.removed.length}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      {t("ds.recommendedBump")}
                    </div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      {upgradePreview.diff.recommendedBump}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setUpgradeDialog(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={busy || !upgradeDialog || !activeWorkspaceId || upgradePreviewLoading}
              onClick={async () => {
                if (!upgradeDialog || !activeWorkspaceId) return;
                const res = await upgradeWorkspaceDesignSystem(
                  activeWorkspaceId,
                  upgradeDialog.dsId,
                  upgradeDialog.targetVersion,
                );
                if (res) {
                  await refreshWorkspaceResolvedDs();
                  setUpgradeDialog(null);
                }
              }}
            >
              {t("ds.upgradeConfirmBtn")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Unbind DS */}
      <AlertDialog
        open={Boolean(confirmUnbindDs)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setConfirmUnbindDs(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("ds.confirmUnbindTitle", { name: confirmUnbindDs?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("ds.confirmUnbindDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!confirmUnbindDs) return;
                const targetId = confirmUnbindDs.id;
                setConfirmUnbindDs(null);
                void unbindDesignSystem(targetId);
              }}
            >
              {t("ds.confirmUnbindAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Delete App */}
      <AlertDialog
        open={Boolean(confirmDeleteApp)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setConfirmDeleteApp(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>删除应用「{confirmDeleteApp?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              将从 workspace.json 移除该应用配置，并清理 canvas.json 中指向它的 appId
              归属（源码目录不会自动删除）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!confirmDeleteApp || !activeWorkspaceId) return;
                const targetId = confirmDeleteApp.id;
                setConfirmDeleteApp(null);
                void deleteWorkspaceApp(activeWorkspaceId, targetId);
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirm Restore Timeline Snapshot */}
      <AlertDialog
        open={Boolean(confirmEntry)}
        onOpenChange={(next) => {
          if (!next && busyAction === null) setConfirmEntry(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认回退到此里程碑？</AlertDialogTitle>
            <AlertDialogDescription>
              即将将当前工作区直接回退到「{confirmEntry?.title}
              」，该节点之后的所有改动与未定稿内容将被丢弃且不可恢复。如需保留当前进度，请先使用「分叉副本」。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyAction !== null}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busyAction !== null}
              onClick={() => void handleConfirmRestore()}
            >
              {busyAction === "restore" ? "正在回退…" : "确认回退"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
