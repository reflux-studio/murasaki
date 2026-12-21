# 设计体系与工作区存储

适用范围：`packages/core/src/registry/`、`packages/core/src/project/`、`packages/core/src/design-system/`、`packages/core/src/schemas/`、`packages/core/src/draft/`、`packages/core/src/audit/`、`packages/core/src/governance/`

## 核心机制与数据落点

### 1. 本地目录与注册表
- 根目录由 `MURASAKI_HOME` 环境变量或 `~/.murasaki` 决定（`packages/core/src/registry/home-store.ts`），注册表落盘在 `<homeDir>/registry.json`，SQLite 状态库位于 `<homeDir>/state/murasaki.db`。
- 两个一级独立资产主体：
  - **设计体系（`DesignSystem`）**：位于 `<homeDir>/design-systems/<id>/main/`，发版后的不可变只读快照位于 `<homeDir>/store/ds/<id>@<version>/`。
  - **项目（`Project`）**：位于 `<homeDir>/projects/<id>/main/`，允许免绑定设计体系独立运行，也可在 `murasaki.project.json` 中引用一个或多个外部设计体系快照（通过 `@ds/<dsId>/<component>` 导入），并在项目内拥有局部 `design-system/` 层（`@ds/local/<component>`）。

### 2. 五层设计体系资产
- Schema 位于 `packages/core/src/schemas/design-system.ts`：
  1. `Foundation`（`foundation.json` + `principles.md`）
  2. `Tokens`（W3C DTCG 三层 `primitive` / `semantic` / `component`，支持 `{a.b.c}` 别名校验与多端导出，见 `token-exporter.ts`）
  3. `ProductComponent`（纯 UI React 源码 + 变体/使用边界元数据）
  4. `Pattern`（高频业务组合模式 + Slot 契约）
  5. `Exemplar`（标杆参考页索引）
  6. 伴生记录：`DDR`（设计决策记录）与项目级 `ExceptionLedger`（特例台账）。

### 3. 线性时间轴与确定性体检现状
- **线性时间轴**：已移除早期 `DraftService` worktree、`semantic-merge`、`ReviewDiffService` 与 `GovernanceService`；统一由 `TimelineService`（`packages/core/src/timeline/service.ts`）管理单工作区结构化里程碑定稿（`murasaki_commit`）与轮次前非侵入式自动快照（`refs/murasaki/checkpoints/*`），真实 `.git` 目录外置到 `<homeDir>/git-stores/`。
- **页面体检传感器**：`PageCheckService`（`packages/core/src/audit/page-check-service.ts`）结合 Playwright 真实渲染诊断与静态反 Slop 规则，输出 `floor`、`reflex`、`delta` 三层客观事实。

## 约束与设计理由

- 外部引用的设计体系快照必须保持只读与不可变，防止项目修改意外污染公共体系。
- DTCG Token 别名解析必须保证无断链、无循环引用（`validateDtcgAliases`）。

## 变更与运维（含已知缺口）

- 关键测试：`packages/core/tests/ds-transaction.test.ts`、`packages/core/tests/trash-lifecycle.test.ts`、`packages/core/tests/timeline.test.ts`、`packages/core/tests/page-check.test.ts`。
- **已知缺口**：顶层仍残留 `Project` 与 `DesignSystem` 双实体目录及双轨发版库（`store/ds` vs `registry/design-systems`），已在 `.rivo/issues/unified-workspace-convergence/` 立项统一为单一 `Workspace` 模型。

## 演进来源

- `2026-11-core-and-ds-foundation` 独立版本化设计体系与确定性内核原语（2026-11）：[归档](../archived/2026-11-core-and-ds-foundation/)
- `2026-12-draft-isolation-and-prompt-first` 独立资产改稿、三档权限与 Prompt-First 体验（2026-12）：[归档](../archived/2026-12-draft-isolation-and-prompt-first/)
- `2026-12-linear-studio-reset` 单一工作区线性时间轴、外置 Git 与设计体系感知性模式（2026-12）：[归档](../archived/2026-12-linear-studio-reset/)
- `2026-12-unified-canvas-ux-reset` & `2026-12-multi-app-and-ds` 统一画布、多端 App 与扩展集合阶段迭代（2026-12，未完项已并入 `unified-workspace-convergence`）：[归档 A](../archived/2026-12-unified-canvas-ux-reset/)、[归档 B](../archived/2026-12-multi-app-and-ds/)
