---
name: design-handoff
description: "Guide production coding agents via Murasaki MCP and exported HANDOFF.json to wire approved pure-UI screens to real APIs, stores, and target platform primitives."
---

# design-handoff: Production Engineering Handoff

Use this skill inside a Production Repo to implement approved Murasaki designs with 100% visual and semantic fidelity.

## Workflow

1. **Inspect Approved Design & System Context**:
   - Call `murasaki_inspect` with `{ workspaceId, kind: "workspace" }` and `{ kind: "registry-ds", dsId, version? }`, or read the exported `HANDOFF.json`, to obtain exact DTCG tokens, perceptual patterns, asset contracts, patterns, and mock data shapes.
2. **Map Tokens & Functional Components**:
   - Map semantic tokens to the target platform (CSS/Tailwind, SwiftUI, Compose, or Qt QSS) and align each Murasaki pure-UI component with its production counterpart without introducing ad-hoc style drift.
3. **Wire Real Data & State**:
   - Replace Murasaki's deterministic mock props with real API queries, mutations, auth guards, and state stores while preserving all designed empty, loading, error, and interactive states.
4. **Visual Parity Verification**:
   - Compare rendered production views against Murasaki screenshots across desktop and narrow viewports before completing delivery.

## MCP Workspace Key

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
