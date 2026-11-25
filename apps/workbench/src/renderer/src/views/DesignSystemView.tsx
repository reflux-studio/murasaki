import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BookOpenIcon,
  CheckIcon,
  Code2Icon,
  CopyIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  TagIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkbenchStore } from "@/store/workbench-store";
import type { Ddr, ProductComponent, TokenExportFormat } from "../../../shared/ipc-types";

type DsSection =
  | "components"
  | "tokens"
  | "foundation"
  | "patterns"
  | "exemplars"
  | "ddr"
  | "exceptions";

interface FlatTokenItem {
  path: string;
  tier: "primitive" | "semantic" | "component" | "other";
  type: string;
  rawValue: string;
  resolvedValue: string;
}

function flattenAndResolveTokens(tokens: Record<string, unknown>): FlatTokenItem[] {
  const flatMap = new Map<string, { type: string; value: unknown }>();

  function walk(node: Record<string, unknown>, prefix: string) {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("$") || typeof v !== "object" || v === null || Array.isArray(v)) {
        continue;
      }
      const rec = v as Record<string, unknown>;
      const nextPath = prefix ? `${prefix}.${k}` : k;
      if ("$value" in rec) {
        flatMap.set(nextPath, { type: String(rec.$type ?? "unknown"), value: rec.$value });
      } else {
        walk(rec, nextPath);
      }
    }
  }

  walk(tokens, "");

  const resolveValue = (val: unknown, depth = 0): string => {
    const str = typeof val === "string" ? val : JSON.stringify(val);
    if (depth > 8) return str;
    const match = /^\{([a-zA-Z0-9_.-]+)\}$/.exec(str.trim());
    if (match?.[1]) {
      const target = flatMap.get(match[1]);
      if (target) return resolveValue(target.value, depth + 1);
    }
    return str;
  };

  return Array.from(flatMap.entries()).map(([tokenPath, entry]) => {
    const tier = tokenPath.startsWith("primitive.")
      ? "primitive"
      : tokenPath.startsWith("semantic.")
        ? "semantic"
        : tokenPath.startsWith("component.")
          ? "component"
          : "other";
    const rawValue = typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value);
    return {
      path: tokenPath,
      tier,
      type: entry.type,
      rawValue,
      resolvedValue: resolveValue(entry.value),
    };
  });
}

