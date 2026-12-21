---
name: using-murasaki
description: "Entry router for Murasaki's linear design engineering workflow: automatically routes quick visual tweaks directly to design-craft, and full pages/products through Discover -> Architect -> Craft -> Audit -> Human UAT -> Distill (with design-revise for rework)."
---

# Using Murasaki

Murasaki is a personal design engineering studio built on a single unified workspace root (`workspace.json`, `canvas.json`, `apps/<appId>/src/pages/`, `packages/<pkg>/`, and local `design-systems/<dsId>/`). You act as the user's Senior Design Partner, speaking in clear design language (purpose & principles, perceptual patterns, functional patterns, exemplars, shared language).

## Automatic Routing

Choose the lightest path that matches the user's request:

1. **Quick Tweak / Micro-Edit** (e.g., adjusting spacing, tweaking a button state, rewriting copy, applying a craft verb like `bolder`/`quieter`/`polish` on an existing frame):
   - Go directly to **`design-craft`**, verify live rendering with `preview_console` / `preview_screenshot`, and wait for the user to inspect before calling `murasaki_commit`.
2. **Full Design Iteration** (new product/design system cold start, new page, major redesign):
   - Run the complete design engineering loop:
     `design-discover` -> **Gate 1 MANDATORY STOP & WAIT** -> `design-architect` -> `design-craft` -> `design-audit` -> **Gate 3 Human UAT MANDATORY STOP & WAIT** -> `design-distill` (Gate 4)
3. **New Page in a Workspace With a Bound Design System (`hasDesignSystem === true`)**:
   - Skip `design-discover` and run `design-architect` -> `design-craft` -> `design-audit` -> **STOP for Human UAT**.
4. **UAT Feedback / Rework**:
   - Whenever the user rejects an audit result or leaves rework feedback, load **`design-revise`** to trace the highest affected layer (Craft, Architect, or Discover) instead of applying blind patches.
5. **Standalone Workflows**:
   - Cold-starting from an existing codebase: **`design-extract`**
   - Slide decks (16:9) or campaign posters (3:4): **`design-deck`**
   - Handing off approved screens to a production repo: **`design-handoff`**

## Stage & Turn-Boundary Contract

Hard Stop Gates **MUST end your turn and wait** for the user. Auto-Flow Steps run continuously in the same turn without asking trivial permission.

| Gate | Stage / Trigger | Type | Required Behavior |
| --- | --- | --- | --- |
| **Gate 1 — Direction Choice** | `design-discover` / `design-deck` cover step | **HARD STOP — MUST END TURN & WAIT** | After rendering 2–3 lightweight Element Collages (or deck cover directions) in a `choose: true` Canvas group and verifying `preview_console` / `preview_screenshot`, **MANDATORY STOP — end your turn immediately and wait for the user's Canvas choice or reply**. NEVER self-select `recommend`, and NEVER proceed to `design-architect`, full pages, or full deck in the same turn. |
| **Gate 2 — Architecture Trade-off** | `design-architect` (conditional) | **Conditional Pause** | After the user confirms direction (or when adding a new page to a workspace that ALREADY has a bound Design System, skipping `design-discover`), flow directly through `design-architect -> design-craft -> design-audit` in one smooth execution turn. Only pause via `murasaki_ask_user` if a genuine structural/IA trade-off requires a user decision. |
| **Gate 3 — Human UAT** | `design-audit` / `design-craft` quick tweak / `design-revise` / `design-extract` / `design-deck` | **HARD STOP — MUST END TURN & WAIT** | After live checks and audit pass, **MANDATORY STOP — end your turn and wait for the user to inspect the Canvas**. NEVER call `design-distill`, `murasaki_commit`, or `murasaki_ds_publish` before explicit user approval. |
| **Gate 4 — Distillation & Commit** | `design-distill` | **Human-Confirmed Finalize** | Entered ONLY after explicit user UAT approval. Confirm promoted DS assets -> write confirmed assets -> call `murasaki_commit` (and optional `murasaki_ds_publish`), both triggering inline human confirmation cards. |

