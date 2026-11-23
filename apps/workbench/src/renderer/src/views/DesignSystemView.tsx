import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  Code2Icon,
  ComponentIcon,
  LayersIcon,
  PaletteIcon,
  PlusIcon,
  RefreshCwIcon,
  ScaleIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWorkbenchStore } from "@/store/workbench-store";
import type { Ddr, ProductComponent, TokenExportFormat } from "../../../shared/ipc-types";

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
        flatMap.set(nextPath, {
          type: String(rec.$type ?? "unknown"),
          value: rec.$value,
        });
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
      if (target) {
        return resolveValue(target.value, depth + 1);
      }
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

function LiveComponentSandbox({
  component,
  variantState,
}: {
  component: ProductComponent;
  variantState: Record<string, string>;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [clickCount, setClickCount] = useState(0);

  const idLower = component.id.toLowerCase();
  const variant = variantState.variant ?? "primary";
  const size = variantState.size ?? "md";
  const placement = (variantState.placement ?? "right") === "left" ? "left" : "right";

  if (idLower.includes("drawer")) {
    return (
      <div className="flex min-h-52 flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/40 p-6 text-center">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-foreground">
            Interactive {component.name} Preview ({placement} / {size})
          </p>
          <p className="text-xs text-muted-foreground">
            Trigger live shadcn Sheet drawer panel and exercise open/close state.
          </p>
        </div>
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetTrigger asChild>
            <Button>
              Open {component.name} ({placement})
            </Button>
          </SheetTrigger>
          <SheetContent side={placement}>
            <SheetHeader>
              <SheetTitle>{component.name}</SheetTitle>
              <SheetDescription>
                Contextual detail drawer rendered with DesignSystem token alignment.
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 text-xs text-muted-foreground">
              Mounted without losing parent table or workspace selection state.
            </div>
            <SheetFooter>
              <Button variant="outline" onClick={() => setDrawerOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => setDrawerOpen(false)}>Confirm</Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </div>
    );
  }

  if (idLower.includes("button")) {
    const shadcnVariant =
      variant === "destructive"
        ? "destructive"
        : variant === "ghost"
          ? "ghost"
          : variant === "secondary"
            ? "secondary"
            : variant === "outline"
              ? "outline"
              : variant === "link"
                ? "link"
                : "default";
    const shadcnSize = size === "sm" ? "sm" : size === "lg" ? "lg" : "default";
    return (
      <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/40 p-6">
        <Button
          variant={shadcnVariant}
          size={shadcnSize}
          onClick={() => setClickCount((c) => c + 1)}
        >
          {component.name} ({variant} / {size})
        </Button>
        <span className="font-mono text-xs text-muted-foreground">
          Interactions verified: {clickCount}
        </span>
      </div>
    );
  }

  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/40 p-6 text-center">
      <Badge>{component.name}</Badge>
      <p className="max-w-sm text-xs text-muted-foreground">{component.description}</p>
      <div className="flex flex-wrap justify-center gap-1.5">
        {Object.entries(variantState).map(([k, v]) => (
          <Badge key={k} variant="outline">
            {k}={v}
          </Badge>
        ))}
      </div>
    </div>
  );
}

