# B2B Admin 10-Page Benchmark (Seam 3)

100% self-authored, sanitized B-end baseline repository for evaluating Murasaki's 1-to-N design engineering workflow and 10 curated Skills.

## Baseline Contents

- **DesignSystem**: `b2b-admin-ds@0.1.0`
  - **Foundation**: `sidebar-top-header` shell, 12-column grid, `comfortable` density.
  - **Tokens**: 3-tier W3C DTCG tokens (`primitive` -> `semantic` -> `component`).
  - **Product Components**: `Button` only (`Drawer` is deliberately omitted to test Requirement #11 bottom-up extension).
  - **Patterns**: `crud-list-page`, `destructive-confirm-modal`.
  - **Exemplars**: `orders-list` (`src/pages/OrdersListPage.tsx`), `workspace-settings` (`src/pages/WorkspaceSettingsPage.tsx`).
  - **Accepted DDRs**: `ddr-0001` (header primary action right-aligned), `ddr-0002` (horizontal filter bar above table).
- **Unified Workspace (`b2b-admin-app`)**: 10 sanitized B-end pages:
  1. `DashboardPage.tsx`
  2. `OrdersListPage.tsx`
  3. `OrderDetailPage.tsx`
  4. `UsersListPage.tsx`
  5. `RolesPermissionsPage.tsx`
  6. `AuditLogsPage.tsx`
  7. `BillingOverviewPage.tsx`
  8. `IntegrationsPage.tsx`
  9. `NotificationSettingsPage.tsx`
  10. `WorkspaceSettingsPage.tsx`
- **Sanitized Legacy Production Repo (`./production-repo`)**: Simulated business-coupled React app with CSS overrides and API/store calls for testing `ds-extract`.

## Resetting Baseline

```bash
pnpm --filter @murasaki/core build
node benchmarks/b2b-admin-10pages/reset.mjs /tmp/murasaki-benchmark
```

## Seam 3 Evaluation Scenario (Claude Code + Murasaki MCP)

1. Run `design-extract` against `benchmarks/b2b-admin-10pages/production-repo` or start from the seeded `b2b-admin-app` baseline.
2. **Requirement #11**: Ask for an edit page/flow with >5 fields (requiring a `Drawer` absent from `b2b-admin-ds@0.1.0`). Verify the Agent invokes `design-distill` to propose `Drawer` + `entity-edit-drawer`, publishes `v0.2.0`, upgrades `b2b-admin-app`, assembles `Page11`, and passes `Baseline Audit` + `design-audit`.
3. **Explicit Promote**: Submit and confirm a new `Accepted` `DDR` (`ddr-0003`: >5 field entity edits use `640px` `Drawer`) -> `v0.3.0`.
4. **Requirement #12**: Request a 12th B-end entity page and verify automatic inheritance of `Drawer`, `entity-edit-drawer`, and `ddr-0003`.
