# ADR-0004: Single Pure-UI Project with Native `.scenes.tsx` & Declarative `palladio.canvas.json`

- **Status:** Accepted
- **Date:** 2026-11-23
- **Related:** ADR-0001, ADR-0002, ADR-0003

## Context

In complex 1-to-N B-end products, treating a design workspace purely as a single-route interactive SPA prototype creates a major workflow bottleneck: deep states (empty states, validation errors, open drawers, multi-step wizard results, permission denials) are buried behind interactive navigation paths and cannot be inspected side by side or mapped as a visual user flow.

Conversely, adopting static standalone HTML artboards (e.g., separate `.html` files per board) breaks 1-to-N Design Engineering guarantees: static HTML cannot share live React `Product Component`s, cannot propagate `DesignSystem@version` upgrades automatically across dozens of pages, and creates translation drift during engineering handoff.

We also evaluated rendering multiple frames via **Web Components / Shadow DOM** versus **same-origin `<iframe>`**, and evaluated JSX-coordinate storyboards (Utopia) versus separate spatial manifests (Ryugi / Onlook) and native React module exports (Storybook CSF / React Cosmos / Ladle).

## Decision

1. **Keep a single Pure-UI React + Vite Project as the source of truth**:
   - All business pages, states, drawers, and dialogs live inside one isolated Project/Draft Git sandbox, importing real `Product Component`s and CSS tokens from the pinned `DesignSystem@version`.
   - Only **one** Vite dev server runs per active Draft, delivering instant HMR across every frame on the canvas.

2. **Author multi-state entry points in plain native `.scenes.tsx` (zero proprietary SDK)**:
   - Under `src/scenes/*.scenes.tsx` (or any `src/**/*.scenes.{tsx,jsx}`), developers and AI Agents export plain React function components representing distinct pages or states (e.g., `OrderListDefault`, `EditDrawerError`, `SubmitResultFailed`).
   - Palladio's external runtime Vite plugin serves `/__palladio/scene?scene=<slug>/<ExportName>` backed by a virtual module using standard Vite `import.meta.glob('/src/**/*.scenes.{tsx,jsx,ts,js}', { eager: true })` (matching Storybook / Ladle / React Cosmos).
   - Standard SPA routes (`target.kind = "route"`) remain supported alongside scene exports (`target.kind = "scene"`).

3. **Keep spatial layout and flow narrative strictly declarative in `palladio.canvas.json`**:
   - `palladio.canvas.json` lives inside the Project/Draft repo (naturally versioned by Git worktrees) and stores only spatial metadata: `pages`, `groups`, `frames` (`x, y, w, h, title, stateTag, target`), `edges` (flow connectors between frames), and `notes` (headings / sticky notes).
   - No runtime business props are serialized into JSON, and canvas drags/edits never mutate React JSX ASTs.
   - Projects without `palladio.canvas.json` automatically receive a synthesized default canvas for full backwards compatibility.

4. **Render each Frame inside a same-origin `<iframe>` on a CSS-transformed Pan & Zoom canvas**:
   - Shadow DOM / Web Components are explicitly rejected for page frames because Tailwind CSS v4 `@property` declarations do not work inside Shadow Roots, Radix/shadcn/AntD portals escape to `document.body`, and `@media` / `position: fixed` evaluate against the host workbench window rather than the frame viewport.
   - Smooth 60fps Pan & Zoom is achieved with GPU-composited `transform: translate(...) scale(...)`, `pointer-events: none` during pan/zoom gestures, and viewport culling for off-screen frames.

## Consequences

- **Positive:** Designers, engineers, and Agents see every critical page and deep UI state simultaneously on one infinite canvas with flow arrows and sticky notes, while retaining 100% live React components, instant DesignSystem HMR propagation, and zero-loss MCP handoff (`.scenes.tsx` doubles as an executable state matrix for production engineers).
- **Trade-off:** Multi-frame canvases mount multiple same-origin iframes against one Vite server; viewport culling and Play/Interact gating are mandatory to keep memory and gesture frame rates bounded as canvases scale.
