# Murasaki 个人设计工程化工作室重构：任务清单

依据：[plan.md](plan.md)（定稿 v1.0）、[test-plan.md](test-plan.md)（定稿 v1.0）

| 任务 | 对应模块 | 核心交付 | 覆盖用例 | 状态 |
| --- | --- | --- | --- | --- |
| T1 | M1、M6 | 清理 `DraftService`/`semantic-merge`/`diff-service`/`GovernanceService`/`VariationService`；扩展设计体系与画布 Schema；实现 `TimelineService` 与单工作区化 Core 服务 | TC-01..06, TC-16..19, TC-21 | done |
| T2 | M2 | 替换旧 `AuditService`/`analyzer.ts` 为基于 Playwright 的 `PageCheckService`（`floor`/`reflex`/`delta` 三层事实） | TC-07..09 | done |
| T3 | M3、M1 | 更新 `sandbox-guard`（`murasaki_commit` 强制内联确认）、驱动层原生 Subagent 分类、`AcpSessionManager` 单工作区与自动快照、`skill-injector`、`@murasaki/mcp`、`@murasaki/cli` | TC-10..12, TC-20 | done |
| T4 | M4 | 重构 `@murasaki/skills` 为 10 个设计工程化技能（含 `using-murasaki`、`design-revise`、UAT 门禁与审美基线） | TC-13 | done |
| T5 | M5、M6 | 升级 `apps/workbench`（移除 `ReviewDiffView`/改稿切换器；新增 `TimelineDrawer`、画布选择组与提交栏、`ChatTimeline` Subagent 卡片、新版 `DesignSystemView`、i18n 与 `GLOSSARY.md`） | TC-14..16（含人工验收） | done |
| T6 | 全部 | 更新并补齐单测与集成测试，跑通全量 `pnpm check`（build + typecheck + lint + test） | TC-01..21 | done |

## 验证结果

- `pnpm build`: 5/5 工作区包构建通过（`@murasaki/core`、`@murasaki/skills`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/workbench`）
- `pnpm typecheck`: 5/5 包及测试配置 0 错误
- `pnpm lint`: Biome 检查 0 错误、0 警告
- `pnpm test`: 15/15 测试文件、42/42 测试用例全部通过

## 人工验收节点

- 自动化验证已全部通过，待你在 Workbench 桌面端验收画布选择组、时间轴回退、Subagent 卡片与设计体系视图（TC-14、TC-15）。