export function DesignSystemView() {
  const {
    dsInspection,
    exceptionsResult,
    exportTokens,
    saveFoundation,
    saveComponentAndSync,
    busy,
  } = useWorkbenchStore();

  const [exportFormat, setExportFormat] = useState<TokenExportFormat>("css");
  const [exportedCode, setExportedCode] = useState("");
  const [selectedComponentId, setSelectedComponentId] = useState("");
  const [variantState, setVariantState] = useState<Record<string, string>>({});
  const [editingDescription, setEditingDescription] = useState("");
  const [editingWhenToUse, setEditingWhenToUse] = useState("");
  const [editingTsxSource, setEditingTsxSource] = useState("");
  const [ddrFilter, setDdrFilter] = useState<"ALL" | Ddr["status"]>("ALL");
  const [ddrQuery, setDdrQuery] = useState("");
  const [patternPreviewOpen, setPatternPreviewOpen] = useState(false);

  const snapshot = dsInspection?.snapshot;

  const flatTokens = useMemo(
    () => (snapshot ? flattenAndResolveTokens(snapshot.tokens as Record<string, unknown>) : []),
    [snapshot],
  );

  useEffect(() => {
    if (!snapshot) return;
    void exportTokens(exportFormat).then(setExportedCode);
  }, [snapshot, exportFormat, exportTokens]);

  useEffect(() => {
    if (!snapshot || snapshot.components.length === 0) return;
    const currentExists = snapshot.components.some((c) => c.id === selectedComponentId);
    const target = currentExists
      ? snapshot.components.find((c) => c.id === selectedComponentId)
      : snapshot.components[0];
    if (!target) return;
    setSelectedComponentId(target.id);

    const defaults: Record<string, string> = {};
    for (const [k, def] of Object.entries(target.variants)) {
      defaults[k] = def.default;
    }
    setVariantState(defaults);
    setEditingDescription(target.description);
    setEditingWhenToUse(target.usage.whenToUse.join("\n"));
    setEditingTsxSource("");
  }, [snapshot, selectedComponentId]);

  const activeComponent = snapshot?.components.find((c) => c.id === selectedComponentId);

  const filteredDdrs = useMemo(() => {
    if (!snapshot) return [];
    const q = ddrQuery.trim().toLowerCase();
    return snapshot.ddrs.filter((d) => {
      if (ddrFilter !== "ALL" && d.status !== ddrFilter) return false;
      if (!q) return true;
      return (
        d.id.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        d.decision.toLowerCase().includes(q) ||
        d.rationale.toLowerCase().includes(q)
      );
    });
  }, [snapshot, ddrFilter, ddrQuery]);

  if (!snapshot) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Empty className="max-w-md border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpenIcon />
            </EmptyMedia>
            <EmptyTitle>No DesignSystem Selected</EmptyTitle>
            <EmptyDescription>
              Select or initialize a DesignSystem in the left workspace rail to explore its 5 layers
              and governance ledgers.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  const handleSaveComponent = async () => {
    if (!activeComponent) return;
    const updated: ProductComponent = {
      ...activeComponent,
      description: editingDescription.trim() || activeComponent.description,
      usage: {
        ...activeComponent.usage,
        whenToUse: editingWhenToUse
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      },
    };
    await saveComponentAndSync(updated, editingTsxSource.trim() ? editingTsxSource : undefined);
  };

  const handleAddDrawerComponent = async () => {
    const drawerComponent: ProductComponent = {
      id: "drawer",
      name: "Drawer",
      description: "Slide-over inspection & edit panel keeping the parent list context mounted.",
      variants: {
        placement: { values: ["right", "left"], default: "right" },
        size: { values: ["sm", "md", "lg"], default: "md" },
      },
      usage: {
        whenToUse: ["Secondary detail inspection or contextual edit from a dense data table"],
        avoid: ["Full multi-step workflows that warrant a dedicated route"],
        instead: [{ scenario: "Destructive single-step confirmation", use: "Modal" }],
      },
      targetMapping: {
        react: { component: "Drawer" },
        antd: { component: "Drawer" },
      },
    };

    const drawerTsx = [
      'import type { ReactNode } from "react";',
      "",
      "export interface DrawerProps {",
      "  open: boolean;",
      '  placement?: "right" | "left";',
      "  title: string;",
      "  onClose: () => void;",
      "  children: ReactNode;",
      "}",
      "",
      'export function Drawer({ open, placement = "right", title, onClose, children }: DrawerProps) {',
      "  if (!open) return null;",
      "  return (",
      '    <aside data-palladio-component="drawer" data-variant={placement} style={{ position: "fixed", top: 0, bottom: 0, [placement]: 0, width: 420, background: "var(--semantic-bg-surface)", borderLeft: "1px solid var(--semantic-border-default)", padding: "var(--primitive-space-4)", zIndex: 50 }}>',
      '      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--primitive-space-3)" }}>',
      "        <strong>{title}</strong>",
      '        <button type="button" onClick={onClose}>Close</button>',
      "      </header>",
      "      <div>{children}</div>",
      "    </aside>",
      "  );",
      "}",
      "",
    ].join("\n");

    await saveComponentAndSync(drawerComponent, drawerTsx);
    setSelectedComponentId("drawer");
  };

  return (
    <ScrollArea className="h-full">
      <div className="flex min-w-0 flex-col gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">{snapshot.manifest.name}</h2>
              <Badge>
                {dsInspection?.tag ??
                  (snapshot.manifest.currentVersion
                    ? `v${snapshot.manifest.currentVersion}`
                    : "working")}
              </Badge>
              <Badge variant="outline">
                {dsInspection?.source === "tag" ? "Immutable Tag" : "Working Tree"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">{snapshot.manifest.description}</p>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="secondary">{snapshot.components.length} Components</Badge>
            <Badge variant="outline">{snapshot.patterns.length} Patterns</Badge>
            <Badge variant="outline">{snapshot.ddrs.length} DDRs</Badge>
            {!snapshot.components.some((c) => c.id === "drawer") && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={handleAddDrawerComponent}
              >
                <PlusIcon data-icon="inline-start" /> Add Drawer Component
              </Button>
            )}
          </div>
        </div>

        <Tabs defaultValue="components" className="min-w-0 gap-4">
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1 group-data-horizontal/tabs:h-auto">
            <TabsTrigger value="components" className="h-7 flex-initial">
              <ComponentIcon data-icon="inline-start" /> Product Components
            </TabsTrigger>
            <TabsTrigger value="foundation" className="h-7 flex-initial">
              <PaletteIcon data-icon="inline-start" /> Foundation & Tokens
            </TabsTrigger>
            <TabsTrigger value="patterns" className="h-7 flex-initial">
              <LayersIcon data-icon="inline-start" /> Patterns & Exemplars
            </TabsTrigger>
            <TabsTrigger value="ddr" className="h-7 flex-initial">
              <ScaleIcon data-icon="inline-start" /> DDR Ledger ({snapshot.ddrs.length})
            </TabsTrigger>
            <TabsTrigger value="exceptions" className="h-7 flex-initial">
              <AlertTriangleIcon data-icon="inline-start" /> Exception Ledger (
              {exceptionsResult?.exceptions.length ?? 0})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="components" className="min-w-0">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <Card className="h-fit min-w-0 xl:col-span-3" size="sm">
                <CardHeader className="border-b">
                  <CardTitle>Component Inventory</CardTitle>
                  <CardDescription>Contracts & variants</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-1 p-2">
                  {snapshot.components.map((comp) => {
                    const selected = comp.id === activeComponent?.id;
                    return (
                      <Button
                        key={comp.id}
                        size="sm"
                        variant={selected ? "secondary" : "ghost"}
                        onClick={() => setSelectedComponentId(comp.id)}
                        className="w-full justify-between"
                      >
                        <span className="truncate">{comp.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          {comp.id}
                        </span>
                      </Button>
                    );
                  })}
                </CardContent>
              </Card>

              {activeComponent && (
                <div className="flex min-w-0 flex-col gap-4 xl:col-span-9">
                  <Card className="min-w-0">
                    <CardHeader className="border-b">
                      <CardTitle>{activeComponent.name} Live Playground</CardTitle>
                      <CardDescription>{activeComponent.description}</CardDescription>
                      <CardAction>
                        <Badge>{activeComponent.id}</Badge>
                      </CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                      <div className="flex flex-wrap gap-4 rounded-lg bg-muted/50 p-3">
                        {Object.entries(activeComponent.variants).map(([vKey, vDef]) => (
                          <div key={vKey} className="flex min-w-0 flex-col gap-1.5">
                            <span className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
                              {vKey}
                            </span>
                            <ToggleGroup
                              type="single"
                              variant="outline"
                              size="sm"
                              spacing={1}
                              className="w-full flex-wrap"
                              value={variantState[vKey] ?? vDef.default}
                              onValueChange={(val) => {
                                if (val) {
                                  setVariantState((prev) => ({ ...prev, [vKey]: val }));
                                }
                              }}
                            >
                              {vDef.values.map((val) => (
                                <ToggleGroupItem key={val} value={val}>
                                  {val}
                                </ToggleGroupItem>
                              ))}
                            </ToggleGroup>
                          </div>
                        ))}
                      </div>

                      <LiveComponentSandbox
                        component={activeComponent}
                        variantState={variantState}
                      />

                      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                        <Card size="sm">
                          <CardHeader className="border-b">
                            <CardTitle>Usage Guidance</CardTitle>
                          </CardHeader>
                          <CardContent className="flex flex-col gap-2 text-xs">
                            <div className="flex flex-col gap-1">
                              <span className="font-medium text-foreground">When to use</span>
                              <ul className="list-disc pl-4 text-muted-foreground">
                                {activeComponent.usage.whenToUse.map((u) => (
                                  <li key={u}>{u}</li>
                                ))}
                              </ul>
                            </div>
                            <Separator />
                            <div className="flex flex-col gap-1">
                              <span className="font-medium text-destructive">Avoid</span>
                              <ul className="list-disc pl-4 text-muted-foreground">
                                {activeComponent.usage.avoid.map((u) => (
                                  <li key={u}>{u}</li>
                                ))}
                              </ul>
                            </div>
                            {activeComponent.usage.instead.length > 0 && (
                              <>
                                <Separator />
                                <div className="flex flex-col gap-1">
                                  <span className="font-medium text-foreground">Instead</span>
                                  {activeComponent.usage.instead.map((item) => (
                                    <p key={item.scenario} className="text-muted-foreground">
                                      {item.scenario} →{" "}
                                      <span className="font-semibold text-foreground">
                                        {item.use}
                                      </span>
                                    </p>
                                  ))}
                                </div>
                              </>
                            )}
                          </CardContent>
                        </Card>

                        <Card size="sm">
                          <CardHeader className="border-b">
                            <CardTitle>Cross-Platform targetMapping</CardTitle>
                          </CardHeader>
                          <CardContent className="flex flex-col gap-1.5 font-mono text-xs">
                            {Object.entries(activeComponent.targetMapping).map(
                              ([target, mapping]) => (
                                <div
                                  key={target}
                                  className="flex items-center justify-between rounded-md bg-muted/60 px-2.5 py-1.5"
                                >
                                  <span className="text-muted-foreground">{target}</span>
                                  <span className="font-semibold text-foreground">
                                    {mapping.component}
                                  </span>
                                </div>
                              ),
                            )}
                          </CardContent>
                        </Card>
                      </div>

                      <Card size="sm" className="bg-muted/30">
                        <CardHeader className="border-b">
                          <CardTitle>Live Component Edit & Project Propagation</CardTitle>
                          <CardAction>
                            <Button size="sm" disabled={busy} onClick={handleSaveComponent}>
                              <RefreshCwIcon data-icon="inline-start" /> Save & Sync to Projects
                            </Button>
                          </CardAction>
                        </CardHeader>
                        <CardContent>
                          <FieldGroup>
                            <Field>
                              <FieldLabel htmlFor="comp-desc">Description</FieldLabel>
                              <Input
                                id="comp-desc"
                                value={editingDescription}
                                onChange={(e) => setEditingDescription(e.target.value)}
                                placeholder="Component description..."
                              />
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="comp-when">
                                When to use (one per line)
                              </FieldLabel>
                              <Textarea
                                id="comp-when"
                                rows={2}
                                value={editingWhenToUse}
                                onChange={(e) => setEditingWhenToUse(e.target.value)}
                                placeholder="One When-to-use guideline per line..."
                              />
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="comp-tsx">
                                Optional React TSX Override
                              </FieldLabel>
                              <Textarea
                                id="comp-tsx"
                                rows={3}
                                className="font-mono text-xs"
                                value={editingTsxSource}
                                onChange={(e) => setEditingTsxSource(e.target.value)}
                                placeholder="Sync updated React TSX component code directly into referencing Project sandboxes..."
                              />
                            </Field>
                          </FieldGroup>
                        </CardContent>
                      </Card>
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="foundation" className="min-w-0">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <Card className="min-w-0 xl:col-span-5">
                <CardHeader className="border-b">
                  <CardTitle>Layer 1 — Foundation & Layout</CardTitle>
                  <CardDescription>Voice, principles, grid & density</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-xs">
                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-muted-foreground">Tone of Voice</span>
                    <p>{snapshot.foundation.toneOfVoice}</p>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="font-medium text-muted-foreground">Principles</span>
                    <ul className="list-disc pl-4 text-muted-foreground">
                      {snapshot.foundation.principles.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Shell</span>
                      <span className="font-mono">{snapshot.foundation.layoutFramework.shell}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Grid Columns</span>
                      <span className="font-mono">
                        {snapshot.foundation.layoutFramework.gridColumns}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Header Pattern</span>
                      <span className="font-mono">
                        {snapshot.foundation.layoutFramework.headerPattern}
                      </span>
                    </div>
                    <Separator />
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Density Mode</span>
                      <ToggleGroup
                        type="single"
                        variant="outline"
                        size="sm"
                        spacing={0}
                        value={snapshot.foundation.layoutFramework.density}
                        onValueChange={(density) => {
                          if (!density || busy) return;
                          void saveFoundation({
                            ...snapshot.foundation,
                            layoutFramework: {
                              ...snapshot.foundation.layoutFramework,
                              density: density as "compact" | "comfortable" | "spacious",
                            },
                          });
                        }}
                      >
                        <ToggleGroupItem value="compact">compact</ToggleGroupItem>
                        <ToggleGroupItem value="comfortable">comfortable</ToggleGroupItem>
                        <ToggleGroupItem value="spacious">spacious</ToggleGroupItem>
                      </ToggleGroup>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="min-w-0 xl:col-span-7">
                <CardHeader className="border-b">
                  <CardTitle>Layer 2 — W3C DTCG 3-Tier Tokens ({flatTokens.length})</CardTitle>
                  <CardAction>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      spacing={0}
                      value={exportFormat}
                      onValueChange={(fmt) => {
                        if (fmt) setExportFormat(fmt as TokenExportFormat);
                      }}
                    >
                      {(["css", "tailwind", "swiftui", "compose", "qss"] as const).map((fmt) => (
                        <ToggleGroupItem key={fmt} value={fmt} className="font-mono uppercase">
                          {fmt}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <ScrollArea className="h-60 pr-2">
                    <div className="grid grid-cols-2 gap-2">
                      {flatTokens.map((tok) => (
                        <div
                          key={tok.path}
                          className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {tok.type === "color" ? (
                              <span
                                className="size-4 shrink-0 rounded border border-border"
                                style={{ backgroundColor: tok.resolvedValue }}
                              />
                            ) : (
                              <span className="flex size-4 shrink-0 items-center justify-center rounded bg-muted font-mono text-[9px] text-muted-foreground">
                                T
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="truncate font-mono text-[11px]">{tok.path}</div>
                              <div className="truncate font-mono text-[10px] text-muted-foreground">
                                {tok.rawValue}
                              </div>
                            </div>
                          </div>
                          <Badge variant="outline">{tok.tier}</Badge>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Code2Icon className="size-3.5" /> Multi-Platform Export Preview (
                      {exportFormat})
                    </div>
                    <ScrollArea className="max-h-44 rounded-md bg-foreground p-3 text-background">
                      <pre className="overflow-x-auto font-mono text-[11px]">{exportedCode}</pre>
                    </ScrollArea>
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="patterns" className="min-w-0">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Card>
                <CardHeader className="border-b">
                  <CardTitle>Layer 4 — Business Patterns ({snapshot.patterns.length})</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {snapshot.patterns.map((pattern) => (
                    <Card key={pattern.id} size="sm" className="bg-muted/30">
                      <CardHeader>
                        <CardTitle>{pattern.name}</CardTitle>
                        <CardDescription>{pattern.description}</CardDescription>
                        <CardAction>
                          <Badge>{pattern.id}</Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex flex-col gap-2">
                        <div className="flex flex-col gap-1">
                          {pattern.slots.map((slot) => (
                            <div
                              key={slot.name}
                              className="flex items-center justify-between rounded bg-card px-2 py-1 text-xs"
                            >
                              <span className="font-mono">{slot.name}</span>
                              <Badge variant={slot.required ? "default" : "outline"}>
                                {slot.required ? "required" : "optional"}
                              </Badge>
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <div className="flex flex-wrap gap-1">
                            {pattern.components.map((c) => (
                              <Badge key={c} variant="outline">
                                {c}
                              </Badge>
                            ))}
                          </div>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => setPatternPreviewOpen((v) => !v)}
                          >
                            <SparklesIcon data-icon="inline-start" />{" "}
                            {patternPreviewOpen ? "Hide Lab" : "Simulate Lab"}
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                  {patternPreviewOpen && (
                    <Card size="sm" className="border-primary/30 bg-primary/5">
                      <CardHeader>
                        <CardTitle>Live Pattern Composition Preview</CardTitle>
                        <CardAction>
                          <Badge variant="outline">Interactive Slots</Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent>
                        <div className="flex items-center justify-between gap-2 rounded-md border bg-card p-2.5 text-xs">
                          <span className="text-muted-foreground">
                            Filter + Search Toolbar Slot
                          </span>
                          <div className="flex gap-1.5">
                            <Button size="xs" variant="outline">
                              Reset
                            </Button>
                            <Button size="xs">Apply Filter</Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="border-b">
                  <CardTitle>Layer 5 — Accepted Exemplars ({snapshot.exemplars.length})</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {snapshot.exemplars.map((ex) => (
                    <Card key={ex.id} size="sm">
                      <CardHeader>
                        <CardTitle>{ex.name}</CardTitle>
                        <CardDescription>{ex.description}</CardDescription>
                        <CardAction>
                          <Badge variant="outline" className="font-mono">
                            {ex.route}
                          </Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex flex-wrap gap-1">
                        {ex.patterns.map((p) => (
                          <Badge key={p}>pattern:{p}</Badge>
                        ))}
                        {ex.components.map((c) => (
                          <Badge key={c} variant="secondary">
                            comp:{c}
                          </Badge>
                        ))}
                      </CardContent>
                    </Card>
                  ))}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="ddr" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={ddrFilter}
                onValueChange={(val) => {
                  if (val) setDdrFilter(val as "ALL" | Ddr["status"]);
                }}
              >
                {(["ALL", "Accepted", "Proposed", "Superseded"] as const).map((status) => (
                  <ToggleGroupItem key={status} value={status}>
                    {status}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              <div className="relative w-64">
                <SearchIcon className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search DDR id, decision, rationale..."
                  value={ddrQuery}
                  onChange={(e) => setDdrQuery(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              {filteredDdrs.map((ddr) => (
                <Card key={ddr.id} size="sm">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <span className="font-mono text-xs">{ddr.id}</span>
                      <span>{ddr.title}</span>
                    </CardTitle>
                    <CardAction className="flex items-center gap-1.5">
                      {ddr.supersededBy && (
                        <Badge variant="outline">
                          Superseded <ArrowRightIcon /> {ddr.supersededBy}
                        </Badge>
                      )}
                      <Badge
                        variant={
                          ddr.status === "Accepted"
                            ? "secondary"
                            : ddr.status === "Superseded"
                              ? "destructive"
                              : "default"
                        }
                      >
                        {ddr.status}
                      </Badge>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-1 text-xs">
                    <p>{ddr.decision}</p>
                    <p className="text-muted-foreground">Rationale: {ddr.rationale}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="exceptions" className="flex flex-col gap-4">
            {exceptionsResult && exceptionsResult.upgradeRecommendations.length > 0 && (
              <div className="flex flex-col gap-2">
                {exceptionsResult.upgradeRecommendations.map((rec) => (
                  <Alert key={`${rec.category}:${rec.targetRule}`}>
                    <AlertTriangleIcon />
                    <AlertTitle>
                      Recurrence Upgrade Alert ({rec.occurrenceCount} pages): {rec.targetRule}
                    </AlertTitle>
                    <AlertDescription>
                      {rec.recommendation} (Pages:{" "}
                      <span className="font-mono">{rec.pages.join(", ")}</span>)
                    </AlertDescription>
                  </Alert>
                ))}
              </div>
            )}

            <Card>
              <CardHeader className="border-b">
                <CardTitle>
                  Controlled Exception Ledger ({exceptionsResult?.exceptions.length ?? 0})
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {!exceptionsResult || exceptionsResult.exceptions.length === 0 ? (
                  <Empty className="border py-8">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <CheckCircle2Icon />
                      </EmptyMedia>
                      <EmptyTitle>Zero Active Deviations</EmptyTitle>
                      <EmptyDescription>
                        Selected Project conforms cleanly to its pinned DesignSystem contracts.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : (
                  exceptionsResult.exceptions.map((ex) => (
                    <div
                      key={ex.id}
                      className="flex items-start justify-between gap-3 rounded-lg border p-2.5 text-xs"
                    >
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold">{ex.id}</span>
                          <Badge variant="outline">{ex.category}</Badge>
                          <span className="font-mono text-muted-foreground">{ex.page}</span>
                        </div>
                        <p className="text-muted-foreground">
                          Rule <span className="font-mono text-foreground">{ex.targetRule}</span> on{" "}
                          <span className="font-mono text-foreground">{ex.element}</span> —{" "}
                          {ex.reason}
                        </p>
                      </div>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        by {ex.approvedBy}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
