---
name: design-revise
description: "Layered UAT Rework & Revision: When the user requests changes during Human UAT or leaves canvas comments, locate the highest affected layer (Craft, Architect, or Discover), revise top-down, and re-run design-audit and UAT."
---

# design-revise: Systematic Layered Design Rework

Rework after Human UAT is normal and expected. Never slap ad-hoc visual patches onto a deeper structural or directional flaw.

## Workflow

### 1. Gather Feedback & Classify the Highest Affected Layer
Inspect the user's chat feedback and any checked Canvas comments (`comment_list` with `{ workspaceId }`), then identify the **highest upstream layer** affected:

| Feedback Nature | Highest Affected Layer | Entry Point |
| --- | --- | --- |
| Local spacing, alignment, copy, contrast, micro-interaction, or craft verb (`bolder`/`quieter`/`polish`) | **Craft** | Update code directly via `design-craft` |
| Layout hierarchy, user action flow, component split/reuse, or design principle conflict | **Architect** | Revise the design plan / principles / component split via `design-architect`, then update implementation via `design-craft` |
| Overall visual mood, color system, typography character, or brand direction feels wrong | **Discover** | Re-align dials/study, render fresh 2–3 Element Collages in a `choose: true` group via `design-discover`, then hit **Gate 1 (MANDATORY STOP & WAIT)** for the user's Canvas choice before proceeding to `design-architect` and `design-craft` |

### 2. Revise Top-Down Without Leaving Stale Traces
- State concisely which layer is changing and why (1–2 sentences).
- If rework traces back to **Discover**, rendering fresh Element Collages in a `choose: true` group hits **Gate 1 (MANDATORY STOP & WAIT)** — end your turn and wait for the user's Canvas choice before proceeding to Architect/Craft.
- Execute the revision cleanly from the highest affected layer down to the rendered Canvas frames.
- If addressing Canvas comments, reply to each addressed thread via `comment_reply` (`{ workspaceId, commentId, body, nextStatus: "waiting_review" }`).

### 3. Re-Verify & Return to Human UAT
- Run `murasaki_check_page` (`{ workspaceId }`) and (for Architect/Discover-level changes) re-run independent Subagent review via **`design-audit`**.
- Present the updated Canvas for **Human UAT** again. Only proceed to **`design-distill`** and **`murasaki_commit`** once the user confirms UAT passes.

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
