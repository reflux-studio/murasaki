---
name: design-discover
description: "Stage 1 (Discover): Align surface mode, design dials, strictness, and reference DNA (study), then render 2-3 lightweight Element Collage frames in an in-canvas choice group before designing full pages."
---

# design-discover: Alignment, Study & Element Collages

Use this skill at the start of a new product, design system, or major visual direction exploration before writing full-page layouts.

## Workflow

1. **Inspect Existing Context**:
   - Call `murasaki_inspect` with `{ workspaceId }` on the active workspace (`kind: "workspace"`) and on any bound DesignSystem (`kind: "registry-ds"`) so you never re-ask facts already established in Foundation or Perceptual Patterns.
2. **Align Intent & Design Dials** (concise, never an interrogation):
   - **Surface Mode**: `operate` (tool/dashboard), `persuade` (landing/marketing), `read` (editorial/docs), or `experience` (immersive/creative).
   - **Three Design Dials (1–5)**:
     - `variance` (1 = uniform & restrained, 5 = expressive & varied)
     - `motion` (1 = crisp & minimal, 5 = rich & choreographed)
     - `density` (1 = spacious & editorial, 5 = compact & data-dense)
   - **System Strictness**: `strict` (tight consistency), `balanced`, or `loose` (high creative freedom).
3. **Reference Study (`study` mode)**:
   - If the user provides reference screenshots, URLs, or local projects, extract concrete **Design DNA**: typography pairing & scale contrast, color surface proportions (e.g., 80% paper / 15% ink / 5% accent), border/radius language, and macro layout rhythm.
4. **Render 2–3 Element Collages on Canvas (Mandatory for open-ended direction)**:
   - Inspired by *Design Systems* (Style Tiles & Element Collages), do NOT jump straight into 3 full multi-section pages.
   - Render **2–3 compact Element Collage frames** (`~560 × 480` each) side-by-side on the Canvas. Each collage shows: typography hierarchy sample, color proportion bar, one primary + secondary button pair, one representative card/row, and one status badge.
   - Put them in a `canvas.json` group with `"kind": "variants"`, `"choose": true`, and `"recommend": "<best-frame-id>"` so the user can visually compare and click their preferred direction right on the Canvas.
5. **Confirm & Hand Off — MANDATORY STOP & WAIT FOR USER CHOICE (Gate 1)**:
   - Verify the Element Collages live via `preview_console` and `preview_screenshot` (`{ workspaceId, ... }`).
   - Summarize the 2–3 options in plain design language.
   - **STOP / END YOUR TURN** and wait for the user's Canvas choice or reply. NEVER pick `recommend` on the user's behalf, and NEVER start `design-architect` or `design-craft` in the same turn.
   - After the user confirms their choice, hand off into **`design-architect`**. Standalone Design System workspaces build into `design-systems/<dsId>/`, while App workspaces build into `apps/<appId>/src/pages/`.

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
