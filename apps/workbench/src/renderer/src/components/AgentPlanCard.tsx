import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  MinusCircleIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PixelActivityMark } from "@/components/PixelActivityMark";
import { useMorphHeight } from "@/hooks/useMorphHeight";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { AcpPlanStep, AcpSessionPlan } from "../../../shared/ipc-types";

function formatStepDuration(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  if (sec < 10) return `${sec.toFixed(1)}s`;
  if (sec < 60) return `${Math.round(sec)}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${String(Math.round(sec % 60)).padStart(2, "0")}s`;
}

function StepIcon({ status }: { status: AcpPlanStep["status"] }) {
  switch (status) {
    case "in_progress":
      return <PixelActivityMark active className="text-primary" />;
    case "done":
      return <CheckCircle2Icon className="size-3.5 shrink-0 text-live" />;
    case "failed":
      return <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" />;
    case "skipped":
      return <MinusCircleIcon className="size-3.5 shrink-0 text-muted-foreground/60" />;
    default:
      return <CircleDashedIcon className="size-3.5 shrink-0 text-muted-foreground/60" />;
  }
}

export function AgentPlanCard({ plan }: { plan: AcpSessionPlan }) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const morphRef = useMorphHeight(bodyRef);

  const hasActive = plan.steps.some((s) => s.status === "in_progress");
  const hasFailed = plan.steps.some((s) => s.status === "failed");
  const doneCount = plan.steps.filter((s) => s.status === "done" || s.status === "skipped").length;
  const totalCount = plan.steps.length;
  const allDone = totalCount > 0 && doneCount === totalCount && !hasFailed;

  const [expanded, setExpanded] = useState(() => !allDone);
  const prevAllDoneRef = useRef(allDone);

  useEffect(() => {
    const wasDone = prevAllDoneRef.current;
    prevAllDoneRef.current = allDone;
    if (!wasDone && allDone) {
      const timer = window.setTimeout(() => setExpanded(false), 600);
      return () => window.clearTimeout(timer);
    }
    if (wasDone && !allDone) {
      setExpanded(true);
    }
    return undefined;
  }, [allDone]);

  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [hasActive]);

  if (totalCount === 0) return null;

  return (
    <div data-agent-plan className="murasaki-rise studio-spec-list mb-2 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-row-stripe"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {hasActive ? (
            <PixelActivityMark active className="text-primary" />
          ) : allDone ? (
            <CheckCircle2Icon className="size-3.5 shrink-0 text-live" />
          ) : hasFailed ? (
            <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" />
          ) : (
            <PixelActivityMark className="text-muted-foreground" />
          )}
          <span className="truncate font-medium text-foreground">
            {plan.title || t("acp.planDefaultTitle")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {doneCount}/{totalCount}
          </span>
          <ChevronDownIcon
            className={cn(
              "size-3.5 text-muted-foreground transition-transform duration-150",
              !expanded && "-rotate-90",
            )}
          />
        </div>
      </button>

      <div ref={morphRef}>
        <div ref={bodyRef}>
          {expanded && (
            <ul className="mt-0.5 flex flex-col gap-0.5">
              {plan.steps.map((step) => {
                const elapsedMs =
                  step.status === "in_progress" && step.startedAt
                    ? now - step.startedAt
                    : step.startedAt && step.completedAt
                      ? step.completedAt - step.startedAt
                      : undefined;

                return (
                  <li
                    key={step.id}
                    className={cn(
                      "studio-spec-row flex items-start justify-between gap-2.5 px-2.5 py-1.5",
                      step.status === "in_progress" && "bg-row-stripe",
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      <span className="mt-0.5 shrink-0">
                        <StepIcon status={step.status} />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span
                          className={cn(
                            "text-[11.5px] leading-snug",
                            step.status === "in_progress"
                              ? "shimmer font-medium"
                              : step.status === "done" || step.status === "skipped"
                                ? "text-muted-foreground"
                                : "text-foreground",
                          )}
                        >
                          {step.title}
                        </span>
                        {step.detail && (
                          <span className="truncate text-[10.5px] text-muted-foreground">
                            {step.detail}
                          </span>
                        )}
                        {step.error && (
                          <span className="text-[10.5px] text-destructive">{step.error}</span>
                        )}
                      </div>
                    </div>
                    {elapsedMs !== undefined && elapsedMs > 0 && (
                      <span className="mt-0.5 shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                        {formatStepDuration(elapsedMs)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
