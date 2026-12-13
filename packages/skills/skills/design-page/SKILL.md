---

name: design-page
description: "Design Requirement #N+1 inside an isolated Draft workspace while strictly inheriting Foundation, Tokens, Product Components, Patterns, Exemplars, and Accepted DDRs from the existing product."
---

# design-page: 1-to-N Requirement Page Design

Use this skill whenever building a new page or iterating on an existing page inside a Murasaki `Draft` (e.g., building Page #11 on top of a 10-page product).

## Core Rules

- **Reuse first, extend second, never freestyle**: Every page must look like it was built by the same product designer and engineering team as Pages 1–10.
- **Draft isolation & read-only official versions**: Perform all file reads and edits strictly inside the assigned active `Draft` workspace directory using your native file tools (`Read`, `Edit`, `Write`, `Glob`, `Grep`), and read DesignSystem/Project/Exception metadata via `murasaki_inspect`. If currently on a read-only official version, call `murasaki_open_draft` first (human approval appears inline when required). Never edit `.git` directly or finalize/discard without human approval via `murasaki_finalize_draft` / `murasaki_discard_draft`.
- **Zero raw styles**: Reference CSS token variables (`--semantic-*`, `--component-*`, `--primitive-*`) and registered `@ds/<source>/<component>` components rather than raw hex colors, inline pixel dimensions, or raw HTML `<button>` controls.

## Workflow

1. **Load Product Context & Align Local Design System First**:
   - Call `murasaki_inspect` on `project` (and `design-system` / `exceptions`) to read the workspace's resolved DesignSystem components, tokens, Patterns, Exemplars, and Accepted DDRs, and use native `Read`/`Glob` to inspect existing pages and mocks in the active Draft workspace. DesignSystems and Projects evolve independently: if a bound shared DesignSystem needs a new component or state, update it in its own DesignSystem Draft and upgrade the Project reference when ready.
   - **If the project has NO bound external DesignSystem AND no project-local `design-system/` yet**: unless the user explicitly asked to skip design system setup (e.g., quick standalone mockup or slide deck), **propose a local Design System direction first** by rendering 2–3 lightweight visual style/direction preview frames side-by-side on the Canvas (so the user can compare real visuals rather than text walls) and calling `murasaki_ask_user` referencing their `frameId`s before authoring `design-system/` foundations/tokens/components and building feature pages.
   - **Visual Comparison & Decision Prompts (`murasaki_ask_user`)**: Whenever visual direction, layout structure, or interaction patterns have multiple viable options, render 2–3 real interactive candidate frames on the Canvas FIRST (referencing their `frameId`s), then invoke `murasaki_ask_user` so the user can visually compare and select directly. Clean up unchosen candidate frames once confirmed.
2. **Use the Unified Native ESM `@ui-sdk` + `@ds/*` + `@murasaki/runtime` Stack (Zero `node_modules`)**:
   - Murasaki serves Native ESM modules on demand with pre-bundled React 19, `@ui-sdk/core`, all `@ui-sdk/react/*` subpaths, `lucide-react`, `@murasaki/runtime`, and Tailwind v4. Never run `npm install` or add `vite.config.ts`.
   - External DesignSystems referenced in `murasaki.project.json` live out-of-tree in the immutable read-only global store. Always import components with their explicit namespace: `@ds/<dsId>/<component>` for bound upstream libraries (e.g. `@ds/shadcn-ui/button`, `@ds/kibo-ui/kpi-card`) or `@ds/local/<component>` for project-specific components in `design-system/code/react/`. When a project provides a local wrapper/variant of a component, prefer `@ds/local/<component>` over the upstream counterpart according to the project's local conventions.
   - Never copy upstream DesignSystem source into `src/components/`. When authoring a project-specific component or wrapping an upstream component, place it under `design-system/code/react/` with its contract JSON under `design-system/components/`. When building headless primitives, import from `@ui-sdk/react/<component>` (e.g. `@ui-sdk/react/dialog`, `@ui-sdk/react/drawer`, `@ui-sdk/react/radio`, `@ui-sdk/react/switch`, `@ui-sdk/react/tabs`, `@ui-sdk/react/input`, `@ui-sdk/react/field`) and style with DTCG tokens + Tailwind classes.
   - For cross-page navigation, import `useRouter` or `Link` from `@murasaki/runtime` (`router.push("target-frame-id", props)`). Canvas mode intercepts navigation cleanly; Present Mode and offline exports perform live multi-page transitions.
   - For custom domain interactions not covered by `@ui-sdk/react/*`, author framework-free behaviors in `src/primitives/<name>.ts` via `definePrimitive` from `@ui-sdk/core` and bind them with `createParts` from `@ui-sdk/react/primitive`.
   - If a reusable `Product Component` or `Pattern` gap belongs in the shared upstream library, invoke `ds-author` so the asset becomes part of the system.
3. **Compose `UI = f(props)` Pages, `murasaki.canvas.json`, and `murasaki.flows.json`**:
   - Add realistic mock JSON data under `src/mocks/`.
   - Assemble each page under `src/pages/<PageName>.tsx` as a clean `UI = f(props)` component where key visual states are controlled via props (e.g., `empty`, `auth`, `drawerOpen`, `activeTab`). Never create redundant `.scenes.tsx` wrapper files.
   - Map every meaningful UI state directly in `murasaki.canvas.json` via `{ page, title, file, export?, props?, x, y, w, h }`, along with groups, flow connector `edges`, and brief `notes`.
   - Author replayable AI walkthroughs in `murasaki.flows.json` using `startFrameId` + `@ui-sdk` `createAgent` actions (`setOpen`, `setValue`, `press`) and `navigate` steps so Present Mode can auto-demonstrate end-to-end journeys.
4. **Verify Live Preview, Reply to Comments & Run Deterministic Gate**:
   - After editing pages or `murasaki.canvas.json`, run `preview_console` (and `preview_interact` / `preview_screenshot` when testing drawers, modals, or visual hierarchy) to ensure zero runtime/console errors.
   - If the user attached checked review comments, reply to each addressed thread via `comment_reply` (`nextStatus: "waiting_review"`). Never edit human comment text and never call `comment_close` unless explicitly instructed by the user.
   - Call `murasaki_run_audit` on the active `Draft`. Fix every `blockingIssues` item before handing over to `design-audit`.
