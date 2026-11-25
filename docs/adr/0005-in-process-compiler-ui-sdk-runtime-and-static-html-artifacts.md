# ADR-0005: In-Process Compiler, Pre-Bundled `@ui-sdk` Runtime & Distributable Static HTML Artifacts

- **Status:** Accepted
- **Date:** 2026-11-25
- **Supersedes:** [ADR-0001](./0001-decoupled-pure-ui-preview-with-framework-agnostic-protocol.md) (preview runtime & UI library preset strategy)
- **Related:** [ADR-0002](./0002-encapsulate-stateful-infra-behind-safe-agent-primitives.md), [ADR-0003](./0003-independent-versioned-design-systems-with-explicit-promote.md), [ADR-0004](./0004-canvas-manifest-and-scenes-harness.md)

## Context

Under ADR-0001 and ADR-0004, each Palladio Project/Draft sandbox spawned an external Vite dev server (`pnpm` + `node_modules` + injected Vite virtual plugin) and required selecting a `UiLibraryPreset` (`"base-ui" | "shadcn" | "antd"`). Real-world operation exposed four structural flaws:

1. **Opaque external bundler lifecycle:** Spawning external Vite child processes introduced cold-start latency, lazy-compile `504 (Outdated Optimize Dep)` races across multi-frame canvases, orphan PID management, and zero structured compile-state visibility (`compiling` vs. `ready` vs. exact file/line syntax errors).
2. **Non-distributable workspaces:** Coupling previews to `node_modules` and external npm registries prevents sharing live design canvases with designers, PMs, or colleagues who lack Node.js or private registry credentials.
3. **Artificial library preset coupling:** Hardcoding `UiLibraryPreset` into core manifests tied Palladio's schema to third-party component libraries instead of treating aesthetic systems (Palladio Native, Ant Design, shadcn/ui, Material, or bespoke brand systems) uniformly as versioned **Design System Packs** on one unified behavioral foundation.
4. **Missing semantic runtime & automated interaction verification:** Traditional headless libraries stop at pre-defined components and offer no semantic runtime API for AI Agents to drive or verify multi-step user flows without brittle DOM scraping.

Meanwhile, our technical spike (verified 2026-11-25 against `@ui-sdk/core@0.1.0-beta.16`, `@ui-sdk/react@0.1.0-beta.16`, `esbuild@0.25.12`, and `@tailwindcss/node@4.3.5`) demonstrated:

- Pre-bundling React 19 + ReactDOM 19 + `@ui-sdk/core` + all 68 `@ui-sdk/react/*` subpaths + `@ui-sdk/react/agent` (`createAgent`) into a single version-locked `runtime.js` takes **~127 ms** and produces **1.16 MB raw / 399 KB gzip** (+ 84.6 KB `@ui-sdk/core/web.css`).
- Compiling a **zero-`node_modules`** TSX + Tailwind v4 + custom `@ui-sdk/core` primitive workspace in-process produces **9.9 KB** scene bundles, completes warm incremental rebuilds in **< 100 ms**, captures exact `{ file, line, column, text }` syntax errors in **~2.9 ms**, and renders directly over **`file://`** with zero HTTP server and zero console errors.
- `window.__PALLADIO_AGENT__` (`createAgent()`) automatically discovers both built-in `@ui-sdk/react` widgets and custom `@ui-sdk/core` `definePrimitive` controls, executing multi-step flows (`setOpen` → `setValue` → `press`) deterministically.

## Decision

1. **Unify on a Palladio-Owned Pre-Bundled Runtime (`runtime.js` + `styles.css`):**
   - Palladio itself pins, verifies, and bundles the canonical browser runtime: `react`, `react-dom`, `@ui-sdk/core`, all `@ui-sdk/react/*` subpaths, `@ui-sdk/react/agent` (auto-initialized as `window.__PALLADIO_AGENT__` before mount), and Palladio's canvas bridge (`/__palladio/bridge.js`).
   - Tree-shaken icons (`lucide-react`) are resolved directly from Palladio's bundled dependencies at compile time.
   - Project/Draft sandboxes require **zero `node_modules`**, **zero `vite.config.ts`**, and **zero external dev servers**. Upgrading `@ui-sdk` or React simply ships a new Palladio `runtime.js` with matching versioned docs.

