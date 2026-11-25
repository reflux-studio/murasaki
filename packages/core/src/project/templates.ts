import path from "node:path";
import { compileDesignSystemLlmsTxt } from "../design-system/llms-compiler.js";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type { CanvasDocument } from "../schemas/canvas.js";
import type { DesignSystemSnapshot } from "../schemas/design-system.js";
import type {
  ExceptionLedger,
  PresentationFlowsDocument,
  ProjectManifest,
  ProposalsIndex,
} from "../schemas/project.js";

export interface StarterProjectInput {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  designSystemId: string;
  designSystemVersion: string;
  designSystemTag: string;
  snapshot: DesignSystemSnapshot;
}

export function createProjectPackageJson(id: string): unknown {
  return {
    name: `palladio-project-${id}`,
    version: "0.1.0",
    private: true,
    type: "module",
    palladio: {
      runtime: "palladio-ui-sdk",
      zeroNodeModules: true,
    },
  };
}

function createProjectGitignore(): string {
  return [
    "node_modules",
    "dist/",
    ".palladio/dist/",
    ".palladio/.entries/",
    ".DS_Store",
    "*.tsbuildinfo",
    "",
  ].join("\n");
}

function createTsConfig(): unknown {
  return {
    compilerOptions: {
      target: "ES2022",
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      module: "ESNext",
      moduleResolution: "Bundler",
      jsx: "react-jsx",
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      resolveJsonModule: true,
    },
    include: ["src"],
  };
}

function createPriorityFilterPrimitiveTs(): string {
  return `import { definePrimitive } from "@ui-sdk/core";

/**
 * Framework-free @ui-sdk/core behavior primitive.
 * Runs identically across React, Vue, Svelte, Solid, and Web Components,
 * and automatically registers with window.__PALLADIO_AGENT__ (createAgent).
 */
export const priorityFilter = definePrimitive({
  name: "priority-filter",
  state: () => ({ active: false }),
  api: (context) => ({
    toggle: () => {
      context.store.set({ active: !context.store.get().active });
    },
    setActive: (active: boolean) => {
      context.store.set({ active });
    },
  }),
  slots: (slot) => ({
    root: slot({
      attrs: (state) => ({
        type: "button",
        "aria-pressed": String(state.active),
        "data-active": state.active ? "" : undefined,
      }),
      press: ({ api }) => api.toggle(),
    }),
  }),
});
`;
}

function createButtonComponentTsx(): string {
  return `import { Button as UiButton } from "@ui-sdk/react/button";
import { ArrowRight, Sparkles } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "destructive";
  size?: "sm" | "md" | "lg";
  iconPosition?: "none" | "start" | "end";
  children: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  iconPosition = "none",
  className = "",
  style,
  children,
  ...rest
}: ButtonProps) {
  const isPrimary = variant === "primary";
  const isGhost = variant === "ghost";
  const isDestructive = variant === "destructive";
  const sizeStyles =
    size === "sm"
      ? {
          padding: "var(--primitive-space-1) var(--primitive-space-2)",
          fontSize: "12px",
          height: "30px",
        }
      : size === "lg"
        ? {
            padding: "10px 20px",
            fontSize: "15px",
            height: "44px",
          }
        : {
            padding: "var(--component-button-padding-y) var(--component-button-padding-x)",
            fontSize: "14px",
            height: "36px",
          };
  const iconSizeClass = size === "sm" ? "w-3.5 h-3.5" : size === "lg" ? "w-4 h-4" : "w-3.5 h-3.5";

  return (
    <UiButton
      data-palladio-component="button"
      data-variant={variant}
      data-size={size}
      data-icon-position={iconPosition}
      className={\`inline-flex items-center justify-center gap-1.5 font-medium transition-opacity hover:opacity-90 cursor-pointer \${className}\`}
      style={{
        borderRadius: "var(--component-button-radius)",
        ...sizeStyles,
        border: isGhost
          ? "1px solid transparent"
          : isDestructive
            ? "1px solid #dc2626"
            : isPrimary
              ? "1px solid var(--semantic-accent-primary)"
              : "1px solid var(--semantic-border-default)",
        background: isPrimary
          ? "var(--semantic-accent-primary)"
          : isDestructive
            ? "#dc2626"
            : isGhost
              ? "transparent"
              : "var(--semantic-bg-surface)",
        color:
          isPrimary || isDestructive
            ? "var(--semantic-text-on-accent)"
            : "var(--semantic-text-primary)",
        ...style,
      }}
      {...rest}
    >
      {iconPosition === "start" && <Sparkles className={iconSizeClass} aria-hidden="true" />}
      <span>{children}</span>
      {iconPosition === "end" && <ArrowRight className={iconSizeClass} aria-hidden="true" />}
    </UiButton>
  );
}
`;
}

