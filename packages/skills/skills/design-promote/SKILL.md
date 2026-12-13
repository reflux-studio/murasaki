---

name: design-promote
description: "Synthesize review comments and DS Delta changes into conflict-free Proposed DDR, Product Component, or Pattern proposals for explicit human Promote confirmation."
---

# design-promote: Review Synthesis & Controlled Evolution

Use this skill at review close-out to turn validated insights from Requirement #N+1 into durable governance assets for Requirement #N+2 without polluting the system with noisy chat history.

## Core Rules

- **No silent auto-learning**: Never inject raw chat comments or Draft notes directly into permanent context. Every norm update MUST enter as a `Proposed` item via `murasaki_propose_governance` and wait for human confirmation.
- **Resolve conflicts explicitly**: Before proposing a new `DDR`, inspect all `Accepted` `DDR`s. If the new rule modifies or replaces an earlier rule, pass `supersedesId` so Core marks the old decision `Superseded` with a clean audit trail.
- **Separate one-offs from reusable standards**: One-off special cases belong in `Exception Ledger` (recorded by human reviewers), NOT in global `DDR`s. When an `Exception` recurs across 2–3 pages, recommend promoting it into a real `Product Component` variant or `Pattern`.

## Workflow

1. **Inspect `DS Delta`, Comments, `DDR`s & `Exception Ledger`**:
   - Call `murasaki_run_audit`, `comment_list` (when synthesizing unresolved/reviewed feedback), and `murasaki_inspect` (`kind: "design-system"`, `"project"`, `"exceptions"`, `"proposals"`).
2. **Classify Each Review Insight**:
   - **Global reusable asset** (`Product Component`, `Pattern`, `Exemplar`, cross-app `DDR`) -> target `scope: "design-system"`.
   - **Single-app habit** (app-specific layout convention) -> target `scope: "project"`.
   - **Page-specific special case** -> recommend human `Exception` registration instead of a new `DDR`.
3. **Check for Contradictions & Recurrence**:
   - Scan `Accepted` `DDR`s for conflicts and attach `supersedesId` when replacing an older decision.
   - Surface any `upgradeRecommendations` from `Exception Ledger` recurrence alerts.
4. **Submit `Proposed` Items**:
   - Call `murasaki_propose_governance` for each validated item so the human reviewer can review `DS Delta` and click/run `Promote` atomically.
