import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  GitCompareIcon,
  PlayIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PreviewFrame, type PreviewFrameHandle } from "@/components/PreviewFrame";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { useWorkbenchStore } from "@/store/workbench-store";
import type { DomDiffResult, PromoteGovernanceInput } from "../../../shared/ipc-types";

export function ReviewDiffView() {
  const {
    selectedProjectId,
    activeDraftId,
    activeRoute,
    reviewSession,
    auditReport,
    busy,
    startReview,
    stopReview,
    recordException,
    completeReviewAndMerge,
  } = useWorkbenchStore();

  const v1Ref = useRef<PreviewFrameHandle | null>(null);
  const v2Ref = useRef<PreviewFrameHandle | null>(null);

  const [v1Ready, setV1Ready] = useState(false);
  const [v2Ready, setV2Ready] = useState(false);
  const [syncScroll, setSyncScroll] = useState(true);
  const [highlightDiff, setHighlightDiff] = useState(true);
  const [domDiff, setDomDiff] = useState<DomDiffResult | null>(null);

  const [exceptionTargetId, setExceptionTargetId] = useState<string | null>(null);
  const [exceptionReason, setExceptionReason] = useState("");

  const [selectedProposalIds, setSelectedProposalIds] = useState<Record<string, boolean>>({});
  const [scopeOverrides, setScopeOverrides] = useState<Record<string, "project" | "design-system">>(
    {},
  );
  const [releaseBump, setReleaseBump] = useState<"patch" | "minor" | "major">("minor");

  const activeSessionId = reviewSession?.sessionId ?? null;
  useEffect(() => {
    if (!activeSessionId) {
      setDomDiff(null);
      return;
    }
    setV1Ready(false);
    setV2Ready(false);
    setDomDiff(null);
  }, [activeSessionId]);

  useEffect(() => {
    const proposals = auditReport?.dsDelta.pendingProposals ?? [];
    const nextSelected: Record<string, boolean> = {};
    const nextScopes: Record<string, "project" | "design-system"> = {};
    for (const p of proposals) {
      nextSelected[p.id] = true;
      nextScopes[p.id] = p.scope;
    }
    setSelectedProposalIds(nextSelected);
    setScopeOverrides(nextScopes);
  }, [auditReport?.dsDelta.pendingProposals]);

  const computeAndPaintDiff = useCallback(async () => {
    if (!v1Ready || !v2Ready || !v1Ref.current || !v2Ref.current) return;
    try {
      const [v1Nodes, v2Nodes] = await Promise.all([
        v1Ref.current.collectDomSnapshot(),
        v2Ref.current.collectDomSnapshot(),
      ]);
      const diff = await window.palladio.review.computeDomDiff(v1Nodes, v2Nodes);
      setDomDiff(diff);

      if (highlightDiff) {
        v1Ref.current.highlightDiff({
          added: [],
          modified: diff.modified,
          removed: diff.removed,
        });
        v2Ref.current.highlightDiff({
          added: diff.added,
          modified: diff.modified,
          removed: [],
        });
      } else {
        v1Ref.current.clearDiffHighlights();
        v2Ref.current.clearDiffHighlights();
      }
    } catch {
      // Ignore transient load timing errors
    }
  }, [v1Ready, v2Ready, highlightDiff]);

  useEffect(() => {
    void computeAndPaintDiff();
  }, [computeAndPaintDiff]);

  if (!selectedProjectId || !activeDraftId) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Empty className="max-w-md border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitCompareIcon />
            </EmptyMedia>
            <EmptyTitle>No Active Draft Selected</EmptyTitle>
            <EmptyDescription>
              Select a Project and create or activate a Draft to compare V1 baseline vs V2 Draft
              changes.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  if (!reviewSession) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Empty className="max-w-lg border bg-card shadow-xs">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitCompareIcon />
            </EmptyMedia>
            <EmptyTitle>Side-by-Side V1 / V2 & DS Delta Review</EmptyTitle>
            <EmptyDescription>
              Palladio Core will launch an isolated read-only{" "}
              <span className="font-mono text-foreground">V1</span> comparison worktree alongside
              active <span className="font-mono text-foreground">V2</span> Draft (
              <span className="font-mono text-foreground">{activeDraftId}</span>) on two dynamic
              ports, compute <span className="font-mono text-foreground">Baseline Audit</span> +{" "}
              <span className="font-mono text-foreground">DS Delta</span>, and verify everything
              before explicit <span className="font-mono text-foreground">Promote</span>.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button disabled={busy} onClick={startReview}>
              <PlayIcon data-icon="inline-start" /> Start Dual-Port Review ({activeRoute})
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  const routePath = reviewSession.route.startsWith("/")
    ? reviewSession.route
    : `/${reviewSession.route}`;
  const v1Url = `${reviewSession.v1Url}${routePath}`;
  const v2Url = `${reviewSession.v2Url}${routePath}`;

  const report = auditReport ?? reviewSession.auditReport;
  const pendingProposals = report.dsDelta.pendingProposals;

  const selectedPromotions: PromoteGovernanceInput[] = pendingProposals
    .filter((p) => selectedProposalIds[p.id])
    .map((p) => {
      const targetScope = scopeOverrides[p.id] ?? p.scope;
      return {
        proposalId: p.id,
        draftId: activeDraftId,
        targetScope,
        releaseBump: targetScope === "design-system" ? releaseBump : undefined,
        releaseNotes: `Promoted from review of Draft ${activeDraftId}`,
      };
    });

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Review Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-2">
        <div className="flex items-center gap-2">
          <Badge variant="outline">V1 Baseline :{reviewSession.v1Port}</Badge>
          <span className="text-xs text-muted-foreground">vs</span>
          <Badge>
            V2 Draft ({activeDraftId}) :{reviewSession.v2Port}
          </Badge>
          {domDiff && (
            <div className="flex items-center gap-1.5">
              <Badge variant="secondary">+{domDiff.added.length} added</Badge>
              <Badge variant="outline">~{domDiff.modified.length} modified</Badge>
              <Badge variant="destructive">-{domDiff.removed.length} removed</Badge>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={syncScroll ? "default" : "outline"}
            onClick={() => setSyncScroll(!syncScroll)}
          >
            Sync Scroll: {syncScroll ? "ON" : "OFF"}
          </Button>
          <Button
            size="sm"
            variant={highlightDiff ? "default" : "outline"}
            onClick={() => setHighlightDiff(!highlightDiff)}
          >
            Diff Highlights: {highlightDiff ? "ON" : "OFF"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => stopReview(false)}>
            <SquareIcon data-icon="inline-start" /> Close Review
          </Button>
        </div>
      </div>

      {/* Dual Chromium Panes + DS Delta Review Sidebar */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 bg-muted/50 p-3">
          <Card className="flex min-h-0 flex-col overflow-hidden py-0">
            <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5 text-xs">
              <span className="font-semibold">V1 Baseline (Read-Only)</span>
              <span className="font-mono text-muted-foreground">
                {reviewSession.baseCommitSha.slice(0, 7)}
              </span>
            </div>
            <PreviewFrame
              ref={v1Ref}
              src={v1Url}
              title="V1 Baseline Preview"
              className="min-h-0 flex-1 border-0 bg-card"
              onReady={() => setV1Ready(true)}
            />
          </Card>

          <Card className="flex min-h-0 flex-col overflow-hidden border-primary/40 py-0">
            <div className="flex items-center justify-between border-b bg-primary/10 px-3 py-1.5 text-xs">
              <span className="font-semibold text-primary">V2 Draft ({activeDraftId})</span>
              <span className="font-mono text-primary">:{reviewSession.v2Port}</span>
            </div>
            <PreviewFrame
              ref={v2Ref}
              src={v2Url}
              title="V2 Draft Preview"
              className="min-h-0 flex-1 border-0 bg-card"
              onReady={() => setV2Ready(true)}
              onScroll={(y) => {
                if (syncScroll) {
                  v1Ref.current?.scrollTo(y);
                }
              }}
            />
          </Card>
        </div>

        {/* Right Governance & DS Delta Sidebar */}
        <ScrollArea className="w-96 shrink-0 overflow-hidden border-l bg-muted/25">
          <div className="flex min-w-0 flex-col gap-3 p-3">
            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-1.5">
                  <ShieldCheckIcon className="size-3.5 text-primary" /> Baseline Audit
                </CardTitle>
                <CardAction>
                  <Badge variant={report.passed ? "secondary" : "destructive"}>
                    {report.passed ? "PASSED" : `${report.blockingIssues.length} Blocking`}
                  </Badge>
                </CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-xs">
                {report.blockingIssues.length === 0 ? (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <CheckCircle2Icon className="size-4 text-primary" /> Zero blocking deviations.
                  </div>
                ) : (
                  report.blockingIssues.map((issue) => (
                    <Alert key={issue.id} variant="destructive">
                      <AlertTriangleIcon />
                      <AlertTitle className="flex items-center justify-between gap-2">
                        <span>{issue.category}</span>
                        <span className="font-mono text-[10px]">
                          {issue.file}:{issue.line}
                        </span>
                      </AlertTitle>
                      <AlertDescription className="flex flex-col gap-2">
                        <span>{issue.message}</span>
                        {exceptionTargetId === issue.id ? (
                          <div className="flex flex-col gap-1.5">
                            <Input
                              value={exceptionReason}
                              onChange={(e) => setExceptionReason(e.target.value)}
                              placeholder="Approval rationale for Exception Ledger..."
                            />
                            <div className="flex justify-end gap-1">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => setExceptionTargetId(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="xs"
                                disabled={!exceptionReason.trim()}
                                onClick={async () => {
                                  await recordException({
                                    page: issue.file,
                                    element: issue.element,
                                    targetRule: issue.targetRule,
                                    category:
                                      issue.category === "token-drift"
                                        ? "token-drift"
                                        : issue.category === "unregistered-component"
                                          ? "unregistered-component"
                                          : "other",
                                    reason: exceptionReason,
                                  });
                                  setExceptionTargetId(null);
                                  setExceptionReason("");
                                }}
                              >
                                Confirm Exception
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => setExceptionTargetId(issue.id)}
                            >
                              Mark as Controlled Exception
                            </Button>
                          </div>
                        )}
                      </AlertDescription>
                    </Alert>
                  ))
                )}

                {report.advisories.length > 0 && (
                  <div className="flex flex-col gap-1.5 pt-1">
                    <span className="font-medium text-muted-foreground">
                      Non-blocking Advisories ({report.advisories.length})
                    </span>
                    {report.advisories.map((adv) => (
                      <Alert key={adv.id}>
                        <AlertDescription>
                          <span className="font-mono">
                            {adv.file}:{adv.line}
                          </span>{" "}
                          — {adv.message}
                        </AlertDescription>
                      </Alert>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-1.5">
                  <SparklesIcon className="size-3.5 text-primary" /> DS Delta & Explicit Promote
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-xs">
                <div className="flex flex-col gap-1">
                  <span className="font-medium text-muted-foreground">Reused Assets</span>
                  <div className="flex flex-wrap gap-1">
                    {report.dsDelta.reusedComponents.map((c) => (
                      <Badge key={c} variant="secondary">
                        comp:{c}
                      </Badge>
                    ))}
                    {report.dsDelta.reusedPatterns.map((p) => (
                      <Badge key={p}>pattern:{p}</Badge>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="font-medium text-muted-foreground">
                    Changed Pages (
                    {report.dsDelta.addedPages.length + report.dsDelta.modifiedPages.length})
                  </span>
                  <div className="flex flex-col gap-0.5 font-mono text-[11px]">
                    {report.dsDelta.addedPages.map((p) => (
                      <div key={p}>+ {p}</div>
                    ))}
                    {report.dsDelta.modifiedPages.map((p) => (
                      <div key={p}>~ {p}</div>
                    ))}
                  </div>
                </div>

                <Separator />

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      Proposed Governance Items ({pendingProposals.length})
                    </span>
                    {selectedPromotions.some((p) => p.targetScope === "design-system") && (
                      <Select
                        value={releaseBump}
                        onValueChange={(val) => setReleaseBump(val as "patch" | "minor" | "major")}
                      >
                        <SelectTrigger size="sm" className="font-mono text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="patch">DS bump: patch</SelectItem>
                            <SelectItem value="minor">DS bump: minor</SelectItem>
                            <SelectItem value="major">DS bump: major</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  {pendingProposals.length === 0 ? (
                    <p className="text-muted-foreground">
                      No pending governance proposals in this Draft.
                    </p>
                  ) : (
                    pendingProposals.map((prop) => {
                      const checked = Boolean(selectedProposalIds[prop.id]);
                      const scope = scopeOverrides[prop.id] ?? prop.scope;
                      return (
                        <div
                          key={prop.id}
                          className="flex items-start gap-2 rounded-lg border bg-card p-2"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) =>
                              setSelectedProposalIds((prev) => ({
                                ...prev,
                                [prop.id]: Boolean(val),
                              }))
                            }
                          />
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate font-medium">{prop.title}</span>
                              <Badge>{prop.kind}</Badge>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                              <span className="font-mono">{prop.id}</span>
                              {prop.kind === "ddr" ? (
                                <Select
                                  value={scope}
                                  onValueChange={(val) =>
                                    setScopeOverrides((prev) => ({
                                      ...prev,
                                      [prop.id]: val as "project" | "design-system",
                                    }))
                                  }
                                >
                                  <SelectTrigger size="sm" className="h-6 font-mono text-[10px]">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectGroup>
                                      <SelectItem value="project">Target: Project</SelectItem>
                                      <SelectItem value="design-system">
                                        Target: DesignSystem
                                      </SelectItem>
                                    </SelectGroup>
                                  </SelectContent>
                                </Select>
                              ) : (
                                <span className="font-mono">Target: DesignSystem</span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {!report.passed && (
                  <Alert>
                    <AlertTriangleIcon />
                    <AlertDescription>
                      Resolve or exempt blocking Baseline Audit issues before accepting this Draft.
                    </AlertDescription>
                  </Alert>
                )}

                <Button
                  className="w-full"
                  disabled={busy || !report.passed}
                  onClick={() => completeReviewAndMerge(selectedPromotions)}
                >
                  Promote ({selectedPromotions.length}) & Accept Draft
                </Button>
              </CardContent>
            </Card>
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
