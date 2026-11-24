import path from "node:path";
import { exportDtcgTokens } from "../design-system/token-exporter.js";
import { writeFileAtomic, writeJsonAtomic } from "../infra/atomic-file.js";
import type { DesignSystemSnapshot } from "../schemas/design-system.js";
import type {
  ExceptionLedger,
  ProjectManifest,
  ProposalsIndex,
  UiLibraryPreset,
} from "../schemas/project.js";

export interface StarterProjectInput {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  uiLibrary: UiLibraryPreset;
  designSystemId: string;
  designSystemVersion: string;
  designSystemTag: string;
  snapshot: DesignSystemSnapshot;
}

function getUiLibraryDeps(uiLibrary: UiLibraryPreset): Record<string, string> {
  switch (uiLibrary) {
    case "base-ui":
      return { "@base-ui/react": "^1.0.0" };
    case "shadcn":
      return { "class-variance-authority": "^0.7.1", clsx: "^2.1.1" };
    case "antd":
      return { antd: "^5.24.0" };
  }
}

export function createProjectPackageJson(id: string, uiLibrary: UiLibraryPreset): unknown {
  return {
    name: `palladio-project-${id}`,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: {
      dev: "vite",
      build: "vite build",
      typecheck: "tsc --noEmit",
    },
    dependencies: {
      react: "^19.3.1",
      "react-dom": "^19.3.1",
      ...getUiLibraryDeps(uiLibrary),
    },
    devDependencies: {
      "@types/react": "^19.3.0",
      "@types/react-dom": "^19.3.0",
      typescript: "^5.8.0",
      vite: "^8.0.0",
    },
  };
}

function createProjectGitignore(): string {
  return ["node_modules", "dist/", ".vite/", ".DS_Store", "*.tsbuildinfo", ""].join("\n");
}

function createIndexHtml(name: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "  <head>",
    '    <meta charset="UTF-8" />',
    '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '    <link rel="icon" href="data:," />',
    `    <title>${name}</title>`,
    "  </head>",
    "  <body>",
    '    <div id="root"></div>',
    '    <script type="module" src="/src/main.tsx"></script>',
    "  </body>",
    "</html>",
    "",
  ].join("\n");
}

