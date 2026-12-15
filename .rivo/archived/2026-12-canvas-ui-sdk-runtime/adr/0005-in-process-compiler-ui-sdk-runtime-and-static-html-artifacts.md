# ADR-0005: Native ESM Single-File Transform, Unified RenderTarget, Built-in `@ui-sdk` + Router Runtime, and Provider-Native Skill Injection

- **Status**: Accepted
- **Date**: 2026-11-25
- **Supersedes**: ADR-0001 (Vite child-process preview runtime & framework-preset matrix)

## Context

Murasaki's earlier preview stack spawned per-workspace Vite dev servers or ran monolithic `esbuild.build()` workspace compilations, maintained duplicate `.scenes.tsx` wrapper layers, exposed build/compile controls to designers in the Workbench UI, hardcoded component preview stubs in the Design System view, and appended one-line skill hints to prompts without materializing `SKILL.md` files into agent-native discovery paths.

This created four fundamental architectural defects:

1. **False build coupling**: A syntax or export error in one page broke compilation for the entire workspace.
2. **Conceptual duplication**: Canvas frames, Design System components, patterns, exemplars, and Present Mode used separate mount wrappers and separate iframe hosts instead of one isomorphic `UI = f(props)` primitive.
3. **Leaked engineering chrome**: Designers were forced to see internal runtime status popovers, recompile buttons, and server logs.
4. **Non-functional skill injection**: Coding agents (Claude Code, Codex, OpenCode, Gemini CLI) could not discover bundled `SKILL.md` files because they were never materialized into provider-native workspace skill directories.

## Decision

### 1. Single Universal Primitive: `RenderTarget`

Every visual entity in Murasaki—Canvas frames, Design System components, compound component demos, Patterns, Exemplars, and Present Mode targets—collapses into one schema:

```ts
export interface RenderTarget {
  file: string;                     // Workspace-relative path (e.g. "src/pages/ListPage.tsx")
  export?: string;                  // Optional named export; defaults to default export or first PascalCase export
  props?: Record<string, unknown>;  // Passed directly as <Target {...props} />
}
```

- `murasaki.canvas.json` frames directly declare `{ page, title, file, export?, props?, x, y, w, h }`. The legacy `target: { kind: "scene" | "route" }` union and `.scenes.tsx` glue files are removed.
- Design System `*.component.json`, `patterns/index.json`, and `exemplars/index.json` declare `entry?: RenderTarget` and `demos?: ComponentDemo[]`. The Workbench Design System view is 100% configuration-driven with zero hardcoded component templates.

### 2. Zero-Bundler Preview: Native ESM + `importmap` + Single-File Transform + `mount()`

- **Pre-bundled ESM Runtime (`runtime-bundle.ts`)**: Built once with `esbuild.build({ splitting: true, format: "esm" })` and disk-cached. Exposes shared-chunk ESM modules (guaranteeing a single React 19 instance) for `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@ui-sdk/core`, all 68 `@ui-sdk/react/*` subpaths, `lucide-react`, and `@murasaki/runtime`, mapped via `<script type="importmap">`.
- **`@murasaki/runtime` (`browser-runtime.ts`)**: Real TypeScript module owning:
  - `mount({ file, exportName, mode, props })`: Dynamically imports `file` via browser native `import()`, resolves export, wraps in `<MurasakiRouterProvider>` + `<ErrorBoundary>`, handles live `set-props` / `set-mode` postMessage updates without reloading the iframe, and renders an isolated inline error card with a one-click `"Let Agent Fix"` trigger on any compile/export/runtime failure.
  - `useRouter()` & `<Link />`: Multi-mode client router operating identically across four environments without rebuilding JS:
    - `mode="canvas"`: Blocks cross-file navigation (in-page UI interactions remain live) and emits `navigate-intent` to the host.
    - `mode="component"`: Intercepts navigation and echoes the intent inside the sandbox.
    - `mode="present"`: Emits `navigate` so the Workbench Present stage resolves target frames and manages Back/Forward history.
    - `mode="standalone"`: Resolves `window.__MURASAKI_ROUTES__` injected by `exportStaticBundle()` for offline `file://` handoff.
  - `window.__MURASAKI_AGENT__ = createAgent()` + unified Preview Bridge (`select-element`, `collect-dom-snapshot`, `agent-snapshot`, `agent-act`, `highlight-diff`, host key/wheel forwarding).
- **Minimal Preview HTTP Provider (`preview-server.ts`)**: Serves `/__murasaki/render`, `/__murasaki/runtime/*`, `/__murasaki/module/*`, `/__murasaki/styles.css`, and `/__murasaki/events`.
  - Transforms each requested `.tsx/.ts/.jsx/.js` independently via `esbuild.transform()` (~0.5ms, mtime-cached).
  - Canonicalizes directory `index.*` imports via `302` redirect so browser `import.meta.url` resolution stays exact.
  - Serves `.json` as `export default ...` and `.css` module imports as `<style>` injectors.
  - Compiles `/__murasaki/styles.css` incrementally via `@tailwindcss/node` + `@ui-sdk/core/web.css` + workspace CSS/DTCG tokens.
  - Serves both Project/Draft workspaces and standalone Design System sandboxes identically, and keeps the protocol identical for future Web/CDN preview providers.
- **Offline Static Export (`exportStaticBundle`)**: Bundling is strictly isolated to the export command, producing offline-playable static HTML folders with `window.__MURASAKI_ROUTES__`.

### 3. Invisible Compilation & Unified `<SandboxRenderer />`

- The Workbench exposes one `<SandboxRenderer />` component shared by Canvas frames, Present Mode, and Design System component/pattern/exemplar previews.
- All build-server chrome ("Built-in Runtime", "Recompile", "Stop", "Logs") is removed from the primary Canvas toolbar. Errors are isolated per frame with inline Agent repair.

### 4. Provider-Native Skill Injection (`acp/skill-injector.ts`)

- Enabled Murasaki Skills are materialized with valid YAML frontmatter directly into each coding agent's native workspace discovery directory (`.claude/skills/`, `.opencode/skills/`, `.agents/skills/`, plus isolated `CODEX_HOME/skills/` for Codex) and excluded via worktree-local `.git/info/exclude` so Git status and Review Diff remain clean.
- Supports explicit `/skill-id` invocation in chat prompts alongside live toggle synchronization.

## Consequences

- **Positive**: Complete per-frame fault isolation, ~0.5ms single-file refresh, zero `node_modules` workspaces, identical protocol for Desktop and future Web Preview, 100% config-driven Design System rendering, and real agent-discoverable Skills.
- **Trade-off**: Offline `file://` preview still requires a dedicated export bundling step because Chromium blocks cross-file ESM imports over `file://`.