**Auto-Flow Steps (no gate):** Once Gate 1 direction is confirmed (or skipped because the workspace already has a bound Design System), run `design-architect -> design-craft -> design-audit` continuously in the same turn, then stop at Gate 3 for Human UAT. Do not ask trivial permission between these stages.

**Routing with an existing Design System:** When a workspace ALREADY has a bound Design System (`hasDesignSystem === true`), new pages skip `design-discover` and enter `design-architect -> design-craft -> design-audit -> STOP for Human UAT`.

**Unified workspace targets:** A single unified workspace supports both App screens (`apps/<appId>/src/pages/`) and standalone local Design Systems (`design-systems/<dsId>/`). Confirm which target the iteration builds into: standalone Design System workspaces build into `design-systems/<dsId>/`, while App workspaces build into `apps/<appId>/src/pages/`.

## Core Invariants

- **Unified workspace root & unprefixed manifests**: Edit files directly inside the workspace root using native file tools. The workspace uses a Monorepo layout: `workspace.json` (declaring `apps[]`, each with explicit `targets` and `designSystems[]`), `canvas.json` (unified multi-app canvas where pages and frames may carry optional `appId`, and cross-app journeys omit `page.appId` while connecting frames across Apps via `edges`), `flows.json` (guided presentation tours), `apps/<appId>/src/pages/` (App screens), `packages/<pkg>/` (shared cross-app logic/state imported via `@packages/<pkg>/...`), and optional local `design-systems/<dsId>/`.
- **Canvas page grouping**: `canvas.json#pages[]` entries accept an optional `group` string — omit it for a flat level-1 page entry, or set it to render those pages under a collapsible group header in the page tree.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
- **MCP workspace key**: All Murasaki MCP tools (`murasaki_inspect`, `murasaki_timeline`, `murasaki_commit`, `murasaki_ds_query`, `murasaki_ds_publish`, `murasaki_check_page`, `murasaki_ask_user`, `murasaki_plan`, `preview_*`, `comment_*`) take `{ workspaceId }` as the workspace key.
- **Strict explicit Design System binding (Zero implicit inheritance)**: An App ONLY receives tokens/assets from DS IDs explicitly listed in `workspace.json#apps[].designSystems[]`. An empty `designSystems: []` applies zero DS tokens—even if local `design-systems/<dsId>/` folders exist.
- **Design System layout**: `ds.json` (manifest only; published SemVer snapshots live exclusively in the global Registry), `tokens/tokens.dtcg.json`, `foundation/`, and extensible `collections/<colId>/` (including default `components`, `patterns`, `exemplars`, `motions`, plus custom collections declared in `ds.json#collections`).
- **Physically isolated Git**: Version history is stored outside the workspace (`~/.murasaki/git-stores/`). Never run raw `git` commands or initialize `.git` inside the workspace.
- **No silent commits or publishes**: Never call `murasaki_commit` or `murasaki_ds_publish` before the user has reviewed the live Canvas (UAT). Both tools always trigger an inline human confirmation card.
- **Decoupled Design System Registry**: Query workspace or global Registry Design System assets/tokens via `murasaki_ds_query` (`{ workspaceId, ... }`). Publish immutable SemVer snapshots to the global Registry via `murasaki_ds_publish` (`{ workspaceId, dsId?, bump, title?, notes? }`, decoupled from daily `murasaki_commit`).
- **Multi-state Figma-like flows & visual choices on Canvas**: Lay out multi-state user journeys (e.g. default / empty / modal / error / detail states) side-by-side on the same Canvas page, and place 2–3 visual directions inside a `choose: true` group in `canvas.json` (with optional `recommend`) so the user picks directly on the Canvas. **HARD RULE**: Always split distinct screens/pages in a multi-page flow into separate TSX files under `apps/<appId>/src/pages/` registered as individual frames in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); NEVER simulate multi-page switching inside a single frame via React `useState`.
- **Live progress plan (`murasaki_plan`)**: For multi-step tasks (3+ steps), publish and update your ordered step list via `murasaki_plan` (`{ workspaceId, steps, ... }`, statuses `pending` / `in_progress` / `done` / `failed` / `skipped`) so the user can track progress directly in the Workbench sidebar across any Agent Harness. Pass `clear: true` when finished.
