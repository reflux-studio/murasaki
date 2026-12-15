import {
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
} from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useMorphHeight } from "@/hooks/useMorphHeight";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { AcpQuestionAnswerItem, AcpQuestionRequestView } from "../../../shared/ipc-types";

interface DecisionCardProps {
  request: AcpQuestionRequestView;
  onSubmit: (answers: AcpQuestionAnswerItem[]) => void;
  onCancel: () => void;
  onFocusFrame?: (frameId: string) => void;
}

export function DecisionCard({ request, onSubmit, onCancel, onFocusFrame }: DecisionCardProps) {
  const { t } = useI18n();
  const [folded, setFolded] = useState(false);
  const [qIndex, setQIndex] = useState(0);
  const [selectedMap, setSelectedMap] = useState<Record<string, string[]>>({});
  const [draftMap, setDraftMap] = useState<Record<string, string>>({});

  const innerRef = useRef<HTMLDivElement | null>(null);
  const morphRef = useMorphHeight(innerRef);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const questions = request.questions;
  const activeIndex = Math.min(qIndex, Math.max(0, questions.length - 1));
  const currentQ = questions[activeIndex];
  if (!currentQ) return null;

  const isMulti = Boolean(currentQ.multiSelect);
  const currentSelected = selectedMap[currentQ.id] ?? [];
  const currentDraft = draftMap[currentQ.id] ?? "";

  const buildAnswers = (
    overrideQuestionId?: string,
    overrideLabels?: string[],
    overrideText?: string,
  ) => {
    return questions.map((q) => {
      const labels =
        q.id === overrideQuestionId && overrideLabels !== undefined
          ? overrideLabels
          : (selectedMap[q.id] ?? []);
      const customText =
        q.id === overrideQuestionId && overrideText !== undefined
          ? overrideText.trim()
          : (draftMap[q.id] ?? "").trim();
      return {
        questionId: q.id,
        selectedLabels: labels,
        ...(customText ? { customText } : {}),
      };
    });
  };

  const handleOptionClick = (label: string) => {
    if (!isMulti && questions.length === 1) {
      onSubmit(buildAnswers(currentQ.id, [label], ""));
      return;
    }

    if (isMulti) {
      setSelectedMap((prev) => {
        const curr = prev[currentQ.id] ?? [];
        const next = curr.includes(label) ? curr.filter((l) => l !== label) : [...curr, label];
        return { ...prev, [currentQ.id]: next };
      });
      return;
    }

    // Single-select in multi-question mode: store and advance
    setSelectedMap((prev) => ({ ...prev, [currentQ.id]: [label] }));
    if (activeIndex < questions.length - 1) {
      setQIndex(activeIndex + 1);
    } else {
      onSubmit(buildAnswers(currentQ.id, [label], ""));
    }
  };

  const handleDraftSubmit = () => {
    const trimmed = currentDraft.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    if (questions.length === 1) {
      onSubmit(buildAnswers(currentQ.id, [], trimmed));
      return;
    }
    if (activeIndex < questions.length - 1) {
      setQIndex(activeIndex + 1);
    } else {
      onSubmit(buildAnswers(currentQ.id, undefined, trimmed));
    }
  };

  const canSubmitMultiOrPaged = questions.every((q) => {
    const hasSel = (selectedMap[q.id] ?? []).length > 0;
    const hasTxt = Boolean((draftMap[q.id] ?? "").trim());
    return hasSel || hasTxt;
  });

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setFolded(true);
      return;
    }
    if (e.target instanceof HTMLInputElement) return;
    const num = Number(e.key);
    if (num >= 1 && num <= currentQ.options.length) {
      e.preventDefault();
      const opt = currentQ.options[num - 1];
      if (opt) handleOptionClick(opt.label);
    } else if (num === currentQ.options.length + 1) {
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  return (
    <div
      data-ask-user-card
      role="dialog"
      aria-label={request.title || t("acp.decisionNeedsYou")}
      onKeyDown={handleKeyDown}
      className="murasaki-rise studio-card-elevated mb-2 overflow-hidden rounded-2xl text-xs"
    >
      <div ref={morphRef}>
        <div ref={innerRef}>
          {folded ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {t("acp.decisionNeedsYou")}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {t("acp.decisionWaiting", { count: questions.length })}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFolded(false)}
                  className="rounded px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
                >
                  {t("acp.decisionShow")}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5 p-3">
              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    {t("acp.decisionNeedsYou")}
                  </span>
                  {request.title && (
                    <span className="truncate text-[11.5px] font-medium text-foreground">
                      {request.title}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {questions.length > 1 && (
                    <div className="flex items-center gap-0.5 rounded-md border bg-background px-1 py-0.5">
                      <button
                        type="button"
                        disabled={activeIndex === 0}
                        onClick={() => setQIndex((i) => Math.max(0, i - 1))}
                        aria-label="Previous"
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ChevronLeftIcon className="size-3" />
                      </button>
                      <span className="px-1 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {activeIndex + 1}/{questions.length}
                      </span>
                      <button
                        type="button"
                        disabled={activeIndex >= questions.length - 1}
                        onClick={() => setQIndex((i) => Math.min(questions.length - 1, i + 1))}
                        aria-label="Next"
                        className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ChevronRightIcon className="size-3" />
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setFolded(true)}
                    className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t("acp.decisionLater")}
                  </button>
                </div>
              </div>

              {/* Question Text */}
              <p className="text-xs leading-relaxed font-medium text-foreground">
                {currentQ.question}
              </p>

              {/* Numbered Option Rows */}
              <div className="flex flex-col gap-1" role="listbox" aria-label={currentQ.question}>
                {currentQ.options.map((opt, idx) => {
                  const selected = currentSelected.includes(opt.label);
                  return (
                    <div
                      key={opt.label}
                      className={cn(
                        "group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors",
                        selected
                          ? "border-primary/45 bg-primary/8"
                          : "border-border/70 bg-background hover:border-foreground/20 hover:bg-muted/40",
                      )}
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => handleOptionClick(opt.label)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <span
                          className={cn(
                            "mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded border font-mono text-[10px]",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-muted/50 text-muted-foreground",
                          )}
                        >
                          {selected && isMulti ? <CheckIcon className="size-2.5" /> : idx + 1}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="text-xs font-medium text-foreground">{opt.label}</span>
                          {opt.description && (
                            <span className="text-[11px] leading-snug text-muted-foreground">
                              {opt.description}
                            </span>
                          )}
                        </span>
                      </button>
                      {opt.frameId && onFocusFrame && (
                        <button
                          type="button"
                          onClick={() => {
                            const fid = opt.frameId;
                            if (fid) onFocusFrame(fid);
                          }}
                          className="inline-flex shrink-0 items-center gap-0.5 rounded border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLinkIcon className="size-2.5" />
                          <span>{t("acp.questionViewFrame")}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Custom Own-Words Row */}
              <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-1.5 focus-within:border-foreground/30">
                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded border border-border bg-muted/50 font-mono text-[10px] text-muted-foreground">
                  {currentQ.options.length + 1}
                </span>
                <input
                  ref={inputRef}
                  value={currentDraft}
                  onChange={(e) =>
                    setDraftMap((prev) => ({ ...prev, [currentQ.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleDraftSubmit();
                    }
                  }}
                  placeholder={t("acp.decisionOwnPlaceholder")}
                  className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                {currentDraft.trim() && (
                  <button
                    type="button"
                    onClick={handleDraftSubmit}
                    aria-label={t("common.send")}
                    className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-foreground text-background hover:bg-foreground/90"
                  >
                    <ArrowUpIcon className="size-3" />
                  </button>
                )}
              </div>

              {/* Footer Actions (for multi-select / multi-question or cancel) */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={onCancel}
                  className="text-muted-foreground"
                >
                  {t("common.cancel")}
                </Button>
                {(isMulti || questions.length > 1) && (
                  <Button
                    size="xs"
                    disabled={!canSubmitMultiOrPaged}
                    onClick={() => onSubmit(buildAnswers())}
                  >
                    {t("acp.questionSubmitBtn")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
