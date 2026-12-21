# 多 App、共享包与可扩展设计体系技术方案审阅

- 被审对象：`.rivo/issues/multi-app-and-ds/plan.md`（草稿 v0.1 → 修订为草稿 v0.2）
- 结论：通过（初审发现 2 项 P0、1 项 P1，均已在 v0.2 修复并复核通过）

## 复述
本期将 Murasaki 工作区重构为「唯一 `canvas.json` + Monorepo（`apps/`、`packages/`、`design-systems/`）」：代码与端配置按 App 拆分，画布保持统一以支持跨端连线；`targets` 迁入 `workspace.json#apps[]` 并补齐 `watchos` 与 `responsive`；设计体系核心层全面打通动态 `collections` 与多本地 `design-systems/<dsId>/` 并修复页面树名称展示；AI 技能补齐拆 Frame 硬规约与激活 App 上下文注入。最脆弱的假设是用户磁盘残留旧格式测试项目。

## 问题

| 编号 | 级别 | 位置 | 证据与后果 | 建议 |
| --- | --- | --- | --- | --- |
| R1 | P0 | 关键设计与契约 §3 `project/service.ts` | `updateApp` 校验 `app.designSystems` 必须存在于项目 DS 池，但 `unbindDesignSystem` 未声明同步清理 `apps[].designSystems` 中的悬空引用；解绑外部 DS 后，后续编辑该 App 会触发校验失败或解析异常 | 在 `unbindDesignSystem` 中同步移除 `apps[].designSystems` 的已解绑 ID，数组为空时重置为 `undefined` 回退默认继承 |
| R2 | P0 | 关键设计与契约 §3 `preview-server.ts` & §4 `CanvasPreviewView` | 方案允许同画布跨端页并排展示不同 App 帧，且支持 App 级 DS 覆盖，但未规定预览服务按 `appId` 隔离 Token CSS；若仍共用单一 `/__murasaki/tokens.css`，Watch 帧会错误渲染 Web 端的 Token | Frame 预览入口与 `/__murasaki/tokens.css` 支持 `?appId=<appId>` 参数，按 `resolveWorkspaceDesignSystem({ workspaceDir, appId })` 输出各自生效的 CSS 变量 |
| R3 | P1 | 关键设计与契约 §3 | `audit/page-check-service.ts` 与 `audit/slop-rules.ts` 当前硬编码了 `src/pages/` 与 `design-system/code`，v0.1 方案未列出这两处同步更新 | 在 §3 补齐 `audit/` 路径更新契约，与测试方案 TC-23 对齐 |

## 复核结论（针对 v0.2）
- R1：已在 `plan.md` §3 `project/service.ts` 与「关键假设与风险 §风险 3」补齐 `unbindDesignSystem` 级联清理逻辑。
- R2：已在 `plan.md` 整体设计、§3 `preview-server.ts` 与 §4 `CanvasPreviewView` 补齐 `?appId=<appId>` Token CSS 隔离机制。
- R3：已在 `plan.md` §3 补齐 `audit/page-check-service.ts` 与 `audit/slop-rules.ts` 路径迁移说明。
- 无遗留 P0/P1，结论：**通过**。

## 检查范围与限制
核对了 `decisions.md`、`packages/core/src/schemas/*`、`packages/core/src/design-system/*`、`packages/core/src/workbench/canvas-service.ts`、`apps/workbench/src/shared/ipc-types.ts`。未逐行审查 `preview-server.ts` 全文 1300 行，实施时需对照实际路由前缀落地 `?appId` 参数。
