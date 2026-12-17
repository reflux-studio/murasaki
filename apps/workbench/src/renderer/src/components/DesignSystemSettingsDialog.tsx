import {
  ArrowUpCircleIcon,
  BookOpenIcon,
  CheckIcon,
  CopyIcon,
  LayoutGridIcon,
  Loader2Icon,
  MonitorIcon,
  PlusIcon,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type {
  AppConfig,
  ProjectUpgradePreview,
  TargetPlatform,
  TokenExportFormat,
} from "../../../shared/ipc-types";

interface DesignSystemSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type SettingsTab = "overview" | "apps" | "publish" | "export";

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

export function DesignSystemSettingsDialog({
  open,
  onOpenChange,
}: DesignSystemSettingsDialogProps) {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    selectedDsId,
    projects,
    designSystems,
    dsInspection,
    projectInspection,
    projectResolvedDs,
    busy,
    exportTokens,
    exportProjectTokens,
    refreshDesignSystem,
    refreshProjectResolvedDs,
    bindProjectDesignSystem,
    unbindProjectDesignSystem,
    previewProjectDsUpgrade,
    upgradeProjectDesignSystem,
    createProjectApp,
    updateProjectApp,
    deleteProjectApp,
  } = useWorkbenchStore();

  const isProjectMode = workspaceMode === "project";
  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const projectApps: AppConfig[] = useMemo(
    () => projectInspection?.manifest.apps ?? activeProject?.apps ?? [],
    [projectInspection?.manifest.apps, activeProject?.apps],
  );
  const dsId = isProjectMode ? selectedProjectId : (dsInspection?.id ?? selectedDsId);

  const [activeTab, setActiveTab] = useState<SettingsTab>("overview");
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

  const [upgradeDialog, setUpgradeDialog] = useState<{
    dsId: string;
    dsName: string;
    currentVersion: string;
    targetVersion: string;
    availableVersions: string[];
  } | null>(null);
  const [upgradePreview, setUpgradePreview] = useState<ProjectUpgradePreview | null>(null);
  const [upgradePreviewLoading, setUpgradePreviewLoading] = useState(false);
  const [upgradePreviewError, setUpgradePreviewError] = useState<string | null>(null);
  const [confirmUnbindDs, setConfirmUnbindDs] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!isProjectMode && activeTab === "apps") {
      setActiveTab("overview");
    }
  }, [isProjectMode, activeTab]);

  const activeApp = useMemo(
    () => projectApps.find((a) => a.id === selectedAppId) ?? projectApps[0] ?? null,
    [projectApps, selectedAppId],
  );

  useEffect(() => {
    if (activeApp) {
      setSelectedAppId(activeApp.id);
      setEditingAppName(activeApp.name);
    }
  }, [activeApp]);

  useEffect(() => {
    if (!open || activeTab !== "export") return;
    const runExport = isProjectMode ? exportProjectTokens : exportTokens;
    void runExport(exportFormat)
      .then((code) => setExportedCode(code))
      .catch(() => setExportedCode(""));
  }, [open, activeTab, exportFormat, isProjectMode, exportProjectTokens, exportTokens]);

  useEffect(() => {
    if (!upgradeDialog || !selectedProjectId || !upgradeDialog.targetVersion) {
      setUpgradePreview(null);
      setUpgradePreviewError(null);
      return;
    }
    let cancelled = false;
    setUpgradePreviewLoading(true);
    setUpgradePreviewError(null);
    void previewProjectDsUpgrade(selectedProjectId, upgradeDialog.targetVersion, upgradeDialog.dsId)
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
  }, [upgradeDialog, selectedProjectId, previewProjectDsUpgrade]);

  const componentCount = isProjectMode
    ? (projectResolvedDs?.components.length ?? 0)
    : (dsInspection?.snapshot.components.length ?? 0);
  const motionCount = isProjectMode
    ? (projectResolvedDs?.motions.length ?? 0)
    : (dsInspection?.snapshot.motions?.length ?? 0);

  // All selectable DS candidates for per-App explicit binding (external bound + local design-systems/<dsId>/)
  const availableDsOptions = useMemo(() => {
    const out: Array<{ id: string; label: string; kind: "external" | "local"; version?: string }> =
      [];
    for (const ref of activeProject?.designSystems ?? []) {
      const upstream = designSystems.find((d) => d.id === ref.id);
      out.push({
        id: ref.id,
        label: upstream?.name ?? ref.id,
        kind: "external",
        version: ref.version,
      });
    }
    for (const localDs of projectResolvedDs?.localDesignSystems ?? []) {
      if (!out.some((o) => o.id === localDs.id)) {
        out.push({
          id: localDs.id,
          label: localDs.name || localDs.id,
          kind: "local",
        });
      }
    }
    return out;
  }, [activeProject?.designSystems, designSystems, projectResolvedDs?.localDesignSystems]);

  const handleToggleAppTarget = (app: AppConfig, targetId: TargetPlatform) => {
    if (!selectedProjectId) return;
    const exists = app.targets.includes(targetId);
    if (exists && app.targets.length <= 1) {
      toast.error("每个应用至少保留一个目标端");
      return;
    }
    const next = exists ? app.targets.filter((t) => t !== targetId) : [...app.targets, targetId];
    void updateProjectApp(selectedProjectId, app.id, { targets: next });
  };

  const handleToggleAppDs = (app: AppConfig, targetDsId: string) => {
    if (!selectedProjectId) return;
    const exists = app.designSystems.includes(targetDsId);
    const next = exists
      ? app.designSystems.filter((id) => id !== targetDsId)
      : [...app.designSystems, targetDsId];
    void updateProjectApp(selectedProjectId, app.id, { designSystems: next });
  };

  const handleCreateApp = async () => {
    if (!selectedProjectId || !newAppName.trim()) return;
    const ok = await createProjectApp(selectedProjectId, {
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
    if (!selectedProjectId || !activeApp) return;
    const trimmed = editingAppName.trim();
    if (!trimmed || trimmed === activeApp.name) {
      setEditingAppName(activeApp.name);
      return;
    }
    void updateProjectApp(selectedProjectId, activeApp.id, { name: trimmed });
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = isProjectMode
    ? [
        { id: "overview", label: "设计体系" },
        { id: "apps", label: "应用与目标端" },
        { id: "publish", label: "发布版本" },
        { id: "export", label: "导出 Tokens" },
      ]
    : [
        { id: "overview", label: "概览" },
        { id: "publish", label: "发布版本" },
        { id: "export", label: "导出 Tokens" },
      ];

  const hasBindableDesignSystems = designSystems.some(
    (ds) =>
      !(activeProject?.designSystems ?? []).some((ref) => ref.id === ds.id) &&
      ((ds.versions?.length ?? 0) > 0 || Boolean(ds.currentVersion)),
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {isProjectMode ? (
                <SlidersHorizontalIcon className="size-4 text-muted-foreground" />
              ) : (
                <BookOpenIcon className="size-4 text-muted-foreground" />
              )}
              <span>{isProjectMode ? "项目设置" : "设计体系管理"}</span>
            </DialogTitle>
            <DialogDescription>
              {isProjectMode
                ? "管理项目下的多端应用、各应用目标平台与设计体系显式绑定、SemVer 发版及 Token 导出。"
                : "设计体系资产直接在画布左上角页面树中实时编辑；这里用于 SemVer 发版与多端 Token 导出。"}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/60 pb-2.5">
            <div className="studio-segmented h-7">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-active={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className="studio-segmented-item inline-flex h-[22px] items-center px-3 text-xs"
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {componentCount} 组件 · {motionCount} 动效
            </span>
          </div>

          {activeTab === "overview" && (
            <div className="flex min-w-0 flex-col gap-3 text-xs">
              {isProjectMode && selectedProjectId ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-foreground">已绑定的上游设计体系</span>
                    {hasBindableDesignSystems ? (
                      <DesignSystemPicker
                        designSystems={designSystems}
                        excludeIds={(activeProject?.designSystems ?? []).map((r) => r.id)}
                        value={null}
                        onChange={(next) => {
                          if (next) {
                            void bindProjectDesignSystem(selectedProjectId, next.id, next.version);
                          }
                        }}
                        placeholder={t("ds.bindDsAction")}
                        triggerClassName="h-7 min-w-0"
                        disabled={busy}
                      />
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        暂无更多已发布设计体系可绑定
                      </span>
                    )}
                  </div>

                  {(activeProject?.designSystems ?? []).length === 0 ? (
                    <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-6 text-center text-muted-foreground">
                      当前项目未绑定外部设计体系，可随时点击右上角绑定已发布的设计体系，或在项目内创建本地设计体系（
                      <code className="font-mono">design-systems/&lt;dsId&gt;/</code>）。
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {(activeProject?.designSystems ?? []).map((ref) => {
                        const upstream = designSystems.find((d) => d.id === ref.id);
                        const versions =
                          upstream?.versions && upstream.versions.length > 0
                            ? upstream.versions
                            : upstream?.currentVersion
                              ? [upstream.currentVersion]
                              : [];
                        const latestVersion = versions[0];
                        const hasUpgrade = Boolean(latestVersion && latestVersion !== ref.version);
                        const otherVersions = versions.filter((v) => v !== ref.version);
                        const swatch = upstream?.previewColors?.[0];

                        return (
                          <div
                            key={ref.id}
                            className="flex items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {swatch && (
                                <span
                                  style={{ backgroundColor: swatch }}
                                  className="size-2.5 shrink-0 rounded-full ring-1 ring-border"
                                />
                              )}
                              <span className="truncate font-medium text-foreground">
                                {upstream?.name ?? ref.id}
                              </span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                v{ref.version}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {otherVersions.length > 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    setUpgradeDialog({
                                      dsId: ref.id,
                                      dsName: upstream?.name ?? ref.id,
                                      currentVersion: ref.version,
                                      targetVersion:
                                        hasUpgrade && latestVersion
                                          ? latestVersion
                                          : (otherVersions[0] ?? ref.version),
                                      availableVersions: otherVersions,
                                    })
                                  }
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
                                    hasUpgrade
                                      ? "bg-primary/10 text-primary hover:bg-primary/20"
                                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                                  )}
                                >
                                  {hasUpgrade && <ArrowUpCircleIcon className="size-3" />}
                                  <span>
                                    {hasUpgrade && latestVersion
                                      ? `可升级至 v${latestVersion}`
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
                </>
              ) : (
                <div className="rounded-lg border bg-muted/20 px-4 py-4 text-muted-foreground">
                  当前处于设计体系工作区，可在左上角页面树中直接切换各个组件画板与设计语言看板，并在「发布版本」中向全局版本库发布不可变
                  SemVer 快照。
                </div>
              )}
            </div>
          )}

          {activeTab === "apps" && isProjectMode && (
            <div className="flex max-h-[58vh] min-w-0 flex-col gap-3 overflow-y-auto pr-0.5 text-xs">
              {/* App Selector Pills + Add App */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {projectApps.map((app) => {
                    const isSelected = activeApp?.id === app.id;
                    return (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => setSelectedAppId(app.id)}
                        className={cn(
                          "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors",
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
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setAddingApp((prev) => !prev)}
                  className="h-7 gap-1"
                >
                  <PlusIcon className="size-3" />
                  <span>新增应用</span>
                </Button>
              </div>

              {addingApp && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2.5">
                  <Input
                    value={newAppName}
                    onChange={(e) => setNewAppName(e.target.value)}
                    placeholder="应用名称（如 iOS 端、Watch 端）"
                    className="h-7 min-w-40 flex-1 bg-background text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleCreateApp();
                    }}
                  />
                  <Select
                    value={newAppTarget}
                    onValueChange={(v) => setNewAppTarget(v as TargetPlatform)}
                  >
                    <SelectTrigger size="sm" className="h-7 w-36 text-xs">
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
                    className="h-7"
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
                    className="h-7"
                  >
                    取消
                  </Button>
                </div>
              )}

              {activeApp && (
                <div className="flex flex-col gap-3 rounded-xl border bg-card p-3">
                  {/* App Name & Delete */}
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
                        className="h-7 max-w-52 text-xs"
                      />
                      <span className="font-mono text-[11px] text-muted-foreground">
                        apps/{activeApp.id}/
                      </span>
                    </div>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy || projectApps.length <= 1}
                      title={projectApps.length <= 1 ? "项目至少保留一个应用" : "删除应用"}
                      onClick={() => setConfirmDeleteApp(activeApp)}
                      className="h-7 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                    >
                      <Trash2Icon className="size-3" />
                      <span>删除</span>
                    </Button>
                  </div>

                  {/* Per-App Target Platforms */}
                  <div className="flex flex-col gap-1.5">
                    <span className="font-medium text-foreground">目标端（聚焦预览外壳范围）</span>
                    <div className="grid grid-cols-2 gap-1.5">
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
                                {active && <CheckIcon className="size-3 shrink-0 text-primary" />}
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

                  {/* Per-App Explicit Design System Binding */}
                  <div className="flex flex-col gap-1.5 border-t border-border/60 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">显式绑定的设计体系</span>
                      <span className="text-[10.5px] text-muted-foreground">
                        未勾选则不应用任何设计体系 Token
                      </span>
                    </div>
                    {availableDsOptions.length === 0 ? (
                      <div className="rounded-lg border border-dashed bg-muted/20 px-3 py-3 text-center text-[11px] text-muted-foreground">
                        项目暂无可用设计体系，可先在「设计体系」标签页绑定上游设计体系或创建本地设计体系。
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
                </div>
              )}
            </div>
          )}

          {activeTab === "publish" && (
            <div className="flex min-w-0 flex-col gap-3 text-xs">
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
                    disabled={generatingNotes || !dsId}
                    onClick={async () => {
                      if (
                        !dsId ||
                        typeof window.murasaki.timeline?.generateSummary !== "function"
                      ) {
                        return;
                      }
                      setGeneratingNotes(true);
                      try {
                        const res = await window.murasaki.timeline.generateSummary(
                          isProjectMode ? "project" : "design-system",
                          dsId,
                          "system",
                        );
                        if (res) {
                          setPublishChangelog(`${res.title}\n${res.summary}`.trim());
                        }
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
                    <span>AI 生成说明</span>
                  </Button>
                </div>
                <textarea
                  rows={4}
                  value={publishChangelog}
                  onChange={(e) => setPublishChangelog(e.target.value)}
                  placeholder="记录本次发版的 Token、组件或规范变更…"
                  className="w-full resize-none rounded-md border bg-background px-2.5 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  size="sm"
                  disabled={publishing || !dsId}
                  onClick={async () => {
                    if (!dsId || typeof window.murasaki.ds?.publishRegistry !== "function") return;
                    setPublishing(true);
                    try {
                      const published = await window.murasaki.ds.publishRegistry(dsId, {
                        bump: publishBump,
                        summary: publishChangelog.trim() || undefined,
                      });
                      toast.success(`已发布 v${published.version} 到全局版本库`);
                      setPublishChangelog("");
                      if (isProjectMode) {
                        await refreshProjectResolvedDs();
                      } else {
                        await refreshDesignSystem(dsId, undefined);
                      }
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    } finally {
                      setPublishing(false);
                    }
                  }}
                >
                  <UploadCloudIcon data-icon="inline-start" />
                  <span>{publishing ? "发布中…" : "确认发布"}</span>
                </Button>
              </div>
            </div>
          )}

          {activeTab === "export" && (
            <div className="flex min-w-0 flex-col gap-3">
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
                  {(
                    ["css", "tailwind", "dtcg-json", "swiftui", "compose"] as TokenExportFormat[]
                  ).map((fmt) => (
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
              <div className="max-h-[40vh] w-full min-w-0 overflow-auto rounded-lg border bg-muted/40 p-3">
                <pre
                  data-selectable="true"
                  className="font-mono text-[11px] leading-relaxed select-text"
                >
                  {exportedCode || "/* 暂无可导出的 Tokens */"}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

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
                      {upgradeDialog.availableVersions.map((ver) => (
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
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.navTokens")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.tokens.added.length} / ~
                      {upgradePreview.diff.tokens.changed.length} / -
                      {upgradePreview.diff.tokens.removed.length}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.navComponents")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.components.added.length} / ~
                      {upgradePreview.diff.components.changed.length} / -
                      {upgradePreview.diff.components.removed.length}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-card p-2.5">
                    <div className="text-[11px] text-muted-foreground">{t("ds.navPatterns")}</div>
                    <div className="mt-1 font-mono text-xs font-medium text-foreground">
                      +{upgradePreview.diff.patterns.added.length} / ~
                      {upgradePreview.diff.patterns.changed.length} / -
                      {upgradePreview.diff.patterns.removed.length}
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
              disabled={busy || !upgradeDialog || !selectedProjectId || upgradePreviewLoading}
              onClick={async () => {
                if (!upgradeDialog || !selectedProjectId) return;
                const res = await upgradeProjectDesignSystem(
                  selectedProjectId,
                  upgradeDialog.targetVersion,
                  upgradeDialog.dsId,
                );
                if (res) setUpgradeDialog(null);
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
                void unbindProjectDesignSystem(targetId);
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
                if (!confirmDeleteApp || !selectedProjectId) return;
                const targetId = confirmDeleteApp.id;
                setConfirmDeleteApp(null);
                void deleteProjectApp(selectedProjectId, targetId);
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
