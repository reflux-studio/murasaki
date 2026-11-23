import {
  BotIcon,
  CheckIcon,
  OctagonXIcon,
  PlugZapIcon,
  PlusIcon,
  SendIcon,
  ShieldAlertIcon,
  SparklesIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

export function AcpSidebar() {
  const {
    selectedProjectId,
    activeDraftId,
    adapters,
    selectedAdapterId,
    acpSessions,
    skills,
    activeSkillIds,
    selectedElement,
    comments,
    lastCapture,
    busy,
    setSelectedAdapterId,
    toggleSkill,
    registerCustomAdapter,
    ensureAcpSession,
    sendAcpPrompt,
    resolveAcpPermission,
    cancelAcpTurn,
  } = useWorkbenchStore();

  const [promptInput, setPromptInput] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  const [customId, setCustomId] = useState("custom-agent");
  const [customName, setCustomName] = useState("Custom ACP Agent");
  const [customCmd, setCustomCmd] = useState("");
  const [customArgs, setCustomArgs] = useState("");

  const draftKey =
    selectedProjectId && activeDraftId ? `${selectedProjectId}::${activeDraftId}` : null;
  const session = draftKey ? acpSessions[draftKey] : undefined;
  const openCommentsCount = comments.filter((c) => c.status === "open").length;

  const handleSend = async () => {
    const trimmed = promptInput.trim();
    if (!trimmed) return;
    setPromptInput("");
    await sendAcpPrompt(trimmed);
  };

  const handleAddCustom = async () => {
    if (!customId.trim() || !customCmd.trim()) return;
    await registerCustomAdapter({
      id: customId.trim(),
      name: customName.trim() || customId.trim(),
      command: customCmd.trim(),
      args: customArgs
        .split(" ")
        .map((a) => a.trim())
        .filter(Boolean),
      description: "Custom local stdio ACP agent",
    });
    setCustomOpen(false);
  };

  return (
    <aside className="flex h-full w-88 shrink-0 flex-col overflow-hidden border-l bg-card">
      {/* Header: Local ACP Adapter Selector & 1:1 Draft Binding */}
      <div className="flex flex-col gap-2.5 border-b bg-muted/30 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <BotIcon className="size-4 text-primary" /> Local ACP Agent
          </div>
          {session ? (
            <Badge variant="secondary">Isolated: {session.draftId}</Badge>
          ) : (
            <Badge variant="outline">Disconnected</Badge>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-1.5">
          <Select value={selectedAdapterId} onValueChange={setSelectedAdapterId}>
            <SelectTrigger size="sm" className="min-w-0 flex-1 overflow-hidden">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {adapters.map((adapter) => (
                  <SelectItem key={adapter.id} value={adapter.id}>
                    {adapter.name} {adapter.available ? "(ready)" : "(not on PATH)"}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Dialog open={customOpen} onOpenChange={setCustomOpen}>
            <DialogTrigger asChild>
              <Button size="icon-sm" variant="outline" title="Register custom ACP binary">
                <PlusIcon />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Register Custom Local ACP Adapter</DialogTitle>
                <DialogDescription>
                  Configure any JSON-RPC 2.0 stdio ACP Coding Agent binary.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="acp-custom-id">Adapter ID</FieldLabel>
                  <Input
                    id="acp-custom-id"
                    value={customId}
                    onChange={(e) => setCustomId(e.target.value)}
                    placeholder="adapter-id"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="acp-custom-name">Display Name</FieldLabel>
                  <Input
                    id="acp-custom-name"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Display Name"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="acp-custom-cmd">Command Path</FieldLabel>
                  <Input
                    id="acp-custom-cmd"
                    value={customCmd}
                    onChange={(e) => setCustomCmd(e.target.value)}
                    placeholder="Executable path or command"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="acp-custom-args">Arguments</FieldLabel>
                  <Input
                    id="acp-custom-args"
                    value={customArgs}
                    onChange={(e) => setCustomArgs(e.target.value)}
                    placeholder="Space-separated CLI args (optional)"
                  />
                </Field>
              </FieldGroup>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCustomOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={handleAddCustom}>Register</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Button size="sm" disabled={busy || !activeDraftId} onClick={ensureAcpSession}>
            <PlugZapIcon data-icon="inline-start" /> {session ? "Reconnect" : "Connect"}
          </Button>
        </div>

        {/* Bundled Palladio Skills selector */}
        <div className="flex flex-wrap gap-1">
          {skills.map((skill) => {
            const active = activeSkillIds.includes(skill.id);
            return (
              <Button
                key={skill.id}
                size="xs"
                variant={active ? "secondary" : "outline"}
                onClick={() => toggleSkill(skill.id)}
                title={skill.description}
                className="font-mono text-[10px]"
              >
                <SparklesIcon data-icon="inline-start" /> {skill.id}
              </Button>
            );
          })}
        </div>
      </div>

      {/* Transcript & Interactive Permission Prompts */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2.5 p-3">
          {!activeDraftId ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BotIcon />
                </EmptyMedia>
                <EmptyTitle>No Draft Bound</EmptyTitle>
                <EmptyDescription>
                  Each ACP Agent session binds 1:1 to an isolated Draft worktree. Create or switch
                  to a Draft first.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : !session ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PlugZapIcon />
                </EmptyMedia>
                <EmptyTitle>Ready to Connect</EmptyTitle>
                <EmptyDescription>
                  Click Connect or send a prompt to spawn your local ACP Coding Agent inside Draft{" "}
                  <span className="font-mono text-foreground">{activeDraftId}</span> with Palladio
                  MCP attached.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              {session.messages.map((msg) => (
                <Card
                  key={msg.id}
                  size="sm"
                  className={cn(
                    msg.role === "user"
                      ? "ml-6 bg-foreground text-background"
                      : "mr-3 bg-muted/40 text-foreground",
                  )}
                >
                  <CardHeader>
                    <CardTitle
                      className={cn(
                        "flex items-center justify-between text-[10px] font-medium",
                        msg.role === "user" ? "text-background/70" : "text-muted-foreground",
                      )}
                    >
                      <span>{msg.role === "user" ? "You" : session.adapterId}</span>
                      {msg.stopReason && <span className="font-mono">{msg.stopReason}</span>}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-1.5 text-xs">
                    {msg.text && (
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.text}</div>
                    )}
                    {msg.toolCalls && msg.toolCalls.length > 0 && (
                      <div className="flex flex-col gap-1 pt-1">
                        {msg.toolCalls.map((tc) => (
                          <div
                            key={tc.toolCallId}
                            className="flex items-center justify-between rounded border bg-card px-2 py-1 font-mono text-[10px] text-foreground"
                          >
                            <span className="flex items-center gap-1 truncate">
                              <WrenchIcon className="size-3 shrink-0 text-primary" />
                              {tc.title}
                            </span>
                            <Badge variant={tc.status === "completed" ? "secondary" : "outline"}>
                              {tc.status}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}

              {session.pendingPermissions.map((perm) => (
                <Alert key={perm.requestId}>
                  <ShieldAlertIcon />
                  <AlertTitle>Permission Required: {perm.title}</AlertTitle>
                  <AlertDescription className="flex flex-wrap gap-1.5 pt-1">
                    {perm.options.map((opt) => (
                      <Button
                        key={opt.optionId}
                        size="xs"
                        variant={opt.kind.startsWith("reject") ? "outline" : "default"}
                        onClick={() =>
                          resolveAcpPermission(perm.requestId, { optionId: opt.optionId })
                        }
                      >
                        <CheckIcon data-icon="inline-start" /> {opt.name}
                      </Button>
                    ))}
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => resolveAcpPermission(perm.requestId, { cancelled: true })}
                    >
                      <XIcon data-icon="inline-start" /> Cancel
                    </Button>
                  </AlertDescription>
                </Alert>
              ))}
            </>
          )}
        </div>
      </ScrollArea>

      <Separator />

      {/* Context Chips + Composer */}
      <div className="flex flex-col gap-2 bg-muted/30 p-3">
        <div className="flex flex-wrap items-center gap-1">
          {selectedElement && (
            <Badge>Selected: {selectedElement.componentName ?? selectedElement.selector}</Badge>
          )}
          {openCommentsCount > 0 && (
            <Badge variant="outline">{openCommentsCount} open comment(s)</Badge>
          )}
          {lastCapture && (
            <Badge variant="outline">{lastCapture.screenshots.length} screenshot(s)</Badge>
          )}
          {session && session.queueLength > 0 && (
            <Badge variant="secondary">{session.queueLength} queued</Badge>
          )}
        </div>

        <Textarea
          rows={3}
          value={promptInput}
          disabled={!activeDraftId}
          onChange={(e) => setPromptInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={
            activeDraftId
              ? "Instruct agent for this Draft (Cmd/Ctrl+Enter to send)..."
              : "Create/select a Draft to enable chat..."
          }
        />

        <div className="flex items-center justify-between">
          {session?.isRunning ? (
            <Button size="xs" variant="destructive" onClick={cancelAcpTurn}>
              <OctagonXIcon data-icon="inline-start" /> Cancel Turn
            </Button>
          ) : (
            <span className="font-mono text-[10px] text-muted-foreground">
              MCP: palladio · 4 safe primitives
            </span>
          )}
          <Button size="sm" disabled={!activeDraftId || !promptInput.trim()} onClick={handleSend}>
            <SendIcon data-icon="inline-start" /> Send
          </Button>
        </div>
      </div>
    </aside>
  );
}
