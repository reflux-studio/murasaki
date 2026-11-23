---

name: ds-extract
description: "Extract W3C DTCG Tokens, global style overrides, pure-UI Visual Twins, targetMapping, Patterns, and Exemplar pages from an existing Production Repo into a Palladio DesignSystem Sandbox."
---

# ds-extract: Production Repo Cold-Start Extraction

Use this skill when onboarding an existing product ("10+ pages already exist in production") into a governed Palladio `DesignSystem` and pure-UI `Project` `Sandbox`.

## Core Contract

- **Decoupled runtime**: Never import backend APIs, auth guards, routers, or global business stores into the Palladio `Project` `Sandbox`. Strip all business side-effects and emit pure-UI `Visual Twin` components driven solely by deterministic mock props.
- **Safe primitives only**: Never invoke raw `git` commands or write directly to `.palladio` ledgers. Use `palladio_inspect`, `palladio_edit_draft`, `palladio_run_audit`, and `palladio_propose_governance` (or human-invoked CLI steps for `DesignSystem` initialization/release).

## Workflow

1. **Inventory Foundations & Shell**:
   - Inspect layout shells (sidebar, top header, grid columns, density), typography hierarchy, and product copy tone in the `Production Repo`.
   - Record them in `Foundation` (`foundation.json` and `principles.md`).
2. **Extract 3-Tier W3C DTCG `Token`s + Global Overrides**:
   - Scan CSS variables, Tailwind configs, and UI library theme overrides (such as Ant Design or shadcn/ui overrides).
   - Map into `primitive` -> `semantic` -> `component` layers using valid `$type` and `$value` with `{a.b.c}` aliases. Verify zero broken or circular aliases.
3. **Extract `Visual Twin` `Product Component`s**:
   - Identify high-frequency UI components (`Button`, `Input`, `Table`, `Drawer`, `Modal`, etc.).
   - Strip `fetch`, Redux/Zustand store hooks, and router side-effects to produce clean mock-prop React `Visual Twin` components.
   - Author strict component metadata: legal `variants` matrix + defaults, explicit `usage.whenToUse` / `avoid` / `instead` boundaries, and accurate `targetMapping` pointing back to the `Production Repo` component names and prop mappings.
4. **Capture `Pattern`s, `Exemplar`s & Initial `DDR`s**:
   - Document recurring multi-component B-end flows as `Pattern`s with explicit slots and triggers.
   - Select 2–3 representative production screens as pure-UI `Exemplar` pages backed by mock JSON fixtures.
   - Capture explicit existing design conventions as `Accepted` `DDR`s.
5. **Validate & Freeze Baseline**:
   - Run `Baseline Audit` and `DesignSystem` validation before releasing the initial SemVer baseline (e.g. `v0.1.0`) for downstream `Project` pinning.
