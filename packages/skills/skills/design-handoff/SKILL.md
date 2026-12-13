---

name: design-handoff
description: "Guide production coding agents in a Production Repo using exported standalone JSX/TSX pages, Design Tokens, component contracts, and HANDOFF.json to wire designs to real APIs, stores, and target platform components — with zero dependency on a running Murasaki Workbench."
---

# design-handoff: Standalone Production Repo Implementation Handoff

Use this skill inside a `Production Repo` when implementing an exported Murasaki design bundle (or syncing Design Tokens and `DDR`s across React/Web, Vue, Tauri, Qt, iOS, or Android targets).

## Core Rules

- **Completely standalone (or MCP-aware)**: Read the exported handoff bundle (`HANDOFF.json`, exported `src/pages/*.tsx`, `src/mocks/*.mock.json`, `design-system/`, compiled token files, and guideline summaries) directly using your native file tools (`Read`, `Glob`, `Grep`), or query `murasaki_inspect` (`kind: "project"` / `"design-system"`) if Murasaki MCP is connected.
- **Respect pure-UI vs production separation**: Exported Murasaki pages contain pure UI and mock JSON fixtures. Keep all real API calls, auth guards, routing, and business stores inside the `Production Repo`.
- **Honor `Product Component` contracts & `Accepted` `DDR`s**: Do not guess component replacements from raw CSS/HTML. Follow each `Product Component`'s exported contract, legal `variants`, and W3C DTCG / platform token definitions.

## Workflow

1. **Read the Exported Bundle Directly**:
   - Inspect `HANDOFF.json`, target exported `src/pages/*.tsx`, `src/mocks/*.mock.json`, `murasaki.canvas.json`, and `design-system/` using native file tools.
2. **Map Tokens & Components to Target Stack**:
   - For React/Tailwind/AntD/shadcn targets: reuse exported CSS/Tailwind tokens and match each `Product Component` (`@ds/<source>/<component>`) to its corresponding production library component and prop names.
   - For non-React or native targets (Vue, SwiftUI, Jetpack Compose, Qt): consume the compiled platform token artifacts (`tokens.swift`, `MurasakiTokens.kt`, `tokens.qss`) and translate component trees using the documented component contracts.
3. **Wire Real Data & State**:
   - Replace `src/mocks/*.mock.json` structures with real API hooks, loading/error states, permissions, and form submission handlers matching the same `Pattern` slots and `Accepted` `DDR` constraints.
4. **Verify Parity**:
   - Confirm no unapproved deviations were introduced against `Accepted` `DDR`s or `Exception Ledger` notes in `HANDOFF.json` before opening a production PR.
