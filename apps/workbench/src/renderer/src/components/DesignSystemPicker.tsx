import { BoxIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, PaletteIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { RegistryDesignSystemSummary } from "../../../shared/ipc-types";

export interface DesignSystemSelectionItem {
  id: string;
  version?: string;
}

interface DesignSystemPickerBaseProps {
  designSystems: RegistryDesignSystemSummary[];
  allowStandalone?: boolean;
  excludeIds?: string[];
  placeholder?: string;
  triggerClassName?: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  disabled?: boolean;
}

export type DesignSystemPickerProps =
  | (DesignSystemPickerBaseProps & {
      multiple: true;
      value: DesignSystemSelectionItem[];
      onChange: (next: DesignSystemSelectionItem[]) => void;
    })
  | (DesignSystemPickerBaseProps & {
      multiple?: false;
      value: DesignSystemSelectionItem | null;
      onChange: (next: DesignSystemSelectionItem | null) => void;
    });

const FALLBACK_SWATCHES = ["#0f172a", "#334155", "#94a3b8", "#f8fafc"];

function getDsVersions(ds: RegistryDesignSystemSummary): string[] {
  if (ds.versions && ds.versions.length > 0) return ds.versions;
  return ds.latestVersion ? [ds.latestVersion] : [];
}

function ColorSwatchStrip({ colors, max = 3 }: { colors?: string[]; max?: number }) {
  const palette = Array.from(
    new Set(colors && colors.length > 0 ? colors : FALLBACK_SWATCHES),
  ).slice(0, max);
  return (
    <span className="inline-flex shrink-0 items-center -space-x-1">
      {palette.map((hex) => (
        <span
          key={hex}
          style={{ backgroundColor: hex }}
          className="size-2.5 rounded-full border border-background ring-1 ring-border/60"
        />
      ))}
    </span>
  );
}

export function DesignSystemPicker(props: DesignSystemPickerProps) {
  const {
    designSystems,
    allowStandalone = false,
    excludeIds,
    placeholder,
    triggerClassName,
    side = "bottom",
    align = "start",
    disabled = false,
  } = props;
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [focusedDsId, setFocusedDsId] = useState<string | null>(null);

  const visibleSystems = useMemo(() => {
    const excluded = new Set(excludeIds ?? []);
    return designSystems.filter((ds) => !excluded.has(ds.dsId));
  }, [designSystems, excludeIds]);

  const selectedItems = useMemo<DesignSystemSelectionItem[]>(() => {
    if (props.multiple) {
      return props.value;
    }
    return props.value ? [props.value] : [];
  }, [props.multiple, props.value]);

  const firstReleasedId = useMemo(
    () => visibleSystems.find((ds) => getDsVersions(ds).length > 0)?.dsId ?? null,
    [visibleSystems],
  );

  const activeDs = useMemo(() => {
    const candidateId = focusedDsId ?? selectedItems[0]?.id ?? firstReleasedId;
    if (!candidateId) return null;
    return visibleSystems.find((ds) => ds.dsId === candidateId) ?? null;
  }, [focusedDsId, selectedItems, firstReleasedId, visibleSystems]);

  const activeVersions = activeDs ? getDsVersions(activeDs) : [];

  const resolvedSelections = useMemo(
    () =>
      selectedItems.map((item) => {
        const ds =
          visibleSystems.find((d) => d.dsId === item.id) ??
          designSystems.find((d) => d.dsId === item.id);
        const versions = ds ? getDsVersions(ds) : [];
        return {
          id: item.id,
          name: ds?.name ?? item.id,
          version: item.version ?? versions[0],
          previewColors: ds?.previewColors,
        };
      }),
    [selectedItems, visibleSystems, designSystems],
  );

  const multiSwatches = useMemo(() => {
    const colors: string[] = [];
    for (const sel of resolvedSelections) {
      const primary = sel.previewColors?.[0];
      if (primary && !colors.includes(primary)) {
        colors.push(primary);
      }
      if (colors.length >= 4) break;
    }
    return colors.length > 0 ? colors : resolvedSelections[0]?.previewColors;
  }, [resolvedSelections]);

  const toggleMultiDs = (ds: RegistryDesignSystemSummary) => {
    if (!props.multiple) return;
    const versions = getDsVersions(ds);
    if (versions.length === 0) return;
    setFocusedDsId(ds.dsId);
    const exists = props.value.some((item) => item.id === ds.dsId);
    if (exists) {
      props.onChange(props.value.filter((item) => item.id !== ds.dsId));
    } else {
      props.onChange([...props.value, { id: ds.dsId, version: versions[0] }]);
    }
  };

  const handleSelectVersion = (ds: RegistryDesignSystemSummary, version: string) => {
    if (props.multiple) {
      const exists = props.value.some((item) => item.id === ds.dsId);
      if (exists) {
        props.onChange(
          props.value.map((item) => (item.id === ds.dsId ? { ...item, version } : item)),
        );
      } else {
        props.onChange([...props.value, { id: ds.dsId, version }]);
      }
      return;
    }
    props.onChange({ id: ds.dsId, version });
    setOpen(false);
  };

  const handleClear = () => {
    if (props.multiple) {
      props.onChange([]);
      return;
    }
    props.onChange(null);
    setOpen(false);
  };

  const triggerTitle =
    resolvedSelections.length > 0
      ? resolvedSelections.map((s) => (s.version ? `${s.name} v${s.version}` : s.name)).join(" + ")
      : undefined;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen && disabled) return;
        setOpen(nextOpen);
        if (nextOpen) {
          setFocusedDsId(selectedItems[0]?.id ?? firstReleasedId);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={triggerTitle}
          data-ds-picker-trigger
          className={cn(
            "inline-flex h-7 max-w-[260px] min-w-0 items-center gap-1.5 rounded-lg border border-transparent bg-muted/65 px-2 text-xs text-foreground transition-colors hover:border-border hover:bg-muted disabled:pointer-events-none disabled:opacity-50",
            open && "border-border bg-muted",
            triggerClassName,
          )}
        >
          {resolvedSelections.length === 0 ? (
            <>
              {allowStandalone ? (
                <BoxIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <PaletteIcon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate text-muted-foreground">
                {placeholder ??
                  (allowStandalone ? t("home.promptDsStandalone") : t("dsPicker.selectPrompt"))}
              </span>
            </>
          ) : resolvedSelections.length === 1 ? (
            <>
              <ColorSwatchStrip colors={resolvedSelections[0]?.previewColors} max={3} />
              <span className="min-w-0 truncate font-medium">{resolvedSelections[0]?.name}</span>
              {resolvedSelections[0]?.version && (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  v{resolvedSelections[0].version}
                </span>
              )}
            </>
          ) : (
            <>
              <ColorSwatchStrip colors={multiSwatches} max={4} />
              <span className="min-w-0 truncate font-medium">{resolvedSelections[0]?.name}</span>
              <span className="shrink-0 rounded bg-background/80 px-1 py-0.2 font-mono text-[10.5px] text-muted-foreground">
                +{resolvedSelections.length - 1}
              </span>
            </>
          )}
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side={side}
        align={align}
        sideOffset={8}
        className="w-[416px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl p-0 shadow-xl"
      >
        <div className="flex h-[264px] min-w-0 overflow-hidden">
          {/* Column 1: Design Systems */}
          <div className="flex w-[224px] shrink-0 flex-col border-r bg-sidebar/70 p-1.5">
            <div className="flex items-center justify-between px-2 py-1 text-[10.5px] font-medium text-muted-foreground">
              <span>{t("dsPicker.heading")}</span>
              {selectedItems.length > 0 && (allowStandalone || props.multiple) && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="text-[10.5px] font-normal text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t("dsPicker.clearAll")}
                </button>
              )}
            </div>

            <ScrollArea className="min-h-0 flex-1">
              {visibleSystems.length === 0 ? (
                <div className="px-2.5 py-6 text-center text-xs text-muted-foreground">
                  {t("dsPicker.empty")}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {visibleSystems.map((ds) => {
                    const versions = getDsVersions(ds);
                    const hasReleases = versions.length > 0;
                    const selectedItem = selectedItems.find((item) => item.id === ds.dsId);
                    const isSelected = Boolean(selectedItem);
                    const isFocused = activeDs?.dsId === ds.dsId;
                    const pinnedVer = selectedItem?.version ?? versions[0];

                    if (props.multiple) {
                      return (
                        <div
                          key={ds.dsId}
                          className={cn(
                            "relative flex h-9 w-full items-center gap-2 rounded-md px-2 transition-colors",
                            isFocused
                              ? "bg-accent text-foreground"
                              : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                            !hasReleases && "opacity-45",
                          )}
                        >
                          {isFocused && (
                            <span className="absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full bg-primary" />
                          )}
                          <Checkbox
                            checked={isSelected}
                            disabled={!hasReleases}
                            aria-label={ds.name}
                            onCheckedChange={() => toggleMultiDs(ds)}
                          />
                          <button
                            type="button"
                            disabled={!hasReleases}
                            title={!hasReleases ? t("dsPicker.unreleasedHint") : undefined}
                            onMouseEnter={() => setFocusedDsId(ds.dsId)}
                            onFocus={() => setFocusedDsId(ds.dsId)}
                            onClick={() => setFocusedDsId(ds.dsId)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left text-xs disabled:cursor-not-allowed"
                          >
                            <ColorSwatchStrip colors={ds.previewColors} max={3} />
                            <span
                              className={cn(
                                "min-w-0 flex-1 truncate",
                                (isSelected || isFocused) && "font-medium",
                              )}
                            >
                              {ds.name}
                            </span>
                            {isSelected && pinnedVer ? (
                              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                                v{pinnedVer}
                              </span>
                            ) : hasReleases ? (
                              <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/70" />
                            ) : null}
                          </button>
                        </div>
                      );
                    }

                    return (
                      <button
                        key={ds.dsId}
                        type="button"
                        disabled={!hasReleases}
                        title={!hasReleases ? t("dsPicker.unreleasedHint") : undefined}
                        onMouseEnter={() => setFocusedDsId(ds.dsId)}
                        onFocus={() => setFocusedDsId(ds.dsId)}
                        onClick={() => setFocusedDsId(ds.dsId)}
                        className={cn(
                          "relative flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
                          isFocused
                            ? "bg-accent font-medium text-foreground"
                            : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                          !hasReleases && "cursor-not-allowed opacity-45",
                        )}
                      >
                        {isFocused && (
                          <span className="absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full bg-primary" />
                        )}
                        <ColorSwatchStrip colors={ds.previewColors} max={3} />
                        <span className="min-w-0 flex-1 truncate">{ds.name}</span>
                        {isSelected && pinnedVer ? (
                          <span className="shrink-0 font-mono text-[10.5px] text-primary">
                            v{pinnedVer}
                          </span>
                        ) : hasReleases ? (
                          <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/70" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </div>

          {/* Column 2: Pinned Version Selector */}
          <div className="flex min-w-0 flex-1 flex-col bg-popover">
            <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-[11px] font-medium text-muted-foreground">
              <span className="min-w-0 truncate">
                {activeDs ? activeDs.name : t("dsPicker.versionsHeading")}
              </span>
              {activeDs && <ColorSwatchStrip colors={activeDs.previewColors} max={3} />}
            </div>

            <ScrollArea className="min-h-0 flex-1">
              {activeDs && activeVersions.length > 0 ? (
                <div className="flex flex-col gap-0.5 p-1.5">
                  {activeVersions.map((ver, index) => {
                    const selectedEntry = selectedItems.find((item) => item.id === activeDs.dsId);
                    const isVerSelected = Boolean(
                      selectedEntry && (selectedEntry.version ?? activeVersions[0]) === ver,
                    );
                    return (
                      <button
                        key={ver}
                        type="button"
                        onClick={() => handleSelectVersion(activeDs, ver)}
                        className={cn(
                          "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors",
                          isVerSelected
                            ? "bg-accent font-medium text-foreground"
                            : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                        )}
                      >
                        <span className="flex items-center gap-1.5 font-mono">
                          <span>v{ver}</span>
                          {index === 0 && (
                            <span className="rounded bg-muted px-1 py-0.2 font-sans text-[10px] text-muted-foreground">
                              {t("dsPicker.latestTag")}
                            </span>
                          )}
                        </span>
                        {isVerSelected && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t("dsPicker.selectSystemHint")}
                </div>
              )}
            </ScrollArea>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
