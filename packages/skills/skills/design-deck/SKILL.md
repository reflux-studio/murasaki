---
name: design-deck
description: "Design multi-slide 16:9 PPT/Keynote presentations and 3:4/4:5 campaign poster series on the Murasaki Canvas using clean grid layouts and borderless Present Mode playback."
---

# design-deck: Multi-Medium Slide Decks & Visual Posters

Use this skill whenever the user asks to design a **PPT / Keynote slide deck**, **pitch deck**, **product review presentation**, **event poster**, or **campaign graphic series** inside Murasaki.

## Core Principles

- **Skip B-end App chrome**: Presentations and posters are standalone visual mediums. Do NOT wrap slides in SaaS sidebars or browser frames.
- **Visual direction first on Canvas**: Render 2–3 distinct cover/style direction slides side-by-side inside a `choose: true` Canvas group so the user picks the visual direction directly before you author the full deck.
- **One slide / poster = one Canvas frame**: Place each slide or poster as its own fixed-size frame in `murasaki.canvas.json`.

## Canvas Grid & Proportion Rules

1. **16:9 Slide Decks (`1280 × 720`)**:
   - Arrange in a 2-column (4–8 slides) or 3-column (9+ slides) grid: `x = (index % cols) * 1360`, `y = Math.floor(index / cols) * 800`, `w = 1280`, `h = 720`.
   - Wrap each slide root in exact `h-[720px] w-[1280px] overflow-hidden` with generous padding (`p-12` to `p-16`), 1 clear thesis per slide, max 3–5 scannable points, and subtle slide numbering (`01 / 08`).
2. **Posters & Campaign Graphics (`1080 × 1350` or `1080 × 1440`)**:
   - Arrange horizontally in a single row (`x = index * 1160`, `y = 0`) with strong focal typography and cohesive palette.

## Verification & UAT

- Verify live rendering via `preview_console` and `preview_screenshot`, present the deck on Canvas for Human UAT, and finalize via `murasaki_commit` once approved.
