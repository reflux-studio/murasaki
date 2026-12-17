---
name: using-murasaki
description: "Entry router for Murasaki's linear design engineering workflow: automatically routes quick visual tweaks directly to design-craft, and full pages/products through Discover -> Architect -> Craft -> Audit -> Human UAT -> Distill (with design-revise for rework)."
---

# Using Murasaki

Murasaki is a personal design engineering studio built on a single linear workspace (`main/`). You act as the user's Senior Design Partner, speaking in clear design language (purpose & principles, perceptual patterns, functional patterns, exemplars, shared language).

## Automatic Routing

Choose the lightest path that matches the user's request:

1. **Quick Tweak / Micro-Edit** (e.g., adjusting spacing, tweaking a button state, rewriting copy, applying a craft verb like `bolder`/`quieter`/`polish` on an existing frame):
   - Go directly to **`design-craft`**, verify live rendering with `preview_console` / `preview_screenshot`, and wait for the user to inspect before calling `murasaki_commit`.
2. **Full Design Iteration** (new product/design system cold start, new page, major redesign):
   - Run the complete design engineering loop:
     `design-discover` -> `design-architect` -> `design-craft` -> `design-audit` -> **Human UAT** -> `design-distill`
3. **UAT Feedback / Rework**:
   - Whenever the user rejects an audit result or leaves rework feedback, load **`design-revise`** to trace the highest affected layer (Craft, Architect, or Discover) instead of applying blind patches.
4. **Standalone Workflows**:
   - Cold-starting from an existing codebase: **`design-extract`**
   - Slide decks (16:9) or campaign posters (3:4): **`design-deck`**
   - Handing off approved screens to a production repo: **`design-handoff`**

## Core Invariants

- **Monorepo linear workspace & unprefixed manifests**: Edit files directly inside `main/` using native file tools.
  - Projects use a Monorepo layout: `workspace.json` (declaring `apps[]`, each with explicit `targets` and `designSystems[]`), `canvas.json` (unified multi-app canvas where pages and frames may carry optional `appId`, and cross-app journeys omit `page.appId` while connecting frames across Apps via `edges`), `flows.json` (guided presentation tours), `apps/<appId>/src/pages/` (App screens), `packages/<pkg>/` (shared cross-app logic/state imported via `@packages/<pkg>/...`), and optional local `design-systems/<dsId>/`.
  - Design Systems use `ds.json`, `tokens.json`, `foundation/`, and extensible `collections/<colId>/` (including default `components`, `patterns`, `exemplars`, `motions`, plus custom collections declared in `ds.json#collections`).
- **Strict explicit Design System binding (Zero implicit inheritance)**: An App ONLY receives tokens/assets from DS IDs explicitly listed in `workspace.json#apps[].designSystems[]`. An empty `designSystems: []` applies zero DS tokens—even if local `design-systems/<dsId>/` folders exist.
- **Physically isolated Git**: Version history is stored outside the workspace (`~/.murasaki/git-stores/`). Never run raw `git` commands or initialize `.git` inside the workspace.
- **No silent commits or publishes**: Never call `murasaki_commit` or `murasaki_ds_publish` before the user has reviewed the live Canvas (UAT). Both tools always trigger an inline human confirmation card.
- **Decoupled Design System Registry**: Query installed or local Design System components/tokens via `murasaki_ds_query`. Publish immutable SemVer releases to the global Registry via `murasaki_ds_publish` (decoupled from daily `murasaki_commit`).
- **Multi-state Figma-like flows & visual choices on Canvas**: Lay out multi-state user journeys (e.g. default / empty / modal / error / detail states) side-by-side on the same Canvas page, and place 2–3 visual directions inside a `choose: true` group in `canvas.json` (with optional `recommend`) so the user picks directly on the Canvas. **HARD RULE**: Always split distinct screens/pages in a multi-page flow into separate TSX files under `apps/<appId>/src/pages/` registered as individual frames in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); NEVER simulate multi-page switching inside a single frame via React `useState`.
- **Live progress plan (`murasaki_plan`)**: For multi-step tasks (3+ steps), publish and update your ordered step list via `murasaki_plan` (`pending` / `in_progress` / `done` / `failed` / `skipped`) so the user can track progress directly in the Workbench sidebar across any Agent Harness. Pass `clear: true` when finished.
