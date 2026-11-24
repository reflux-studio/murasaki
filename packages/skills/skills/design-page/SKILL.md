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
   - Call `palladio_inspect` on `design-system`, `project`, and `exceptions` to gather:
     - `Foundation` layout shell, grid, and density;
     - Available `Product Component`s and their `usage.whenToUse`/`avoid`/`instead` boundaries;
     - Relevant `Pattern`s and `Exemplar` reference pages;
     - All `Accepted` `DDR`s (never follow `Superseded` rules).
2. **Detect Gaps Early**:
   - Check if the requirement needs any missing `Product Component` or `Pattern` (e.g., `Drawer` for >5-field editing).
   - If a gap exists, stop page assembly and invoke `ds-author` first so the asset becomes part of the system before page composition.
3. **Compose Pure-UI Page, Multi-State `.scenes.tsx` & `palladio.canvas.json`**:
   - Add realistic mock JSON data under `src/mocks/`.
   - Assemble the page under `src/pages/` reusing registered `Product Component`s, matching the `Exemplar` shell, annotating applied patterns (`data-palladio-pattern="..."`), and honoring every `Accepted` `DDR`. Make key visual states controllable via clean React props (e.g., `empty`, `initialDrawerOpen`, `status="success" | "error"`).
   - Export each meaningful UI state as a plain React component in `src/scenes/<flow>.scenes.tsx` (zero proprietary SDKs — e.g., `OrderListDefault`, `EditDrawerError`, `SubmitResultSuccess`, `SubmitResultFailed`).
   - Register frames, groups, flow connector `edges`, and brief `notes` in `palladio.canvas.json` so reviewers can inspect every deep state and transition side by side on the infinite canvas without manually clicking through multi-step flows.
4. **Run Deterministic Gate**:
   - Call `palladio_run_audit` on the active `Draft`. Fix every `blockingIssues` item before handing over to `design-audit`.