function buildStarterComponentTsx(comp: ProductComponent): string {
  const pascal =
    comp.id
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join("") || "CustomComponent";

  if (comp.id.toLowerCase().includes("drawer")) {
    return `import {
  Drawer as UiDrawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import { X } from "lucide-react";

export interface ${pascal}Props {
  placement?: "right" | "left";
  size?: "md" | "lg";
  title?: string;
  description?: string;
}

export function ${pascal}Preview({
  placement = "right",
  size = "md",
  title = ${JSON.stringify(comp.name)},
  description = ${JSON.stringify(comp.description || "Contextual drawer rendered inside the isolated sandbox.")},
}: ${pascal}Props) {
  const side = placement === "left" ? "left" : "right";
  const widthClass = size === "lg" ? "w-[min(420px,88vw)]" : "w-[min(320px,80vw)]";

  return (
    <UiDrawer key={side} side={side}>
      <DrawerTrigger
        data-palladio-component=${JSON.stringify(comp.id)}
        className="inline-flex items-center justify-center gap-2 h-9 px-4 text-sm font-medium cursor-pointer border"
        style={{
          borderRadius: "var(--component-button-radius, 6px)",
          background: "var(--semantic-accent-primary, #2563eb)",
          color: "var(--semantic-text-on-accent, #ffffff)",
          borderColor: "var(--semantic-accent-primary, #2563eb)",
        }}
      >
        Open {title} ({side} · {size})
      </DrawerTrigger>
      <DrawerBackdrop className="fixed inset-0 bg-black/25 backdrop-blur-[1px]" />
      <DrawerContent
        className={\`fixed inset-y-0 \${side === "left" ? "left-0 border-r" : "right-0 border-l"} \${widthClass} flex flex-col justify-between p-5 shadow-2xl\`}
        style={{
          background: "var(--semantic-bg-surface, #ffffff)",
          borderColor: "var(--semantic-border-default, #e2e8f0)",
          color: "var(--semantic-text-primary, #0f172a)",
        }}
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-1">
              <DrawerTitle className="text-base font-semibold m-0">{title}</DrawerTitle>
              <DrawerDescription className="text-xs opacity-70 m-0">{description}</DrawerDescription>
            </div>
            <DrawerClose
              aria-label="Close drawer"
              className="p-1 rounded-md hover:bg-black/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </DrawerClose>
          </div>
          <div
            className="rounded-lg border p-3 text-xs opacity-80"
            style={{
              background: "var(--semantic-bg-canvas, #f8fafc)",
              borderColor: "var(--semantic-border-default, #e2e8f0)",
            }}
          >
            Placement: <strong>{side}</strong> · Width preset: <strong>{size}</strong>. Contained
            strictly inside the preview iframe sandbox.
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-4 border-t" style={{ borderColor: "var(--semantic-border-default, #e2e8f0)" }}>
          <DrawerClose
            className="h-8 px-3 rounded-md border text-xs font-medium cursor-pointer"
            style={{
              background: "var(--semantic-bg-surface, #ffffff)",
              borderColor: "var(--semantic-border-default, #e2e8f0)",
            }}
          >
            Cancel
          </DrawerClose>
          <DrawerClose
            className="h-8 px-3 rounded-md text-xs font-medium cursor-pointer"
            style={{
              background: "var(--semantic-accent-primary, #2563eb)",
              color: "var(--semantic-text-on-accent, #ffffff)",
            }}
          >
            Confirm
          </DrawerClose>
        </div>
      </DrawerContent>
    </UiDrawer>
  );
}
`;
  }

  return `export interface ${pascal}Props {
  [key: string]: unknown;
}

export function ${pascal}Preview(props: ${pascal}Props) {
  const entries = Object.entries(props).filter(([k]) => k !== "children");
  return (
    <div
      data-palladio-component=${JSON.stringify(comp.id)}
      className="rounded-xl border px-5 py-4 shadow-xs flex flex-col gap-2 min-w-[240px]"
      style={{
        background: "var(--semantic-bg-surface, #ffffff)",
        borderColor: "var(--semantic-border-default, #e2e8f0)",
        color: "var(--semantic-text-primary, #0f172a)",
      }}
    >
      <div className="text-sm font-semibold">${comp.name}</div>
      <div className="flex flex-wrap gap-1.5">
        {entries.map(([k, v]) => (
          <span
            key={k}
            className="rounded border px-2 py-0.5 font-mono text-[11px] opacity-80"
            style={{ borderColor: "var(--semantic-border-default, #e2e8f0)" }}
          >
            {k}={String(v)}
          </span>
        ))}
      </div>
    </div>
  );
}
`;
}

