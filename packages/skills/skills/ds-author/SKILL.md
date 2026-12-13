---

name: ds-author
description: "Author greenfield DesignSystem layers or derive missing Product Components (like Drawer, Radio, Tabs) and Business Patterns bottom-up before assembling a new feature page."
---

# ds-author: Bottom-Up DesignSystem Authoring & Extension

Use this skill when building a greenfield `DesignSystem` or when `design-page` discovers a missing `Product Component` or `Pattern`.

## Core Rules

- **Extend the system BEFORE the page**: Never inline a one-off hand-rolled `Drawer` or modal inside `src/pages/` when the capability belongs in the `DesignSystem`.
- **Component `entry`, `demos` & `variants` contract**:
  - Workbench passes `variants` **strictly to `entry`** — never to child components directly.
  - **Atomic components** (`Button`, `Badge`, `Input`, `Checkbox`, `Switch`, etc.): bind `entry` directly to the root component and keep `demos: []` unless compound scenarios genuinely differ. **NEVER pollute production component props with preview-only demo enums** (e.g., `icon: "none" | "plus" | "trash"` or string `"true" | "false"` choices) — if preview-only toggles are needed, wrap them in a dedicated `*Specimen` / `*Preview` export used as `entry`, keeping the production component API clean.
  - **Compound components** (`Select`, `Sheet`, `Tabs`, `Sidebar`, `Dialog`, `Attachment`, etc.): bind `entry` to a self-contained zero-prop `*Specimen` or `*Preview` wrapper that forwards `variants` to the real sub-components (`SheetContent`, `SelectTrigger`, etc.), and use `demos` only for compound combinations.
- **Pattern `entry` contract (scrollable & non-blocking)**: Export a zero-arg renderable `*Demo` as the Pattern `entry` (wrapping with a scrollable layout — NEVER `h-[100svh] overflow-hidden` that clips tall dashboards/tables), and NEVER mount `defaultOpen` `position: fixed` full-screen modals/sheets that steal focus or escape the preview frame. Keep the clean parameterized Pattern exported separately for `Exemplar`s and downstream `Project`s.
- **Native ESM runtime & stylesheets**: Murasaki pre-bundles `react`, `lucide-react`, `@murasaki/runtime`, and `@ui-sdk/react/*` subpaths (`dialog`, `drawer`, `tabs`, `radio`, `switch`, `checkbox`, `slider`, `input`, `field`, `select`, etc.) and injects `code/styles/*.css` + merged DTCG CSS variables for both standalone previews and downstream projects. Check for selector collisions with `@ui-sdk/core/web.css` `[data-slot="..."]` rules.
- **Safe single-asset Draft authoring**: Inside an active `DesignSystem` Draft (or local `design-system/` layer inside a Project Draft), author pure-UI React files (`code/react/` in DS or `design-system/code/react/` locally) using native file tools, submit new components, patterns, or guidelines via `murasaki_propose_governance` (`status: "Proposed"`), verify live rendering via `preview_console` / `preview_screenshot`, and finalize with `murasaki_finalize_draft` (with inline human approval). If currently on an official read-only version, call `murasaki_open_draft` first. **NEVER bypass approval gates (`murasaki_finalize_draft` / `murasaki_discard_draft`) — never forge `continueAfterConflict: true` unless a prior approved finalize returned a merge conflict, and if confirmation cancels or times out, stop and ask the user.**

## Workflow

1. **Inspect Existing Baseline**:
   - Call `murasaki_inspect` (`kind: "design-system"`) to review active `Foundation`, `Token`s, `Product Component`s, `Pattern`s, and `Accepted` `DDR`s.
2. **Design the Missing Asset**:
   - Reuse existing semantic `Token` CSS variables (`--semantic-*`, `--primitive-*`, `--component-*`) — never introduce hardcoded hex colors or arbitrary pixel dimensions.
   - Author the pure-UI React component on top of `@ui-sdk/react/*` primitives and declare its `entry` + `demos` + `variants` + `usage`.
   - If the requirement introduces a reusable multi-component interaction (e.g., `side-drawer-form` or `data-table-toolbar`), also author a `Pattern` proposal defining its `entry`, `slots`, `triggers`, and `components`.
3. **Propose & Verify**:
   - Submit the component and pattern proposals via `murasaki_propose_governance` (`scope: "design-system"`).
   - Once human-confirmed via `Promote` (publishing a new SemVer release) and `Project` upgrade, proceed with `design-page` so the new page and all future pages inherit the extension identically.
