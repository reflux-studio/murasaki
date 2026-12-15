---
name: design-extract
description: "Extract W3C DTCG Tokens, Perceptual Patterns, pure-UI Functional Components, Business Patterns, and Exemplars from an existing Production Repo into a Murasaki DesignSystem."
---

# design-extract: Production Repo Cold-Start Extraction

Use this skill when onboarding an existing product codebase into a clean, decoupled Murasaki DesignSystem.

## Core Rules

- **Strict UI decoupling**: Never import backend APIs, auth guards, routers, or global business stores into Murasaki previews. Strip business side effects and author pure-UI React components driven solely by deterministic mock props.
- **Single linear workspace**: Write extracted files directly inside `main/`. Never run raw `git` commands; call `murasaki_commit` (with inline human approval) after UAT.
- **Separate facts from conventions**: Clearly distinguish verifiable upstream tokens/behaviors from local design conventions.

## Workflow

1. **Extract Purpose, Principles & Perceptual Patterns**:
   - Inspect layout shells, typography hierarchy, color proportions, motion feel, and copy tone in the Production Repo.
   - Record them in `foundation/foundation.json`, `foundation/principles.md`, and `foundation/perceptual.json`.
2. **Extract 3-Tier W3C DTCG Tokens**:
   - Scan CSS variables, Tailwind configs, and UI library overrides into `tokens/tokens.dtcg.json` (`primitive` -> `semantic` -> `component`) with valid `{a.b.c}` aliases.
3. **Extract Pure-UI Components & Patterns**:
   - Create pure-UI components under `code/react/` with contracts under `components/*.component.json` and common composite patterns under `patterns/index.json`.
4. **Capture 2–3 Exemplars & Verify**:
   - Build 2–3 representative reference screens, verify live rendering via `murasaki_check_page` and `preview_screenshot`, present for Human UAT, and finalize via `murasaki_commit`.