function createHomeMockJson(projectName: string): unknown {
  return {
    pageTitle: `${projectName} Overview`,
    subtitle: "Zero-node_modules Palladio workspace powered by @ui-sdk + DTCG tokens.",
    metrics: [
      { label: "Active Modules", value: 12 },
      { label: "Conformance", value: "100%" },
      { label: "Pending Reviews", value: 3 },
    ],
    records: [
      { id: "REC-101", title: "Northwind Billing Flow", status: "Ready", priority: true },
      { id: "REC-102", title: "Enterprise Seat Permissions", status: "In Review", priority: false },
    ],
    primaryActionLabel: "Create Record",
  };
}

function createHomePageTsx(): string {
  return `import { useState } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { createParts } from "@ui-sdk/react/primitive";
import { Plus, Sparkles, X } from "lucide-react";
import { Button } from "../components/Button";
import mockData from "../mocks/home.mock.json";
import { priorityFilter } from "../primitives/priority-filter";

const PriorityFilterParts = createParts(priorityFilter, { root: "button" });

export interface HomeRecord {
  id: string;
  title: string;
  status: string;
  priority: boolean;
}

export interface HomePageProps {
  empty?: boolean;
  initialDialogOpen?: boolean;
  titleOverride?: string;
}

export function HomePage({
  empty = false,
  initialDialogOpen = false,
  titleOverride,
}: HomePageProps = {}) {
  const [records, setRecords] = useState<HomeRecord[]>(empty ? [] : mockData.records);
  const [priorityOnly, setPriorityOnly] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(initialDialogOpen);
  const [newTitle, setNewTitle] = useState("");

  const visibleRecords = priorityOnly ? records.filter((r) => r.priority) : records;

  function handleCreate() {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    setRecords((prev) => [
      {
        id: \`REC-\${101 + prev.length}\`,
        title: trimmed,
        status: "Draft",
        priority: true,
      },
      ...prev,
    ]);
    setNewTitle("");
    setDialogOpen(false);
  }

  return (
    <main
      className="min-h-screen p-6 md:p-8 flex flex-col gap-6"
      style={{
        background: "var(--semantic-bg-canvas)",
        color: "var(--semantic-text-primary)",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5" style={{ borderColor: "var(--semantic-border-default)" }}>
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight m-0">
            {titleOverride ? titleOverride : mockData.pageTitle}
          </h1>
          <p className="text-sm opacity-70 m-0">{mockData.subtitle}</p>
        </div>
        <div className="flex items-center gap-2.5">
          <PriorityFilterParts.Root
            aria-label="Priority Only"
            onClick={() => setPriorityOnly((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border text-xs font-medium cursor-pointer transition-colors data-[active]:bg-amber-50 data-[active]:border-amber-500 data-[active]:text-amber-900"
            style={{
              background: "var(--semantic-bg-surface)",
              borderColor: "var(--semantic-border-default)",
            }}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Priority Only
          </PriorityFilterParts.Root>

          <Dialog open={dialogOpen} onOpenChange={(next) => setDialogOpen(next)}>
            <DialogTrigger
              data-palladio-component="button"
              data-variant="primary"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-medium cursor-pointer border"
              style={{
                borderRadius: "var(--component-button-radius)",
                background: "var(--semantic-accent-primary)",
                color: "var(--semantic-text-on-accent)",
                borderColor: "var(--semantic-accent-primary)",
              }}
            >
              <Plus className="w-4 h-4" />
              {mockData.primaryActionLabel}
            </DialogTrigger>
            <DialogBackdrop className="fixed inset-0 bg-black/25 backdrop-blur-[1px]" />
            <DialogContent
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(420px,92vw)] rounded-xl border p-6 shadow-2xl flex flex-col gap-4"
              style={{
                background: "var(--semantic-bg-surface)",
                borderColor: "var(--semantic-border-default)",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <DialogTitle className="text-base font-semibold m-0">Create Record</DialogTitle>
                  <DialogDescription className="text-xs opacity-70 m-0">
                    Add a new module record powered by @ui-sdk/react Dialog &amp; Field.
                  </DialogDescription>
                </div>
                <DialogClose
                  aria-label="Close dialog"
                  className="p-1 rounded-md hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </DialogClose>
              </div>
              <Field name="recordTitle">
                <FieldLabel className="text-xs font-medium">Record Title</FieldLabel>
                <Input
                  value={newTitle}
                  onValueChange={(value) => setNewTitle(value)}
                  placeholder="e.g. Q4 Approval Workflow"
                  className="mt-1.5 w-full h-9 px-3 rounded-md border text-sm"
                  style={{
                    background: "var(--semantic-bg-canvas)",
                    borderColor: "var(--semantic-border-default)",
                  }}
                />
              </Field>
              <div className="flex justify-end gap-2 pt-1">
                <DialogClose
                  className="h-9 px-3 rounded-md border text-xs font-medium cursor-pointer"
                  style={{
                    background: "var(--semantic-bg-surface)",
                    borderColor: "var(--semantic-border-default)",
                  }}
                >
                  Cancel
                </DialogClose>
                <Button onClick={handleCreate}>Save Record</Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {mockData.metrics.map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border p-4 flex flex-col gap-1.5"
            style={{
              background: "var(--semantic-bg-surface)",
              borderColor: "var(--semantic-border-default)",
            }}
          >
            <div className="text-xs opacity-65">{metric.label}</div>
            <div className="text-2xl font-semibold tabular-nums">{metric.value}</div>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-2.5" data-testid="records-list">
        <div className="flex items-center justify-between text-xs opacity-70">
          <span>Records ({visibleRecords.length})</span>
          <span>Live @ui-sdk + DTCG Tokens</span>
        </div>
        {visibleRecords.length === 0 ? (
          <div
            className="rounded-xl border border-dashed p-10 text-center flex flex-col items-center gap-3"
            style={{
              background: "var(--semantic-bg-surface)",
              borderColor: "var(--semantic-border-default)",
            }}
          >
            <div className="text-sm font-medium">No records match the current filter</div>
            <p className="text-xs opacity-65 m-0 max-w-sm">
              Use Create Record above or clear the Priority filter to inspect active items.
            </p>
          </div>
        ) : (
          visibleRecords.map((rec) => (
            <div
              key={rec.id}
              data-palladio-component="record-row"
              className="rounded-xl border px-4 py-3 flex items-center justify-between gap-3"
              style={{
                background: "var(--semantic-bg-surface)",
                borderColor: "var(--semantic-border-default)",
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono text-xs opacity-60">{rec.id}</span>
                <span className="text-sm font-medium truncate">{rec.title}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {rec.priority && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-medium">
                    Priority
                  </span>
                )}
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/5 font-medium">
                  {rec.status}
                </span>
              </div>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
`;
}

