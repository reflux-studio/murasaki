import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  FolderCogIcon,
  LanguagesIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SunIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type {
  CanvasViewportPreference,
  LocalePreference,
  PalladioSkillEntry,
  PalladioSkillId,
  ThemePreference,
} from "../../../shared/ipc-types";

type SettingsSection = "general" | "agents" | "skills" | "runtime";

export function SettingsModal() {
  const { t } = useI18n();
  const {
    settingsOpen,
    setSettingsOpen,
    settings,
    systemInfo,
    adapters,
    skills,
    busy,
    updateSettings,
    discoverAdapters,
    registerCustomAdapter,
    removeCustomAdapter,
    cleanupOrphanServers,
  } = useWorkbenchStore();

  const [section, setSection] = useState<SettingsSection>("general");
  const [customOpen, setCustomOpen] = useState(false);
  const [customId, setCustomId] = useState("custom-agent");
  const [customName, setCustomName] = useState("Custom ACP Agent");
  const [customCmd, setCustomCmd] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customDesc, setCustomDesc] = useState("Custom local stdio ACP agent");

  const [inspectSkill, setInspectSkill] = useState<PalladioSkillEntry | null>(null);
  const [skillContent, setSkillContent] = useState("");
  const [skillLoading, setSkillLoading] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const externalMcpConfigJson = useMemo(() => {
    const config = {
      mcpServers: {
        palladio: {
          command: "node",
          args: [systemInfo?.mcpBinPath ?? "<path-to-palladio-mcp-dist-bin.js>"],
          env: {
            PALLADIO_HOME: systemInfo?.homeDir ?? "~/.palladio",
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
      description: customDesc.trim() || "Custom local stdio ACP agent",
    });
    setCustomOpen(false);
    setCustomId("custom-agent");
    setCustomName("Custom ACP Agent");
    setCustomCmd("");
    setCustomArgs("");
  };

  const handleToggleDefaultSkill = (skillId: PalladioSkillId, checked: boolean) => {
    const current = settings.defaultSkillIds;
    const next = checked
      ? Array.from(new Set([...current, skillId]))
      : current.filter((id) => id !== skillId);
    void updateSettings({ defaultSkillIds: next });
  };

  const handleOpenSkillDoc = async (entry: PalladioSkillEntry) => {
    setInspectSkill(entry);
    setSkillLoading(true);
    try {
      const content = await window.palladio.skills.read(entry.id);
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

  const navItems: Array<{ id: SettingsSection; label: string; icon: typeof SettingsIcon }> = [
    { id: "general", label: t("settings.navGeneral"), icon: SlidersHorizontalIcon },
    { id: "agents", label: t("settings.navAgents"), icon: BotIcon },
    { id: "skills", label: t("settings.navSkills"), icon: SettingsIcon },
    { id: "runtime", label: t("settings.navRuntime"), icon: FolderCogIcon },
  ];

  return (
    <>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="flex h-[min(600px,82vh)] w-[min(780px,calc(100vw-32px))] sm:max-w-[780px] flex-col gap-0 overflow-hidden p-0">
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-5">
            <div>
              <DialogTitle className="text-sm font-semibold">{t("settings.title")}</DialogTitle>
              <DialogDescription className="sr-only">{t("settings.srDesc")}</DialogDescription>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Left category nav */}
            <nav className="flex w-44 shrink-0 flex-col gap-0.5 border-r bg-sidebar p-2.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={cn(
                      "flex h-8 items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-colors",
                      active
                        ? "bg-sidebar-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right panel */}
            <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 flex-col gap-5 p-5">
                {section === "general" && (
                  <>
                    <div className="flex min-w-0 flex-col gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        {t("settings.appearance")}
                      </h3>
                      <div className="divide-y overflow-hidden rounded-xl border bg-card">
                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.languageLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.languageDesc")}
                            </div>
                          </div>
                          <ToggleGroup
                            type="single"
                            variant="outline"
                            size="sm"
                            spacing={0}
                            className="shrink-0"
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
                        </div>

                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.themeLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.themeDesc")}
                            </div>
                          </div>
                          <ToggleGroup
                            type="single"
                            variant="outline"
                            size="sm"
                            spacing={0}
                            className="shrink-0"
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
                        </div>

                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.viewportLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.viewportDesc")}
                            </div>
                          </div>
                          <Select
                            value={settings.defaultViewport}
                            onValueChange={(value) =>
                              void updateSettings({
                                defaultViewport: value as CanvasViewportPreference,
                              })
                            }
                          >
                            <SelectTrigger size="sm" className="w-36 shrink-0">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                <SelectItem value="desktop">
                                  {t("settings.viewportDesktop")}
                                </SelectItem>
                                <SelectItem value="narrow">
                                  {t("settings.viewportNarrow")}
                                </SelectItem>
                                <SelectItem value="fit">{t("settings.viewportFit")}</SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        {t("settings.sandboxDefaults")}
                      </h3>
                      <div className="divide-y overflow-hidden rounded-xl border bg-card">
                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.builtinRuntimeLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.builtinRuntimeDescPre")}{" "}
                              <span className="font-mono">@ui-sdk</span> +{" "}
                              <span className="font-mono">esbuild</span> + Tailwind v4{" "}
                              {t("settings.builtinRuntimeDescPost")}
                            </div>
                          </div>
                          <Badge variant="outline" className="shrink-0 font-mono text-[11px]">
                            palladio-ui-sdk
                          </Badge>
                        </div>

                        <div className="flex items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.autoReleaseLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.autoReleaseDesc")}
                            </div>
                          </div>
                          <Switch
                            className="shrink-0"
                            checked={settings.autoReleaseInitialDs}
                            onCheckedChange={(checked) =>
                              void updateSettings({ autoReleaseInitialDs: checked })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {section === "agents" && (
                  <div className="flex min-w-0 flex-col gap-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-xs font-medium text-muted-foreground">
                          {t("settings.agentsHeader")}
                        </h3>
                        <p className="mt-0.5 text-[11px] text-muted-foreground/80">
                          {t("settings.agentsSub")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => void discoverAdapters()}>
                          <RefreshCwIcon data-icon="inline-start" /> {t("settings.rescan")}
                        </Button>
                        <Button size="sm" onClick={() => setCustomOpen(true)}>
                          <PlusIcon data-icon="inline-start" /> {t("settings.custom")}
                        </Button>
                      </div>
                    </div>

                    <div className="divide-y overflow-hidden rounded-xl border bg-card">
                      <div className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium">
                            {t("settings.defaultHarness")}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {t("settings.defaultHarnessDesc")}
                          </div>
                        </div>
                        <Select
                          value={settings.defaultAdapterId}
                          onValueChange={(value) =>
                            void updateSettings({ defaultAdapterId: value })
                          }
                        >
                          <SelectTrigger size="sm" className="w-48 shrink-0">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent align="end">
                            <SelectGroup>
                              {adapters.map((adapter) => (
                                <SelectItem key={adapter.id} value={adapter.id}>
                                  {adapter.name}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </div>

                      {adapters.map((adapter) => {
                        const isCustom = settings.customAdapters.some((c) => c.id === adapter.id);
                        const fullCmd = [
                          adapter.resolvedCommand ?? adapter.command,
                          ...(adapter.resolvedArgs ?? []),
                        ]
                          .filter(Boolean)
                          .join(" ");
                        const ready =
                          adapter.available &&
                          (adapter.localAuthDetected || adapter.resolutionMode === "binary");
                        return (
                          <div
                            key={adapter.id}
                            className="flex min-w-0 items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <span
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    adapter.available
                                      ? ready
                                        ? "bg-live"
                                        : "bg-amber-500"
                                      : "bg-muted-foreground/40",
                                  )}
                                />
                                <span className="truncate text-[13px] font-medium">
                                  {adapter.name}
                                </span>
                                <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                                  {adapter.resolutionMode}
                                </Badge>
                                <span className="text-[11px] text-muted-foreground">
                                  {!adapter.available
                                    ? t("settings.statusNotInstalled")
                                    : ready
                                      ? t("settings.statusReady")
                                      : t("settings.statusAuthNeeded")}
                                </span>
                              </div>
                              <div
                                title={fullCmd}
                                className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                              >
                                {fullCmd}
                              </div>
                            </div>
                            {isCustom && (
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                className="shrink-0"
                                onClick={() => void removeCustomAdapter(adapter.id)}
                                title={t("settings.removeAdapterTooltip")}
                              >
                                <Trash2Icon className="text-destructive" />
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {section === "skills" && (
                  <div className="flex min-w-0 flex-col gap-2">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      {t("settings.skillsHeader")}
                    </h3>
                    <div className="divide-y overflow-hidden rounded-xl border bg-card">
                      {skills.map((skill) => {
                        const checked = settings.defaultSkillIds.includes(skill.id);
                        return (
                          <div
                            key={skill.id}
                            className="flex min-w-0 items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-mono text-[12px] font-medium">
                                {skill.id}
                              </div>
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                {skill.description}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => void handleOpenSkillDoc(skill)}
                              >
                                <EyeIcon data-icon="inline-start" /> {t("settings.readSkill")}
                              </Button>
                              <Switch
                                checked={checked}
                                onCheckedChange={(val) => handleToggleDefaultSkill(skill.id, val)}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {section === "runtime" && (
                  <div className="flex min-w-0 flex-col gap-4">
                    <div className="flex min-w-0 flex-col gap-2">
                      <h3 className="text-xs font-medium text-muted-foreground">
                        {t("settings.runtimeStorageHeader")}
                      </h3>
                      <div className="divide-y overflow-hidden rounded-xl border bg-card text-xs">
                        <div className="flex min-w-0 items-center justify-between gap-4 px-4 py-3">
                          <span className="shrink-0 text-muted-foreground">PALLADIO_HOME</span>
                          <code
                            title={systemInfo?.homeDir ?? "~/.palladio"}
                            className="min-w-0 truncate font-mono text-[11px]"
                          >
                            {systemInfo?.homeDir ?? "~/.palladio"}
                          </code>
                        </div>
                        <div className="flex min-w-0 items-center justify-between gap-4 px-4 py-3">
                          <span className="shrink-0 text-muted-foreground">
                            {t("settings.runtimeLabel")}
                          </span>
                          <code className="min-w-0 truncate font-mono text-[11px]">
                            Node {systemInfo?.nodeVersion ?? "-"} · Electron{" "}
                            {systemInfo?.electronVersion ?? "-"}
                          </code>
                        </div>
                        <div className="flex min-w-0 items-center justify-between gap-4 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium">
                              {t("settings.orphanServersLabel")}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {t("settings.orphanServersDesc")}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="shrink-0"
                            disabled={busy}
                            onClick={() => void cleanupOrphanServers()}
                          >
                            <TerminalIcon data-icon="inline-start" /> {t("settings.sweep")}
                          </Button>
                        </div>
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-col gap-2">
                      <div className="flex items-center justify-between gap-3">
                        <h3 className="text-xs font-medium text-muted-foreground">
                          {t("settings.mcpSnippetHeader")}
                        </h3>
                        <Button size="xs" variant="outline" onClick={handleCopyMcp}>
                          {copiedMcp ? (
                            <CheckIcon data-icon="inline-start" />
                          ) : (
                            <CopyIcon data-icon="inline-start" />
                          )}
                          {copiedMcp ? t("common.copied") : t("settings.copyJson")}
                        </Button>
                      </div>
                      <pre className="w-full max-w-full overflow-x-auto rounded-xl border bg-muted/60 p-3 font-mono text-[11px] leading-relaxed">
                        {externalMcpConfigJson}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>
        </DialogContent>
      </Dialog>

      {/* Custom ACP Adapter Modal */}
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
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{inspectSkill?.id} / SKILL.md</DialogTitle>
            <DialogDescription>{inspectSkill?.description}</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[56vh] rounded-lg border bg-muted/40 p-4">
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed">
              {skillLoading ? t("common.loading") : skillContent}
            </pre>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </>
  );
}