function createViteConfig(): string {
  return [
    'import { defineConfig } from "vite";',
    "",
    "export default defineConfig({",
    "  esbuild: {",
    '    jsx: "automatic",',
    "  },",
    "});",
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

function createButtonComponentTsx(): string {
  return [
    'import type { ButtonHTMLAttributes, ReactNode } from "react";',
    "",
    "export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {",
    '  variant?: "primary" | "secondary" | "ghost" | "destructive";',
    '  size?: "sm" | "md" | "lg";',
    "  children: ReactNode;",
    "}",
    "",
    'export function Button({ variant = "primary", size = "md", style, children, ...rest }: ButtonProps) {',
    "  const isPrimary = variant === 'primary';",
    "  const isGhost = variant === 'ghost';",
    "  const padding = size === 'sm' ? 'var(--primitive-space-1) var(--primitive-space-2)' : 'var(--component-button-padding-y) var(--component-button-padding-x)';",
    "  return (",
    "    <button",
    '      type={rest.type ?? "button"}',
    '      data-palladio-component="button"',
    "      data-variant={variant}",
    "      style={{",
    "        borderRadius: 'var(--component-button-radius)',",
    "        padding,",
    "        border: isGhost ? 'none' : '1px solid var(--semantic-border-default)',",
    "        background: isPrimary ? 'var(--semantic-accent-primary)' : isGhost ? 'transparent' : 'var(--semantic-bg-surface)',",
    "        color: isPrimary ? 'var(--semantic-text-on-accent)' : 'var(--semantic-text-primary)',",
    "        cursor: 'pointer',",
    "        fontWeight: 500,",
    "        ...style,",
    "      }}",
    "      {...rest}",
    "    >",
    "      {children}",
    "    </button>",
    "  );",
    "}",
    "",
  ].join("\n");
}

function createHomeMockJson(projectName: string): unknown {
  return {
    pageTitle: `${projectName} Overview`,
    subtitle: "Pure-UI Palladio sandbox backed by local mock fixtures.",
    metrics: [
      { label: "Active Modules", value: 12 },
      { label: "Conformance", value: "100%" },
    ],
    primaryActionLabel: "Create Record",
  };
}

function createHomePageTsx(): string {
  return [
    'import { Button } from "../components/Button";',
    'import mockData from "../mocks/home.mock.json";',
    "",
    "export interface HomePageProps {",
    "  empty?: boolean;",
    "}",
    "",
    "export function HomePage({ empty = false }: HomePageProps) {",
    "  return (",
    '    <main data-palladio-page="home" style={{ padding: "var(--primitive-space-6)", background: "var(--semantic-bg-canvas)", color: "var(--semantic-text-primary)", minHeight: "100vh" }}>',
    '      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "var(--primitive-space-6)" }}>',
    "        <div>",
    "          <h1 style={{ margin: 0 }}>{mockData.pageTitle}</h1>",
    "          <p style={{ margin: 0 }}>{mockData.subtitle}</p>",
    "        </div>",
    '        <Button variant="primary">{mockData.primaryActionLabel}</Button>',
    "      </header>",
    "      {empty ? (",
    '        <section style={{ background: "var(--semantic-bg-surface)", border: "1px dashed var(--semantic-border-default)", borderRadius: "var(--primitive-radius-md)", padding: "var(--primitive-space-6)", textAlign: "center" }}>',
    '          <p style={{ margin: 0, marginBottom: "var(--primitive-space-4)" }}>No records match the current filter yet.</p>',
    '          <Button variant="secondary">{mockData.primaryActionLabel}</Button>',
    "        </section>",
    "      ) : (",
    '        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--primitive-space-4)" }}>',
    "          {mockData.metrics.map((item) => (",
    '            <article key={item.label} style={{ background: "var(--semantic-bg-surface)", border: "1px solid var(--semantic-border-default)", borderRadius: "var(--primitive-radius-md)", padding: "var(--primitive-space-4)" }}>',
    "              <div>{item.label}</div>",
    "              <strong>{item.value}</strong>",
    "            </article>",
    "          ))}",
    "        </section>",
    "      )}",
    "    </main>",
    "  );",
    "}",
    "",
  ].join("\n");
}

function createHomeScenesTsx(): string {
  return [
    'import { HomePage } from "../pages/HomePage";',
    "",
    "export const OverviewDefault = () => <HomePage />;",
    "",
    "export const OverviewEmpty = () => <HomePage empty />;",
    "",
  ].join("\n");
}

function createInitialCanvasJson(projectName: string): unknown {
  return {
    schemaVersion: "1",
    activePage: "overview",
    pages: [{ id: "overview", name: `${projectName} · Overview` }],
    groups: {
      "overview-states": {
        page: "overview",
        title: "Overview — Key States & Responsive",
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
        w: 1440,
        h: 900,
        target: { kind: "scene", scene: "home/OverviewDefault" },
      },
      "overview-empty": {
        page: "overview",
        title: "Overview · Empty State",
        stateTag: "empty",
        x: 1560,
        y: 0,
        w: 1440,
        h: 900,
        target: { kind: "scene", scene: "home/OverviewEmpty" },
      },
      "overview-narrow": {
        page: "overview",
        title: "Overview · Narrow 390",
        stateTag: "mobile",
        x: 3120,
        y: 0,
        w: 390,
        h: 844,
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
        y: 952,
        w: 440,
        text: "Export named React states in src/scenes/*.scenes.tsx to inspect drawers, validation errors, and submit results side by side with zero manual clicking.",
      },
    },
  };
}

function createAppTsx(): string {
  return [
    'import { HomePage } from "./pages/HomePage";',
    "",
    "export function App() {",
    "  return <HomePage />;",
    "}",
    "",
  ].join("\n");
}

function createMainTsx(): string {
  return [
    'import { StrictMode } from "react";',
    'import { createRoot } from "react-dom/client";',
    'import "./styles/tokens.css";',
    'import { App } from "./App";',
    "",
    'const rootEl = document.getElementById("root");',
    "if (rootEl) {",
    "  createRoot(rootEl).render(",
    "    <StrictMode>",
    "      <App />",
    "    </StrictMode>,",
    "  );",
    "}",
    "",
  ].join("\n");
}

/**
 * Write the initial pure-UI React + Vite + pnpm Project sandbox files.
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
    uiLibrary: input.uiLibrary,
    designSystem: {
      id: input.designSystemId,
      version: input.designSystemVersion,
      tag: input.designSystemTag,
    },
    activeDraft: null,
  };

  const tokensCss = exportDtcgTokens(input.snapshot.tokens, "css");
  const emptyDdr = { ddrs: [] };
  const emptyExceptions: ExceptionLedger = { exceptions: [] };
  const emptyProposals: ProposalsIndex = { proposals: [] };

  await Promise.all([
    writeJsonAtomic(path.join(sandboxDir, "palladio.project.json"), manifest),
    writeJsonAtomic(
      path.join(sandboxDir, "package.json"),
      createProjectPackageJson(input.id, input.uiLibrary),
    ),
    writeFileAtomic(path.join(sandboxDir, ".gitignore"), createProjectGitignore()),
    writeFileAtomic(path.join(sandboxDir, "index.html"), createIndexHtml(input.name)),
    writeFileAtomic(path.join(sandboxDir, "vite.config.ts"), createViteConfig()),
    writeJsonAtomic(path.join(sandboxDir, "tsconfig.json"), createTsConfig()),
    writeFileAtomic(path.join(sandboxDir, "src", "styles", "tokens.css"), tokensCss),
    writeJsonAtomic(path.join(sandboxDir, "src", "design-system", "snapshot.json"), input.snapshot),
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
    writeJsonAtomic(
      path.join(sandboxDir, "src", "mocks", "home.mock.json"),
      createHomeMockJson(input.name),
    ),
    writeFileAtomic(path.join(sandboxDir, "src", "App.tsx"), createAppTsx()),
    writeFileAtomic(path.join(sandboxDir, "src", "main.tsx"), createMainTsx()),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "ddr.json"), emptyDdr),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "exceptions.json"), emptyExceptions),
    writeJsonAtomic(path.join(sandboxDir, ".palladio", "proposals.json"), emptyProposals),
  ]);
}