2. **Replace External Vite Spawning with an In-Process Compiler & Lightweight Static/SSE Server:**
   - `WorkspaceCompiler` runs in-process using `esbuild` (with a `palladio-runtime-shim` plugin redirecting runtime bare imports to `window.__PALLADIO_RUNTIME__`) plus `@tailwindcss/node` for Tailwind v4 + W3C DTCG CSS compilation.
   - Compilation emits pure static artifacts under `.palladio/dist/`:
     - `runtime.js` & `styles.css`
     - `scenes/<slug>--<ExportName>.html` (direct static targets for `palladio.canvas.json` frames)
     - `components/<id>.html` & `patterns/<id>.html` (live interactive Design System gallery frames using the exact same rendering shell)
     - `app.html` (full interactive prototype for Present Mode and scripted AI Presentations)
     - `build-manifest.json` (deterministic compile status `compiling | ready | error`, build duration, exact structured diagnostics `{ file, line, column, text }`, and entry index)
   - `PreviewRuntimeManager` (replacing Vite child-process spawning in `DevServerManager`) serves `.palladio/dist/` via a lightweight in-process Node HTTP static server with an SSE `/__palladio/events` stream for instant live reload and real-time compile-status streaming—while preserving backwards-compatible `/__palladio/scene?scene=...` URL resolution alongside direct `.html` frame targets.

3. **Keep Source Code Standard TSX + Framework-Free `@ui-sdk/core` Primitives (No Proprietary Template DSL):**
   - Unlike template DSLs (`<sc-if>` / `<sc-for>`), all workspace source remains standard TypeScript/TSX with full LSP support.
   - Reusable custom interaction logic lives in framework-free `@ui-sdk/core` `definePrimitive(...)` modules (`src/primitives/*.ts`), which can be delivered verbatim to React, Vue, Svelte, Solid, or Web Component production codebases via `@ui-sdk/*` adapters.

4. **Remove `UiLibraryPreset` from Core Schemas in Favor of Versioned Design System Packs & Auto-Compiled `llms.txt`:**
   - Remove `UiLibraryPreset` (`"base-ui" | "shadcn" | "antd"`) as a required runtime concept in `ProjectManifest`, CLI flags, and Workbench dialogs (retaining tolerant deserialization for legacy manifests on disk).
   - Mainstream aesthetics (Palladio Native, shadcn/ui, Ant Design, Material, or team-authored systems) are packaged uniformly as versioned **Design System Packs** built on DTCG tokens + `@ui-sdk` primitives.
   - Every Design System snapshot automatically compiles a concise, version-exact **`llms.txt`** (`design-system/llms.txt`) summarizing tokens, components, patterns, active DDRs, and `@ui-sdk` usage so ACP Agents stay zero-drift.

5. **Enable Zero-Setup Distribution & Scripted `createAgent` Presentations (`palladio.flows.json`):**
   - Because `.palladio/dist/` is pure static HTML/JS/CSS with `window.__PALLADIO_RUNTIME__` (no `importmap` CORS issues), exported artifacts run identically over `http://` or local `file://` with zero Node/npm setup.
   - `palladio.flows.json` declares replayable interaction walkthroughs (`act` / `assert` / `narrate` steps against `window.__PALLADIO_AGENT__`) that drive both **Present Mode Auto-Presentations** and automated pre-review E2E verification.

## Consequences

- **Positive:**
  - Eliminates Vite child processes, `504` optimize-dep races, port/PID flakiness, and user-side `node_modules` installation.
  - Gives the Workbench and ACP Agents exact millisecond compile diagnostics (`compiling` / `ready` / `{ file, line, column, text }`).
  - Makes every Draft and Design System immediately distributable as a self-contained static web bundle.
  - Unifies Canvas Scenes, Design System Component/Pattern Galleries, Present Mode, and AI-driven Presentations under one identical `.html` + `runtime.js` shell.
  - Shields user workspaces from `@ui-sdk` beta churn because Palladio pins and validates the bundled runtime version centrally.
- **Trade-offs:**
  - Workspaces cannot directly execute arbitrary private npm packages inside the Palladio canvas unless bundled or mapped into a Design System Pack; teams with legacy internal UI libraries map them via Design System Packs and `targetMapping` (with AI-assisted bootstrapping).
  - Palladio's binary/package includes `esbuild`, `@tailwindcss/node`, `@ui-sdk/core`, `@ui-sdk/react`, and `lucide-react` as bundled host dependencies.
