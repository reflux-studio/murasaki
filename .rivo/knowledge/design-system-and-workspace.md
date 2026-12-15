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

### 3. 当前版本控制、审计与治理现状（待重构）
- **当前改稿模型**：`DraftService`（`packages/core/src/draft/service.ts`）使用独立 Git worktree（`drafts/<draftId>/`）配合 `semantic-merge.ts` 实现 `1 改稿 = 1 Commit = 1 Tag`，`ReviewDiffService` 提供 V1/V2 并排对比。
- **当前审计实现**：`AuditService` + `analyzer.ts`（`packages/core/src/audit/`）目前为纯静态 Babel/PostCSS 正则检查（裸色值、裸 px、裸 `<button>` 硬阻断）与简单文件对比 `dsDelta`。
- **当前治理流**：`GovernanceService`（`packages/core/src/governance/service.ts`）维护 `proposals.json` 的 `Proposed → Accepted/Rejected` 审批流与 `exceptions.json` 复现提醒。

## 约束与设计理由

- 外部引用的设计体系快照必须保持只读与不可变，防止项目修改意外污染公共体系。
- DTCG Token 别名解析必须保证无断链、无循环引用（`validateDtcgAliases`）。

## 变更与运维（含已知缺口）

- 关键测试：`packages/core/tests/ds-transaction.test.ts`、`packages/core/tests/trash-lifecycle.test.ts`、`packages/core/tests/draft-lifecycle-v2.test.ts`、`packages/core/tests/audit-and-governance.test.ts`。
- **已知缺口**：当前 Worktree 改稿、三路合并、Diff 对比与企业级提案审批流为早期团队协作假设引入，在单人设计工作流下复杂度过高；静态 `analyzer.ts` 无法检查真实渲染质量与 AI Slop。以上已在 `.rivo/issues/linear-studio-reset/` 中立项重构。

## 演进来源

- `2026-11-core-and-ds-foundation` 独立版本化设计体系与确定性内核原语（2026-11）：[归档](../archived/2026-11-core-and-ds-foundation/)
- `2026-12-draft-isolation-and-prompt-first` 独立资产改稿、三档权限与 Prompt-First 体验（2026-12）：[归档](../archived/2026-12-draft-isolation-and-prompt-first/)