function createHomeScenesTsx(): string {
  return `import { HomePage } from "../pages/HomePage";

export function OverviewDefault() {
  return <HomePage />;
}

export function OverviewEmpty() {
  return <HomePage empty titleOverride="Overview · Empty State" />;
}

export function OverviewCreateDialog() {
  return <HomePage initialDialogOpen titleOverride="Overview · Create Dialog" />;
}
`;
}

function createInitialCanvasJson(projectName: string): CanvasDocument {
  return {
    schemaVersion: "1",
    activePage: "overview",
    pages: [{ id: "overview", name: "Overview" }],
    groups: {
      "home-states": {
        page: "overview",
        title: `${projectName} · Key States`,
        kind: "states",
        frames: ["overview-default", "overview-empty", "overview-narrow"],
      },
    },
    frames: {
      "overview-default": {
        page: "overview",
        title: "Overview · Default",
        stateTag: "default",
        x: 0,
        y: 0,
        w: 1280,
        h: 820,
        target: { kind: "scene", scene: "home/OverviewDefault" },
      },
      "overview-empty": {
        page: "overview",
        title: "Overview · Empty State",
        stateTag: "empty",
        x: 1380,
        y: 0,
        w: 1280,
        h: 820,
        target: { kind: "scene", scene: "home/OverviewEmpty" },
      },
      "overview-narrow": {
        page: "overview",
        title: "Overview · Narrow 390",
        stateTag: "mobile",
        x: 2760,
        y: 0,
        w: 390,
        h: 820,
        target: { kind: "scene", scene: "home/OverviewDefault" },
      },
    },
    edges: [
      {
        id: "edge-default-empty",
        page: "overview",
        from: "overview-default",
        to: "overview-empty",
        label: "Zero filter matches",
      },
    ],
    notes: {
      "note-scenes": {
        page: "overview",
        kind: "sticky",
        x: 0,
        y: 872,
        w: 440,
        text: "Powered by Palladio in-process compiler & @ui-sdk runtime (zero node_modules). Export scenes in src/scenes/*.scenes.tsx and walkthroughs in palladio.flows.json.",
      },
    },
  };
}

