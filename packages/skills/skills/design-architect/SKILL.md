---
name: design-architect
description: "Stage 2 (Architect): Define 3-5 prioritized opinionated design principles, signature perceptual patterns, anti-slop bans, user-action macrostructures, and specificity-scaled component reuse plans."
---

# design-architect: Principles, Patterns & Structure

Use this skill after `design-discover` (or before designing a new page in an established product) to establish an explicit, auditable design plan.

## Workflow

1. **Establish 3–5 Opinionated, Prioritized Principles** (*Design Systems*, Ch. 2):
   - Ban empty platitudes ("clean", "modern", "user-friendly"). Every principle must take a stance, resolve trade-offs by explicit **priority order** (e.g., `1. Clarity > 2. Efficiency > 3. Consistency > 4. Ornament`), and cite a concrete UI example.
2. **Define Perceptual Patterns & Anti-Slop Bans** (*Design Systems*, Ch. 4 & 9):
   - **Signature Patterns**: 4–6 memorable aesthetic traits that make the product recognizable (e.g., warm tinted paper surface, high-contrast display serif paired with crisp sans, single vermilion CTA accent).
   - **Anti-Patterns**: Explicit bans against generic AI slop (purple-blue gradients, card-in-card nesting, side-stripe alert boxes, placeholder names like `John Doe`/`Sarah Chen`, empty image frames).
   - **Color Proportions & Density Tiers**: Declare surface/ink/accent ratios and when to use `spacious` vs `regular` vs `compact` blocks.
   - **Visual Loudness & Global Interaction States**: Rank CTA loudness (primary / secondary / ghost / link) and unify Hover / Focus / Selected rules across all controls.
   - **Iconography, Layers, Focus & Motion Specs**: Record structured rules in `foundation/perceptual.json` (`iconography`, `controlHeights`, `layers`, `focus`, `motionSpec`) so visual specifications render directly in the Design System browser and stay auditable.
3. **Decompose by User Actions & Choose a Non-Template Macrostructure** (*Design Systems*, Ch. 8 + Hallmark):
   - List the 2–4 core actions the user must accomplish on this screen before naming UI widgets.
   - Select a purposeful macrostructure tailored to the Surface Mode rather than defaulting to `Centered Hero -> 3 Icon Cards -> Testimonials -> CTA`.
4. **Reuse vs. Extend by Specificity Scale** (*Design Systems*, Ch. 8.5):
   - Inventory existing Components and Patterns from `murasaki_inspect`.
   - Before merging two similar blocks into one generic component, apply the **Change Test**: *"If I change the style of A tomorrow, do I want B to change too?"* If not, keep them distinct with specific names.
   - First-time page-specific UI stays local as a small-scale experiment; only clearly general primitives belong in the shared Design System immediately.
5. **Multi-App & Multi-Surface Architecture (When Spanning Devices)**:
   - Split distinct client surfaces (e.g., Web, iOS, Watch) into separate Apps in `workspace.json#apps[]` (`apps/<appId>/src/pages/`), each with its own `targets` and explicit `designSystems[]` bindings.
   - Extract shared domain state machines, data fixtures, or workflow engines into `packages/<pkg>/` (`@packages/<pkg>/*`) rather than duplicating them across Apps.
   - Use cross-app Canvas pages (`page.appId` omitted) with `edges` to visualize end-to-end multi-device journeys (e.g., Watch trigger -> iOS detail screen), while keeping single-App screens under their App's pages.
6. **Align & Proceed**:
   - Present the concise architecture plan to the user (or use `murasaki_ask_user` if a structural trade-off remains), then move to **`design-craft`**.
