---

name: design-deck
description: "Design multi-slide 16:9 PPT/Keynote presentations and 3:4/4:5 campaign poster series on the Murasaki Canvas using clean grid layouts and Present Mode playback."
---

# design-deck: Multi-Medium Slide Decks & Visual Posters

Use this skill whenever the user asks to design a **PPT / Keynote slide deck**, **pitch deck**, **product review presentation**, **event poster**, or **social campaign graphic series** inside Murasaki.

## Core Principles

- **Skip mandatory B-end App chrome & external Design Systems**: Presentations and posters are standalone visual mediums. Do NOT wrap slides in SaaS sidebars, top navbars, or browser frames, and do NOT force binding an external B-end component library unless the user explicitly asks to showcase product UI screens inside slides.
- **Show visual direction first (`murasaki_ask_user`)**: When the visual tone is open-ended, render 2–3 distinct cover/style direction slides side-by-side on the Canvas FIRST, then call `murasaki_ask_user` referencing their `frameId`s so the user can compare real typography and color palettes before you author the full deck or poster series.
- **One slide / poster = one Canvas frame**: Never cram multiple slides into one tall scrolling page. Place each slide or poster as its own fixed-size frame in `murasaki.canvas.json`.

## Canvas Grid & Proportion Rules

1. **16:9 Slide Decks (`1280 × 720`)**:
   - Arrange slides in a clean **2-column or 3-column grid** on `murasaki.canvas.json` so the entire narrative arc is scannable at a glance and Present Mode steps through them in reading order (`←` / `→`):
     - 2-column grid (ideal for 4–8 slides): `x = (index % 2) * 1360`, `y = Math.floor(index / 2) * 800`, `w = 1280`, `h = 720`.
     - 3-column grid (ideal for 9+ slides): `x = (index % 3) * 1360`, `y = Math.floor(index / 3) * 800`, `w = 1280`, `h = 720`.
   - Wrap each slide root in exact `h-[720px] w-[1280px] overflow-hidden` dimensions with generous outer padding (`p-12` to `p-16`).
   - Keep visual pacing crisp: 1 clear thesis per slide, max 3–5 scannable cards/points, strong typographic hierarchy, and consistent slide numbering (`01 / 08`).
2. **Posters & Campaign Series (`900 × 1200` 3:4 or `1080 × 1350` 4:5)**:
   - Arrange campaign variants side-by-side in a horizontal row (`x = index * 980`, `y = 0`, `w = 900`, `h = 1200`).
   - Anchor each poster with a clear focal hierarchy: bold display headline, concise supporting message, and structured metadata (date / venue / CTA).

## Workflow

1. **Open Draft & Lock Visual Tone**:
   - If on the read-only official baseline, call `murasaki_open_draft` with a short concise title (e.g. `产品发布演示文稿` or `Pitch deck v1`).
   - Establish a cohesive color palette (dark/light rhythm across slides) and typographic scale. If direction is unspecified, render 2–3 cover style candidates on Canvas and confirm via `murasaki_ask_user`.
2. **Author Slides / Posters & Grid `murasaki.canvas.json`**:
   - Author clean React components under `src/slides/` or `src/posters/` using Tailwind v4 + `lucide-react` + semantic CSS variables (zero `npm install`, zero external deps).
   - Register every slide/poster frame in `murasaki.canvas.json` with exact grid coordinates and clean ordered titles (`01 · Cover`, `02 · Problem`, …).
3. **Verify Live Preview**:
   - Run `preview_console` (and `preview_screenshot` on key slides/posters) to confirm zero clipping, zero overflow, and zero runtime errors.
   - Finalize only when asked, via `murasaki_finalize_draft` with inline human approval.
