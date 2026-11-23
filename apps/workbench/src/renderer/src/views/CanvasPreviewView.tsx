import {
  AlertCircleIcon,
  CameraIcon,
  CheckIcon,
  ImagePlusIcon,
  LayersIcon,
  MessageSquareIcon,
  MonitorIcon,
  MousePointerClickIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SmartphoneIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { PreviewFrame, type PreviewFrameHandle } from "@/components/PreviewFrame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type CanvasViewport, useWorkbenchStore } from "@/store/workbench-store";

export function CanvasPreviewView() {
  const {
    selectedProjectId,
    activeDraftId,
    projectInspection,
    servers,
    viewport,
    activeRoute,
    selectionMode,
    selectedElement,
    comments,
    variations,
    lastCapture,
    busy,
    setViewport,
    setActiveRoute,
    setSelectionMode,
    resolveSelectedElement,
    startServer,
    stopServer,
    captureCurrentRoute,
    addComment,
    editComment,
    toggleCommentStatus,
    deleteComment,
    activateVariation,
    keepVariation,
    discardVariation,
  } = useWorkbenchStore();

  const frameRef = useRef<PreviewFrameHandle | null>(null);
  const [webviewErrors, setWebviewErrors] = useState<string[]>([]);
  const [commentText, setCommentText] = useState("");
  const [attachment, setAttachment] = useState<{
    label: string;
    dataUrl: string;
    mimeType?: string;
  } | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");

  const activeServer = servers.find(
    (s) => s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
  );

  const previewUrl = activeServer
    ? `${activeServer.url}${activeRoute.startsWith("/") ? activeRoute : `/${activeRoute}`}`
    : null;

  useEffect(() => {
    void previewUrl;
    setWebviewErrors([]);
  }, [previewUrl]);

  const handleFileAttach = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAttachment({
          label: file.name,
          dataUrl: reader.result,
          mimeType: file.type,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitComment = async () => {
    if (!commentText.trim()) return;
    await addComment(commentText, attachment ? [attachment] : undefined);
    setCommentText("");
    setAttachment(null);
  };

  if (!selectedProjectId) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Empty className="max-w-md border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayersIcon />
            </EmptyMedia>
            <EmptyTitle>No Project Selected</EmptyTitle>
            <EmptyDescription>
              Select or initialize a pure-UI Project from the left rail to start designing.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-2">
        <div className="flex items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={viewport}
            onValueChange={(value) => {
              if (value) setViewport(value as CanvasViewport);
            }}
          >
            <ToggleGroupItem value="desktop">
              <MonitorIcon data-icon="inline-start" /> Desktop 1440
            </ToggleGroupItem>
            <ToggleGroupItem value="narrow">
              <SmartphoneIcon data-icon="inline-start" /> Narrow 390
            </ToggleGroupItem>
            <ToggleGroupItem value="fit">Fit</ToggleGroupItem>
          </ToggleGroup>

          <Input
            className="h-8 w-40 font-mono text-xs"
            value={activeRoute}
            onChange={(e) => setActiveRoute(e.target.value)}
            placeholder="/"
          />

          <Button
            size="sm"
            variant={selectionMode ? "default" : "outline"}
            onClick={() => setSelectionMode(!selectionMode)}
          >
            <MousePointerClickIcon data-icon="inline-start" />
            {selectionMode ? "Selecting Element" : "Inspect Element"}
          </Button>

          <Button size="sm" variant="outline" disabled={busy} onClick={captureCurrentRoute}>
            <CameraIcon data-icon="inline-start" /> Capture Viewports
          </Button>
        </div>

        <div className="flex items-center gap-2">
          {activeServer ? (
            <>
              <Badge variant="secondary">Live :{activeServer.port}</Badge>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setWebviewErrors([]);
                  frameRef.current?.reload();
                }}
              >
                <RefreshCwIcon data-icon="inline-start" /> Reload
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => stopServer(activeDraftId ?? undefined)}
              >
                <SquareIcon data-icon="inline-start" /> Stop
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => startServer(activeDraftId ?? undefined)}
            >
              <PlayIcon data-icon="inline-start" /> Start Preview Server
            </Button>
          )}
        </div>
      </div>

      {/* Main Split: Preview Canvas + Right Annotations Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-muted/50">
          <div className="relative flex flex-1 items-start justify-center overflow-auto p-5">
            {previewUrl ? (
              <div
                className="relative overflow-hidden rounded-xl border bg-card shadow-md transition-all"
                style={{
                  width: viewport === "narrow" ? 390 : "100%",
                  maxWidth: viewport === "desktop" ? 1440 : undefined,
                  height: viewport === "narrow" ? 844 : "100%",
                  minHeight: 540,
                }}
              >
                <PreviewFrame
                  ref={frameRef}
                  src={previewUrl}
                  title="Palladio Live Canvas"
                  selectionMode={selectionMode}
                  className="h-full w-full border-0 bg-card"
                  onSelectElement={(payload) => void resolveSelectedElement(payload)}
                  onConsoleError={(msg) => setWebviewErrors((prev) => [...prev.slice(-19), msg])}
                />
              </div>
            ) : (
              <div className="m-auto w-full max-w-md">
                <Empty className="border bg-card shadow-xs">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <LayersIcon />
                    </EmptyMedia>
                    <EmptyTitle>Preview Server is Idle</EmptyTitle>
                    <EmptyDescription>
                      Palladio never runs hidden background Vite processes. Start the Dev Server for{" "}
                      <span className="font-mono text-foreground">
                        {activeDraftId ? `Draft:${activeDraftId}` : `Project:${selectedProjectId}`}
                      </span>{" "}
                      explicitly when ready to inspect or capture screenshots.
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button disabled={busy} onClick={() => startServer(activeDraftId ?? undefined)}>
                      <PlayIcon data-icon="inline-start" /> Start Dev Server
                    </Button>
                    {projectInspection && (
                      <p className="font-mono text-xs text-muted-foreground">
                        {projectInspection.pages.length} page(s) in sandbox
                      </p>
                    )}
                  </EmptyContent>
                </Empty>
              </div>
            )}

            {/* Floating Multi-Candidate Variation Switcher Bar */}
            {variations.length > 0 && (
              <Card
                size="sm"
                className="fixed bottom-14 left-1/2 z-30 -translate-x-1/2 bg-card/95 shadow-lg backdrop-blur"
              >
                <CardContent className="flex flex-col gap-2 py-2">
                  {variations.map((setRecord) => (
                    <div key={setRecord.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge>{setRecord.anchorLabel}</Badge>
                      <ToggleGroup
                        type="single"
                        variant="outline"
                        size="sm"
                        spacing={0}
                        value={setRecord.activeVariantId}
                        onValueChange={(variantId) => {
                          if (variantId) void activateVariation(setRecord.id, variantId);
                        }}
                      >
                        <ToggleGroupItem value="original">Original</ToggleGroupItem>
                        {setRecord.variants.map((variant) => (
                          <ToggleGroupItem key={variant.id} value={variant.id}>
                            {variant.name}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                      <Button size="xs" onClick={() => keepVariation(setRecord.id)}>
                        <CheckIcon data-icon="inline-start" /> Keep
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => discardVariation(setRecord.id)}
                      >
                        <RotateCcwIcon data-icon="inline-start" /> Discard
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Bottom Console Error & Capture Status Strip */}
          <div className="flex items-center justify-between border-t bg-card px-4 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              {webviewErrors.length > 0 ? (
                <Badge variant="destructive">
                  <AlertCircleIcon data-icon="inline-start" /> {webviewErrors.length} Console
                  Error(s)
                </Badge>
              ) : (
                <Badge variant="secondary">Console Clean</Badge>
              )}
              {webviewErrors.length > 0 && (
                <span className="max-w-lg truncate font-mono text-destructive">
                  {webviewErrors[webviewErrors.length - 1]}
                </span>
              )}
            </div>
            {lastCapture && (
              <div className="flex items-center gap-2 font-mono text-muted-foreground">
                <span>Captured {lastCapture.screenshots.length} viewport(s)</span>
                {lastCapture.pageErrors.length > 0 && (
                  <Badge variant="destructive">{lastCapture.pageErrors.length} page error(s)</Badge>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Element Anchor & Comments Panel */}
        <ScrollArea className="w-80 shrink-0 overflow-hidden border-l bg-muted/25">
          <div className="flex min-w-0 flex-col gap-3 p-3">
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-1.5">
                  <MousePointerClickIcon className="size-3.5 text-primary" /> Selected Element
                  Anchor
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-xs">
                {selectedElement ? (
                  <>
                    <div className="flex items-center justify-between">
                      <Badge>
                        {selectedElement.productComponentId ??
                          selectedElement.componentName ??
                          `<${selectedElement.tagName}>`}
                      </Badge>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {selectedElement.bounds.width}x{selectedElement.bounds.height}
                      </span>
                    </div>
                    <div className="rounded-md bg-muted p-2 font-mono text-[10px] break-all">
                      <div>selector: {selectedElement.selector}</div>
                      {selectedElement.sourceFile && (
                        <div className="mt-1 text-primary">
                          source: {selectedElement.sourceFile}
                          {selectedElement.sourceLine ? `:${selectedElement.sourceLine}` : ""}
                        </div>
                      )}
                    </div>
                    {selectedElement.textSnippet && (
                      <p className="truncate text-muted-foreground">
                        &ldquo;{selectedElement.textSnippet}&rdquo;
                      </p>
                    )}
                  </>
                ) : (
                  <p className="leading-relaxed text-muted-foreground">
                    Enable <span className="font-semibold text-foreground">Inspect Element</span>{" "}
                    and click any node in the live preview to bind comments or send its anchor to
                    the Agent.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-1.5">
                  <MessageSquareIcon className="size-3.5 text-primary" /> Design Comments
                </CardTitle>
                <CardAction>
                  <Badge variant="outline">{comments.length}</Badge>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {activeDraftId ? (
                  <FieldGroup className="gap-2">
                    <Field>
                      <Textarea
                        rows={2}
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        placeholder={
                          selectedElement
                            ? "Add comment on selected element..."
                            : "Select an element on canvas first..."
                        }
                      />
                    </Field>
                    <div className="flex items-center justify-between gap-2">
                      <Button size="xs" variant="outline" asChild>
                        <label className="cursor-pointer">
                          <ImagePlusIcon data-icon="inline-start" />
                          <span>{attachment ? attachment.label : "Attach Ref"}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleFileAttach}
                          />
                        </label>
                      </Button>
                      <Button
                        size="xs"
                        disabled={!selectedElement || !commentText.trim()}
                        onClick={handleSubmitComment}
                      >
                        Post Comment
                      </Button>
                    </div>
                  </FieldGroup>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Create or switch to an active Draft to persist element-anchored comments.
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  {comments.map((comment) => (
                    <Card
                      key={comment.id}
                      size="sm"
                      className={comment.status === "resolved" ? "opacity-65" : undefined}
                    >
                      <CardContent className="flex flex-col gap-1.5 text-xs">
                        <div className="flex items-center justify-between gap-1">
                          <Badge variant={comment.status === "resolved" ? "secondary" : "outline"}>
                            {comment.status}
                          </Badge>
                          <span className="truncate font-mono text-[10px] text-muted-foreground">
                            {comment.anchor.componentName ?? comment.anchor.selector}
                          </span>
                        </div>

                        {editingCommentId === comment.id ? (
                          <div className="flex flex-col gap-1.5">
                            <Textarea
                              rows={2}
                              value={editingCommentBody}
                              onChange={(e) => setEditingCommentBody(e.target.value)}
                            />
                            <div className="flex justify-end gap-1">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => setEditingCommentId(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="xs"
                                onClick={async () => {
                                  await editComment(comment.id, editingCommentBody);
                                  setEditingCommentId(null);
                                }}
                              >
                                Save
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p>{comment.body}</p>
                        )}

                        {comment.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {comment.attachments.map((att) => (
                              <Badge key={att.id} variant="outline">
                                {att.label}
                              </Badge>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              setEditingCommentId(comment.id);
                              setEditingCommentBody(comment.body);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => toggleCommentStatus(comment)}
                          >
                            {comment.status === "open" ? "Resolve" : "Reopen"}
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => deleteComment(comment.id)}
                          >
                            <Trash2Icon />
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
