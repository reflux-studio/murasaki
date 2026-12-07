---

name: ds-author
description: "Author greenfield DesignSystem layers or derive missing Product Components (like Drawer, Radio, Tabs) and Business Patterns bottom-up before assembling a new feature page."
---

# ds-author: Bottom-Up DesignSystem Authoring & Extension

Use this skill when building a greenfield `DesignSystem` or when `design-page` discovers a missing `Product Component` or `Pattern`.

## Core Rules

- **Extend the system BEFORE the page**: Never inline a one-off hand-rolled `Drawer` or modal inside `src/pages/` when the capability belongs in the `DesignSystem`.
- **Configuration-driven contracts (`RenderTarget`)**: Wrap headless `@ui-sdk/react/*` primitives into opinionated `Product Component`s with explicit `entry: { file, export?, props? }`, optional compound `demos: [{ id, title, file, export?, props? }]`, narrow legal `variants`, and `usage.whenToUse`/`avoid`/`instead` guidance.
- **Flexible file layout**: Simple components may live in a single file (`code/react/Button.tsx`); compound components (`Radio`, `Radio.Group`, `Radio.Card`) may live in a subfolder (`code/react/radio/index.tsx` + `demos.tsx`). Declare exact `{ file, export }` targets in `*.component.json`.
- **Safe governance path**: Author pure-UI React files inside the authorized worktree (`design-system/code/react/`) using native file tools, submit new components, patterns, or `DDR`s via `murasaki_propose_governance` (`status: "Proposed"`), wait for human `Promote` confirmation and SemVer release, and verify live rendering via `preview_console` / `preview_screenshot`. Never bypass the gate with raw git commands or direct writes to `.murasaki/` ledgers.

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