function ComponentSandboxStage({
  component,
  variantState,
  liveServerUrl,
  isCompiled,
  readOnly,
  busy,
  onGenerateSandbox,
}: {
  component: ProductComponent;
  variantState: Record<string, string>;
  liveServerUrl: string | null;
  isCompiled: boolean;
  readOnly: boolean;
  busy: boolean;
  onGenerateSandbox: () => void;
}) {
  const { t } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const variantStateRef = useRef(variantState);
  variantStateRef.current = variantState;

  const expectedOrigin = useMemo(() => {
    if (!liveServerUrl) return "";
    try {
      return new URL(liveServerUrl).origin;
    } catch {
      return "";
    }
  }, [liveServerUrl]);

  // Keep the iframe src stable across prop clicks so toggling props updates live via postMessage
  // without reloading the iframe or losing overlay/open state.
  const stableSrc = useMemo(() => {
    if (!liveServerUrl || !isCompiled) return null;
    const defaults = Object.fromEntries(
      Object.entries(component.variants).map(([k, dim]) => [k, dim.default]),
    );
    const propsParam = encodeURIComponent(JSON.stringify(defaults));
    return `${liveServerUrl}/__palladio/component?id=${encodeURIComponent(component.id)}&props=${propsParam}`;
  }, [liveServerUrl, isCompiled, component.id, component.variants]);

  const propsKey = JSON.stringify(variantState);
  useEffect(() => {
    void propsKey;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow || !expectedOrigin) return;
    targetWindow.postMessage(
      { source: "palladio-host", type: "set-component-props", props: variantStateRef.current },
      expectedOrigin,
    );
  }, [propsKey, expectedOrigin]);

  useEffect(() => {
    if (!expectedOrigin) return;
    const onMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || event.source !== targetWindow || event.origin !== expectedOrigin) return;
      const msg = event.data as { source?: string; type?: string } | null;
      if (msg?.source === "palladio-preview" && msg.type === "gallery-ready") {
        targetWindow.postMessage(
          { source: "palladio-host", type: "set-component-props", props: variantStateRef.current },
          expectedOrigin,
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [expectedOrigin]);

  if (stableSrc) {
    return (
      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span className="size-1.5 rounded-full bg-live" />
            {t("ds.sandboxBadge")}
          </span>
          <span className="font-mono">/__palladio/component?id={component.id}</span>
        </div>
        <iframe
          ref={iframeRef}
          key={`${component.id}::${liveServerUrl}`}
          title={t("ds.sandboxTitle", { name: component.name })}
          src={stableSrc}
          className="h-80 w-full border-0 bg-white"
          onLoad={() => {
            const targetWindow = iframeRef.current?.contentWindow;
            if (targetWindow && expectedOrigin) {
              targetWindow.postMessage(
                {
                  source: "palladio-host",
                  type: "set-component-props",
                  props: variantStateRef.current,
                },
                expectedOrigin,
              );
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="canvas-dot-grid flex min-h-56 flex-col items-center justify-center gap-3 rounded-xl border p-8 text-center">
      <div className="text-sm font-medium text-foreground">
        {t("ds.noSandboxPre")} <span className="font-mono">{component.id}</span>{" "}
        {t("ds.noSandboxPost")}
      </div>
      <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
        {t("ds.noSandboxDesc")}
      </p>
      {!readOnly && (
        <Button size="sm" variant="outline" disabled={busy} onClick={onGenerateSandbox}>
          <Code2Icon data-icon="inline-start" />
          {t("ds.generateSandbox")}
        </Button>
      )}
    </div>
  );
}

interface DesignSystemViewProps {
  onOpenRelease?: () => void;
}

export function DesignSystemView({ onOpenRelease }: DesignSystemViewProps) {
  const { t } = useI18n();
  const {
    dsInspection,
    exceptionsResult,
    exportTokens,
    saveFoundation,
    saveComponentAndSync,
    servers,
    selectedProjectId,
    activeDraftId,
    busy,
  } = useWorkbenchStore();

  const liveServer = useMemo(() => {
    if (selectedProjectId) {
      const exact = servers.find(
        (s) =>
          s.alive && s.projectId === selectedProjectId && s.draftId === (activeDraftId ?? null),
      );
      if (exact) return exact;
    }
    return servers.find((s) => s.alive) ?? null;
  }, [servers, selectedProjectId, activeDraftId]);

  const [activeSection, setActiveSection] = useState<DsSection>("components");
  const [selectedComponentId, setSelectedComponentId] = useState("");
  const [variantState, setVariantState] = useState<Record<string, string>>({});
  const [editingDescription, setEditingDescription] = useState("");
  const [componentSearch, setComponentSearch] = useState("");

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<TokenExportFormat>("css");
  const [exportedCode, setExportedCode] = useState("");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const [ddrStatusFilter, setDdrStatusFilter] = useState<"ALL" | Ddr["status"]>("ALL");

  const [newCompOpen, setNewCompOpen] = useState(false);
  const [newCompId, setNewCompId] = useState("drawer");
  const [newCompName, setNewCompName] = useState("Drawer");
  const [newCompDesc, setNewCompDesc] = useState(
    "Slide-over contextual detail/edit panel for >5 form fields.",
  );
  const [newCompWhen, setNewCompWhen] = useState(
    "Editing multi-field entities without losing parent list scroll context.",
  );
  const [newCompAvoid, setNewCompAvoid] = useState(
    "Short 1-2 field confirmations or full-page analytics workflows.",
  );

  const [densityDraft, setDensityDraft] = useState<"compact" | "comfortable" | "spacious">(
    "comfortable",
  );
  const [toneDraft, setToneDraft] = useState("");

  const snapshot = dsInspection?.snapshot;
  const readOnly = dsInspection?.source === "tag";

  useEffect(() => {
    if (!snapshot) return;
    setDensityDraft(snapshot.foundation.layoutFramework.density);
    setToneDraft(snapshot.foundation.toneOfVoice);
    const first = snapshot.components[0];
    if (first && !snapshot.components.some((c) => c.id === selectedComponentId)) {
      setSelectedComponentId(first.id);
    }
  }, [snapshot, selectedComponentId]);

  const activeComponent = useMemo(
    () => snapshot?.components.find((c) => c.id === selectedComponentId) ?? snapshot?.components[0],
    [snapshot, selectedComponentId],
  );

  useEffect(() => {
    if (!activeComponent) return;
    setVariantState(
      Object.fromEntries(Object.entries(activeComponent.variants).map(([k, v]) => [k, v.default])),
    );
    setEditingDescription(activeComponent.description);
  }, [activeComponent]);

  const flatTokens = useMemo(
    () => (snapshot ? flattenAndResolveTokens(snapshot.tokens as Record<string, unknown>) : []),
    [snapshot],
  );

  const filteredComponents = useMemo(() => {
    if (!snapshot) return [];
    const q = componentSearch.trim().toLowerCase();
    if (!q) return snapshot.components;
    return snapshot.components.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [snapshot, componentSearch]);

  const filteredDdrs = useMemo(() => {
    if (!snapshot) return [];
    if (ddrStatusFilter === "ALL") return snapshot.ddrs;
    return snapshot.ddrs.filter((d) => d.status === ddrStatusFilter);
  }, [snapshot, ddrStatusFilter]);

  useEffect(() => {
    if (!exportOpen || !dsInspection) return;
    void exportTokens(exportFormat).then((code) => setExportedCode(code));
  }, [exportOpen, exportFormat, dsInspection, exportTokens]);

  if (!dsInspection || !snapshot) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <div className="flex max-w-sm flex-col items-center gap-2">
          <BookOpenIcon className="size-6 text-muted-foreground" />
          <div className="text-sm font-medium">{t("ds.noDsTitle")}</div>
          <p className="text-xs text-muted-foreground">{t("ds.noDsDesc")}</p>
        </div>
      </div>
    );
  }

  const handleSaveComponent = async () => {
    if (!activeComponent || readOnly) return;
    const updatedVariants = Object.fromEntries(
      Object.entries(activeComponent.variants).map(([k, dim]) => [
        k,
        { ...dim, default: variantState[k] ?? dim.default },
      ]),
    );
    await saveComponentAndSync({
      ...activeComponent,
      description: editingDescription,
      variants: updatedVariants,
    });
  };

  const handleDeriveComponent = async () => {
    if (readOnly || !newCompId.trim()) return;
    const comp: ProductComponent = {
      id: newCompId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-"),
      name: newCompName.trim() || newCompId.trim(),
      description: newCompDesc.trim(),
      variants: {
        placement: { values: ["right", "left"], default: "right" },
        size: { values: ["md", "lg"], default: "md" },
      },
      usage: {
        whenToUse: [newCompWhen.trim()],
        avoid: [newCompAvoid.trim()],
        instead: [],
      },
      targetMapping: {},
    };
    await saveComponentAndSync(comp, buildStarterComponentTsx(comp));
    setSelectedComponentId(comp.id);
    setNewCompOpen(false);
  };

  const copyTokenVar = (tokenPath: string) => {
    const cssVar = `var(--${tokenPath.replace(/\./g, "-")})`;
    void navigator.clipboard.writeText(cssVar).catch(() => undefined);
    setCopiedToken(tokenPath);
    setTimeout(() => setCopiedToken(null), 1400);
  };

  const assetNav: Array<{ id: DsSection; label: string; count?: number }> = [
    { id: "components", label: t("ds.navComponents"), count: snapshot.components.length },
    { id: "tokens", label: t("ds.navTokens"), count: flatTokens.length },
    { id: "foundation", label: t("ds.navFoundation") },
    { id: "patterns", label: t("ds.navPatterns"), count: snapshot.patterns.length },
    { id: "exemplars", label: t("ds.navExemplars"), count: snapshot.exemplars.length },
  ];

  const governanceNav: Array<{ id: DsSection; label: string; count?: number }> = [
    { id: "ddr", label: t("ds.navDdr"), count: snapshot.ddrs.length },
    {
      id: "exceptions",
      label: t("ds.navExceptions"),
      count: exceptionsResult?.exceptions.length ?? 0,
    },
  ];

  const tierTitle = (tier: "semantic" | "component" | "primitive") =>
    tier === "semantic"
      ? t("ds.tierSemantic")
      : tier === "component"
        ? t("ds.tierComponent")
        : t("ds.tierPrimitive");

  const ddrStatusLabel = (status: "ALL" | Ddr["status"]) =>
    status === "ALL"
      ? t("ds.ddrAll")
      : status === "Accepted"
        ? t("ds.ddrAccepted")
        : status === "Proposed"
          ? t("ds.ddrProposed")
          : t("ds.ddrSuperseded");

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-background">
      {/* Slim Editorial Contents Rail (Ryugi Document idiom) */}
      <aside className="flex w-48 shrink-0 flex-col justify-between px-4 py-6">
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 px-2 text-[11px] font-medium text-muted-foreground">
              {t("ds.livingSystemGroup")}
            </div>
            <nav className="flex flex-col gap-0.5">
              {assetNav.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={cn(
                      "flex h-7 items-center justify-between border-l-2 pl-2.5 pr-1 text-left text-[13px] transition-colors",
                      active
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="tabular-nums font-mono text-[11px] text-muted-foreground">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-t pt-4">
            <div className="mb-2 px-2 text-[11px] font-medium text-muted-foreground">
              {t("ds.governanceGroup")}
            </div>
            <nav className="flex flex-col gap-0.5">
              {governanceNav.map((item) => {
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={cn(
                      "flex h-7 items-center justify-between border-l-2 pl-2.5 pr-1 text-left text-[13px] transition-colors",
                      active
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.count !== undefined && (
                      <span className="tabular-nums font-mono text-[11px] text-muted-foreground">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 border-t pt-4">
          {onOpenRelease && !readOnly && (
            <Button size="xs" variant="outline" className="justify-start" onClick={onOpenRelease}>
              <TagIcon data-icon="inline-start" /> {t("ds.releaseTag")}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            className="justify-start text-muted-foreground"
            onClick={() => setExportOpen(true)}
          >
            <Code2Icon data-icon="inline-start" /> {t("ds.exportTokens")}
          </Button>
        </div>
      </aside>

      {/* Main Editorial Reading & Interactive Stage */}
      <ScrollArea className="min-h-0 flex-1 border-l bg-card">
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-8 py-7">
          {/* Quiet Header */}
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b pb-5">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
                {snapshot.manifest.name}
              </h1>
              <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                {dsInspection.source === "working"
                  ? t("common.workingTree")
                  : (dsInspection.tag ?? `v${dsInspection.version}`)}
              </span>
            </div>
            {readOnly && (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                {t("ds.readOnlyNotice")}
              </span>
            )}
          </div>

          {/* SECTION: Components */}
          {activeSection === "components" && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative w-60">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={componentSearch}
                    onChange={(e) => setComponentSearch(e.target.value)}
                    placeholder={t("ds.filterComponents")}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                {!readOnly && (
                  <Button size="sm" variant="outline" onClick={() => setNewCompOpen(true)}>
                    <PlusIcon data-icon="inline-start" /> {t("ds.deriveComponent")}
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[180px_minmax(0,1fr)]">
                {/* Quiet component index */}
                <div className="flex flex-col gap-0.5">
                  {filteredComponents.map((comp) => {
                    const active = comp.id === activeComponent?.id;
                    return (
                      <button
                        key={comp.id}
                        type="button"
                        onClick={() => setSelectedComponentId(comp.id)}
                        className={cn(
                          "flex h-8 items-center justify-between rounded-md px-2.5 text-left text-[13px] transition-colors",
                          active
                            ? "bg-muted font-medium text-foreground"
                            : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                        )}
                      >
                        <span className="truncate">{comp.name}</span>
                        <span className="font-mono text-[10.5px] text-muted-foreground">
                          {Object.keys(comp.variants).length}v
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Component Stage & Spec */}
                {activeComponent && (
                  <div className="flex min-w-0 flex-col gap-5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="truncate text-base font-semibold text-foreground">
                            {activeComponent.name}
                          </h2>
                          <span className="font-mono text-xs text-muted-foreground">
                            {activeComponent.id}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {activeComponent.description}
                        </p>
                      </div>
                      <Badge variant="outline" className="shrink-0">
                        {t("ds.dimsCount", { count: Object.keys(activeComponent.variants).length })}
                      </Badge>
                    </div>

                    <ComponentSandboxStage
                      component={activeComponent}
                      variantState={variantState}
                      liveServerUrl={liveServer?.url ?? null}
                      isCompiled={Boolean(
                        liveServer?.buildStatus?.components.some(
                          (c) => c.id.toLowerCase() === activeComponent.id.toLowerCase(),
                        ),
                      )}
                      readOnly={readOnly}
                      busy={busy}
                      onGenerateSandbox={() => {
                        void saveComponentAndSync(
                          activeComponent,
                          buildStarterComponentTsx(activeComponent),
                        );
                      }}
                    />

                    {/* Compact variant strip */}
                    {Object.keys(activeComponent.variants).length > 0 && (
                      <div className="flex flex-wrap items-center gap-4 border-b pb-4">
                        {Object.entries(activeComponent.variants).map(([dimName, dim]) => (
                          <div key={dimName} className="flex items-center gap-2">
                            <span className="font-mono text-xs text-muted-foreground">
                              {dimName}
                            </span>
                            <ToggleGroup
                              type="single"
                              variant="outline"
                              size="sm"
                              spacing={0}
                              value={variantState[dimName] ?? dim.default}
                              onValueChange={(val) => {
                                if (val) setVariantState((prev) => ({ ...prev, [dimName]: val }));
                              }}
                              className="flex-wrap"
                            >
                              {dim.values.map((v) => (
                                <ToggleGroupItem key={v} value={v}>
                                  {v}
                                </ToggleGroupItem>
                              ))}
                            </ToggleGroup>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Editorial Usage Boundaries (2-column, zero Card boxes) */}
                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                      <div>
                        <h3 className="mb-2 text-xs font-semibold text-foreground">
                          {t("ds.whenToUse")}
                        </h3>
                        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                          {activeComponent.usage.whenToUse.map((line) => (
                            <li key={line} className="flex gap-2">
                              <span className="text-live">•</span>
                              <span>{line}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h3 className="mb-2 text-xs font-semibold text-foreground">
                          {t("ds.avoidInstead")}
                        </h3>
                        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
                          {activeComponent.usage.avoid.map((line) => (
                            <li key={line} className="flex gap-2">
                              <span className="text-destructive">•</span>
                              <span>{line}</span>
                            </li>
                          ))}
                          {activeComponent.usage.instead.map((item) => (
                            <li key={`${item.scenario}-${item.use}`} className="flex gap-2">
                              <ArrowRightIcon className="mt-0.5 size-3 shrink-0 text-primary" />
                              <span>
                                {t("ds.insteadLinePre")} <strong>{item.scenario}</strong>
                                {t("ds.insteadLineMid")} <strong>{item.use}</strong>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Inline Contract Sync */}
                    {!readOnly && (
                      <div className="flex flex-col gap-2 border-t pt-4">
                        <label
                          htmlFor="comp-desc-edit"
                          className="text-xs font-medium text-muted-foreground"
                        >
                          {t("ds.contractDescription")}
                        </label>
                        <div className="flex gap-2">
                          <Input
                            id="comp-desc-edit"
                            value={editingDescription}
                            onChange={(e) => setEditingDescription(e.target.value)}
                            className="h-8 text-xs"
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleSaveComponent()}
                          >
                            <RefreshCwIcon data-icon="inline-start" /> {t("ds.saveAndSync")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION: Tokens */}
          {activeSection === "tokens" && (
            <div className="flex flex-col gap-6">
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">{t("ds.tokensIntro")}</p>
                <Button size="xs" variant="outline" onClick={() => setExportOpen(true)}>
                  <Code2Icon data-icon="inline-start" /> {t("ds.exportMultiPlatform")}
                </Button>
              </div>

              {(["semantic", "component", "primitive"] as const).map((tier) => {
                const items = flatTokens.filter((tItem) => tItem.tier === tier);
                if (items.length === 0) return null;
                return (
                  <div key={tier} className="flex flex-col gap-2">
                    <h2 className="text-xs font-semibold text-foreground">
                      {tierTitle(tier)}{" "}
                      <span className="font-mono font-normal text-muted-foreground">
                        ({items.length})
                      </span>
                    </h2>
                    <div className="divide-y rounded-xl border">
                      {items.map((tok) => {
                        const isColor =
                          tok.type === "color" ||
                          /^#|^rgb|^hsl|^oklch/i.test(tok.resolvedValue.trim());
                        return (
                          <button
                            key={tok.path}
                            type="button"
                            onClick={() => copyTokenVar(tok.path)}
                            className="flex w-full items-center justify-between gap-4 px-3.5 py-2 text-left text-xs transition-colors hover:bg-muted/50"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {isColor ? (
                                <span
                                  className="size-4 shrink-0 rounded border"
                                  style={{ backgroundColor: tok.resolvedValue }}
                                />
                              ) : (
                                <span className="flex size-4 shrink-0 items-center justify-center rounded border bg-muted font-mono text-[9px] text-muted-foreground">
                                  #
                                </span>
                              )}
                              <span className="truncate font-mono text-foreground">{tok.path}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-muted-foreground">
                              <span className="max-w-44 truncate">{tok.resolvedValue}</span>
                              {copiedToken === tok.path ? (
                                <CheckIcon className="size-3 text-live" />
                              ) : (
                                <CopyIcon className="size-3 opacity-40" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SECTION: Foundation */}
          {activeSection === "foundation" && (
            <div className="flex flex-col gap-6">
              <div className="divide-y rounded-xl border">
                <div className="flex items-center justify-between gap-4 px-4 py-3 text-xs">
                  <div>
                    <div className="font-medium text-foreground">{t("ds.navShell")}</div>
                    <div className="text-muted-foreground">{t("ds.navShellDesc")}</div>
                  </div>
                  <span className="font-mono text-foreground">
                    {snapshot.foundation.layoutFramework.shell}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 px-4 py-3 text-xs">
                  <div>
                    <div className="font-medium text-foreground">{t("ds.defaultDensity")}</div>
                    <div className="text-muted-foreground">{t("ds.defaultDensityDesc")}</div>
                  </div>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    size="sm"
                    spacing={0}
                    disabled={readOnly}
                    value={densityDraft}
                    onValueChange={(v) => {
                      if (v) setDensityDraft(v as "compact" | "comfortable" | "spacious");
                    }}
                  >
                    <ToggleGroupItem value="compact">{t("ds.densityCompact")}</ToggleGroupItem>
                    <ToggleGroupItem value="comfortable">
                      {t("ds.densityComfortable")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="spacious">{t("ds.densitySpacious")}</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                <div className="flex flex-col gap-2 px-4 py-3 text-xs">
                  <div className="font-medium text-foreground">{t("ds.voicePhilosophy")}</div>
                  <Textarea
                    rows={3}
                    disabled={readOnly}
                    value={toneDraft}
                    onChange={(e) => setToneDraft(e.target.value)}
                    className="text-xs"
                  />
                  {!readOnly && (
                    <div className="flex justify-end">
                      <Button
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          void saveFoundation({
                            ...snapshot.foundation,
                            toneOfVoice: toneDraft,
                            layoutFramework: {
                              ...snapshot.foundation.layoutFramework,
                              density: densityDraft,
                            },
                          })
                        }
                      >
                        {t("ds.saveFoundation")}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: Patterns */}
          {activeSection === "patterns" && (
            <div className="flex flex-col divide-y rounded-xl border">
              {snapshot.patterns.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  {t("ds.noPatterns")}
                </div>
              ) : (
                snapshot.patterns.map((pattern) => (
                  <div key={pattern.id} className="flex flex-col gap-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{pattern.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {pattern.id}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {pattern.description}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {pattern.slots.map((slot) => (
                        <span
                          key={slot.name}
                          className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-foreground"
                        >
                          {slot.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* SECTION: Exemplars */}
          {activeSection === "exemplars" && (
            <div className="flex flex-col divide-y rounded-xl border">
              {snapshot.exemplars.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  {t("ds.noExemplars")}
                </div>
              ) : (
                snapshot.exemplars.map((ex) => (
                  <div key={ex.id} className="flex flex-col gap-1.5 p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{ex.name}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {ex.route}
                      </span>
                    </div>
                    <p className="text-muted-foreground">{ex.description}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {/* SECTION: DDR */}
          {activeSection === "ddr" && (
            <div className="flex flex-col gap-4">
              <div className="inline-flex w-fit items-center gap-0.5 rounded-lg bg-muted p-0.5">
                {(["ALL", "Accepted", "Proposed", "Superseded"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setDdrStatusFilter(status)}
                    className={cn(
                      "h-7 rounded-md px-2.5 text-xs transition-colors",
                      ddrStatusFilter === status
                        ? "bg-card font-medium text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {ddrStatusLabel(status)}
                  </button>
                ))}
              </div>

              <div className="flex flex-col divide-y rounded-xl border">
                {filteredDdrs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    {t("ds.noDdrsMatch")}
                  </div>
                ) : (
                  filteredDdrs.map((ddr) => (
                    <div key={ddr.id} className="flex flex-col gap-1.5 p-4 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {ddr.id}
                          </span>
                          <span
                            className={cn(
                              "font-medium text-foreground",
                              ddr.status === "Superseded" && "line-through opacity-60",
                            )}
                          >
                            {ddr.title}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              ddr.status === "Accepted"
                                ? "bg-live"
                                : ddr.status === "Proposed"
                                  ? "bg-amber-500"
                                  : "bg-muted-foreground/40",
                            )}
                          />
                          {ddrStatusLabel(ddr.status)}
                        </span>
                      </div>
                      <p className="leading-relaxed text-muted-foreground">{ddr.decision}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* SECTION: Exceptions */}
          {activeSection === "exceptions" && (
            <div className="flex flex-col gap-4">
              {exceptionsResult && exceptionsResult.upgradeRecommendations.length > 0 && (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs">
                  <AlertTriangleIcon className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {t("ds.exceptionUpgradeAlert", {
                      count: exceptionsResult.upgradeRecommendations.length,
                      unit:
                        exceptionsResult.upgradeRecommendations.length === 1
                          ? t("ds.patternSingular")
                          : t("ds.patternPlural"),
                    })}
                  </span>
                </div>
              )}

              <div className="flex flex-col divide-y rounded-xl border">
                {!exceptionsResult || exceptionsResult.exceptions.length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    {t("ds.noExceptions")}
                  </div>
                ) : (
                  exceptionsResult.exceptions.map((ex) => (
                    <div key={ex.id} className="flex flex-col gap-1 p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-foreground">
                          {ex.targetRule}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {ex.page} · {ex.element}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{ex.reason}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Derive New Component Dialog */}
      <Dialog open={newCompOpen} onOpenChange={setNewCompOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("ds.deriveModalTitle")}</DialogTitle>
            <DialogDescription>{t("ds.deriveModalDesc")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="nc-id">{t("ds.compIdLabel")}</FieldLabel>
              <Input
                id="nc-id"
                value={newCompId}
                onChange={(e) => setNewCompId(e.target.value)}
                className="font-mono"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="nc-name">{t("ds.compNameLabel")}</FieldLabel>
              <Input
                id="nc-name"
                value={newCompName}
                onChange={(e) => setNewCompName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="nc-desc">{t("ds.compDescLabel")}</FieldLabel>
              <Textarea
                id="nc-desc"
                rows={2}
                value={newCompDesc}
                onChange={(e) => setNewCompDesc(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="nc-when">{t("ds.compWhenLabel")}</FieldLabel>
              <Input
                id="nc-when"
                value={newCompWhen}
                onChange={(e) => setNewCompWhen(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="nc-avoid">{t("ds.compAvoidLabel")}</FieldLabel>
              <Input
                id="nc-avoid"
                value={newCompAvoid}
                onChange={(e) => setNewCompAvoid(e.target.value)}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewCompOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={busy || !newCompId.trim()}
              onClick={() => void handleDeriveComponent()}
            >
              {t("ds.deriveSubmit")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Multi-Platform Token Export Modal */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("ds.exportModalTitle")}</DialogTitle>
            <DialogDescription>{t("ds.exportModalDesc")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              value={exportFormat}
              onValueChange={(v) => {
                if (v) setExportFormat(v as TokenExportFormat);
              }}
            >
              {(["css", "tailwind", "dtcg-json", "swiftui", "compose"] as TokenExportFormat[]).map(
                (fmt) => (
                  <ToggleGroupItem key={fmt} value={fmt}>
                    {fmt}
                  </ToggleGroupItem>
                ),
              )}
            </ToggleGroup>
            <Button
              size="xs"
              variant="outline"
              onClick={() => void navigator.clipboard.writeText(exportedCode)}
            >
              <CopyIcon data-icon="inline-start" /> {t("common.copy")}
            </Button>
          </div>
          <ScrollArea className="max-h-[48vh] rounded-lg border bg-muted/40 p-3">
            <pre className="font-mono text-[11px] leading-relaxed">{exportedCode}</pre>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
}
