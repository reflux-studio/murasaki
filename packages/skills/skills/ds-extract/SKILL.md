---

name: ds-extract
description: "Extract W3C DTCG Tokens, global style overrides, reusable UI Components, Patterns, and Reference Pages from an existing Production Repo into an independent Murasaki DesignSystem."
---

# ds-extract: Production Repo Cold-Start Extraction

Use this skill when onboarding an existing product ("10+ pages already exist in production") into a governed Murasaki `DesignSystem` and optional decoupled `Project`.

## Core Contract

- **Decoupled runtime**: Never import backend APIs, auth guards, routers, or global business stores into Murasaki `Project` or `DesignSystem` previews. Strip all business side-effects and emit pure-UI React components driven solely by deterministic mock props.
- **Safe single-asset Draft primitives only**: Use native file tools (`Read`, `Write`, `Edit`, `Glob`) to read the `Production Repo` and author files strictly inside the authorized active `Draft` (`murasaki_open_draft`). Never invoke raw `git` commands or write directly to `.murasaki/` ledgers; use `murasaki_inspect`, `murasaki_ask_user`, `murasaki_run_audit`, `preview_console`, `preview_screenshot`, `murasaki_propose_governance`, and `murasaki_finalize_draft` (with inline human approval). **Never bypass approval gates or forge `continueAfterConflict: true`; if confirmation cancels or times out, stop and inform the user.**
- **Distinguish upstream facts from local conventions**: When extracting a third-party or upstream UI library (e.g. shadcn/ui), clearly distinguish verifiable upstream facts (official principles, tokens, component behaviors) from Murasaki governance/implementation conventions in `foundation/principles.md` and `ddr/index.json` — never fabricate local opinions as upstream canon.
- **Clean component contracts & scrollable patterns**: Follow `ds-author` contracts — never pollute production component APIs with preview-only enums; use `*Specimen` / `*Preview` `entry` wrappers for compound components; ensure Pattern `entry` demos are zero-arg scrollable surfaces without `defaultOpen` `position: fixed` full-screen modals that hijack focus or get clipped by `overflow-hidden`.

## Workflow

1. **Inventory Foundations & Shell**:
   - Inspect layout shells (sidebar, top header, grid columns, density), typography hierarchy, and product copy tone in the `Production Repo`.
   - Record them in `Foundation` (`foundation.json` and `principles.md`).
2. **Extract 3-Tier W3C DTCG `Token`s + Global Overrides**:
   - Scan CSS variables, Tailwind configs, and UI library theme overrides (such as Ant Design or shadcn/ui overrides).
   - Map into `primitive` -> `semantic` -> `component` layers using valid `$type` and `$value` with `{a.b.c}` aliases. Verify zero broken or circular aliases.
3. **Extract Reusable `Product Component`s**:
   - Identify high-frequency UI components (`Button`, `Input`, `Table`, `Drawer`, `Modal`, etc.).
   - Strip `fetch`, Redux/Zustand store hooks, and router side-effects to produce clean mock-prop React components.
   - Author strict component metadata: legal `variants` matrix + defaults and explicit `usage.whenToUse` / `avoid` / `instead` boundaries.
4. **Capture `Pattern`s, `Exemplar`s & Initial `DDR`s**:
   - Document recurring multi-component B-end flows as `Pattern`s with explicit slots and triggers.
   - Select 2–3 representative production screens as pure-UI reference pages (`Exemplar`s) backed by mock JSON fixtures.
   - Capture explicit existing design conventions as `Accepted` `DDR`s.
5. **Validate & Finalize**:
   - Run `Baseline Audit` and `DesignSystem` validation, then finalize the `DesignSystem` Draft (`murasaki_finalize_draft`) or release an initial SemVer baseline (e.g. `v0.1.0`) for downstream `Project` pinning.
