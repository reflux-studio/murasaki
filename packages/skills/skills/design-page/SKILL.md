---

name: design-page
description: "Design Requirement #N+1 inside an isolated Draft worktree while strictly inheriting Foundation, Tokens, Product Components, Patterns, Exemplars, and Accepted DDRs from the existing product."
---

# design-page: 1-to-N Requirement Page Design

Use this skill whenever building a new page or iterating on an existing page inside a Palladio `Draft` (e.g., building Page #11 on top of a 10-page B-end product).

## Core Rules

- **Reuse first, extend second, never freestyle**: Every page must look like it was built by the same product designer and engineering team as Pages 1–10.
- **Draft isolation**: Perform all file reads/edits strictly inside the assigned active `Draft` via `palladio_inspect` and `palladio_edit_draft`. Never touch `.palladio/` ledgers directly or run raw `git` commands.
- **Zero raw styles**: Reference CSS token variables from `src/styles/tokens.css` and registered `Product Component`s rather than raw hex colors, inline pixel dimensions, or raw HTML `<button>` controls.

## Workflow

1. **Load Product Context First**:
   - Read `src/design-system/llms.txt` first (auto-compiled, version-exact index of the pinned `DesignSystem@version`), then call `palladio_inspect` on `design-system`, `project`, and `exceptions` as needed for full schema detail.
2. **Use the Unified `@ui-sdk` Runtime (Zero `node_modules`)**:
   - Palladio compiles standard TSX/TS in-process (`esbuild` + Tailwind v4) with pre-bundled React 19, `@ui-sdk/core`, all `@ui-sdk/react/*` subpaths, and `lucide-react`. Never run `npm install` or add `vite.config.ts`.
   - Reuse existing components in `src/components/` first. When authoring a new interactive widget, import headless primitives from `@ui-sdk/react/<component>` (e.g. `@ui-sdk/react/dialog`, `@ui-sdk/react/select`, `@ui-sdk/react/tabs`, `@ui-sdk/react/input`, `@ui-sdk/react/field`) and style them with DTCG tokens (`src/styles/tokens.css`) + Tailwind classes.
   - For custom domain interactions not covered by `@ui-sdk/react/*`, author framework-free behaviors in `src/primitives/<name>.ts` via `definePrimitive` from `@ui-sdk/core` and bind them with `createParts` from `@ui-sdk/react/primitive`.
   - If a reusable `Product Component` or `Pattern` gap exists, invoke `ds-author` so the asset becomes part of the system.
3. **Compose Pure-UI Page, Multi-State `.scenes.tsx`, `palladio.canvas.json` & `palladio.flows.json`**:
   - Add realistic mock JSON data under `src/mocks/`.
   - Assemble the page under `src/pages/` reusing registered `Product Component`s, matching the `Exemplar` shell, annotating applied patterns (`data-palladio-pattern="..."`), and honoring every `Accepted` `DDR`. Make key visual states controllable via clean React props (e.g., `empty`, `initialDrawerOpen`, `status="success" | "error"`).
   - Export each meaningful UI state as a plain React component in `src/scenes/<flow>.scenes.tsx` (e.g., `OrderListDefault`, `EditDrawerError`, `SubmitResultSuccess`, `SubmitResultFailed`).
   - Register frames, groups, flow connector `edges`, and brief `notes` in `palladio.canvas.json` so reviewers can inspect every deep state side by side on the infinite canvas.
   - Author replayable AI walkthroughs in `palladio.flows.json` using `@ui-sdk` `createAgent` actions (`setOpen`, `setValue`, `press`, custom primitive actions) so Present Mode can auto-demonstrate and self-verify the interactive flow.
4. **Run Deterministic Gate**:
   - Call `palladio_run_audit` on the active `Draft`. Fix every `blockingIssues` item before handing over to `design-audit`.
