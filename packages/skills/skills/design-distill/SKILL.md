---
name: design-distill
description: "Stage 5 (Distill): After Human UAT passes, apply the Rule of Two/Three to promote reusable components, functional/perceptual patterns, and exemplars into the Design System, then finalize via murasaki_commit."
---

# design-distill: Design System Evolution & Milestone Commit

Use this skill ONLY after Human UAT has passed. Its job is to ensure every iteration leaves the Design System clearer and stronger—without polluting it with one-off noise.

## Workflow

### 1. Review What Emerged This Round
Inspect `murasaki_check_page` (`delta.unregisteredComponents`, `delta.changedPages`) and `murasaki_inspect` to list every candidate asset created or refined in this iteration:
- New or refined **Functional Components** or **Business Patterns**
- Refined **Perceptual Patterns** (color ratios, density tiers, signature moments, anti-patterns)
- New **Shared Language** terms or design conventions
- High-craft screens worthy of becoming **Exemplars**

### 2. Filter by the Rule of Two/Three (*Design Systems*, Ch. 10.4.2)
- **Promote into the Design System**: Clearly general primitives, or local experiments that are now reused across 2+ pages/contexts (verify with the Change Test: *"If I change A, should B change too?"*).
- **Keep as a Small-Scale Experiment**: First-time, single-page custom visuals—record a brief note in `shared-language/experiments.json` instead of prematurely generalizing.

### 3. Confirm & Write Directly
- Present the concise distillation list to the user (using `murasaki_ask_user` when there are multiple candidates to pick from).
- Write the user-confirmed assets directly into the Design System (or project-local `design-system/`) and clean up any temporary comparison frames if no longer needed.

### 4. Finalize via `murasaki_commit` (Mandatory Inline Confirmation)
- Call `murasaki_commit` with structured fields:
  - `type`: `page` | `system` | `polish` | `refactor` | `milestone`
  - `title`: crisp, human-readable title in the user's language
  - `summary`: concise Markdown release notes (prefer short `- ...` bullet list explaining what was added, refined, or distilled; rendered natively in the Timeline)
  - `pages`: affected page names
  - `systemUpdates`: promoted components, patterns, or perceptual rules
  - `releaseBump` (for standalone `design-system` assets): `patch` | `minor` | `major` when publishing a version
- `murasaki_commit` always opens an inline confirmation card. If the user cancels, stop and ask what they would like to adjust.
