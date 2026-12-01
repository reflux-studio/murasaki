---

name: design-handoff
description: "Guide production coding agents in a Production Repo using Palladio MCP and exported pure-UI HANDOFF.json to wire designs to real APIs, stores, and target platform components."
---

# design-handoff: Production Repo Implementation Handoff

Use this skill inside a `Production Repo` when implementing an accepted Palladio design page (or syncing design tokens and `DDR`s across Web, Vue, Tauri, Qt, iOS, or Android targets).

## Core Rules

- **Respect pure-UI vs production separation**: Palladio `Project` pages contain pure UI and mock JSON fixtures. Keep all real API calls, auth guards, routing, and business stores inside the `Production Repo`—never push business side-effects back into the design sandbox.
- **Honor `Product Component` contracts & `Accepted` `DDR`s**: Do not guess component replacements from raw CSS/HTML. Follow each `Product Component`'s documented usage contract, variants, and exported W3C DTCG tokens for the target platform.
- **Read-only toward Palladio**: Only query Palladio via `palladio_inspect` / `palladio_run_audit` or read the exported `HANDOFF.json` artifact; do not modify design baselines from the production coding session.

## Workflow

1. **Load Exported Handoff or Query Palladio MCP**:
   - Inspect `HANDOFF.json` (or query `palladio_inspect` for `project`, `design-system`, `exceptions`, and target page/mock files).
2. **Map Tokens & Components to Target Stack**:
   - For React/Tailwind/AntD/shadcn targets: reuse exported CSS/Tailwind tokens and match each `Product Component` (`@ds/<source>/<component>`) to the corresponding production library component and prop names.
   - For non-React or native targets (Vue, SwiftUI, Jetpack Compose, Qt): consume the compiled platform token artifacts (`tokens.swift`, `PalladioTokens.kt`, `tokens.qss`) and translate component trees using the documented component contracts.
3. **Wire Real Data & State**:
   - Replace `src/mocks/*.mock.json` structures with real API hooks, loading/error states, permissions, and form submission handlers matching the same `Pattern` slots and `Accepted` `DDR` constraints.
4. **Verify Parity**:
   - Confirm no unapproved deviations were introduced against `Accepted` `DDR`s or `Exception Ledger` notes before opening a production PR.
