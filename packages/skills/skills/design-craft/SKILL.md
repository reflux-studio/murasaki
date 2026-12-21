---
name: design-craft
description: "Stage 3 (Craft): Implement high-craft pure-UI screens on the Murasaki Canvas with modern visual standards (OKLCH, tinted neutrals, 4/8pt rhythm, authentic copy, signature moments) and targeted craft verbs."
---

# design-craft: High-Craft Pure-UI Implementation

Use this skill to build screens following `design-architect` or to apply targeted visual refinements directly on the Murasaki Canvas.

## Visual Craft Floor

- **Color & Surface**: Use semantic design tokens (`--semantic-*`, `--component-*`, `--primitive-*`). Prefer perceptually uniform OKLCH palettes and subtly brand-tinted neutrals rather than sterile pure `#000`/`#fff` or harsh generic grays.
- **Typography & Rhythm**: Establish clear typographic scale contrast and consistent 4/8pt spacing rhythm. Pair larger display headings with generous whitespace (`spacious`) and denser data views with tighter scale (`compact`).
- **Authentic Content Discipline**: Never use `Lorem ipsum`, `John Doe`, `Jane Doe`, `Sarah Chen`, `Acme Corp`, or `via.placeholder.com`. Write realistic domain copy, numbers, dates, and structured mock data under `apps/<appId>/src/mocks/` (or `packages/<pkg>/` for shared fixtures).
- **Visual Loudness & Interaction States**: Preserve one unmistakable primary action per screen/section; keep Hover, Focus, and Selected states coherent across all interactive controls.
- **Signature Moments**: Where appropriate for the Surface Mode, craft 1–2 purposeful micro-interactions or visual details that reinforce product character without gratuitous bounce.

## Murasaki Runtime & Canvas Contract

- **Unified Native ESM Stack (Zero `node_modules`)**: Import React 19, `lucide-react`, `@murasaki/runtime` (`Link`, `useRouter`), `@ui-sdk/react/*`, `@packages/<pkg>/*` (shared workspace packages), and `@ds/<dsId>/<component>` (external or local `design-systems/<dsId>/`) directly. Never run `npm install`. Use `murasaki_ds_query` (`{ workspaceId, ... }`) before inventing new primitives.
- **`UI = f(props)` Pages & Multi-State Flows (Monorepo)**: Author each App's screens under `apps/<appId>/src/pages/<PageName>.tsx` (and shared cross-app logic/state machines under `packages/<pkg>/`) where visual states (`empty`, `loading`, `drawerOpen`, `activeTab`, `modal`) are driven by props, and register parallel state frames in `canvas.json` (with `appId` matching the App, plus optional guided tour steps in `flows.json`). **HARD RULE**: Every distinct page/screen in a multi-page flow MUST be authored as its own TSX file under `apps/<appId>/src/pages/` and its own frame in `canvas.json`, navigated via `@murasaki/runtime` (`Link` / `useRouter`)—NEVER simulate multi-page navigation inside a single frame via `useState` screen switching. Cross-app journeys (e.g. Watch -> iOS) can share a cross-app page (`page.appId` omitted) with `edges` connecting frames across Apps.
- **Per-App Target Platforms, Explicit DS Binding & Frame Shells**: Declare each App's `targets` (`web-desktop`, `macos-desktop`, `win11-desktop`, `ubuntu-desktop`, `ios-mobile`, `android-mobile`, `harmony-mobile`, `ipados-tablet`, `watchos`, `responsive`) and explicit `designSystems[]` in `workspace.json#apps[]` (an App with `designSystems: []` receives zero DS tokens). Set each frame's `shell` (`macos-window`, `macos-inset`, `win11`, `ubuntu`, `ios-iphone`, `ipados`, `android`, `harmony`, `watchos`, `web-safari`, `none`). For `responsive` targets (slide decks, posters, frameless web), always use `shell: "none"`. For `macos-inset` desktop apps with integrated titlebars, respect `--murasaki-safe-top` and `--murasaki-traffic-light-width` CSS variables so native traffic lights never overlap sidebar/header controls.
- **Design System Extensible Collections & Specimens**: For local `design-systems/<dsId>/` layers, organize assets under `collections/<colId>/` (default: `components`, `patterns`, `exemplars`, `motions`, plus any custom collection registered in `ds.json#collections`) with self-contained specimen files and motion specs.
- **Canvas Page Grouping & Free-Form Spatial Layout**: `canvas.json#pages[]` entries accept an optional `group` string — omit it for flat level-1 pages, or set it to render those pages under a collapsible group header in the page tree. Inside a page, `groups` are logical collections whose header derives from member bounding boxes; place frames freely at any `(x, y, w, h)` (horizontal, vertical, right-to-left, branching, or zigzag) since edges automatically route between the nearest sides. Default spacing guidance: `>= 120px` between connected sibling frames (for edge labels) and `>= 240px` vertical clearance between stacked groups (for group headers and frame titles). Resolve any `canvasLayoutWarnings` reported by `murasaki_check_page`.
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

- Run `preview_console` and `preview_screenshot` (`{ workspaceId, ... }`) to verify zero runtime errors.
- For full iterations, proceed to **`design-audit`**.
- For quick tweaks, present the updated Canvas and **STOP for Human UAT** — end your turn and wait for user review before calling `murasaki_commit`.

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
