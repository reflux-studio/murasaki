import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  EyeIcon,
  FolderCogIcon,
  LanguagesIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SunIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import { ProviderIcon } from "@/components/BrandIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type {
  AgentPermissionMode,
  CanvasViewportPreference,
  DiscoveredAgentAdapter,
  LocalePreference,
  MurasakiSkillEntry,
  ThemePreference,
} from "../../../shared/ipc-types";

interface AdapterAdvancedDraft {
  binaryPath: string;
  extraArgs: string;
  envLines: string;
}

type SettingsSection = "general" | "agents" | "skills" | "runtime";

function envRecordToLines(env?: Record<string, string>): string {
  if (!env) return "";
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function parseEnvLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function buildAdvancedDraft(adapter: DiscoveredAgentAdapter): AdapterAdvancedDraft {
  return {
    binaryPath: adapter.override?.binaryPath ?? "",
    extraArgs: (adapter.override?.extraArgs ?? []).join(" "),
    envLines: envRecordToLines(adapter.override?.env),
  };
}

function shortenHomePath(fullPath: string): string {
  return fullPath.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

function PageHead({ title, desc, actions }: { title: string; desc?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-5">
      <div className="min-w-0 flex-1">
        <h1 className="text-[21px] font-bold tracking-tight text-foreground">{title}</h1>
        {desc && <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{desc}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2 pt-0.5">{actions}</div>}
    </div>
  );
}

function SetCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-xl border bg-card p-5", className)}>{children}</div>;
}

function ConfigRow({
  label,
  desc,
  children,
  isLast,
}: {
  label: string;
  desc?: string;
  children: ReactNode;
  isLast?: boolean;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-6 py-3.5", !isLast && "border-b")}>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-foreground">{label}</div>
        {desc && <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsView() {
  const { t } = useI18n();
  const {
    settingsSection,
    setSettingsSection,
    settings,
    systemInfo,
    adapters,
    probingAdapters,
    skills,
    busy,
    updateSettings,
    probeAdapters,
    updateProviderOverride,
    registerCustomAdapter,
    removeCustomAdapter,
    cleanupOrphanServers,
  } = useWorkbenchStore();

  const [selectedAdapterId, setSelectedAdapterId] = useState<string>(
    () => settings.defaultAdapterId || adapters[0]?.id || "codex",
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedDrafts, setAdvancedDrafts] = useState<Record<string, AdapterAdvancedDraft>>({});

  const [customOpen, setCustomOpen] = useState(false);
  const [customId, setCustomId] = useState("custom-agent");
  const [customName, setCustomName] = useState("Custom Agent");
  const [customCmd, setCustomCmd] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customDesc, setCustomDesc] = useState("");

  const [inspectSkill, setInspectSkill] = useState<MurasakiSkillEntry | null>(null);
  const [skillContent, setSkillContent] = useState("");
  const [skillLoading, setSkillLoading] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const enabledAdapters = useMemo(() => adapters.filter((a) => a.enabled), [adapters]);
  const disabledAdapters = useMemo(() => adapters.filter((a) => !a.enabled), [adapters]);

  const selectedAdapter = useMemo(
    () =>
      adapters.find((a) => a.id === selectedAdapterId) ?? enabledAdapters[0] ?? adapters[0] ?? null,
    [adapters, enabledAdapters, selectedAdapterId],
  );

  useEffect(() => {
    if (selectedAdapter && selectedAdapter.id !== selectedAdapterId) {
      setSelectedAdapterId(selectedAdapter.id);
    }
  }, [selectedAdapter, selectedAdapterId]);

  const handleSelectAdapter = (id: string) => {
    setSelectedAdapterId(id);
    setAdvancedOpen(false);
  };

  const externalMcpConfigJson = useMemo(() => {
    if (systemInfo?.loopbackMcpUrl) {
      return JSON.stringify(
        {
          workbenchLoopbackMcp: {
            transport: "streamable-http",
            url: systemInfo.loopbackMcpUrl,
            auth: "per-session bearer token (auto-configured for Workbench agents)",
          },
          productionHandoff: {
            mode: "standalone-export",
            description:
              "Exported JSX/TSX pages, DTCG tokens, and HANDOFF.json work offline with no running Workbench required.",
          },
        },
        null,
        2,
      );
    }
    const config = {
      mcpServers: {
        murasaki: {
          command: "node",
          args: [systemInfo?.mcpBinPath ?? "<path-to-murasaki-mcp-dist-bin.js>"],
          env: {
            MURASAKI_HOME: systemInfo?.homeDir ?? "~/.murasaki",
          },
        },
      },
    };
    return JSON.stringify(config, null, 2);
  }, [systemInfo]);

  const handleAddCustomAdapter = async () => {
    const trimmedId = customId.trim();
    const trimmedCmd = customCmd.trim();
    if (!trimmedId || !trimmedCmd) return;
    await registerCustomAdapter({
      id: trimmedId,
      name: customName.trim() || trimmedId,
      command: trimmedCmd,
      args: customArgs
        .split(/\s+/)
        .map((a) => a.trim())
        .filter(Boolean),
      description: customDesc.trim() || t("settings.customDefaultDesc"),
    });
    setSelectedAdapterId(trimmedId);
    setAdvancedOpen(false);
    setCustomOpen(false);
    setCustomId("custom-agent");
    setCustomName("Custom Agent");
    setCustomCmd("");
    setCustomArgs("");
    setCustomDesc("");
  };

  const handleOpenSkillDoc = async (entry: MurasakiSkillEntry) => {
    setInspectSkill(entry);
    setSkillLoading(true);
    try {
      const content = await window.murasaki.skills.read(entry.id);
      setSkillContent(content);
    } finally {
      setSkillLoading(false);
    }
  };

  const handleCopyMcp = async () => {
    try {
      await navigator.clipboard.writeText(externalMcpConfigJson);
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const getFriendlyDescription = (adapter: DiscoveredAgentAdapter): string => {
    switch (adapter.id) {
      case "codex":
        return t("settings.desc.codex");
      case "claude-code":
        return t("settings.desc.claudeCode");
      case "pi":
        return t("settings.desc.pi");
      case "opencode":
        return t("settings.desc.opencode");
      case "antigravity":
        return t("settings.desc.antigravity");
      case "deepseek-harness":
        return t("settings.desc.deepseekHarness");
      case "gemini":
        return t("settings.desc.gemini");
      default:
        return adapter.description;
    }
  };

  const getStatusMeta = (adapter: DiscoveredAgentAdapter) => {
    const ready = adapter.available && adapter.authStatus === "ready";
    const dotClass = !adapter.enabled
      ? "bg-muted-foreground/35"
      : ready
        ? "bg-live"
        : adapter.available
          ? "bg-amber-500"
          : "bg-muted-foreground/45";
    const shortLabel = !adapter.enabled
      ? t("settings.disabledTag")
      : !adapter.available
        ? t("settings.statusNotInstalled")
        : ready
          ? t("settings.statusReady")
          : t("settings.statusAuthNeeded");
    const masterSummary = !adapter.enabled
      ? adapter.available
        ? t("settings.statusDisabledInstalled")
        : t("settings.statusNotInstalled")
      : ready && adapter.models.length > 0
        ? `${t("settings.statusReady")} · ${t("settings.modelCountBadge", { count: adapter.models.length })}`
        : shortLabel;
    return { ready, dotClass, shortLabel, masterSummary };
  };

  const navItems: Array<{ id: SettingsSection; label: string; icon: typeof SettingsIcon }> = [
    { id: "general", label: t("settings.navGeneral"), icon: SlidersHorizontalIcon },
    { id: "agents", label: t("settings.navAgents"), icon: SparklesIcon },
    { id: "skills", label: t("settings.navSkills"), icon: SettingsIcon },
    { id: "runtime", label: t("settings.navRuntime"), icon: FolderCogIcon },
  ];

  const homeDir = systemInfo?.homeDir ?? "~/.murasaki";
  const shortHomeDir = shortenHomePath(homeDir);

  return (
    <>
      <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
        {/* Column 1: Left Navigation Rail */}
        <aside className="flex w-[200px] shrink-0 flex-col border-r bg-sidebar/50 px-3 py-5">
          <div className="px-2.5 pb-3 text-[15px] font-semibold tracking-tight text-foreground">
            {t("settings.title")}
          </div>
          <nav className="flex flex-col gap-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = settingsSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSettingsSection(item.id)}
                  className={cn(
                    "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors",
                    active
                      ? "bg-accent font-semibold text-foreground"
                      : "font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1" />

          <div className="min-w-0 px-2.5 pt-4">
            <div className="text-[10px] font-semibold tracking-wider text-muted-foreground/75 uppercase">
              {t("settings.dataDirLabel")}
            </div>
            <div
              title={homeDir}
              className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
            >
              {shortHomeDir}
            </div>
          </div>
        </aside>

        {/* Column 2 & 3: True 3-Column Master-Detail for AI Assistants */}
        {settingsSection === "agents" ? (
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {/* Column 2: Assistants Master List */}
            <div className="flex w-[256px] shrink-0 flex-col border-r bg-background">
              <div className="flex h-13 shrink-0 items-center justify-between border-b px-4">
                <span className="text-[13px] font-semibold text-foreground">
                  {t("settings.navAgents")}
                </span>
                <button
                  type="button"
                  disabled={probingAdapters}
                  onClick={() => void probeAdapters({ force: true })}
                  title={t("settings.rescanAllTooltip")}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  <RefreshCwIcon className={cn("size-3.5", probingAdapters && "animate-spin")} />
                </button>
              </div>

              <ScrollArea className="min-h-0 flex-1">
                <div className="flex flex-col gap-4 p-2.5">
                  {enabledAdapters.length > 0 && (
                    <div className="flex flex-col gap-0.5">
                      <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground">
                        {t("settings.agentsEnabledGroup")}
                      </div>
                      {enabledAdapters.map((adapter) => {
                        const isSelected = selectedAdapter?.id === adapter.id;
                        const isDefault = settings.defaultAdapterId === adapter.id;
                        const status = getStatusMeta(adapter);
                        return (
                          <button
                            key={adapter.id}
                            type="button"
                            onClick={() => handleSelectAdapter(adapter.id)}
                            className={cn(
                              "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                              isSelected
                                ? "bg-accent text-foreground"
                                : "text-foreground/85 hover:bg-accent/55",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <div className="relative flex size-5 shrink-0 items-center justify-center">
                                  <ProviderIcon
                                    adapterId={adapter.id}
                                    protocol={adapter.protocol}
                                    className="size-4"
                                  />
                                  <span
                                    className={cn(
                                      "absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-card",
                                      status.dotClass,
                                    )}
                                  />
                                </div>
                                <span className="truncate text-[13px] font-medium">
                                  {adapter.name}
                                </span>
                              </div>
                              {isDefault && (
                                <span className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border/70">
                                  {t("settings.defaultBadge")}
                                </span>
                              )}
                            </div>
                            <div className="truncate pl-7 text-[11px] text-muted-foreground">
                              {status.masterSummary}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {disabledAdapters.length > 0 && (
                    <div className="flex flex-col gap-0.5">
                      <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground">
                        {t("settings.agentsMoreGroup")}
                      </div>
                      {disabledAdapters.map((adapter) => {
                        const isSelected = selectedAdapter?.id === adapter.id;
                        const status = getStatusMeta(adapter);
                        return (
                          <button
                            key={adapter.id}
                            type="button"
                            onClick={() => handleSelectAdapter(adapter.id)}
                            className={cn(
                              "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                              isSelected
                                ? "bg-accent text-foreground"
                                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                            )}
                          >
                            <div className="flex items-center gap-2">
                              <div className="relative flex size-5 shrink-0 items-center justify-center opacity-80">
                                <ProviderIcon
                                  adapterId={adapter.id}
                                  protocol={adapter.protocol}
                                  className="size-4"
                                />
                                <span
                                  className={cn(
                                    "absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-card",
                                    status.dotClass,
                                  )}
                                />
                              </div>
                              <span className="truncate text-[13px] font-medium">
                                {adapter.name}
                              </span>
                            </div>
                            <div className="truncate pl-7 text-[11px] text-muted-foreground/80">
                              {status.masterSummary}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </ScrollArea>

              <div className="shrink-0 border-t p-2.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full justify-center"
                  onClick={() => setCustomOpen(true)}
                >
                  <PlusIcon data-icon="inline-start" />
                  {t("settings.addCustomAssistant")}
                </Button>
              </div>
            </div>

            {/* Column 3: Spacious Assistant Detail Canvas */}
            <main className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
              {selectedAdapter &&
                (() => {
                  const status = getStatusMeta(selectedAdapter);
                  const isDefault = settings.defaultAdapterId === selectedAdapter.id;
                  const isCustom = settings.customAdapters.some((c) => c.id === selectedAdapter.id);
                  const currentDefaultModel =
                    selectedAdapter.override?.defaultModel ??
                    selectedAdapter.defaultModel ??
                    selectedAdapter.models[0]?.value ??
                    "";
                  const currentModelMeta =
                    selectedAdapter.models.find((m) => m.value === currentDefaultModel) ??
                    selectedAdapter.models[0];
                  const currentDefaultEffort =
                    selectedAdapter.override?.defaultEffort ??
                    selectedAdapter.defaultEffort ??
                    currentModelMeta?.defaultEffort ??
                    "";
                  const distinctGroups = new Set(
                    selectedAdapter.models.map((m) => m.group).filter(Boolean),
                  );
                  const showModelGroups = distinctGroups.size > 1;
                  const fullCmd = [
                    selectedAdapter.resolvedCommand ?? selectedAdapter.command,
                    ...(selectedAdapter.resolvedArgs ?? []),
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const advDraft =
                    advancedDrafts[selectedAdapter.id] ?? buildAdvancedDraft(selectedAdapter);

                  const updateAdvDraft = (patch: Partial<AdapterAdvancedDraft>) => {
                    setAdvancedDrafts((prev) => ({
                      ...prev,
                      [selectedAdapter.id]: {
                        ...(prev[selectedAdapter.id] ?? buildAdvancedDraft(selectedAdapter)),
                        ...patch,
                      },
                    }));
                  };

                  const handleSaveAdvanced = async () => {
                    await updateProviderOverride(selectedAdapter.id, {
                      binaryPath: advDraft.binaryPath.trim() || undefined,
                      extraArgs: advDraft.extraArgs
                        .split(/\s+/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                      env: parseEnvLines(advDraft.envLines),
                    });
                    useWorkbenchStore.setState({
                      statusBanner: t("store.adapterConfigSaved", { id: selectedAdapter.name }),
                    });
                  };

                  return (
                    <div className="mx-auto max-w-[680px] px-10 py-8 pb-16">
                      {/* Hero Header */}
                      <div className="flex items-start justify-between gap-5">
                        <div className="flex min-w-0 items-start gap-3.5">
                          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card text-foreground shadow-2xs">
                            <ProviderIcon
                              adapterId={selectedAdapter.id}
                              protocol={selectedAdapter.protocol}
                              className="size-6"
                            />
                          </div>
                          <div className="min-w-0">
                            <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
                              {selectedAdapter.name}
                            </h1>
                            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                              {getFriendlyDescription(selectedAdapter)}
                            </p>
                          </div>
                        </div>

                        <Switch
                          checked={selectedAdapter.enabled}
                          onCheckedChange={(checked) =>
                            void updateProviderOverride(selectedAdapter.id, { enabled: checked })
                          }
                          aria-label={selectedAdapter.name}
                          className="mt-1 shrink-0"
                        />
                      </div>

                      {/* Quiet Status & Actions Strip */}
                      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b pb-5">
                        <div className="flex flex-wrap items-center gap-2.5 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 font-medium text-foreground">
                            <span className={cn("size-1.5 rounded-full", status.dotClass)} />
                            {status.shortLabel}
                          </span>
                          {selectedAdapter.version && (
                            <span className="font-mono text-[11.5px]">
                              v{selectedAdapter.version}
                            </span>
                          )}
                          {selectedAdapter.authDetail && (
                            <span className="truncate text-muted-foreground">
                              · {selectedAdapter.authDetail}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {selectedAdapter.enabled &&
                            (isDefault ? (
                              <Badge variant="secondary" className="text-[11px] font-medium">
                                {t("settings.currentDefaultBadge")}
                              </Badge>
                            ) : (
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() =>
                                  void updateSettings({ defaultAdapterId: selectedAdapter.id })
                                }
                              >
                                {t("settings.setAsDefault")}
                              </Button>
                            ))}
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={probingAdapters}
                            onClick={() =>
                              void probeAdapters({
                                force: true,
                                adapterIds: [selectedAdapter.id],
                              })
                            }
                          >
                            <RefreshCwIcon
                              data-icon="inline-start"
                              className={cn(probingAdapters && "animate-spin")}
                            />
                            {t("settings.refreshDetect")}
                          </Button>
                        </div>
                      </div>

                      {/* Not Installed Guidance */}
                      {!selectedAdapter.available && (
                        <div className="mt-6 rounded-xl border bg-muted/35 p-4 text-xs leading-relaxed text-muted-foreground">
                          {t("settings.notInstalledGuide", { command: selectedAdapter.command })}
                        </div>
                      )}

                      {/* Section 1: Preferences (Auto-saved) */}
                      {selectedAdapter.enabled && selectedAdapter.models.length > 0 && (
                        <section className="mt-7">
                          <h2 className="mb-3 text-xs font-medium text-muted-foreground">
                            {t("settings.preferencesTitle")}
                          </h2>
                          <SetCard className="p-4.5">
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                              <div className="flex flex-col gap-1.5">
                                <span className="text-xs font-medium text-foreground">
                                  {t("settings.defaultModelLabel")}
                                </span>
                                <Select
                                  value={currentDefaultModel}
                                  onValueChange={(value) => {
                                    const m = selectedAdapter.models.find((x) => x.value === value);
                                    void updateProviderOverride(selectedAdapter.id, {
                                      defaultModel: value,
                                      defaultEffort: m?.defaultEffort ?? currentDefaultEffort,
                                    });
                                  }}
                                >
                                  <SelectTrigger size="sm" className="h-9 w-full">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectGroup>
                                      {selectedAdapter.models.map((m) => (
                                        <SelectItem key={m.value} value={m.value}>
                                          {showModelGroups && m.group
                                            ? `${m.name} (${m.group})`
                                            : m.name}
                                        </SelectItem>
                                      ))}
                                    </SelectGroup>
                                  </SelectContent>
                                </Select>
                              </div>

                              {(currentModelMeta?.efforts?.length ?? 0) > 0 && (
                                <div className="flex flex-col gap-1.5">
                                  <span className="text-xs font-medium text-foreground">
                                    {t("settings.defaultEffortLabel")}
                                  </span>
                                  <Select
                                    value={currentDefaultEffort}
                                    onValueChange={(value) =>
                                      void updateProviderOverride(selectedAdapter.id, {
                                        defaultEffort: value,
                                      })
                                    }
                                  >
                                    <SelectTrigger size="sm" className="h-9 w-full">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectGroup>
                                        {currentModelMeta?.efforts?.map((e) => (
                                          <SelectItem key={e.value} value={e.value}>
                                            {e.name}
                                          </SelectItem>
                                        ))}
                                      </SelectGroup>
                                    </SelectContent>
                                  </Select>
                                </div>
                              )}
                            </div>
                          </SetCard>
                        </section>
                      )}

                      {/* Section 2: Available Models Structured List */}
                      {selectedAdapter.enabled && (
                        <section className="mt-7">
                          <div className="mb-3 flex items-center justify-between">
                            <h2 className="text-xs font-medium text-muted-foreground">
                              {t("settings.availableModelsTitle")}
                            </h2>
                            {selectedAdapter.models.length > 0 && (
                              <span className="text-xs text-muted-foreground">
                                {t("settings.modelCountBadge", {
                                  count: selectedAdapter.models.length,
                                })}
                              </span>
                            )}
                          </div>

                          {selectedAdapter.models.length > 0 ? (
                            <div className="divide-y overflow-hidden rounded-xl border bg-card">
                              {selectedAdapter.models.map((m) => {
                                const isDefaultModel = m.value === currentDefaultModel;
                                return (
                                  <div
                                    key={m.value}
                                    className="group flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-muted/25"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-[13px] font-medium text-foreground">
                                          {m.name}
                                        </span>
                                        {showModelGroups && m.group && (
                                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                            {m.group}
                                          </span>
                                        )}
                                      </div>
                                      {m.description && (
                                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                                          {m.description}
                                        </p>
                                      )}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-3">
                                      <span className="hidden w-16 text-right tabular-nums text-[11px] text-muted-foreground sm:inline-block">
                                        {m.efforts && m.efforts.length > 0
                                          ? t("settings.effortLevelsCount", {
                                              count: m.efforts.length,
                                            })
                                          : ""}
                                      </span>
                                      <div className="flex w-[88px] justify-end">
                                        {isDefaultModel ? (
                                          <span className="rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-foreground">
                                            {t("settings.defaultBadge")}
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void updateProviderOverride(selectedAdapter.id, {
                                                defaultModel: m.value,
                                                defaultEffort:
                                                  m.defaultEffort ?? currentDefaultEffort,
                                              })
                                            }
                                            className="whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-foreground focus:opacity-100"
                                          >
                                            {t("settings.setAsDefault")}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            selectedAdapter.available && (
                              <SetCard className="flex items-center justify-between gap-3 py-4">
                                <span className="text-xs text-muted-foreground">
                                  {t("settings.noModelsHint")}
                                </span>
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={probingAdapters}
                                  onClick={() =>
                                    void probeAdapters({
                                      force: true,
                                      adapterIds: [selectedAdapter.id],
                                    })
                                  }
                                >
                                  <RefreshCwIcon
                                    data-icon="inline-start"
                                    className={cn(probingAdapters && "animate-spin")}
                                  />
                                  {t("settings.refreshDetect")}
                                </Button>
                              </SetCard>
                            )
                          )}
                        </section>
                      )}

                      {/* Section 3: Collapsible Advanced Settings (Developer Details) */}
                      <section className="mt-8">
                        <button
                          type="button"
                          onClick={() => {
                            if (!advancedOpen) {
                              setAdvancedDrafts((prev) => ({
                                ...prev,
                                [selectedAdapter.id]: buildAdvancedDraft(selectedAdapter),
                              }));
                            }
                            setAdvancedOpen((v) => !v);
                          }}
                          className="flex w-full items-center justify-between rounded-xl border bg-card/60 px-4 py-3 text-left transition-colors hover:bg-accent/40"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-foreground">
                              {t("settings.advancedTitle")}
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                              {t("settings.advancedSubtitle")}
                            </div>
                          </div>
                          {advancedOpen ? (
                            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                          )}
                        </button>

                        {advancedOpen && (
                          <SetCard className="mt-3 flex flex-col gap-4 p-5 text-xs">
                            <div className="flex flex-col gap-1.5 rounded-lg bg-muted/45 px-3 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-muted-foreground">
                                  {t("settings.connectionInfoLabel")}
                                </span>
                                <Badge variant="outline" className="font-mono text-[10px]">
                                  {selectedAdapter.protocol}
                                </Badge>
                              </div>
                              <code
                                title={fullCmd}
                                className="truncate font-mono text-[11px] text-foreground/85"
                              >
                                {fullCmd}
                              </code>
                            </div>

                            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                              <div className="flex flex-col gap-1.5">
                                <label
                                  htmlFor={`bin-${selectedAdapter.id}`}
                                  className="text-[11.5px] font-medium text-muted-foreground"
                                >
                                  {t("settings.binaryPathLabel")}
                                </label>
                                <Input
                                  id={`bin-${selectedAdapter.id}`}
                                  value={advDraft.binaryPath}
                                  onChange={(e) => updateAdvDraft({ binaryPath: e.target.value })}
                                  placeholder={t("settings.binaryPathPlaceholder", {
                                    path:
                                      selectedAdapter.resolvedCommand ?? selectedAdapter.command,
                                  })}
                                  className="h-8.5 font-mono text-[11.5px]"
                                />
                              </div>
                              <div className="flex flex-col gap-1.5">
                                <label
                                  htmlFor={`args-${selectedAdapter.id}`}
                                  className="text-[11.5px] font-medium text-muted-foreground"
                                >
                                  {t("settings.extraArgsLabel")}
                                </label>
                                <Input
                                  id={`args-${selectedAdapter.id}`}
                                  value={advDraft.extraArgs}
                                  onChange={(e) => updateAdvDraft({ extraArgs: e.target.value })}
                                  placeholder={t("settings.extraArgsPlaceholder")}
                                  className="h-8.5 font-mono text-[11.5px]"
                                />
                              </div>
                            </div>

                            <div className="flex flex-col gap-1.5">
                              <label
                                htmlFor={`env-${selectedAdapter.id}`}
                                className="text-[11.5px] font-medium text-muted-foreground"
                              >
                                {t("settings.envVarsLabel")}
                              </label>
                              <Textarea
                                id={`env-${selectedAdapter.id}`}
                                rows={2}
                                value={advDraft.envLines}
                                onChange={(e) => updateAdvDraft({ envLines: e.target.value })}
                                placeholder={t("settings.envVarsPlaceholder")}
                                className="min-h-14 font-mono text-[11.5px]"
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-2">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    updateAdvDraft({
                                      binaryPath: "",
                                      extraArgs: "",
                                      envLines: "",
                                    });
                                    void updateProviderOverride(selectedAdapter.id, {
                                      binaryPath: "",
                                      extraArgs: [],
                                      env: {},
                                      defaultModel: undefined,
                                      defaultEffort: undefined,
                                    });
                                  }}
                                >
                                  <RotateCcwIcon data-icon="inline-start" />
                                  {t("settings.resetOverride")}
                                </Button>
                                {isCustom && (
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    className="text-destructive hover:text-destructive"
                                    onClick={() => void removeCustomAdapter(selectedAdapter.id)}
                                  >
                                    <Trash2Icon data-icon="inline-start" />
                                    {t("settings.deleteAssistant")}
                                  </Button>
                                )}
                              </div>
                              <Button size="xs" onClick={() => void handleSaveAdvanced()}>
                                <CheckIcon data-icon="inline-start" />
                                {t("settings.saveAdvanced")}
                              </Button>
                            </div>
                          </SetCard>
                        )}
                      </section>
                    </div>
                  );
                })()}
            </main>
          </div>
        ) : (
          /* Clean 2-Column Layout for General, Design Skills, and Environment */
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[820px] px-10 py-8 pb-16">
              {settingsSection === "general" && (
                <>
                  <PageHead title={t("settings.navGeneral")} desc={t("settings.srDesc")} />

                  <div className="flex flex-col gap-5">
                    <SetCard className="py-1.5">
                      <ConfigRow
                        label={t("settings.languageLabel")}
                        desc={t("settings.languageDesc")}
                      >
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          size="sm"
                          spacing={0}
                          value={settings.locale}
                          onValueChange={(value) => {
                            if (value) void updateSettings({ locale: value as LocalePreference });
                          }}
                        >
                          <ToggleGroupItem value="zh-CN">
                            <LanguagesIcon data-icon="inline-start" /> {t("settings.languageZh")}
                          </ToggleGroupItem>
                          <ToggleGroupItem value="en">{t("settings.languageEn")}</ToggleGroupItem>
                        </ToggleGroup>
                      </ConfigRow>

                      <ConfigRow label={t("settings.themeLabel")} desc={t("settings.themeDesc")}>
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          size="sm"
                          spacing={0}
                          value={settings.theme}
                          onValueChange={(value) => {
                            if (value) void updateSettings({ theme: value as ThemePreference });
                          }}
                        >
                          <ToggleGroupItem value="system">
                            <MonitorIcon data-icon="inline-start" /> {t("settings.themeSystem")}
                          </ToggleGroupItem>
                          <ToggleGroupItem value="light">
                            <SunIcon data-icon="inline-start" /> {t("settings.themeLight")}
                          </ToggleGroupItem>
                          <ToggleGroupItem value="dark">
                            <MoonIcon data-icon="inline-start" /> {t("settings.themeDark")}
                          </ToggleGroupItem>
                        </ToggleGroup>
                      </ConfigRow>

                      <ConfigRow
                        label={t("settings.viewportLabel")}
                        desc={t("settings.viewportDesc")}
                        isLast
                      >
                        <Select
                          value={settings.defaultViewport}
                          onValueChange={(value) =>
                            void updateSettings({
                              defaultViewport: value as CanvasViewportPreference,
                            })
                          }
                        >
                          <SelectTrigger size="sm" className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="desktop">
                                {t("settings.viewportDesktop")}
                              </SelectItem>
                              <SelectItem value="narrow">{t("settings.viewportNarrow")}</SelectItem>
                              <SelectItem value="fit">{t("settings.viewportFit")}</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </ConfigRow>
                    </SetCard>

                    <SetCard className="py-1.5">
                      <ConfigRow
                        label={t("settings.expandWorkStepsLabel")}
                        desc={t("settings.expandWorkStepsDesc")}
                      >
                        <Switch
                          checked={Boolean(settings.defaultExpandWorkSteps)}
                          onCheckedChange={(checked) =>
                            void updateSettings({ defaultExpandWorkSteps: Boolean(checked) })
                          }
                        />
                      </ConfigRow>
                      <ConfigRow
                        label={t("settings.sendShortcutLabel")}
                        desc={t("settings.sendShortcutDesc")}
                        isLast
                      >
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          size="sm"
                          spacing={0}
                          value={settings.sendShortcut ?? "enter"}
                          onValueChange={(value) => {
                            if (value) {
                              void updateSettings({ sendShortcut: value as "enter" | "cmd-enter" });
                            }
                          }}
                        >
                          <ToggleGroupItem value="enter">
                            {t("settings.sendShortcutEnter")}
                          </ToggleGroupItem>
                          <ToggleGroupItem value="cmd-enter">
                            {t("settings.sendShortcutCmdEnter")}
                          </ToggleGroupItem>
                        </ToggleGroup>
                      </ConfigRow>
                    </SetCard>

                    <SetCard className="py-1.5">
                      <ConfigRow
                        label={t("settings.defaultPermissionLabel")}
                        desc={t("settings.defaultPermissionDesc")}
                      >
                        <ToggleGroup
                          type="single"
                          variant="outline"
                          size="sm"
                          spacing={0}
                          value={settings.defaultPermissionMode ?? "supervised"}
                          onValueChange={(value) => {
                            if (value) {
                              void updateSettings({
                                defaultPermissionMode: value as AgentPermissionMode,
                              });
                            }
                          }}
                        >
                          <ToggleGroupItem value="ask">{t("permissions.ask")}</ToggleGroupItem>
                          <ToggleGroupItem value="supervised">
                            {t("permissions.supervised")}
                          </ToggleGroupItem>
                          <ToggleGroupItem value="auto">{t("permissions.auto")}</ToggleGroupItem>
                        </ToggleGroup>
                      </ConfigRow>

                      <ConfigRow
                        label={t("settings.utilityModelLabel")}
                        desc={t("settings.utilityModelDesc")}
                        isLast
                      >
                        <AgentHarnessPicker
                          side="bottom"
                          align="end"
                          allowNone
                          noneLabel={t("settings.utilityModelNone")}
                          noneDescription={t("settings.utilityModelNoneDesc")}
                          triggerClassName="h-8 max-w-[300px] border-border bg-background hover:bg-muted/70"
                          value={{
                            adapterId: settings.utilityAdapterId,
                            model: settings.utilityModel,
                            effort: settings.utilityEffort,
                          }}
                          onChange={(next) =>
                            void updateSettings({
                              utilityAdapterId: next.adapterId,
                              utilityModel: next.model,
                              utilityEffort: next.adapterId ? next.effort : undefined,
                            })
                          }
                        />
                      </ConfigRow>
                    </SetCard>
                  </div>
                </>
              )}

              {settingsSection === "skills" && (
                <>
                  <PageHead title={t("settings.navSkills")} desc={t("settings.skillsHeader")} />
                  <SetCard className="py-1.5">
                    {skills.map((skill, idx) => (
                      <ConfigRow
                        key={skill.id}
                        label={skill.id}
                        desc={skill.description}
                        isLast={idx === skills.length - 1}
                      >
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary" className="text-[11px] font-normal">
                            {t("settings.skillAutoInjected")}
                          </Badge>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => void handleOpenSkillDoc(skill)}
                          >
                            <EyeIcon data-icon="inline-start" /> {t("settings.readSkill")}
                          </Button>
                        </div>
                      </ConfigRow>
                    ))}
                  </SetCard>
                </>
              )}

              {settingsSection === "runtime" && (
                <>
                  <PageHead title={t("settings.navRuntime")} />
                  <div className="flex flex-col gap-5">
                    <SetCard className="py-1.5">
                      <ConfigRow label="MURASAKI_HOME">
                        <code
                          title={homeDir}
                          className="block max-w-sm truncate rounded-md bg-muted/70 px-2.5 py-1 font-mono text-xs text-foreground"
                        >
                          {shortHomeDir}
                        </code>
                      </ConfigRow>
                      <ConfigRow label={t("settings.runtimeLabel")}>
                        <code className="block rounded-md bg-muted/70 px-2.5 py-1 font-mono text-xs text-foreground">
                          Node {systemInfo?.nodeVersion ?? "-"} · Electron{" "}
                          {systemInfo?.electronVersion ?? "-"}
                        </code>
                      </ConfigRow>
                      <ConfigRow
                        label={t("settings.loopbackMcpLabel")}
                        desc={t("settings.loopbackMcpDesc")}
                      >
                        <code
                          data-loopback-mcp-url
                          className="block max-w-sm truncate rounded-md bg-muted/70 px-2.5 py-1 font-mono text-xs text-foreground"
                        >
                          {systemInfo?.loopbackMcpUrl ?? t("settings.loopbackMcpStarting")}
                        </code>
                      </ConfigRow>
                      <ConfigRow
                        label={t("settings.orphanServersLabel")}
                        desc={t("settings.orphanServersDesc")}
                        isLast
                      >
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void cleanupOrphanServers()}
                        >
                          <TerminalIcon data-icon="inline-start" /> {t("settings.sweep")}
                        </Button>
                      </ConfigRow>
                    </SetCard>

                    <SetCard>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="text-[13.5px] font-medium text-foreground">
                          {t("settings.mcpSnippetHeader")}
                        </div>
                        <Button size="xs" variant="outline" onClick={handleCopyMcp}>
                          {copiedMcp ? (
                            <CheckIcon data-icon="inline-start" />
                          ) : (
                            <CopyIcon data-icon="inline-start" />
                          )}
                          {copiedMcp ? t("common.copied") : t("settings.copyJson")}
                        </Button>
                      </div>
                      <pre className="w-full whitespace-pre-wrap break-words rounded-lg border bg-muted/50 p-3.5 font-mono text-xs leading-relaxed">
                        {externalMcpConfigJson}
                      </pre>
                    </SetCard>
                  </div>
                </>
              )}
            </div>
          </main>
        )}
      </div>

      {/* Custom Assistant Modal */}
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("settings.customModalTitle")}</DialogTitle>
            <DialogDescription>{t("settings.customModalDesc")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="settings-custom-id">{t("settings.customIdLabel")}</FieldLabel>
              <Input
                id="settings-custom-id"
                value={customId}
                onChange={(e) => setCustomId(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-custom-name">
                {t("settings.customNameLabel")}
              </FieldLabel>
              <Input
                id="settings-custom-name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-custom-cmd">{t("settings.customCmdLabel")}</FieldLabel>
              <Input
                id="settings-custom-cmd"
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
                placeholder={t("settings.customCmdPlaceholder")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-custom-args">
                {t("settings.customArgsLabel")}
              </FieldLabel>
              <Input
                id="settings-custom-args"
                value={customArgs}
                onChange={(e) => setCustomArgs(e.target.value)}
                placeholder={t("settings.customArgsPlaceholder")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="settings-custom-desc">
                {t("settings.customDescLabel")}
              </FieldLabel>
              <Input
                id="settings-custom-desc"
                value={customDesc}
                onChange={(e) => setCustomDesc(e.target.value)}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!customId.trim() || !customCmd.trim()}
              onClick={handleAddCustomAdapter}
            >
              {t("settings.register")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Skill Reader Modal */}
      <Dialog open={Boolean(inspectSkill)} onOpenChange={(open) => !open && setInspectSkill(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{inspectSkill?.id} / SKILL.md</DialogTitle>
            <DialogDescription>{inspectSkill?.description}</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[70vh] rounded-lg border bg-muted/40 p-5">
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed">
              {skillLoading ? t("common.loading") : skillContent}
            </pre>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </>
  );
}
