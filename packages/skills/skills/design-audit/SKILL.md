---

name: design-audit
description: "Run deterministic Baseline Audit and perform evidence-backed semantic consistency checks against Product Component usage boundaries, Accepted DDRs, and Exemplars."
---

# design-audit: Cross-Page Consistency & Baseline Audit

Use this skill after designing or editing a page in an active `Draft` to verify both deterministic hygiene and 1-to-N product continuity before presenting work for human approval.

## Core Rules

- **Ground every check in concrete artifacts**: Never score aesthetics subjectively. Check actual `Baseline Audit` output, `Product Component` usage specs, `Accepted` `DDR`s, and `Exemplar` pages.
- **Pragmatic boundary on low-stakes ambiguity**: Do NOT fail or block delivery solely for borderline semantic choices like `<Button variant="link">` vs `<Link>`—surface a concise advisory for human judgment instead.
- **Keep exemptions explicit**: If a special page legitimately breaks a rule, report it clearly so the reviewer can register a controlled `Exception` rather than mutating global rules.

## Workflow

1. **Run `Baseline Audit` First**:
   - Call `murasaki_run_audit` on the active `Draft`.
   - Inspect `blockingIssues` (syntax/type errors, hardcoded colors/dimensions, unregistered raw HTML controls) and `dsDelta`. Fix blocking issues before proceeding.
2. **Check Live Runtime, Interactions & Multi-Viewport Captures**:
   - Call `preview_console` to inspect console errors, uncaught page exceptions, and failed requests.
   - Call `preview_interact` on key interactive controls (buttons, drawers, tabs) and `preview_inspect` / `preview_screenshot` at desktop (`1280x800` / `1440x900`) and narrow (`390x844`) viewports for clipping, overflow, or broken responsiveness.
3. **Verify Semantic & Cross-Page Continuity**:
   - Load `design-system` (`components`, `patterns`, `exemplars`, `ddrs`) and `project` via `murasaki_inspect`.
   - Confirm each used `Product Component` respects its `usage.whenToUse` / `avoid` / `instead` rules.
   - Confirm layout shell, header action placement, filter structure, and density match `Exemplar` pages and `Accepted` `DDR`s (ignoring `Superseded` `DDR`s).
4. **Produce Review Summary**:
   - Summarize `DS Delta`: reused components/patterns, any borderline advisories, any candidate `Exception`s, and whether any new convention merits a `design-promote` proposal.
