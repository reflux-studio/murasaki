---

name: ds-author
description: "Author greenfield DesignSystem layers or derive missing Product Components (like Drawer) and Business Patterns bottom-up before assembling a new feature page."
---

# ds-author: Bottom-Up DesignSystem Authoring & Extension

Use this skill when building a greenfield `DesignSystem` or when `design-page` discovers a missing `Product Component` or `Pattern` (for example, Requirement #11 needs a `Drawer` that does not yet exist in the `DesignSystem`).

## Core Rules

- **Extend the system BEFORE the page**: Never inline a one-off hand-rolled `Drawer` or modal inside `src/pages/` when the capability belongs in the `DesignSystem`.
- **Constrained over generic**: Wrap headless primitives (Base UI / Radix) or approved pure-UI libraries into opinionated `Product Component` contracts with narrow legal `variants`, explicit `usage.whenToUse`/`avoid`/`instead` guidance, and `targetMapping`.
- **Safe governance path**: Submit new components, patterns, or `DDR`s via `palladio_propose_governance` (`status: "Proposed"`), wait for human `Promote` confirmation and SemVer release, and never bypass the gate with raw git commands.

## Workflow

1. **Inspect Existing Baseline**:
   - Call `palladio_inspect` (`kind: "design-system"`) to review active `Foundation`, `Token`s, `Product Component`s, `Pattern`s, and `Accepted` `DDR`s.
2. **Design the Missing Asset**:
   - Reuse existing semantic `Token` CSS variables (`--semantic-*`, `--primitive-*`, `--component-*`)—never introduce hardcoded hex colors or arbitrary pixel dimensions.
   - Author the pure-UI React component under the active `Draft` (`palladio_edit_draft`) and define its contract (`variants`, `usage`, `targetMapping`).
   - If the requirement introduces a reusable multi-component interaction (e.g., `entity-edit-drawer` with sticky footer and `Cancel` left / `Primary` right), also author a `Pattern` proposal defining its `slots`, `triggers`, and `components`.
3. **Propose & Verify**:
   - Submit the component and pattern proposals via `palladio_propose_governance` (`scope: "design-system"`).
   - Once human-confirmed via `Promote` (publishing a new SemVer release) and `Project` upgrade, proceed with `design-page` so the new page and all future pages inherit the extension identically.
