# 多 App、共享包与可扩展设计体系测试方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v1.0 |
| 依据 | `.rivo/issues/multi-app-and-ds/decisions.md`、`.rivo/issues/multi-app-and-ds/plan.md`（定稿 v1.0） |
| 环境与数据前提 | 本地 Vitest 单元/集成测试环境（临时 `homeDir` 沙箱，不污染 `~/.murasaki`）；Electron Workbench 通过 `typecheck` + `build` + 人工验收验证；沙箱内禁用 `127.0.0.1` 端口监听，HTTP 服务相关逻辑测模块解析函数与路由处理器 |

## 测试分层与平台约定

- **静态检查与单元测试（Vitest）**：覆盖 Schema 校验边界、App 增删改校验、动态 `collections` 解析与合并、全显式 by App DS 过滤、`getCompatibleShellsForFrame` 壳层过滤（含 `watchos` / `responsive`）、`@packages/*` 路径解析、页面树分组与单 App 展平逻辑。
- **集成测试（Vitest + 真实临时文件系统）**：覆盖 `ProjectService` 初始化 Monorepo 模板、`createApp`/`updateApp`/`deleteApp` 与 `canvas.json` 联动、`unbindDesignSystem` 清理 App 显式引用、`resolveWorkspaceDesignSystem` 多本地 `design-systems/<dsId>/` + 外部 DS 显式绑定解析与 `sourceLabel`、`PreviewServer` 按 `?appId` 生成隔离 Token CSS、`CanvasService.listModules` 扫描 `apps/*/src/**`。
- **端到端与人工验收**：本地启动 Workbench，验证跨端同画布连线、不同 App 帧全屏外壳自动切换、项目设置「应用与目标端」交互、自定义 collection 展示、Watch 壳层视觉效果，以及旧工作区迁移后正常打开。

## 功能测试矩阵

### M1：Monorepo 项目模型与 App 管理

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-01 | 初始化新项目生成 Monorepo 结构 | 空临时 `homeDir` | 调用 `ProjectService.init({ id: "health-suite", name: "健康套件" })` | 生成 `workspace.json`（含 `apps: [{ id: "main", ..., designSystems: [] }]`）、`apps/main/src/pages/HomePage.tsx`、`packages/`、`canvas.json`（帧 `appId === "main"` 且 `file` 指向 `apps/main/...`） | P0 | 集成 |
| TC-02 | 创建新 App 并配置目标端 | 已初始化项目 | 调用 `createApp(id, { id: "watch", name: "手表端", targets: ["watchos"] })` | `workspace.json#apps` 新增 `watch` 条目（`designSystems: []`）；磁盘创建 `apps/watch/src/pages/`；返回更新后的 `ProjectSummary` | P0 | 集成 |
| TC-03 | 创建重复或非法 App ID | 已有 `id: "watch"` | 调用 `createApp` 传入 `id: "watch"` 或 `id: "Watch_1"` | 抛出校验错误，`workspace.json` 内容与磁盘目录均无变更 | P0 | 单元 |
| TC-04 | 更新 App 目标端与显式 DS 绑定 | 项目已绑定外部 DS `ds-a` 与本地 DS `local-watch` | 调用 `updateApp(id, "watch", { targets: ["watchos"], designSystems: ["local-watch"] })` | `workspace.json` 中 `watch.designSystems` 等于 `["local-watch"]`；若传入不存在的 DS ID 则抛错拒绝 | P0 | 集成 |
| TC-05 | 删除 App 与禁止删除最后一个 App | 项目有 `main` 和 `watch`，`canvas.json` 有帧归属 `watch` | 先删 `watch`，再尝试删 `main` | 删 `watch` 成功且 `canvas.json` 中原 `watch` 帧/页的 `appId` 被清除为 `undefined`；再删 `main` 时抛出「至少保留一个应用」错误 | P0 | 集成 |
| TC-06 | `@packages/*` 共享模块路径解析 | `packages/workout/index.ts` 与 `apps/watch/src/pages/Run.tsx` 存在 | 预览编译器解析 `@packages/workout` | 正确解析到 `<workspace>/packages/workout/index.ts`，路径越界（`@packages/../../etc`）被拒绝 | P0 | 单元 |

