import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  GitCompareIcon,
  PanelRightIcon,
  PlayIcon,
  ShieldCheckIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SandboxRenderer, type SandboxRendererHandle } from "@/components/SandboxRenderer";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type { DomDiffResult, PromoteGovernanceInput } from "../../../shared/ipc-types";

export function ReviewDiffView() {
  const { t } = useI18n();
  const {
    selectedProjectId,
    activeDraftId,
    activeRoute,
    reviewRefs,
    reviewSession,
    auditReport,
    rightDrawer,
    busy,
    setRightDrawer,
    loadReviewRefs,
    startReview,
    stopReview,
    runBaselineAudit,
    recordException,
    completeReviewAndMerge,
  } = useWorkbenchStore();

  const v1Ref = useRef<SandboxRendererHandle | null>(null);
  const v2Ref = useRef<SandboxRendererHandle | null>(null);

  const [v1Ready, setV1Ready] = useState(false);
  const [v2Ready, setV2Ready] = useState(false);
  const [syncScroll, setSyncScroll] = useState(true);
  const [highlightDiff, setHighlightDiff] = useState(true);
  const [domDiff, setDomDiff] = useState<DomDiffResult | null>(null);

  const [selectedBaseRefId, setSelectedBaseRefId] = useState<string>("branch:main");
  const [selectedTargetRefId, setSelectedTargetRefId] = useState<string>("");

  const [exceptionTargetId, setExceptionTargetId] = useState<string | null>(null);
  const [exceptionReason, setExceptionReason] = useState("");
  const [selectedProposalIds, setSelectedProposalIds] = useState<Record<string, boolean>>({});
  const [scopeOverrides, setScopeOverrides] = useState<Record<string, "project" | "design-system">>(
    {},
  );
  const [releaseBump, setReleaseBump] = useState<"patch" | "minor" | "major">("minor");

  const designerReviewRefs = useMemo(
    () => reviewRefs.filter((r) => r.kind !== "commit"),
    [reviewRefs],
  );

  useEffect(() => {
    if (selectedProjectId) {
      void loadReviewRefs();
    }
  }, [selectedProjectId, loadReviewRefs]);

  useEffect(() => {
    if (designerReviewRefs.length === 0) return;
    const defaultTarget =
      activeDraftId && designerReviewRefs.some((r) => r.id === `draft:${activeDraftId}`)
        ? `draft:${activeDraftId}`
        : (designerReviewRefs.find((r) => r.id === "branch:main")?.id ??
          designerReviewRefs[0]?.id ??
          "");
    const defaultBase =
      defaultTarget === "branch:main"
        ? (designerReviewRefs.find((r) => r.kind === "tag")?.id ?? "branch:main")
        : "branch:main";

    setSelectedTargetRefId((prev) =>
      prev && designerReviewRefs.some((r) => r.id === prev) ? prev : defaultTarget,
    );
    setSelectedBaseRefId((prev) =>
      prev && designerReviewRefs.some((r) => r.id === prev) ? prev : defaultBase,
    );
  }, [designerReviewRefs, activeDraftId]);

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
      const diff = await window.murasaki.review.computeDomDiff(v1Nodes, v2Nodes);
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
      // ignore transient load timing
    }
  }, [v1Ready, v2Ready, highlightDiff]);

  useEffect(() => {
    void computeAndPaintDiff();
  }, [computeAndPaintDiff]);

  if (!selectedProjectId) {
    return (
      <div className="canvas-dot-grid flex flex-1 items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-2 rounded-xl border bg-card p-6 text-center shadow-xs">
          <GitCompareIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("review.noProjectTitle")}</div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("review.noProjectDesc")}
          </p>
        </div>
      </div>
    );
  }

  const formatRefItem = (item: { kind: string; label: string; description?: string }) => {
    const kindPrefix =
      item.kind === "draft"
        ? t("review.refKindDraft")
        : item.kind === "tag"
          ? t("review.refKindTag")
          : t("review.refKindBranch");
    return item.description
      ? `[${kindPrefix}] ${item.label} · ${item.description}`
      : `[${kindPrefix}] ${item.label}`;
  };

  if (!reviewSession) {
    const canCompare =
      Boolean(selectedBaseRefId) &&
      Boolean(selectedTargetRefId) &&
      selectedBaseRefId !== selectedTargetRefId;

    return (
      <div className="canvas-dot-grid flex flex-1 items-center justify-center p-8">
        <div className="flex w-full max-w-xl flex-col gap-5 rounded-2xl border bg-card p-7 shadow-xs">
          <div className="flex items-start gap-3.5">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
              <GitCompareIcon className="size-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-foreground">{t("review.cardTitle")}</div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {t("review.compareSetupDesc")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 items-end gap-3 rounded-xl border bg-muted/30 p-4 sm:grid-cols-[1fr_auto_1fr]">
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("review.baseVersionLabel")}
              </span>
              <Select value={selectedBaseRefId} onValueChange={setSelectedBaseRefId}>
                <SelectTrigger size="sm" className="h-8 w-full bg-card text-xs">
                  <SelectValue placeholder={t("review.selectRefPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {designerReviewRefs.map((r) => (
                      <SelectItem key={`base-${r.id}`} value={r.id}>
                        <span className="truncate font-mono text-xs">{formatRefItem(r)}</span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="hidden pb-1.5 text-muted-foreground sm:flex">
              <ArrowRightIcon className="size-4" />
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("review.targetVersionLabel")}
              </span>
              <Select value={selectedTargetRefId} onValueChange={setSelectedTargetRefId}>
                <SelectTrigger size="sm" className="h-8 w-full bg-card text-xs">
                  <SelectValue placeholder={t("review.selectRefPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {designerReviewRefs.map((r) => (
                      <SelectItem key={`target-${r.id}`} value={r.id}>
                        <span className="truncate font-mono text-xs">{formatRefItem(r)}</span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] text-muted-foreground">
              {selectedBaseRefId === selectedTargetRefId
                ? t("review.sameRefHint")
                : t("review.readyCompareHint")}
            </span>
            <Button
              disabled={busy || !canCompare}
              onClick={() =>
                void startReview({
                  baseRefId: selectedBaseRefId,
                  targetRefId: selectedTargetRefId,
                })
              }
            >
              <PlayIcon data-icon="inline-start" />
              {busy ? t("review.launchingBtn") : t("review.startBtn")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const normalizedRoute = activeRoute.startsWith("/") ? activeRoute : `/${activeRoute}`;
  const v1Url = reviewSession.v1Url;
  const v2Url = reviewSession.v2Url;

  const pendingProposals = auditReport?.dsDelta.pendingProposals ?? [];
  const blockingIssues = auditReport?.blockingIssues ?? [];
  const selectedCount = pendingProposals.filter((p) => selectedProposalIds[p.id]).length;
  const deltaOpen = rightDrawer === "delta";

  const handleMergeAndPromote = async () => {
    const targetDraft = reviewSession.draftId ?? activeDraftId;
    if (!targetDraft) return;
    const promotions: PromoteGovernanceInput[] = pendingProposals
      .filter((p) => selectedProposalIds[p.id])
      .map((p) => ({
        proposalId: p.id,
        targetScope: scopeOverrides[p.id] ?? p.scope,
        releaseDesignSystemBump:
          (scopeOverrides[p.id] ?? p.scope) === "design-system" ? releaseBump : undefined,
      }));
    await completeReviewAndMerge(
      promotions,
      t("review.mergeCommitMessage", { draftId: targetDraft }),
    );
  };

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar with Base <-> Target Ref Switchers + Diff Stats */}
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-card px-4 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Select
              value={reviewSession.baseRefId}
              onValueChange={(nextBase) => {
                setSelectedBaseRefId(nextBase);
                if (nextBase !== reviewSession.targetRefId) {
                  void startReview({
                    baseRefId: nextBase,
                    targetRefId: reviewSession.targetRefId,
                  });
                }
              }}
            >
              <SelectTrigger size="sm" className="h-7 max-w-44 font-mono text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {reviewRefs.map((r) => (
                    <SelectItem key={`top-base-${r.id}`} value={r.id}>
                      <span className="truncate font-mono text-xs">{r.label}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <Select
              value={reviewSession.targetRefId}
              onValueChange={(nextTarget) => {
                setSelectedTargetRefId(nextTarget);
                if (nextTarget !== reviewSession.baseRefId) {
                  void startReview({
                    baseRefId: reviewSession.baseRefId,
                    targetRefId: nextTarget,
                  });
                }
              }}
            >
              <SelectTrigger size="sm" className="h-7 max-w-44 font-mono text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {reviewRefs.map((r) => (
                    <SelectItem key={`top-target-${r.id}`} value={r.id}>
                      <span className="truncate font-mono text-xs">{r.label}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <span className="hidden font-mono text-muted-foreground xl:inline">
              {normalizedRoute}
            </span>
            <span className="h-3.5 w-px bg-border" />
            {domDiff ? (
              <span className="flex items-center gap-2 font-mono tabular-nums text-[11px]">
                <span className="text-live">+{domDiff.added.length}</span>
                <span className="text-amber-600 dark:text-amber-400">
                  ~{domDiff.modified.length}
                </span>
                <span className="text-destructive">-{domDiff.removed.length}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">{t("review.computingDiff")}</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSyncScroll((v) => !v)}
              className={cn(
                "h-7 rounded-md px-2 text-xs transition-colors",
                syncScroll
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("review.syncScroll")}
            </button>
            <button
              type="button"
              onClick={() => setHighlightDiff((v) => !v)}
              className={cn(
                "h-7 rounded-md px-2 text-xs transition-colors",
                highlightDiff
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("review.highlight")}
            </button>
            <button
              type="button"
              onClick={() => void runBaselineAudit()}
              disabled={busy}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors hover:bg-muted",
                auditReport
                  ? auditReport.passed
                    ? "text-live"
                    : "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              <ShieldCheckIcon className="size-3.5" />
              {auditReport
                ? auditReport.passed
                  ? t("review.auditPass")
                  : t("review.auditBlocking", { count: blockingIssues.length })
                : t("review.audit")}
            </button>

            <span className="h-3.5 w-px bg-border" />

            <Button
              size="xs"
              variant={deltaOpen ? "default" : "outline"}
              onClick={() => setRightDrawer(deltaOpen ? null : "delta")}
            >
              <PanelRightIcon data-icon="inline-start" />
              {t("review.dsDeltaBtn", { count: pendingProposals.length + blockingIssues.length })}
            </Button>

            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void stopReview(false)}
              title={t("review.stopSessionTooltip")}
            >
              <SquareIcon className="size-3" />
            </Button>
          </div>
        </div>

        {/* Full-Bleed Side-by-Side Verify Canvas */}
        <div className="canvas-dot-grid relative grid min-h-0 flex-1 grid-cols-2 gap-5 p-5 pb-20">
          <div className="flex min-h-0 flex-col gap-2">
            <div className="flex items-center justify-between px-0.5 text-xs">
              <span className="font-medium text-foreground">
                {t("review.v1Label")}{" "}
                <span className="font-mono text-muted-foreground">({reviewSession.baseLabel})</span>
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-white shadow-sm">
              <SandboxRenderer
                ref={v1Ref}
                src={v1Url}
                mode="canvas"
                title={t("review.v1Title")}
                className="h-full w-full border-0"
                onReady={() => setV1Ready(true)}
                onScroll={(scrollY) => {
                  if (syncScroll) v2Ref.current?.scrollTo(scrollY);
                }}
              />
            </div>
          </div>

          <div className="flex min-h-0 flex-col gap-2">
            <div className="flex items-center justify-between px-0.5 text-xs">
              <span className="font-medium text-foreground">
                {t("review.v2Label")}{" "}
                <span className="font-mono text-muted-foreground">
                  ({reviewSession.targetLabel})
                </span>
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-white shadow-sm">
              <SandboxRenderer
                ref={v2Ref}
                src={v2Url}
                mode="canvas"
                title={t("review.v2Title")}
                className="h-full w-full border-0"
                onReady={() => setV2Ready(true)}
                onScroll={(scrollY) => {
                  if (syncScroll) v1Ref.current?.scrollTo(scrollY);
                }}
              />
            </div>
          </div>

          {/* Bottom-Center Dark Decision Dock */}
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
            <div className="pointer-events-auto flex h-11 items-center gap-3 rounded-xl bg-dock px-4 text-[13px] text-dock-foreground shadow-xl">
              <span className="font-mono text-xs">{reviewSession.targetLabel}</span>
              <span className="h-4 w-px bg-white/15" />
              <span className="tabular-nums text-xs text-white/75">
                {blockingIssues.length > 0
                  ? t("review.blockingIssuesDock", {
                      count: blockingIssues.length,
                      unit:
                        blockingIssues.length === 1
                          ? t("review.issueSingular")
                          : t("review.issuePlural"),
                    })
                  : t("review.proposalsSelectedDock", {
                      selected: selectedCount,
                      total: pendingProposals.length,
                    })}
              </span>
              <button
                type="button"
                onClick={() => setRightDrawer(deltaOpen ? null : "delta")}
                className="h-7 rounded-md px-2 text-xs text-white/80 hover:bg-white/10 hover:text-white"
              >
                {deltaOpen ? t("review.hideDelta") : t("review.inspectDelta")}
              </button>
              {reviewSession.canMergeDraft && reviewSession.draftId && (
                <Button
                  size="xs"
                  disabled={busy || blockingIssues.length > 0}
                  onClick={() => void handleMergeAndPromote()}
                >
                  <CheckIcon data-icon="inline-start" />
                  {t("review.mergeAndPromote")}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right On-Demand DS Delta & Promote Drawer */}
      {deltaOpen && (
        <aside className="flex w-96 shrink-0 flex-col border-l bg-card">
          <div className="flex h-11 shrink-0 items-center justify-between border-b px-4">
            <span className="text-xs font-semibold">{t("review.drawerTitle")}</span>
            <button
              type="button"
              onClick={() => setRightDrawer(null)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-5 p-4 text-xs">
              {/* Reused Assets */}
              <div>
                <div className="mb-2 font-medium text-muted-foreground">
                  {t("review.reusedAssets")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(auditReport?.dsDelta.reusedComponents ?? []).map((id) => (
                    <span
                      key={id}
                      className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px]"
                    >
                      {id}
                    </span>
                  ))}
                  {(auditReport?.dsDelta.reusedPatterns ?? []).map((id) => (
                    <span
                      key={id}
                      className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px]"
                    >
                      pattern:{id}
                    </span>
                  ))}
                  {(auditReport?.dsDelta.reusedComponents.length ?? 0) === 0 &&
                    (auditReport?.dsDelta.reusedPatterns.length ?? 0) === 0 && (
                      <span className="text-muted-foreground">{t("review.noReusedAssets")}</span>
                    )}
                </div>
              </div>

              {/* Blocking Issues & Inline Controlled Exception */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-medium text-muted-foreground">
                    {t("review.auditFindings", { count: blockingIssues.length })}
                  </span>
                </div>
                {blockingIssues.length === 0 ? (
                  <div className="flex items-center gap-1.5 rounded-lg border bg-muted/30 px-3 py-2 text-live">
                    <CheckCircle2Icon className="size-3.5" /> {t("review.zeroBlocking")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {blockingIssues.map((issue) => (
                      <div
                        key={issue.id}
                        className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-[11px] font-medium text-foreground">
                              {issue.file}:{issue.line}
                            </div>
                            <p className="mt-0.5 text-muted-foreground">{issue.message}</p>
                          </div>
                        </div>

                        {exceptionTargetId === issue.id ? (
                          <div className="flex flex-col gap-1.5">
                            <Input
                              value={exceptionReason}
                              onChange={(e) => setExceptionReason(e.target.value)}
                              placeholder={t("review.exceptionPlaceholder")}
                              className="h-7 bg-card text-xs"
                            />
                            <div className="flex justify-end gap-1">
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => setExceptionTargetId(null)}
                              >
                                {t("common.cancel")}
                              </Button>
                              <Button
                                size="xs"
                                disabled={!exceptionReason.trim()}
                                onClick={async () => {
                                  await recordException({
                                    draftId: reviewSession.draftId ?? undefined,
                                    page: issue.file,
                                    element: issue.element,
                                    targetRule: issue.targetRule,
                                    category:
                                      issue.category === "token-drift"
                                        ? "token-drift"
                                        : issue.category === "unregistered-component"
                                          ? "unregistered-component"
                                          : "ddr-deviation",
                                    reason: exceptionReason.trim(),
                                  });
                                  setExceptionTargetId(null);
                                  setExceptionReason("");
                                }}
                              >
                                {t("review.recordException")}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex justify-end">
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => setExceptionTargetId(issue.id)}
                            >
                              {t("review.recordControlledException")}
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pending Governance Proposals */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-medium text-muted-foreground">
                    {t("review.pendingProposals", { count: pendingProposals.length })}
                  </span>
                  <Select
                    value={releaseBump}
                    onValueChange={(v) => setReleaseBump(v as "patch" | "minor" | "major")}
                  >
                    <SelectTrigger size="sm" className="h-6 w-24 font-mono text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="patch">patch</SelectItem>
                        <SelectItem value="minor">minor</SelectItem>
                        <SelectItem value="major">major</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>

                {pendingProposals.length === 0 ? (
                  <p className="text-muted-foreground">{t("review.noPendingProposals")}</p>
                ) : (
                  <div className="flex flex-col divide-y rounded-xl border">
                    {pendingProposals.map((proposal) => {
                      const propCheckboxId = `proposal-check-${proposal.id}`;
                      return (
                        <div key={proposal.id} className="flex flex-col gap-2 p-3">
                          <div className="flex items-start gap-2">
                            <Checkbox
                              id={propCheckboxId}
                              checked={Boolean(selectedProposalIds[proposal.id])}
                              onCheckedChange={(checked) =>
                                setSelectedProposalIds((prev) => ({
                                  ...prev,
                                  [proposal.id]: Boolean(checked),
                                }))
                              }
                              className="mt-0.5"
                            />
                            <label
                              htmlFor={propCheckboxId}
                              className="min-w-0 flex-1 cursor-pointer"
                            >
                              <div className="font-medium text-foreground">{proposal.title}</div>
                              <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                                {proposal.kind}
                              </div>
                            </label>
                          </div>
                          <Select
                            value={scopeOverrides[proposal.id] ?? proposal.scope}
                            onValueChange={(v) =>
                              setScopeOverrides((prev) => ({
                                ...prev,
                                [proposal.id]: v as "project" | "design-system",
                              }))
                            }
                          >
                            <SelectTrigger size="sm" className="h-7 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                <SelectItem value="project">
                                  {t("review.promoteToProject")}
                                </SelectItem>
                                <SelectItem value="design-system">
                                  {t("review.promoteToDs")}
                                </SelectItem>
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </ScrollArea>
        </aside>
      )}
    </div>
  );
}
