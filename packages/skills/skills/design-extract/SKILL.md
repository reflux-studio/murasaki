---
name: design-extract
description: "Extract W3C DTCG Tokens, Perceptual Patterns, pure-UI Functional Components, Business Patterns, and Exemplars from an existing Production Repo into a Murasaki DesignSystem."
---

# design-extract: Production Repo Cold-Start Extraction

Use this skill when onboarding an existing product codebase into a clean, decoupled Murasaki DesignSystem.

## Core Rules

- **Strict UI decoupling**: Never import backend APIs, auth guards, routers, or global business stores into Murasaki previews. Strip business side effects and author pure-UI React components driven solely by deterministic mock props.
- **Single unified workspace root**: Write extracted Design System files directly inside `design-systems/<dsId>/` at the workspace root (`ds.json`, `tokens/tokens.dtcg.json`, `foundation/`, `collections/<colId>/`, and specimen source files). Never run raw `git` commands; call `murasaki_commit` with `{ workspaceId }` (with inline human approval) after UAT.
- **Separate facts from conventions**: Clearly distinguish verifiable upstream tokens/behaviors from local design conventions.

## Workflow

1. **Extract Purpose, Principles & Perceptual Patterns**:
   - Inspect layout shells, typography hierarchy, color proportions, motion feel, and copy tone in the Production Repo.
   - Record them in `foundation/foundation.json`, `foundation/principles.md`, and `foundation/perceptual.json`.
2. **Extract 3-Tier W3C DTCG Tokens**:
   - Scan CSS variables, Tailwind configs, and UI library overrides into `tokens/tokens.dtcg.json` (`primitive` -> `semantic` -> `component`) with valid `{a.b.c}` aliases.
3. **Extract Pure-UI Components & Patterns**:
   - Create pure-UI components with contracts under `collections/components/` and common composite patterns under `collections/patterns/`, together with self-contained specimen files inside the Design System directory.
4. **Capture 2–3 Exemplars & Verify**:
   - Build 2–3 representative reference screens and verify live rendering via `murasaki_check_page` (`{ workspaceId }`) and `preview_screenshot` (`{ workspaceId, ... }`).
   - Present the result and **MANDATORY STOP for Human UAT** — end your turn and wait for the user to inspect the Canvas and explicitly approve.
   - **NEVER call `murasaki_commit` before explicit user UAT approval.** After approval, finalize via `murasaki_commit` (`{ workspaceId }`) with its inline human confirmation.

## Workspace Contract

- All Murasaki MCP tools take `{ workspaceId }` as the workspace key.
- **HARD RULE**: Split every distinct screen/page into its own TSX file under `apps/<appId>/src/pages/`, registered as an individual frame in `canvas.json` and connected via `@murasaki/runtime` (`Link` / `useRouter`); never simulate multi-page navigation inside one frame with `useState`.
- **First-Round Naming**: On the first build round of a newly created workspace, refine `workspace.json#name` into a concise 4–14 character formal title in the same step you first edit the workspace.
