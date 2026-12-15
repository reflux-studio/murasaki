import {
  AlertTriangleIcon,
  CheckIcon,
  FileCode2Icon,
  ShieldAlertIcon,
  SparklesIcon,
  TerminalIcon,
} from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { AcpPermissionRequestView } from "../../../shared/ipc-types";

interface PreviewRow {
  id: string;
  label: string;
  kind: "file" | "command" | "info";
}

function extractPreviewRows(rawInput: unknown): PreviewRow[] {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) return [];
  const rec = rawInput as Record<string, unknown>;
  const rows: PreviewRow[] = [];

  for (const key of ["file_path", "path", "target_file", "TargetFile", "file"]) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) {
      rows.push({ id: `f-${key}`, label: val.trim(), kind: "file" });
    }
  }
  for (const key of ["command", "CommandLine", "cmd"]) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) {
      rows.push({
        id: `c-${key}`,
        label: val.trim().split("\n")[0] ?? val.trim(),
        kind: "command",
      });
    }
  }
  if (Array.isArray(rec.pages)) {
    for (const p of rec.pages) {
      if (typeof p === "string" && p.trim()) {
        rows.push({ id: `p-${p}`, label: p.trim(), kind: "info" });
      }
    }
  }
  return rows;
}

export function PermissionRequestCard({
  permission,
  onResolve,
}: {
  permission: AcpPermissionRequestView;
  onResolve: (decision: { optionId?: string; cancelled?: boolean }) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  const previewRows = useMemo(() => extractPreviewRows(permission.rawInput), [permission.rawInput]);
  const visibleRows = expanded ? previewRows : previewRows.slice(0, 3);
  const remainingCount = previewRows.length - visibleRows.length;

  const hasRejectOption = permission.options.some((o) => o.kind.startsWith("reject"));
  const primaryAllow = permission.options.find((o) => o.kind.startsWith("allow"));

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onResolve({ cancelled: true });
    } else if (e.key === "Enter" && primaryAllow && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      onResolve({ optionId: primaryAllow.optionId });
    }
  };

  return (
    <div
      data-permission-card={permission.requestId}
      role="dialog"
      aria-label={permission.title}
      onKeyDown={handleKeyDown}
      className={cn(
        "murasaki-rise studio-card-elevated mb-2 flex flex-col gap-2.5 rounded-2xl p-3.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        permission.highImpact && "ring-1 ring-amber-500/40",
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {permission.highImpact ? (
            <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          ) : (
            <SparklesIcon className="mt-0.5 size-4 shrink-0 text-primary" />
          )}
          <div className="min-w-0">
            <div className="text-xs font-medium text-foreground">{permission.title}</div>
            {permission.description ? (
              <p className="mt-0.5 text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                {permission.description}
              </p>
            ) : (
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {t("acp.permissionRequired")}
              </div>
            )}
          </div>
        </div>
        {permission.highImpact && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
            <AlertTriangleIcon className="size-2.5" />
            {t("acp.highImpactBadge")}
          </span>
        )}
      </div>

      {/* Collapsible Impact Preview */}
      {previewRows.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-xl bg-preview p-2.5 shadow-[inset_0_0_0_1px_var(--card-stroke)]">
          <div className="flex items-center justify-between text-[10.5px] font-medium text-muted-foreground">
            <span>{t("acp.permissionPreviewTitle")}</span>
            <span className="font-mono tabular-nums">{previewRows.length}</span>
          </div>
          <ul className="flex flex-col gap-1">
            {visibleRows.map((row) => (
              <li
                key={row.id}
                className="flex items-center gap-1.5 font-mono text-[11px] text-foreground/90"
              >
                {row.kind === "command" ? (
                  <TerminalIcon className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <FileCode2Icon className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{row.label}</span>
              </li>
            ))}
          </ul>
          {(remainingCount > 0 || expanded) && previewRows.length > 3 && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="self-start text-[10.5px] font-medium text-primary hover:underline"
            >
              {expanded
                ? t("acp.permissionShowLess")
                : t("acp.permissionShowMore", { count: remainingCount })}
            </button>
          )}
        </div>
      )}

      {/* Actions with Keycaps */}
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {!hasRejectOption && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => onResolve({ cancelled: true })}
            className="gap-1.5"
          >
            <span>{t("acp.deny")}</span>
            <kbd className="rounded bg-muted px-1 py-0.2 font-mono text-[9.5px] text-muted-foreground">
              Esc
            </kbd>
          </Button>
        )}
        {permission.options.map((opt) => {
          const isAllow = opt.kind.startsWith("allow");
          const isPrimary = primaryAllow?.optionId === opt.optionId;
          return (
            <Button
              key={opt.optionId}
              size="xs"
              variant={isAllow ? "default" : "outline"}
              onClick={() => onResolve({ optionId: opt.optionId })}
              className="gap-1.5"
            >
              {isAllow && <CheckIcon data-icon="inline-start" />}
              <span>{opt.name}</span>
              {isPrimary && (
                <kbd className="rounded bg-primary-foreground/15 px-1 py-0.2 font-mono text-[9.5px]">
                  ↵
                </kbd>
              )}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