function createInitialFlowsJson(): PresentationFlowsDocument {
  return {
    schemaVersion: "1",
    flows: [
      {
        id: "create-record-walkthrough",
        title: "Create Record Walkthrough",
        description:
          "Opens the Create Record dialog, fills a title via @ui-sdk agent bridge, and saves it live.",
        target: "/",
        steps: [
          {
            ref: "Create Record",
            action: "setOpen",
            args: [true],
            narrate: "Open the Create Record dialog via @ui-sdk/react Dialog.",
            delayMs: 700,
          },
          {
            ref: "Record Title",
            action: "setValue",
            args: ["Enterprise Audit Trail"],
            narrate: "Enter a new record title into the accessible Field Input.",
            delayMs: 700,
          },
          {
            ref: "Save Record",
            action: "press",
            narrate: "Submit and verify the new record appears at the top of the list.",
            delayMs: 600,
            assertText: "Enterprise Audit Trail",
          },
        ],
      },
    ],
  };
}

function createAppTsx(): string {
  return `import { HomePage } from "./pages/HomePage";

export function App() {
  return <HomePage />;
}
`;
}

/**
 * Write the initial zero-node_modules Palladio workspace powered by the pre-bundled @ui-sdk runtime (ADR-0005).
 */
export async function writeStarterProject(
  sandboxDir: string,
  input: StarterProjectInput,
): Promise<void> {
  const manifest: ProjectManifest = {
    schemaVersion: "1",
    id: input.id,
    name: input.name,
    description: input.description,
    createdAt: input.createdAt,
    runtime: "palladio-ui-sdk",
    designSystem: {
      id: input.designSystemId,
      version: input.designSystemVersion,
      tag: input.designSystemTag,
    },
    activeDraft: null,
  };

  const tokensCss = exportDtcgTokens(input.snapshot.tokens, "css");
  const llmsTxt = compileDesignSystemLlmsTxt(input.snapshot);
  const emptyDdr = { ddrs: [] };
  const emptyExceptions: ExceptionLedger = { exceptions: [] };
  const emptyProposals: ProposalsIndex = { proposals: [] };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "palladio.project.json"), manifest),
    writeJsonAtomic(path.join(sandboxDir, "package.json"), createProjectPackageJson(input.id)),
    writeFileAtomic(path.join(sandboxDir, ".gitignore"), createProjectGitignore()),
    writeJsonAtomic(path.join(sandboxDir, "tsconfig.json"), createTsConfig()),
    writeFileAtomic(path.join(sandboxDir, "src", "styles", "tokens.css"), tokensCss),
    writeJsonAtomic(path.join(sandboxDir, "src", "design-system", "snapshot.json"), input.snapshot),
    writeFileAtomic(path.join(sandboxDir, "src", "design-system", "llms.txt"), llmsTxt),
    writeFileAtomic(
      path.join(sandboxDir, "src", "primitives", "priority-filter.ts"),
      createPriorityFilterPrimitiveTs(),
    ),
    writeFileAtomic(
      path.join(sandboxDir, "src", "components", "Button.tsx"),
      createButtonComponentTsx(),
    ),
    writeFileAtomic(path.join(sandboxDir, "src", "pages", "HomePage.tsx"), createHomePageTsx()),
    writeFileAtomic(
      path.join(sandboxDir, "src", "scenes", "home.scenes.tsx"),
      createHomeScenesTsx(),
    ),
    writeJsonAtomic(
      path.join(sandboxDir, "palladio.canvas.json"),
      createInitialCanvasJson(input.name),
    ),
    writeJsonAtomic(path.join(sandboxDir, "palladio.flows.json"), createInitialFlowsJson()),
    writeJsonAtomic(
      path.join(sandboxDir, "src", "mocks", "home.mock.json"),
      createHomeMockJson(input.name),
    ),
    writeFileAtomic(path.join(sandboxDir, "src", "App.tsx"), createAppTsx()),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "ddr.json"), emptyDdr),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "exceptions.json"), emptyExceptions),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "proposals.json"), emptyProposals),
  ]);
}
