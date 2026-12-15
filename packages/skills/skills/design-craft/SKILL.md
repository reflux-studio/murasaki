---
name: design-craft
description: "Stage 3 (Craft): Implement high-craft pure-UI screens on the Murasaki Canvas with modern visual standards (OKLCH, tinted neutrals, 4/8pt rhythm, authentic copy, signature moments) and targeted craft verbs."
---

# design-craft: High-Craft Pure-UI Implementation

Use this skill to build screens following `design-architect` or to apply targeted visual refinements directly on the Murasaki Canvas.

## Visual Craft Floor

- **Color & Surface**: Use semantic design tokens (`--semantic-*`, `--component-*`, `--primitive-*`). Prefer perceptually uniform OKLCH palettes and subtly brand-tinted neutrals rather than sterile pure `#000`/`#fff` or harsh generic grays.
- **Typography & Rhythm**: Establish clear typographic scale contrast and consistent 4/8pt spacing rhythm. Pair larger display headings with generous whitespace (`spacious`) and denser data views with tighter scale (`compact`).
- **Authentic Content Discipline**: Never use `Lorem ipsum`, `John Doe`, `Jane Doe`, `Sarah Chen`, `Acme Corp`, or `via.placeholder.com`. Write realistic domain copy, numbers, dates, and structured mock data under `src/mocks/`.
- **Visual Loudness & Interaction States**: Preserve one unmistakable primary action per screen/section; keep Hover, Focus, and Selected states coherent across all interactive controls.
- **Signature Moments**: Where appropriate for the Surface Mode, craft 1–2 purposeful micro-interactions or visual details that reinforce product character without gratuitous bounce.

## Murasaki Runtime & Canvas Contract

- **Unified Native ESM Stack (Zero `node_modules`)**: Import React 19, `lucide-react`, `@murasaki/runtime` (`Link`, `useRouter`), `@ui-sdk/react/*`, and `@ds/<dsId>/<component>` or `@ds/local/<component>` directly. Never run `npm install`.
- **`UI = f(props)` Pages**: Author pages under `src/pages/<PageName>.tsx` where visual states (`empty`, `loading`, `drawerOpen`, `activeTab`) are driven by props, and register frames in `murasaki.canvas.json`.
- **In-Canvas Options**: When exploring 2–3 layout or component directions, render them side-by-side in a `choose: true` group on the Canvas.

## Targeted Craft Verbs

When the user asks for a visual adjustment, apply the matching playbook cleanly:
- **`bolder`**: Increase typographic contrast, focal hierarchy, or primary CTA prominence.
- **`quieter`**: Reduce visual noise—strip redundant borders/shadows, lower secondary contrast, open whitespace.
- **`polish`**: Tighten alignment, spacing rhythm, baseline optical balance, and micro-details.
- **`distill`**: Remove non-essential widgets, copy, and nested wrappers until only the core action remains.
- **`typeset`**: Refine font pairing, line-height, tracking, measure (`60–75ch`), and tabular numerals.
- **`delight`**: Introduce a restrained, meaningful signature micro-interaction aligned with `motionFeel`.

## Live Check Before Hand-Off

- Run `preview_console` and `preview_screenshot` (desktop + narrow) to verify zero runtime errors.
- For full iterations, proceed to **`design-audit`**. For quick tweaks, present the updated Canvas for user review before committing.
