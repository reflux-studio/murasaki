# Murasaki 单一工作区架构收敛与历史债务清零：验证报告

- **需求目录**：`.rivo/issues/unified-workspace-convergence/`
- **方案依据**：[plan.md](../plan.md)（定稿 v1.0）、[test-plan.md](../test-plan.md)（定稿 v1.0）、[task.md](../task.md)
- **基线提交**：`70cfff2`（`main` 分支）
- **验证日期**：2026-12-21

## 1. 各层自动检查结果

| 检查层级 | 实际执行命令 | 结果 | 关键数据 |
| --- | --- | --- | --- |
| 依赖锁文件校验 | `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` | 通过（退出码 0） | `source-map-js` 直接依赖已从 `packages/core` 移除且锁文件同步 |
| 全仓构建 | `pnpm build`（包含于 `pnpm check`） | 通过（退出码 0） | 5/5 包构建通过（`@murasaki/core`、`@murasaki/skills`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/workbench` `electron-vite build`） |
| 全仓类型检查 | `pnpm typecheck`（包含于 `pnpm check`） | 通过（退出码 0） | 含 `packages/core/tsconfig.runtime.json`（`preview-bridge.ts`、`ds-language-board.tsx`、`murasaki-runtime.tsx`）与全部测试文件 0 错 |
| 全仓规范检查 | `pnpm lint`（包含于 `pnpm check`） | 通过（退出码 0） | Biome `Checked 209 files`，0 error、0 warning |
| 全仓自动测试 | `pnpm test`（包含于 `pnpm check`） | 通过（退出码 0） | **28 个测试文件、114 个测试 100% 通过**（耗时 `73.98s`，含真实 SQLite/Git/FS、Fake CLI 4 驱动与无头 Chromium E2E） |

## 2. 测试用例覆盖核对（`TC-01..TC-26`）

| 范围 | 对应测试文件 | 状态 |
| --- | --- | --- |
| `TC-01`、`TC-02`、`TC-08`、`TC-09`、`TC-10` | `packages/core/tests/multi-app-and-ds.test.ts`、`packages/core/tests/runtime-engine.test.ts`、`packages/mcp/tests/mcp-server.test.ts` | ✅ 通过 |
| `TC-03`、`TC-05`、`TC-23`（ACP 4 驱动） | `packages/core/tests/state-db.test.ts`、`packages/core/tests/acp-e2e-integration.test.ts`、`packages/core/tests/agent-drivers.test.ts` | ✅ 通过 |
| `TC-04`（27 禁用符号零残留门禁） | `packages/core/tests/zero-residue-gate.test.ts` | ✅ 通过 |
| `TC-06`、`TC-07`、`TC-21` | `packages/core/tests/ds-transaction.test.ts`、`packages/core/tests/local-ds-release.test.ts` | ✅ 通过 |
| `TC-11`、`TC-20`、`TC-24` | `packages/core/tests/timeline.test.ts`、`packages/core/tests/trash-lifecycle.test.ts`、`packages/core/tests/page-check.test.ts`、`packages/core/tests/runtime-engine.test.ts` | ✅ 通过 |
| `TC-12a`、`TC-12b`、`TC-13a`、`TC-13b`、`TC-14` | `packages/core/tests/runtime-engine.test.ts`、`packages/core/tests/runtime-preview.test.ts` | ✅ 通过 |
| `TC-15`（真实 `PreviewRuntimeManager` + `WorkspaceWatcher`） | `apps/workbench/tests/workspace-watcher.test.ts` | ✅ 通过 |
| `TC-16`、`TC-17` | `packages/core/tests/runtime-ds-board-bridge.test.ts`、`apps/workbench/tests/canvas-page-tree.test.ts`、`apps/workbench/tests/sandbox-props-sync.test.ts` | ✅ 通过 |
| `TC-18`（15 MCP 工具 + 10 Skills + Prompt） | `packages/mcp/tests/mcp-server.test.ts`、`packages/core/tests/skill-injector.test.ts` | ✅ 通过 |
| `TC-19`（异构迁移器双次幂等 + Chromium 渲染） | `packages/core/tests/home-migrator.test.ts` | ✅ 通过 |
| `TC-22`、`TC-23`（Workbench Store & 11 外壳） | `apps/workbench/tests/device-viewport-frame.test.ts`、`apps/workbench/tests/acp-store.test.ts`、`apps/workbench/tests/i18n.test.ts` | ✅ 通过 |
| `TC-25`（30 CLI 子命令 + Benchmark） | `packages/cli/tests/ds-lifecycle.test.ts`、`packages/cli/tests/phase1-e2e-loop.test.ts` | ✅ 通过 |
| `TC-26`（本机迁移演练与桌面端 UAT） | 自动化迁移核验已通过（见第 3 节）；Electron 桌面交互待用户验收 | ⏳ 待桌面验收 |

## 3. 本机 `/Users/suziming/.murasaki/` 备份与无损迁移实测

- **物理备份**：已完整备份至 `/Users/suziming/.murasaki.backup-before-convergence/`（体积 `517M`，仅排除可重建的 `runtime/esm-runtime`）。
- **二次幂等执行**：
  - 第 1 次：`migratedStoreSnapshots: ["ds-a8dc16@0.1.0"]`、`migratedDesignSystems: ["ds-a8dc16"]`、`migratedTrashedWorkspaces: ["p-29d263"]`、4 个外置 Git 重命名、规范化 `p-c9a1c1` 与 `p-32b053/local`、迁移 `state/murasaki.db`、清除全部 5 个废弃目录（`design-systems`、`store`、`review-worktrees`、`.trash/projects`、`runtime/workspace-ds`）。
  - 第 2 次：全部迁移数组均为空 `[]`，验证完全幂等。
- **资产与数据核对**：
  - `WorkspaceService.list({ trashed: "all" })` 正常返回全部 6 个工作区（5 个活跃：`p-c9a1c1`、`ds-a8dc16`、`saas-app-demo`、`p-32b053`、`event-poster-demo` + 1 个回收站：`p-29d263`），全部 `diagnostic: null`。
  - `affectUI`（`ds-a8dc16`）本地与全局 Registry `0.1.0` 快照均通过 `validateDesignSystemDir`（`0` issues，`313` 个资产文件，`254` 个 DTCG Token）；`p-32b053/design-systems/local` 通过 `validateDesignSystemDir`（`0` issues，`8` 个资产文件）。
  - `state/murasaki.db`：`agent_sessions=5`、`agent_threads=5`、`agent_messages=60`、`agent_provider_threads=5`、`comment_threads=3`、`comment_messages=3`（评论消息与附件零丢失）；`state/attachments/` 与 4 张 `runtime/previews/*.jpg` 完好保留。
- **真实 Chrome 无头渲染核验**：
  - `ds-a8dc16` 内置 `<DsLanguageBoard />`（`colors` 页）：`[data-ds-language-board]` 正常渲染，0 报错、0 个 404；
  - `ds-a8dc16` `ButtonSpecimen`（`code/react/specimens/button.tsx`）：`errCount=0`、`textLen=133`，0 报错、0 个 404；
  - `p-32b053` `PaperInkSpecimens`（跨目录相对导入已自动改写指向 `apps/main/src/...`）：`errCount=0`，0 报错、0 个 404。

## 4. 独立代码审阅汇总

- T1 单项审阅：[t1-a.md](../reviews/t1-a.md)（复核通过）、[t1-b.md](../reviews/t1-b.md)（复核通过）
- T2 单项审阅：[t2-a.md](../reviews/t2-a.md)（复核通过）、[t2-b.md](../reviews/t2-b.md)（复核通过）
- 全仓整体审阅：[final-1-a.md](../reviews/final-1-a.md)（复核通过，0 P0 / 0 P1）、[final-1-b.md](../reviews/final-1-b.md)（通过，原 2 项 P1 已同步闭环）

## 5. 未覆盖范围与待人工验收项

- Electron 真实窗口拖拽、视觉过渡动效、键盘 `Esc` 逐级退出与真实线上大模型对话归入桌面端人工验收（`TC-26`）。
- 知识库 `.rivo/knowledge/*.md` 待用户最终验收通过后随 `knowledge-management` 阶段一并更新并归档本期需求目录。