### M2：跨端画布与 by App 目标端/外壳/Token 隔离

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-07 | 同一画布页跨端摆放与连线 | `canvas.json` 含跨端页（`appId: undefined`） | 放入 `f1 (appId: "watch", 198×242)`、`f2 (appId: "ios", 393×852)` 及 `edge(f1 -> f2)`，通过 `CanvasDocumentSchema.parse` 并保存加载 | 校验通过，加载后 `edges` 完整保留，`f1.appId === "watch"`、`f2.appId === "ios"` | P0 | 单元 |
| TC-08 | `watchos` 与 `responsive` 外壳过滤 | `watch` App 目标为 `["watchos"]`，`deck` App 目标为 `["responsive"]` | 分别调用 `getCompatibleShellsForFrame` | `watch` 帧返回 `["none", "watchos"]`；`deck` 帧仅返回 `["none"]`；`getShellOuterDimensions(198, 242, "watchos")` 返回正数外框尺寸 | P0 | 单元 |
| TC-09 | 跨端页与单端页的 `appId` 继承优先级 | 单端页 `page.appId = "web"`，帧 A 未设 `appId`，跨端页帧 B 显式设 `appId = "watch"` | 计算帧的有效 `appId` 与可用壳层 | 帧 A 继承 `"web"` 并使用 `web.targets`；帧 B 使用 `"watch"` 并使用 `watch.targets` | P0 | 单元 |
| TC-10 | DS 资产全屏禁用外壳（回归守卫） | 当前聚焦帧为 DS 资产（`page.startsWith("__ds_")`） | 进入全屏聚焦预览 | 外壳选择器不渲染，生效外壳恒为 `"none"` | P0 | 人工 |
| TC-24 | 跨端同画布页按 `?appId` 隔离 Token CSS（含未绑定 App） | `web` App 绑定 `ds-web`（主色 `#2563eb`），`watch` App 绑定 `local-watch`（主色 `#10b981`），`blank` App 的 `designSystems: []` | 分别生成 `?appId=web`、`?appId=watch`、`?appId=blank` 的 Token CSS 输出 | `web` 含 `#2563eb` 不含 `#10b981`；`watch` 含 `#10b981` 不含 `#2563eb`；`blank` 返回空 Token CSS（无隐式继承） | P0 | 集成 |

### M3：多本地 DS（`design-systems/`）与动态 `collections`

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-11 | 扫描多个本地 `design-systems/<dsId>/` | 工作区存在 `design-systems/brand-web/` 与 `design-systems/brand-watch/` | 调用 `resolveWorkspaceDesignSystem({ workspaceDir })`（不传 `appId` 的项目总览模式） | `sources` 包含两套本地 DS，`localDesignSystems.length === 2`，各自 `sourceLabel` 为 `ds.json` 的 `name`（非原始 ID） | P0 | 集成 |
| TC-12 | 自定义 `collections` 完整解析与校验 | DS 的 `ds.json` 声明自定义 collection `{ id: "illustrations", name: "插画" }`，且存在 `collections/illustrations/hero.json` | 调用 `DesignSystemService.validate` 与 `resolveWorkspaceDesignSystem` | 校验通过；`snapshot.collections` 包含 `illustrations`；`snapshot.assets` 包含 `hero` 且 `collectionId === "illustrations"` | P0 | 集成 |
| TC-13 | 自定义 collection 引用缺失 specimen 文件 | `collections/illustrations/broken.json` 的 `specimen.file` 指向不存在文件 | 调用 `DesignSystemService.validate` | 返回 `valid: false`，`issues` 包含对应 `broken.specimen.file` 缺失条目 | P1 | 集成 |
| TC-14 | App 全显式 DS 绑定（无隐式继承） | 项目有外部 DS `core-ui` + 本地 `watch-ui`，`watch` App 绑定 `["watch-ui"]`，`plain` App 绑定 `[]` | 分别调用 `resolveWorkspaceDesignSystem({ workspaceDir, appId: "watch" })` 与 `appId: "plain"` | `watch` 仅含 `watch-ui` 的 tokens 与 assets；`plain` 的 `sources` 为空且 `tokens` 为 `{}`（本地 `watch-ui` 与外部 `core-ui` 均不自动生效） | P0 | 集成 |

