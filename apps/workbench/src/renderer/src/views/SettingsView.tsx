import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  EyeIcon,
  FolderCogIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  SparklesIcon,
  SunIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWorkbenchStore } from "@/store/workbench-store";
import type {
  CanvasViewportPreference,
  PalladioSkillEntry,
  PalladioSkillId,
  ThemePreference,
  UiLibraryPreset,
} from "../../../shared/ipc-types";

export function SettingsView() {
  const {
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
    setCustomDesc("Custom local stdio ACP agent");
  };

  const handleToggleDefaultSkill = (skillId: PalladioSkillId, enabled: boolean) => {
    const next = enabled
      ? Array.from(new Set([...settings.defaultSkillIds, skillId]))
      : settings.defaultSkillIds.filter((id) => id !== skillId);
    void updateSettings({ defaultSkillIds: next });
  };

  const handleInspectSkill = async (skill: PalladioSkillEntry) => {
    setInspectSkill(skill);
    setSkillLoading(true);
    setSkillContent("");
    try {
      const content = await window.palladio.skills.read(skill.id);
      setSkillContent(content);
    } catch (error) {
      setSkillContent(error instanceof Error ? error.message : String(error));
    } finally {
      setSkillLoading(false);
    }
  };

  const handleCopyMcpConfig = async () => {
    try {
      await navigator.clipboard.writeText(externalMcpConfigJson);
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 2000);
    } catch {
      setCopiedMcp(false);
    }
  };

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-5 p-6">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <SettingsIcon className="size-5 text-primary" />
            <h1 className="text-lg font-semibold tracking-tight">Workbench Settings</h1>
          </div>
          <p className="text-xs text-muted-foreground">
            Configure appearance, sandbox defaults, local ACP Coding Agents, bundled skills, and
            runtime environment inspection.
          </p>
        </div>

        {/* Section 1: Appearance & Workspace Defaults */}
        <Card className="min-w-0">
          <CardHeader className="border-b">
            <CardTitle>Appearance & Workspace Defaults</CardTitle>
            <CardDescription>
              Persisted preferences applied across Palladio Workbench sessions.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel>Theme Preference</FieldLabel>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={settings.theme}
                  onValueChange={(value) => {
                    if (value) {
                      void updateSettings({ theme: value as ThemePreference });
                    }
                  }}
                >
                  <ToggleGroupItem value="system">
                    <MonitorIcon data-icon="inline-start" /> System
                  </ToggleGroupItem>
                  <ToggleGroupItem value="light">
                    <SunIcon data-icon="inline-start" /> Light
                  </ToggleGroupItem>
                  <ToggleGroupItem value="dark">
                    <MoonIcon data-icon="inline-start" /> Dark
                  </ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>Follows OS appearance when set to System.</FieldDescription>
              </Field>

              <Field>
                <FieldLabel>Default Canvas Viewport</FieldLabel>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={settings.defaultViewport}
                  onValueChange={(value) => {
                    if (value) {
                      void updateSettings({
                        defaultViewport: value as CanvasViewportPreference,
                      });
                    }
                  }}
                >
                  <ToggleGroupItem value="desktop">Desktop 1440</ToggleGroupItem>
                  <ToggleGroupItem value="narrow">Narrow 390</ToggleGroupItem>
                  <ToggleGroupItem value="fit">Fit</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>Initial viewport frame used in Canvas preview.</FieldDescription>
              </Field>
            </div>

            <Separator />

            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel>Default Project UI Library</FieldLabel>
                <Select
                  value={settings.defaultUiLibrary}
                  onValueChange={(value) =>
                    void updateSettings({ defaultUiLibrary: value as UiLibraryPreset })
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="shadcn">shadcn</SelectItem>
                      <SelectItem value="base-ui">base-ui</SelectItem>
                      <SelectItem value="antd">antd</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>
                  Preselected preset when initializing a new pure-UI Project.
                </FieldDescription>
              </Field>

              <Field orientation="horizontal" className="pt-2 md:pt-6">
                <Checkbox
                  id="settings-auto-release-ds"
                  checked={settings.autoReleaseInitialDs}
                  onCheckedChange={(checked) =>
                    void updateSettings({ autoReleaseInitialDs: Boolean(checked) })
                  }
                />
                <div className="flex flex-col gap-0.5">
                  <FieldLabel htmlFor="settings-auto-release-ds" className="font-medium">
                    Auto-publish v0.1.0 on new DesignSystem
                  </FieldLabel>
                  <FieldDescription>
                    Immediately tag v0.1.0 when initializing a DesignSystem so Projects can bind.
                  </FieldDescription>
                </div>
              </Field>
            </div>
          </CardContent>
        </Card>

        {/* Section 2: Local ACP Coding Agents */}
        <Card className="min-w-0">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <BotIcon className="size-4 text-primary" /> Local ACP Coding Agents
            </CardTitle>
            <CardDescription>
              Zero-lock-in JSON-RPC 2.0 stdio adapters discovered on your local PATH or registered
              explicitly.
            </CardDescription>
            <CardAction className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={discoverAdapters}>
                <RefreshCwIcon data-icon="inline-start" /> Re-scan PATH
              </Button>
              <Dialog open={customOpen} onOpenChange={setCustomOpen}>
                <DialogTrigger asChild>
                  <Button size="sm">
                    <PlusIcon data-icon="inline-start" /> Add Custom Adapter
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Register Custom Local ACP Adapter</DialogTitle>
                    <DialogDescription>
                      Configure any local stdio ACP Coding Agent binary to persist across sessions.
                    </DialogDescription>
                  </DialogHeader>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="settings-acp-id">Adapter ID</FieldLabel>
                      <Input
                        id="settings-acp-id"
                        value={customId}
                        onChange={(e) => setCustomId(e.target.value)}
                        placeholder="custom-agent"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="settings-acp-name">Display Name</FieldLabel>
                      <Input
                        id="settings-acp-name"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder="Custom ACP Agent"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="settings-acp-cmd">Command / Executable Path</FieldLabel>
                      <Input
                        id="settings-acp-cmd"
                        value={customCmd}
                        onChange={(e) => setCustomCmd(e.target.value)}
                        placeholder="/usr/local/bin/my-acp-agent"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="settings-acp-args">CLI Arguments</FieldLabel>
                      <Input
                        id="settings-acp-args"
                        value={customArgs}
                        onChange={(e) => setCustomArgs(e.target.value)}
                        placeholder="acp --stdio"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="settings-acp-desc">Description</FieldLabel>
                      <Input
                        id="settings-acp-desc"
                        value={customDesc}
                        onChange={(e) => setCustomDesc(e.target.value)}
                        placeholder="Short description"
                      />
                    </Field>
                  </FieldGroup>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setCustomOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      disabled={!customId.trim() || !customCmd.trim()}
                      onClick={handleAddCustomAdapter}
                    >
                      Register Adapter
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field>
              <FieldLabel>Default Coding Agent Adapter</FieldLabel>
              <Select
                value={settings.defaultAdapterId}
                onValueChange={(value) => void updateSettings({ defaultAdapterId: value })}
              >
                <SelectTrigger className="w-full max-w-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {adapters.map((adapter) => (
                      <SelectItem key={adapter.id} value={adapter.id}>
                        {adapter.name} ({adapter.available ? "Ready" : "Not on PATH"})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <div className="flex flex-col gap-2">
              {adapters.map((adapter) => (
                <div
                  key={adapter.id}
                  className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-muted/20 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">{adapter.name}</span>
                      <Badge variant="outline" className="font-mono">
                        {adapter.id}
                      </Badge>
                      <Badge variant={adapter.available ? "secondary" : "outline"}>
                        {adapter.resolutionMode === "binary"
                          ? "Native Binary"
                          : adapter.resolutionMode === "npx-bridge"
                            ? "ACP Registry (npx)"
                            : adapter.available
                              ? "Ready"
                              : "Not Installed"}
                      </Badge>
                      {adapter.localAuthDetected && <Badge variant="secondary">Local Auth</Badge>}
                      {!adapter.builtin && <Badge>Custom</Badge>}
                    </div>
                    <p className="text-muted-foreground">{adapter.description}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                      <span className="min-w-0 break-all">
                        cmd:{" "}
                        <span className="text-foreground">
                          {[
                            adapter.resolvedCommand ?? adapter.command,
                            ...(adapter.resolvedArgs ?? adapter.args),
                          ].join(" ")}
                        </span>
                      </span>
                    </div>
                  </div>
                  {!adapter.builtin && (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="shrink-0 self-start text-destructive sm:self-center"
                      onClick={() => void removeCustomAdapter(adapter.id)}
                    >
                      <Trash2Icon data-icon="inline-start" /> Remove
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Section 3: Bundled Palladio Skills */}
        <Card className="min-w-0">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <SparklesIcon className="size-4 text-primary" /> Bundled Palladio Skills
              (@palladio/skills)
            </CardTitle>
            <CardDescription>
              Choose which workflow skills are enabled by default in the ACP sidebar and inspect
              their full prompts.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {skills.map((skill) => {
              const checked = settings.defaultSkillIds.includes(skill.id);
              return (
                <div
                  key={skill.id}
                  className="flex min-w-0 items-start justify-between gap-3 rounded-lg border p-3 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <Checkbox
                      id={`skill-default-${skill.id}`}
                      checked={checked}
                      onCheckedChange={(val) => handleToggleDefaultSkill(skill.id, Boolean(val))}
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <label
                          htmlFor={`skill-default-${skill.id}`}
                          className="cursor-pointer font-medium text-foreground"
                        >
                          {skill.title}
                        </label>
                        <Badge variant="outline" className="font-mono">
                          {skill.id}
                        </Badge>
                        <Badge variant="secondary">{skill.stage}</Badge>
                      </div>
                      <p className="text-muted-foreground">{skill.description}</p>
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => void handleInspectSkill(skill)}
                  >
                    <EyeIcon data-icon="inline-start" /> Inspect
                  </Button>
                </div>
              );
            })}
          </CardContent>
        </Card>

        {/* Section 4: Workspace Paths, Runtime & External MCP */}
        <Card className="min-w-0">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <FolderCogIcon className="size-4 text-primary" /> Workspace Paths, Runtime & External
              MCP
            </CardTitle>
            <CardDescription>
              Local sandbox root paths, headless Chromium inspection, MCP server configuration, and
              runtime cleanup.
            </CardDescription>
            <CardAction>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void cleanupOrphanServers()}
              >
                <TerminalIcon data-icon="inline-start" /> Sweep Orphan Dev Servers
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-xs">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-muted/30 p-3">
                <span className="font-medium text-muted-foreground">PALLADIO_HOME</span>
                <span className="font-mono break-all text-foreground">
                  {systemInfo?.homeDir ?? "Loading..."}
                </span>
              </div>

              <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-muted-foreground">Headless Chromium</span>
                  <Badge variant={systemInfo?.chromiumPath ? "secondary" : "outline"}>
                    {systemInfo?.chromiumPath ? "Detected" : "Playwright Default"}
                  </Badge>
                </div>
                <span className="font-mono break-all text-foreground">
                  {systemInfo?.chromiumPath ??
                    "Resolved via Playwright cache / PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"}
                </span>
              </div>

              <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-muted/30 p-3">
                <span className="font-medium text-muted-foreground">@palladio/mcp Binary</span>
                <span className="font-mono break-all text-foreground">
                  {systemInfo?.mcpBinPath ?? "Not resolved"}
                </span>
              </div>

              <div className="flex min-w-0 flex-col gap-1 rounded-lg border bg-muted/30 p-3">
                <span className="font-medium text-muted-foreground">Runtime Versions</span>
                <span className="font-mono text-foreground">
                  Electron {systemInfo?.electronVersion ?? "—"} · Node{" "}
                  {systemInfo?.nodeVersion ?? "—"} · {systemInfo?.platform ?? "—"}
                </span>
              </div>
            </div>

            <Separator />

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium text-foreground">External MCP Client Snippet</span>
                  <span className="text-muted-foreground">
                    Paste into external MCP-compatible hosts (e.g. standalone CLI agents) to share
                    the exact same <span className="font-mono">PALLADIO_HOME</span>.
                  </span>
                </div>
                <Button size="sm" variant="outline" onClick={handleCopyMcpConfig}>
                  {copiedMcp ? (
                    <>
                      <CheckIcon data-icon="inline-start" /> Copied
                    </>
                  ) : (
                    <>
                      <CopyIcon data-icon="inline-start" /> Copy MCP Config
                    </>
                  )}
                </Button>
              </div>
              <div className="rounded-md bg-foreground p-3 text-background">
                <pre className="overflow-x-auto font-mono text-[11px]">{externalMcpConfigJson}</pre>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Bundled SKILL.md Reader Dialog */}
      <Dialog open={inspectSkill !== null} onOpenChange={(open) => !open && setInspectSkill(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{inspectSkill?.title ?? "Skill Prompt"}</DialogTitle>
            <DialogDescription>
              <span className="font-mono">{inspectSkill?.id}</span> — Bundled{" "}
              <span className="font-mono">SKILL.md</span> specification
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-96 rounded-md border bg-muted/40 p-3">
            {skillLoading ? (
              <p className="text-xs text-muted-foreground">Loading SKILL.md...</p>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
                {skillContent}
              </pre>
            )}
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInspectSkill(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ScrollArea>
  );
}
