import {
  AlertCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ProviderIcon } from "@/components/BrandIcons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { resolveActiveAcpTarget, useWorkbenchStore } from "@/store/workbench-store";
import type { AcpConfigOptionView } from "../../../shared/ipc-types";

export interface AgentHarnessPickerValue {
  adapterId?: string;
  model?: string;
  effort?: string;
}

export interface AgentHarnessPickerProps {
  value?: AgentHarnessPickerValue;
  onChange?: (next: AgentHarnessPickerValue) => void;
  allowNone?: boolean;
  noneLabel?: string;
  noneDescription?: string;
  showEffort?: boolean;
  disabled?: boolean;
  side?: "top" | "bottom";
  align?: "start" | "end";
  triggerClassName?: string;
}

function shortAdapterName(name: string): string {
  return name.replace(/\s*\(ACP\)\s*$/i, "").replace(/\s+CLI$/i, "");
}

function findOptionLabel(option: AcpConfigOptionView | undefined): string | null {
  if (!option || option.currentValue === null) return null;
  if (option.type === "boolean") {
    return option.currentValue ? option.name : null;
  }
  const match = (option.options ?? []).find((c) => c.value === String(option.currentValue));
  return match?.name ?? String(option.currentValue);
}

export function AgentHarnessPicker({
  value,
  onChange,
  allowNone = false,
  noneLabel,
  noneDescription,
  showEffort = true,
  disabled = false,
  side = "top",
  align = "start",
  triggerClassName,
}: AgentHarnessPickerProps = {}) {
  const { t } = useI18n();
  const {
    workspaceMode,
    selectedProjectId,
    selectedDsId,
    activeDraftId,
    adapters,
    probingAdapters,
    selectedAdapterId,
    selectedModelByAdapter,
    selectedEffortByAdapter,
    acpSessions,
    acpConnecting,
    acpError,
    switchAcpAdapter,
    probeAdapters,
    setAcpConfigOption,
    setSettingsOpen,
  } = useWorkbenchStore();

  const [open, setOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");

  const isControlled = Boolean(onChange);
  const enabledAdapters = useMemo(() => adapters.filter((a) => a.enabled), [adapters]);
  const acpTarget = isControlled
    ? null
    : resolveActiveAcpTarget({
        workspaceMode,
        selectedProjectId,
        selectedDsId,
        activeDraftId,
      });
  const draftKey = acpTarget?.draftKey ?? null;
  const session = draftKey ? acpSessions[draftKey] : undefined;

  const isNoneSelected = Boolean(isControlled && allowNone && !value?.adapterId);
  const activeAdapter = useMemo(() => {
    if (isControlled) {
      if (allowNone && !value?.adapterId) return undefined;
      return (
        enabledAdapters.find((a) => a.id === value?.adapterId) ??
        adapters.find((a) => a.id === value?.adapterId) ??
        (allowNone ? undefined : enabledAdapters[0])
      );
    }
    return (
      enabledAdapters.find((a) => a.id === selectedAdapterId) ??
      enabledAdapters[0] ??
      adapters.find((a) => a.id === selectedAdapterId)
    );
  }, [isControlled, allowNone, value?.adapterId, enabledAdapters, adapters, selectedAdapterId]);

  const effectiveAdapterId = isNoneSelected
    ? ""
    : (activeAdapter?.id ?? (isControlled ? (value?.adapterId ?? "") : selectedAdapterId));
  const sessionMatchesAdapter = Boolean(
    !isControlled && session?.connected && session.adapterId === effectiveAdapterId,
  );

  // Build model & effort options cleanly from cached probe catalog first, falling back to live session configOptions
  const liveConfigOptions = sessionMatchesAdapter ? (session?.configOptions ?? []) : [];

  const cachedModelOption: AcpConfigOptionView | undefined = useMemo(() => {
    if (isNoneSelected) return undefined;
    if (activeAdapter && activeAdapter.models.length > 0) {
      const currentVal = isControlled
        ? (value?.model ?? activeAdapter.defaultModel ?? activeAdapter.models[0]?.value ?? "")
        : (selectedModelByAdapter[effectiveAdapterId] ??
          activeAdapter.defaultModel ??
          activeAdapter.models[0]?.value ??
          "");
      return {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: currentVal,
        options: activeAdapter.models.map((m) => ({
          value: m.value,
          name: m.name,
          description: m.description,
          group: m.group,
        })),
      };
    }
    if (isControlled) return undefined;
    return liveConfigOptions.find((o) => o.category === "model" || o.id === "model");
  }, [
    isNoneSelected,
    activeAdapter,
    isControlled,
    value?.model,
    effectiveAdapterId,
    selectedModelByAdapter,
    liveConfigOptions,
  ]);

  const cachedThoughtOption: AcpConfigOptionView | undefined = useMemo(() => {
    if (!showEffort || isNoneSelected) return undefined;
    if (activeAdapter && activeAdapter.models.length > 0) {
      const modelId = String(cachedModelOption?.currentValue ?? "");
      const modelObj =
        activeAdapter.models.find((m) => m.value === modelId) ?? activeAdapter.models[0];
      if (modelObj?.efforts && modelObj.efforts.length > 0) {
        const currentEffort = isControlled
          ? (value?.effort ?? modelObj.defaultEffort ?? modelObj.efforts[0]?.value ?? "")
          : (selectedEffortByAdapter[effectiveAdapterId] ??
            modelObj.defaultEffort ??
            modelObj.efforts[0]?.value ??
            "");
        return {
          id: "reasoning_effort",
          name: t("harness.optionsFallback"),
          category: "thought_level",
          type: "select",
          currentValue: currentEffort,
          options: modelObj.efforts.map((e) => ({
            value: e.value,
            name: e.name,
            description: e.description,
          })),
        };
      }
    }
    if (isControlled) return undefined;
    return liveConfigOptions.find(
      (o) => o.category === "thought_level" || o.id === "reasoning_effort" || o.id === "thinking",
    );
  }, [
    showEffort,
    isNoneSelected,
    activeAdapter,
    cachedModelOption,
    isControlled,
    value?.effort,
    effectiveAdapterId,
    selectedEffortByAdapter,
    liveConfigOptions,
    t,
  ]);

  const extraOptions = useMemo(
    () =>
      isControlled
        ? []
        : liveConfigOptions.filter(
            (o) =>
              o.id !== cachedModelOption?.id &&
              o.id !== cachedThoughtOption?.id &&
              o.category !== "mode" &&
              o.id !== "mode",
          ),
    [isControlled, liveConfigOptions, cachedModelOption, cachedThoughtOption],
  );

  const filteredModels = useMemo(() => {
    const choices = cachedModelOption?.options ?? [];
    const q = modelQuery.trim().toLowerCase();
    if (!q) return choices;
    return choices.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.value.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false),
    );
  }, [cachedModelOption, modelQuery]);

  const currentModelLabel = findOptionLabel(cachedModelOption);
  const currentThoughtLabel = showEffort ? findOptionLabel(cachedThoughtOption) : null;
  const hasRightPane = showEffort && Boolean(cachedThoughtOption || extraOptions.length > 0);
  const isTurnBusy = !isControlled && (acpConnecting || Boolean(session?.isRunning));
  const isDisabled = disabled || isTurnBusy;

  useEffect(() => {
    if (isTurnBusy && open) {
      setOpen(false);
    }
  }, [isTurnBusy, open]);

  const handleSelectAdapter = (adapterId: string) => {
    if (isControlled && onChange) {
      const target = adapters.find((a) => a.id === adapterId);
      const nextModel = target?.defaultModel ?? target?.models[0]?.value;
      const modelMeta = target?.models.find((m) => m.value === nextModel) ?? target?.models[0];
      onChange({
        adapterId,
        model: nextModel,
        ...(showEffort ? { effort: target?.defaultEffort ?? modelMeta?.defaultEffort } : {}),
      });
      return;
    }
    void switchAcpAdapter(adapterId);
  };

  const handleSelectModel = (modelValue: string) => {
    if (isControlled && onChange) {
      const modelMeta = activeAdapter?.models.find((m) => m.value === modelValue);
      onChange({
        adapterId: effectiveAdapterId || undefined,
        model: modelValue,
        ...(showEffort ? { effort: modelMeta?.defaultEffort ?? value?.effort } : {}),
      });
      if (!showEffort) {
        setOpen(false);
      }
      return;
    }
    if (cachedModelOption) {
      void setAcpConfigOption(cachedModelOption.id, modelValue);
    }
  };

  const handleSelectOption = (optionId: string, optionValue: string) => {
    if (isControlled && onChange) {
      onChange({
        adapterId: effectiveAdapterId || undefined,
        model: String(cachedModelOption?.currentValue ?? "") || undefined,
        effort: optionValue,
      });
      return;
    }
    void setAcpConfigOption(optionId, optionValue);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen && isDisabled) return;
        setOpen(nextOpen);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={isDisabled}
          title={isTurnBusy ? t("harness.busyTooltip") : t("harness.triggerTooltip")}
          className={cn(
            "inline-flex h-7 max-w-[225px] min-w-0 items-center gap-1.5 rounded-lg border border-transparent bg-muted/65 px-2 text-xs text-foreground transition-colors hover:border-border hover:bg-muted disabled:pointer-events-none disabled:opacity-50",
            open && "border-border bg-muted",
            triggerClassName,
          )}
        >
          {isNoneSelected ? (
            <>
              <SlidersHorizontalIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium text-muted-foreground">
                {noneLabel ?? t("settings.utilityModelNone")}
              </span>
            </>
          ) : (
            <>
              {!isControlled && acpConnecting ? (
                <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
              ) : (
                <ProviderIcon
                  adapterId={effectiveAdapterId}
                  protocol={activeAdapter?.protocol}
                  className="size-3.5 shrink-0"
                />
              )}
              <span className="truncate font-medium">
                {currentModelLabel ??
                  shortAdapterName(activeAdapter?.name ?? t("harness.agentFallback"))}
              </span>
              {currentThoughtLabel && (
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {currentThoughtLabel}
                </span>
              )}
            </>
          )}
          <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side={side}
        align={align}
        sideOffset={8}
        className={cn(
          "overflow-hidden rounded-xl p-0 shadow-xl",
          hasRightPane
            ? "w-[548px] max-w-[calc(100vw-24px)]"
            : "w-[412px] max-w-[calc(100vw-24px)]",
        )}
      >
        {enabledAdapters.length === 0 ? (
          <div className="flex flex-col items-start gap-2.5 p-4 text-xs">
            <div className="font-medium text-foreground">{t("harness.noEnabledTitle")}</div>
            <p className="leading-relaxed text-muted-foreground">{t("harness.noEnabledDesc")}</p>
            <Button
              size="xs"
              onClick={() => {
                setOpen(false);
                setSettingsOpen(true, "agents");
              }}
            >
              <SettingsIcon data-icon="inline-start" />
              {t("harness.openSettingsBtn")}
            </Button>
          </div>
        ) : (
          <div className="flex h-[288px] min-w-0 overflow-hidden">
            {/* Column 1: Enabled Harnesses */}
            <div className="flex w-[168px] shrink-0 flex-col border-r bg-sidebar/70 p-1.5">
              <div className="px-2 py-1 text-[10.5px] font-medium text-muted-foreground">
                {t("harness.colHarness")}
              </div>
              <ScrollArea className="min-h-0 flex-1">
                <div className="flex flex-col gap-0.5">
                  {isControlled && allowNone && (
                    <button
                      type="button"
                      onClick={() => {
                        onChange?.({ adapterId: undefined, model: undefined, effort: undefined });
                        setOpen(false);
                      }}
                      className={cn(
                        "relative flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
                        isNoneSelected
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      {isNoneSelected && (
                        <span className="absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full bg-primary" />
                      )}
                      <SlidersHorizontalIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">
                        {noneLabel ?? t("settings.utilityModelNone")}
                      </span>
                    </button>
                  )}
                  {enabledAdapters.map((adapter) => {
                    const selected = !isNoneSelected && adapter.id === effectiveAdapterId;
                    const ready = adapter.available && adapter.authStatus === "ready";
                    return (
                      <button
                        key={adapter.id}
                        type="button"
                        disabled={!adapter.available}
                        onClick={() => handleSelectAdapter(adapter.id)}
                        className={cn(
                          "relative flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs transition-colors",
                          selected
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                          !adapter.available && "cursor-not-allowed opacity-45",
                        )}
                      >
                        {selected && (
                          <span className="absolute top-1.5 bottom-1.5 left-0.5 w-0.5 rounded-full bg-primary" />
                        )}
                        <ProviderIcon
                          adapterId={adapter.id}
                          protocol={adapter.protocol}
                          className="size-3.5 shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {shortAdapterName(adapter.name)}
                        </span>
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            adapter.available
                              ? ready
                                ? "bg-live"
                                : "bg-amber-500"
                              : "bg-muted-foreground/40",
                          )}
                        />
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
              <div className="mt-1 border-t pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSettingsOpen(true, "agents");
                  }}
                  className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <SettingsIcon className="size-3 shrink-0" />
                  <span className="truncate">{t("harness.manageAgents")}</span>
                </button>
              </div>
            </div>

            {/* Column 2: Models (instant from cache, zero blocking spinner) */}
            <div className="flex min-w-0 flex-1 flex-col bg-popover">
              {cachedModelOption && (cachedModelOption.options?.length ?? 0) > 5 ? (
                <div className="flex h-9 shrink-0 items-center gap-1.5 border-b px-2.5 text-muted-foreground">
                  <SearchIcon className="size-3 shrink-0" />
                  <input
                    value={modelQuery}
                    onChange={(e) => setModelQuery(e.target.value)}
                    placeholder={t("harness.searchModels")}
                    className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                  />
                </div>
              ) : (
                <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3 text-[11px] font-medium text-muted-foreground">
                  <span className="shrink-0 whitespace-nowrap">{t("harness.colModel")}</span>
                  {!isNoneSelected && activeAdapter?.version && (
                    <span className="min-w-0 truncate font-mono text-[10px] text-muted-foreground/80">
                      v{activeAdapter.version}
                    </span>
                  )}
                </div>
              )}

              <ScrollArea className="min-h-0 flex-1">
                <div className="flex flex-col gap-0.5 p-1.5">
                  {!isControlled && acpError && (
                    <div className="mb-1 flex items-start gap-1.5 rounded-lg border border-destructive/25 bg-destructive/5 p-2 text-[11px] text-destructive">
                      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
                      <span className="line-clamp-3 leading-relaxed">{acpError}</span>
                    </div>
                  )}

                  {isNoneSelected ? (
                    <div className="flex flex-col items-start gap-2 p-3 text-xs text-muted-foreground">
                      <div className="flex items-center gap-1.5 text-foreground">
                        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" />
                        <span className="font-medium">
                          {noneLabel ?? t("settings.utilityModelNone")}
                        </span>
                      </div>
                      {noneDescription && (
                        <p className="leading-relaxed text-[11px]">{noneDescription}</p>
                      )}
                    </div>
                  ) : cachedModelOption && filteredModels.length > 0 ? (
                    (() => {
                      const distinctGroups = new Set(
                        filteredModels.map((m) => m.group).filter(Boolean),
                      );
                      const showGroups = distinctGroups.size > 1;
                      let lastGroup: string | undefined;
                      return filteredModels.map((choice, idx) => {
                        const active =
                          String(cachedModelOption.currentValue ?? "") === choice.value;
                        const groupHeader =
                          showGroups && choice.group && choice.group !== lastGroup
                            ? choice.group
                            : null;
                        if (choice.group) {
                          lastGroup = choice.group;
                        }
                        return (
                          <div key={choice.value} className="flex flex-col">
                            {groupHeader && (
                              <div
                                className={cn(
                                  "px-2 pb-1 text-[10px] font-medium text-muted-foreground",
                                  idx === 0 ? "pt-1" : "pt-2.5",
                                )}
                              >
                                {groupHeader}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleSelectModel(choice.value)}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                                active
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-foreground/85 hover:bg-accent/60 hover:text-foreground",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{choice.name}</div>
                                {choice.description && (
                                  <div className="truncate text-[10.5px] text-muted-foreground">
                                    {choice.description}
                                  </div>
                                )}
                              </div>
                              {active && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                            </button>
                          </div>
                        );
                      });
                    })()
                  ) : (
                    <div className="flex flex-col items-start gap-2 p-3 text-xs text-muted-foreground">
                      <div className="flex items-center gap-1.5 text-foreground">
                        <SparklesIcon className="size-3.5 text-primary" />
                        <span className="font-medium">{t("harness.defaultTitle")}</span>
                      </div>
                      <p className="leading-relaxed text-[11px]">
                        {sessionMatchesAdapter
                          ? t("harness.defaultConnectedDesc")
                          : t("harness.defaultCachedDesc")}
                      </p>
                      {activeAdapter?.available && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={probingAdapters}
                          onClick={() =>
                            void probeAdapters({
                              force: true,
                              adapterIds: [effectiveAdapterId],
                            })
                          }
                        >
                          <RefreshCwIcon
                            data-icon="inline-start"
                            className={cn(probingAdapters && "animate-spin")}
                          />
                          {t("harness.loadModels")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </ScrollArea>
            </div>

            {/* Column 3: Reasoning Effort & Extra Options */}
            {hasRightPane && (
              <div className="flex w-[152px] shrink-0 flex-col border-l bg-muted/20">
                <div className="flex h-9 shrink-0 items-center justify-between border-b px-2.5 text-[11px] font-medium text-muted-foreground">
                  <span className="truncate whitespace-nowrap">
                    {cachedThoughtOption?.name ?? t("harness.optionsFallback")}
                  </span>
                </div>
                <ScrollArea className="min-h-0 flex-1">
                  <div className="flex flex-col gap-2 p-1.5">
                    {cachedThoughtOption && (
                      <div className="flex flex-col gap-0.5">
                        {(cachedThoughtOption.options ?? []).map((choice) => {
                          const active =
                            String(cachedThoughtOption.currentValue ?? "") === choice.value;
                          return (
                            <button
                              key={choice.value}
                              type="button"
                              onClick={() =>
                                handleSelectOption(cachedThoughtOption.id, choice.value)
                              }
                              className={cn(
                                "flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-left text-xs transition-colors",
                                active
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-foreground/80 hover:bg-accent/60 hover:text-foreground",
                              )}
                            >
                              <span className="truncate">{choice.name}</span>
                              {active && <CheckIcon className="size-3 shrink-0 text-primary" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {extraOptions.map((opt) => (
                      <div key={opt.id} className="border-t pt-2">
                        <div className="mb-1 px-2 text-[10.5px] font-medium text-muted-foreground">
                          {opt.name}
                        </div>
                        <div className="flex flex-col gap-0.5">
                          {(opt.options ?? []).map((choice) => {
                            const active = String(opt.currentValue ?? "") === choice.value;
                            return (
                              <button
                                key={choice.value}
                                type="button"
                                onClick={() => handleSelectOption(opt.id, choice.value)}
                                className={cn(
                                  "flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-left text-xs transition-colors",
                                  active
                                    ? "bg-accent font-medium text-foreground"
                                    : "text-foreground/80 hover:bg-accent/60 hover:text-foreground",
                                )}
                              >
                                <span className="truncate">{choice.name}</span>
                                {active && <CheckIcon className="size-3 shrink-0 text-primary" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
