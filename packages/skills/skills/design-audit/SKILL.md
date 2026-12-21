---
name: design-audit
description: "Stage 4 (Audit): Run the deterministic murasaki_check_page sensor (floor/reflex/delta) and delegate an independent Design Director review via native Subagent before handing off to Human UAT."
---

# design-audit: Objective Sensor + Independent Design Review

Use this skill after `design-craft` completes a page or major redesign. Never rely solely on the authoring agent's self-praise.

## Workflow

### Step 1: Run the Deterministic Page Health Sensor
Call `murasaki_check_page` with `{ workspaceId }` on the active workspace (and target route/frame). Inspect all three factual tiers:
- **`floor` (Must-Fix Defects)**: Syntax/typecheck errors, console/page errors, failed requests, broken images, horizontal overflow at desktop (`1440×900`) or narrow (`390×844`) viewports, and WCAG low-contrast text.
- **`reflex` (Craft & Hygiene Signals)**: Raw color/px hardcodes, unregistered raw `<button>` controls, placeholder copy (`Lorem ipsum`, `John Doe`), cliché AI gradients, empty image sources.
- **`delta` (System Impact Facts)**: Reused registered components/patterns vs. newly introduced `unregisteredComponents` and `changedPages`.

Capture desktop and narrow screenshots via `preview_screenshot` (`{ workspaceId, ... }`) so visual evidence is concrete.

### Step 2: Independent Design Director Review (Native Subagent)
Invoke your harness's native subagent tool with a **fresh context** (Claude `Agent`/`Task`, Codex `spawn_agent`, Antigravity `invoke_subagent`, DeepSeek Harness `subagent`, OpenCode `task`, MiniMax Code (`mcode`)) acting as an **Independent Design Director**:
- Pass ONLY: the `murasaki_check_page` JSON report, the captured screenshots, and the DesignSystem's prioritized principles, perceptual patterns, anti-patterns, and exemplars (never pass your own excuses).
- Ask the reviewer to check:
  1. Do any `floor` defects remain?
  2. Does the screen violate any prioritized design principle or anti-slop ban?
  3. Does it match the product's perceptual patterns (color ratio, typography/whitespace tier, visual loudness) and exemplars?
  4. Are the `unregisteredComponents` in `delta` justified local experiments or accidental duplicates of existing components?
- *(If the current harness lacks native subagent support, e.g. `pi-rpc`, run the same evidence-backed checklist yourself and explicitly note in the report that independent subagent review was unavailable.)*

### Step 3: Bounded Auto-Fix Loop (Max 3 Rounds)
- Fix every real `floor` defect and high-impact design finding directly in the workspace files, then re-run `murasaki_check_page` (`{ workspaceId }`) (maximum 3 fix rounds).

### Step 4: Mandatory Stop for Human UAT
- Present a concise, human-readable audit summary (what passed, what was fixed, and any newly created components/experiments).
- **MANDATORY STOP — END YOUR TURN AND WAIT FOR HUMAN UAT.** The user must inspect the live Canvas and explicitly approve before any finalization.
- **NEVER call `design-distill`, `murasaki_commit`, or `murasaki_ds_publish` before the user inspects the Canvas and approves.**
  - If the user requests changes -> load **`design-revise`**.
  - If the user approves UAT -> load **`design-distill`**.

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
