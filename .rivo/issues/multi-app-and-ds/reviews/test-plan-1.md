# 多 App、共享包与可扩展设计体系测试方案审阅

- 被审对象：`.rivo/issues/multi-app-and-ds/test-plan.md`（草稿 v0.1 → 修订为草稿 v0.2）
- 结论：通过（初审发现 2 项 P0，均已在 v0.2 修复并复核通过）

## 覆盖与影响面核对
覆盖 5 个核心模块（Monorepo 与 App 管理、跨端画布与外壳/Token 隔离、多本地 DS 与动态 `collections`、页面树与项目设置 UI、AI 技能规约）及 5 项存量回归面（外部 DS 绑定升级解绑、旧格式工作区容错打开、画布评论与自动暂停、Token 多格式导出、静态导出与 `page-check`）。

## 问题

| 编号 | 级别 | 位置或用例 | 证据与后果 | 建议 |
| --- | --- | --- | --- | --- |
| T1 | P0 | 功能测试矩阵 M2 | 缺少跨端同画布页上不同 App 覆盖不同 DS 时 Token CSS 隔离的用例；若预览服务漏传 `?appId`，跨端页面会出现样式串味且单测无法捕获 | 新增 `TC-24`，断言 `?appId=web` 与 `?appId=watch` 各自仅包含对应 DS Token |
| T2 | P0 | 回归范围 TC-19 | `TC-19` 未覆盖解绑外部 DS 时对 `apps[].designSystems` 悬空引用的级联清理，可能放过解绑后编辑 App 报错的回归缺陷 | 在 `TC-19` 中补充 `unbindDesignSystem` 清理 `apps[].designSystems` 并重置空数组为 `undefined` 的断言 |

## 复核结论（针对 v0.2）
- T1：已在 M2 新增 `TC-24`（P0，集成层），断言明确可自动化。
- T2：已在 `TC-19` 补齐 `unbindDesignSystem` 级联清理断言。
- 无遗留 P0，分层合理，结论：**通过**。

## 检查范围与限制
核对了 `decisions.md` 与 `plan.md`（v0.2）全部模块、契约与最脆弱假设。因沙箱禁止 `127.0.0.1` 端口监听，HTTP 服务层以模块解析/样式生成函数级集成测试 + 人工验收覆盖。
