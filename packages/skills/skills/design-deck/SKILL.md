---
name: design-deck
description: "Design multi-slide 16:9 PPT/Keynote presentations and 3:4/4:5 campaign poster series on the Murasaki Canvas using clean grid layouts and Focus Preview."
---

# design-deck: Multi-Medium Slide Decks & Visual Posters

Use this skill whenever the user asks to design a **PPT / Keynote slide deck**, **pitch deck**, **product review presentation**, **event poster**, or **campaign graphic series** inside Murasaki.

## Core Principles

- **Skip B-end App chrome**: Presentations and posters are standalone visual mediums. Do NOT wrap slides in SaaS sidebars or browser frames.
- **Visual direction first on Canvas (Gate 1 — MANDATORY STOP & WAIT)**: Render 2–3 distinct cover/style direction slides side-by-side inside a `choose: true` Canvas group, verify live via `preview_console` / `preview_screenshot`, then **STOP / END YOUR TURN** and wait for the user's Canvas choice or reply. NEVER self-select `recommend` or author the full deck in the same turn.
- **One slide / poster = one Canvas frame**: Place each slide or poster as its own fixed-size frame in `canvas.json`, authored in its own TSX file under `apps/<appId>/src/pages/`.

## Canvas Grid & Proportion Rules

1. **16:9 Slide Decks (`1280 × 720`)**:
   - Arrange in a 2-column (4–8 slides) or 3-column (9+ slides) grid: `x = (index % cols) * 1360`, `y = Math.floor(index / cols) * 800`, `w = 1280`, `h = 720`.
   - Wrap each slide root in exact `h-[720px] w-[1280px] overflow-hidden` with generous padding (`p-12` to `p-16`), 1 clear thesis per slide, max 3–5 scannable points, and subtle slide numbering (`01 / 08`).
2. **Posters & Campaign Graphics (`1080 × 1350` or `1080 × 1440`)**:
   - Arrange horizontally in a single row (`x = index * 1160`, `y = 0`) with strong focal typography and cohesive palette.

## Verification & UAT

- **Focus Preview**: Slides play in Focus Preview; keep each slide/poster frame clean and borderless.
- **Final Full-Deck Human UAT (Gate 3 — MANDATORY STOP & WAIT)**: After authoring the full deck, verify live rendering via `preview_console` and `preview_screenshot` (`{ workspaceId, ... }`), present the deck on Canvas, and **STOP / END YOUR TURN** for the user to inspect and explicitly approve.
- **NEVER call `murasaki_commit`, `design-distill`, or `murasaki_ds_publish` before explicit user UAT approval.** After approval, finalize via `murasaki_commit` (`{ workspaceId, ... }`).

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
