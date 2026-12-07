---

name: ds-extract
description: "Extract W3C DTCG Tokens, global style overrides, pure-UI Visual Twins, Patterns, and Exemplar pages from an existing Production Repo into a Murasaki DesignSystem Sandbox."
---

# ds-extract: Production Repo Cold-Start Extraction

Use this skill when onboarding an existing product ("10+ pages already exist in production") into a governed Murasaki `DesignSystem` and pure-UI `Project` `Sandbox`.

## Core Contract

- **Decoupled runtime**: Never import backend APIs, auth guards, routers, or global business stores into the Murasaki `Project` `Sandbox`. Strip all business side-effects and emit pure-UI `Visual Twin` components driven solely by deterministic mock props.
- **Safe primitives only**: Use native file tools (`Read`, `Write`, `Edit`, `Glob`) to read the `Production Repo` and author pure-UI files strictly inside the authorized Draft/Sandbox worktree. Never invoke raw `git` commands or write directly to `.murasaki/` ledgers; use `murasaki_inspect`, `murasaki_run_audit`, `preview_console`, `preview_screenshot`, and `murasaki_propose_governance`.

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
   - Author strict component metadata: legal `variants` matrix + defaults and explicit `usage.whenToUse` / `avoid` / `instead` boundaries.
4. **Capture `Pattern`s, `Exemplar`s & Initial `DDR`s**:
   - Document recurring multi-component B-end flows as `Pattern`s with explicit slots and triggers.
   - Select 2–3 representative production screens as pure-UI `Exemplar` pages backed by mock JSON fixtures.
   - Capture explicit existing design conventions as `Accepted` `DDR`s.
5. **Validate & Freeze Baseline**:
   - Run `Baseline Audit` and `DesignSystem` validation before releasing the initial SemVer baseline (e.g. `v0.1.0`) for downstream `Project` pinning.