### M4：页面树与项目设置 UI

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-15 | 页面树多 App 分组与单 App 自动展平 | 场景 A：`apps.length === 1`；场景 B：`apps.length === 2` 且含 1 个跨端页 | 渲染 `CanvasPageTreeMenu` | 场景 A 上半区直接平铺页面无 App 折叠头；场景 B 顶部展示跨端页，下方按两个 App 折叠分组展示 | P0 | 单元/人工 |
| TC-16 | DS 徽标显示可读名称且单 DS 隐藏 | 场景 A：1 套 DS（`id: "ds-a8dc1"`, `name: "affectUI"`）；场景 B：2 套 DS | 渲染 `CanvasPageTreeMenu` | 场景 A 资产行不渲染来源徽标；场景 B 资产行徽标文本为 `"affectUI"` 而非 `"ds-a8dc1..."` | P0 | 单元/人工 |
| TC-17 | 项目设置「应用与目标端」完整交互 | 打开项目设置弹窗 | 新建 Watch App → 勾选 `watchos` → 显式勾选 DS → 返回画布切到 Watch 帧全屏 | 设置即时生效，全屏壳层仅出现「无边框」与「Apple Watch」，无溢出或报错 | P0 | 人工 |

### M5：AI 技能与上下文规约

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-18 | AI Prompt 注入激活 App 与拆 Frame 规约 | 项目有 `web`、`watch` 两个 App，当前激活 `watch` | 调用 `buildAcpPrompt` 与 `materializeProviderSkills` | 生成的 Prompt 包含当前激活 App（`watch`、`targets: ["watchos"]`、`designSystems`）与全量 App 列表；物化的 `AGENTS.md` 与 `design-craft/SKILL.md` 包含「禁止单 TSX 内用 state 切整页，必须拆独立 Frame」与 `apps/` / `packages/` / `design-systems/` 规约 | P0 | 单元 |

## 老功能影响面与回归范围

| 用例编号 | 受影响的老功能 | 波及原因（关联底层改动） | 检查要点 | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- |
| TC-19 | 外部 DS 绑定 / 版本升级预览 / 解绑（含清理 App 显式引用） | `ProjectManifestSchema` 移除单数 `designSystem` 并新增 `apps[]` | `bindDesignSystem` / `previewUpgrade` / `upgradeDesignSystem` 原子提交且不破坏 `apps[]`；`unbindDesignSystem` 同步从 `apps[].designSystems` 剔除已解绑 ID（清空后保持 `[]`，不隐式继承其他 DS） | P0 | 集成 |
| TC-20 | 本地已有工作区一次性迁移后打开 | 完成后将 `~/.murasaki/workspaces/` 下旧项目迁至新 Monorepo 结构 | 迁移后 `workspace.json` 与 `canvas.json` 通过 Schema 校验，页面与本地 DS 均可正常加载 | P0 | 人工 |
| TC-21 | 画布评论停靠、缩放补偿与自动暂停动效 | `CanvasPreviewView` 调整页面树数据源与 `appTargets` 查找逻辑 | 评论气泡跟随、离视口停靠右侧、hover 展开与自动暂停动效全部保持正常 | P1 | 人工 |
| TC-22 | Token 多格式导出（CSS / Tailwind / DTCG / SwiftUI / Compose） | `resolver.ts` 改为扫描 `design-systems/<dsId>/` 与动态 `collections` | 导出 5 种格式均返回非空合法代码，弹窗无横向溢出 | P1 | 集成/人工 |
| TC-23 | 静态工程导出（`static-exporter.ts`）与 `page-check` | `src/pages/` 路径迁移至 `apps/<appId>/src/pages/` 且新增 `packages/` | 导出产物能解析 `apps/` 与 `packages/`；`page-check` 能识别 `apps/*/src/pages/` 下的改动文件 | P1 | 集成 |

## 不测范围与已知限制

- 不测 Electron 进程内真实本地 HTTP 端口启动（当前沙箱限制 `127.0.0.1` 监听权限 `EPERM`），改用模块解析与样式生成单测 + 人工启动桌面端验收。
- 不测跨 iframe 运行时共享内存状态（明确不在本期范围内）。

## 修订记录

| 版本 | 日期 | 改动与理由 |
| --- | --- | --- |
| 定稿 v1.0 | 2026-12-17 | 对齐全显式 DS 绑定（TC-01/02/04/14/19/24）及旧目录一次性迁移验证（TC-20） |
| 草稿 v0.2 | 2026-12-17 | 根据对抗性审阅新增 TC-24 并补齐 TC-19 级联清理断言 |
| 草稿 v0.1 | 2026-12-17 | 初版测试方案 |
