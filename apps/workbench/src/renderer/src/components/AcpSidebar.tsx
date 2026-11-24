import {
  CameraIcon,
  CheckIcon,
  ChevronRightIcon,
  CrosshairIcon,
  GitBranchIcon,
  Loader2Icon,
  MessageSquareIcon,
  OctagonXIcon,
  SendIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentHarnessPicker } from "@/components/AgentHarnessPicker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";

interface AcpSidebarProps {
  onCreateDraft?: () => void;
}

const STARTER_PROMPTS = [
  "Add a Drawer edit flow with error & submit result scenes in src/scenes/ and palladio.canvas.json",
  "Audit this Draft against our DesignSystem tokens, components, and active DDRs",
  "Refine the selected element's spacing and hierarchy while keeping all token bindings intact",
];

export function AcpSidebar({ onCreateDraft }: AcpSidebarProps) {
  const {
    initialized,
    selectedProjectId,
    activeDraftId,
    adapters,
    selectedAdapterId,
    acpSessions,
    acpConnecting,
    skills,
    activeSkillIds,
    selectedElements,
    selectedFrameId,
    canvasDoc,
    comments,
    lastCapture,
    removeSelectedElement,
    clearSelectedElements,
    toggleSkill,
    ensureAcpSession,
    sendAcpPrompt,
    resolveAcpPermission,
    cancelAcpTurn,
  } = useWorkbenchStore();

  const [promptInput, setPromptInput] = useState("");
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const autoConnectAttemptedRef = useRef<string>("");

  const draftKey =
    selectedProjectId && activeDraftId ? `${selectedProjectId}::${activeDraftId}` : null;
  const session = draftKey ? acpSessions[draftKey] : undefined;
  const openCommentsCount = comments.filter((c) => c.status === "open").length;
  const selectedFrame = selectedFrameId ? canvasDoc?.frames[selectedFrameId] : undefined;
  const activeAdapter = adapters.find((a) => a.id === selectedAdapterId);

  // Transparent background ACP auto-connect when entering a Draft with a ready local adapter
  useEffect(() => {
    if (!initialized || !selectedProjectId || !activeDraftId || !activeAdapter?.available) {
      return;
    }
    const tupleKey = `${selectedProjectId}::${activeDraftId}::${selectedAdapterId}`;
    if (session?.adapterId === selectedAdapterId || autoConnectAttemptedRef.current === tupleKey) {
      return;
    }
    autoConnectAttemptedRef.current = tupleKey;
    void ensureAcpSession({ adapterId: selectedAdapterId, silent: true });
  }, [
    initialized,
    selectedProjectId,
    activeDraftId,
    selectedAdapterId,
    activeAdapter?.available,
    session?.adapterId,
    ensureAcpSession,
  ]);

  const messageCount = session?.messages.length ?? 0;
  useEffect(() => {
    if (messageCount > 0) {
      scrollAnchorRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messageCount]);

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? promptInput).trim();
    if (!trimmed) return;
    if (!overrideText) setPromptInput("");
    await sendAcpPrompt(trimmed);
  };

  return (
    <aside
      className="flex h-full w-[340px] shrink-0 flex-col overflow-hidden border-r bg-sidebar"
      aria-label="Local ACP Coding Agent"
    >
      {/* Clean Minimal Single-Row Header (44px) — no top dropdowns near traffic lights */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {acpConnecting ? (
            <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
          ) : (
            <span
              className={cn(
                "size-2 shrink-0 rounded-full transition-colors",
                session
                  ? session.isRunning
                    ? "bg-primary"
                    : "bg-live"
                  : activeAdapter?.available
                    ? "bg-muted-foreground/45"
                    : "bg-destructive/70",
              )}
              title={
                session
                  ? session.isRunning
                    ? "Agent working"
                    : `Connected to ${session.adapterId}`
                  : "Auto-connecting in background"
              }
            />
          )}
          <span className="text-[13px] font-medium text-foreground">Agent</span>
          {activeDraftId && (
            <span className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
              {activeDraftId}
            </span>
          )}
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <Button
              size="xs"
              variant="ghost"
              className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              title="Configure attached Palladio Skills"
            >
              <SlidersHorizontalIcon className="size-3" />
              <span className="tabular-nums">Skills ({activeSkillIds.length})</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-2.5">
            <div className="mb-2 px-1 text-xs font-medium text-foreground">
              Attached skills for this turn
            </div>
            <div className="flex flex-col gap-1">
              {skills.map((skill) => {
                const active = activeSkillIds.includes(skill.id);
                const checkboxId = `acp-skill-${skill.id}`;
                return (
                  <div
                    key={skill.id}
                    className="flex items-start gap-2 rounded-md px-1.5 py-1.5 text-xs transition-colors hover:bg-accent"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={active}
                      onCheckedChange={() => toggleSkill(skill.id)}
                      className="mt-0.5"
                    />
                    <label htmlFor={checkboxId} className="min-w-0 flex-1 cursor-pointer">
                      <div className="font-mono text-[11px] font-medium text-foreground">
                        {skill.id}
                      </div>
                      <div className="line-clamp-2 text-[11px] text-muted-foreground">
                        {skill.description}
                      </div>
                    </label>
                  </div>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* Conversation Stream */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex min-w-0 flex-col gap-3.5 p-3.5">
          {!activeDraftId ? (
            <div className="flex flex-col items-start gap-3 rounded-xl border bg-card p-4">
              <div className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <GitBranchIcon className="size-4" />
              </div>
              <div>
                <div className="text-[13px] font-medium text-foreground">
                  Start an isolated Draft
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  ACP sessions always bind 1:1 to a Git worktree Draft so agent edits stay safely
                  isolated from your accepted baseline.
                </p>
              </div>
              {onCreateDraft && selectedProjectId && (
                <Button size="sm" onClick={onCreateDraft}>
                  New Draft
                </Button>
              )}
            </div>
          ) : !session || session.messages.length === 0 ? (
            <div className="flex flex-col gap-4 py-2">
              <div className="flex flex-col gap-1">
                <div className="text-[13px] font-medium text-foreground">
                  Draft{" "}
                  <span className="font-mono text-xs text-muted-foreground">{activeDraftId}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Click or Shift+Click elements on the canvas to attach source context, or describe
                  the next page, state, or design refinement.
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                {STARTER_PROMPTS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setPromptInput(suggestion)}
                    className="rounded-lg border bg-card px-3 py-2 text-left text-xs leading-relaxed text-foreground/85 transition-colors hover:border-foreground/20 hover:text-foreground"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            session.messages.map((msg) => (
              <div
                key={msg.id}
                className={cn("flex min-w-0 flex-col gap-1", msg.role === "user" && "items-end")}
              >
                {msg.role === "user" ? (
                  <div className="max-w-[92%] break-words rounded-xl bg-muted px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">
                    {msg.text}
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      {activeAdapter?.name.replace(/\s*\(ACP\)\s*$/i, "") ?? "Agent"}
                    </div>
                    <div className="break-words text-[13px] leading-relaxed whitespace-pre-wrap text-foreground">
                      {msg.text || "…"}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {/* Collapsible Tool Calls across messages */}
          {session &&
            (() => {
              const allTools = session.messages.flatMap((m) => m.toolCalls ?? []);
              if (allTools.length === 0) return null;
              return (
                <div className="flex flex-col gap-1">
                  {allTools.map((tool) => {
                    const isOpen = Boolean(expandedTools[tool.toolCallId]);
                    return (
                      <div
                        key={tool.toolCallId}
                        className="overflow-hidden rounded-lg border bg-card/80 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTools((prev) => ({
                              ...prev,
                              [tool.toolCallId]: !prev[tool.toolCallId],
                            }))
                          }
                          className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
                        >
                          <ChevronRightIcon
                            className={cn(
                              "size-3 shrink-0 transition-transform",
                              isOpen && "rotate-90",
                            )}
                          />
                          <WrenchIcon className="size-3 shrink-0" />
                          <span className="min-w-0 flex-1 truncate font-mono text-foreground/90">
                            {tool.title}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {tool.status}
                          </span>
                        </button>
                        {isOpen && (
                          <pre className="max-h-36 overflow-auto border-t bg-muted/40 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
                            {JSON.stringify(
                              { kind: tool.kind, status: tool.status, input: tool.rawInput },
                              null,
                              2,
                            )}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

          {/* Pending Permission Requests */}
          {session && session.pendingPermissions.length > 0 && (
            <div className="flex flex-col gap-2">
              {session.pendingPermissions.map((perm) => (
                <div
                  key={perm.requestId}
                  className="flex flex-col gap-2.5 rounded-xl border border-amber-500/30 bg-card p-3"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-foreground">Permission required</div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {perm.title}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => void resolveAcpPermission(perm.requestId, { cancelled: true })}
                    >
                      Deny
                    </Button>
                    {perm.options.map((opt) => (
                      <Button
                        key={opt.optionId}
                        size="xs"
                        variant={opt.kind.startsWith("allow") ? "default" : "outline"}
                        onClick={() =>
                          void resolveAcpPermission(perm.requestId, { optionId: opt.optionId })
                        }
                      >
                        <CheckIcon data-icon="inline-start" />
                        {opt.name}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div ref={scrollAnchorRef} />
        </div>
      </ScrollArea>

      {/* Composer with Multi-Element Context Chips & Seamless Harness/Model/Reasoning Picker */}
      <div className="shrink-0 border-t bg-sidebar p-2.5">
        {(selectedElements.length > 0 || selectedFrame || openCommentsCount > 0 || lastCapture) && (
          <div className="mb-2 flex flex-wrap items-center gap-1">
            {selectedFrame && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-mono text-[10.5px] text-foreground">
                <span className="truncate">{selectedFrame.title}</span>
              </span>
            )}
            {selectedElements.map((el) => {
              const chipKey = `${el.frameId ?? ""}::${el.selector}`;
              const label = el.sourceFile
                ? `${el.sourceFile.split("/").pop()}:${el.sourceLine ?? 1}`
                : (el.componentName ?? el.selector);
              return (
                <span
                  key={chipKey}
                  title={`${el.componentName ?? el.tagName} (${el.selector})`}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-selection/30 bg-selection/10 px-2 py-0.5 font-mono text-[10.5px] text-foreground"
                >
                  <CrosshairIcon className="size-2.5 shrink-0 text-selection" />
                  <span className="max-w-44 truncate">{label}</span>
                  <button
                    type="button"
                    onClick={() => removeSelectedElement(el.selector, el.frameId)}
                    className="ml-0.5 rounded hover:bg-foreground/10"
                    title="Remove element context"
                  >
                    <XIcon className="size-2.5" />
                  </button>
                </span>
              );
            })}
            {selectedElements.length > 1 && (
              <button
                type="button"
                onClick={clearSelectedElements}
                className="px-1 text-[10.5px] text-muted-foreground hover:text-foreground"
              >
                Clear ({selectedElements.length})
              </button>
            )}
            {openCommentsCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                <MessageSquareIcon className="size-2.5" />
                {openCommentsCount} open
              </span>
            )}
            {lastCapture && (
              <span className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                <CameraIcon className="size-2.5" />
                Snapshot
              </span>
            )}
          </div>
        )}

        <div className="flex flex-col rounded-xl border bg-card p-2 transition-colors focus-within:border-foreground/25">
          <Textarea
            rows={3}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              activeDraftId
                ? "Ask agent to build pages, add states, or refine UI…"
                : "Create or activate a Draft first…"
            }
            disabled={!activeDraftId}
            className="min-h-14 resize-none border-0 bg-transparent p-1 text-[13px] shadow-none focus-visible:ring-0"
          />
          <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
            <AgentHarnessPicker />
            {session?.isRunning ? (
              <Button size="xs" variant="destructive" onClick={() => void cancelAcpTurn()}>
                <OctagonXIcon data-icon="inline-start" /> Stop
              </Button>
            ) : (
              <Button
                size="xs"
                disabled={!activeDraftId || !promptInput.trim()}
                onClick={() => void handleSend()}
              >
                <SendIcon data-icon="inline-start" /> Send
              </Button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
