# Murasaki 单一工作区架构收敛与历史债务清零：决定记录

依据：2026-12-17 架构审阅与模型收敛讨论；基线提交 `70cfff2`；项目知识库 `.rivo/knowledge/`（2026-12-17 更新版）；承接并替代归档需求 [2026-12-unified-canvas-ux-reset](../../archived/2026-12-unified-canvas-ux-reset/decisions.md) 与 [2026-12-multi-app-and-ds](../../archived/2026-12-multi-app-and-ds/decisions.md)。

## 范围

| ID | 模块 | 交付结果 | 涉及系统 | 依赖 |
| --- | --- | --- | --- | --- |
| F1 | 顶层唯一 `Workspace` 模型与历史死代码清零 | 废除顶层 `Project vs DesignSystem` 二元实体与 `~/.murasaki/design-systems/` 工作区目录，统一为唯一 `~/.murasaki/workspaces/<workspaceId>/` 容器（纯设计体系即 `apps: []` + `design-systems/<dsId>/`）；连根清除全仓 `580+` 处 `draftId` / `draftKey` / `BASELINE_DRAFT_ID`、`44` 处 `permissionMode`、`ds-sync-service.ts` 及 SQLite 草稿复合键 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`apps/workbench` | 共同约束 |
| F2 | 唯一只读 SemVer DS Registry 与同构资产模型 | 废除 `git tag`、`ds.json#currentVersion` 与旧 `~/.murasaki/store/ds/`，发版与消费统一收敛至 `~/.murasaki/registry/design-systems/<dsId>/<semver>/`；任意工作区下的 `design-systems/<dsId>/` 均可按 `<dsId>` 独立发布并支持静默版本检测；资产集合统一为单一 `DesignAssetSchema`（完整保留 `props / slots / usage / a11y / motion` 元数据），打通 `murasaki_ds_query` | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` | F1 |
| F3 | 零工具模型、文件即起名事实源与主线程定稿 | 移除 `UtilityModelCompleter`、`SummaryGeneratorService` LLM 接口、`murasaki:utility:deriveMeta` 与 `utilityAdapterId` 设置；新建工作区以不可变 `ws-<hex>` 目录 `0ms` 落盘绑定 `cwd`，主 Agent 首轮编辑 `workspace.json` 时同步更新显示名 `name`；定稿与发版仅保留主线程 MCP（带内联确认）与 UI 侧确定性结构化 Diff | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/skills`、`apps/workbench` | F1、F2 |
| F4 | Dev React 预览运行时、内存编译源码注入、单一 Watcher 与 Bridge TS 化 | 预览运行时切换为 React 19 `development` 构建；`preview-server.ts` 在内存转译流注入 `data-murasaki-source="file:line:col"`（磁盘源码零侵入），移除 `source-map-js` 栈反查；删除 `preview-server.ts` 内部第二套 `fs.watch` 与 SSE，由主进程 `WorkspaceWatcher` 唯一驱动缓存失效与 IPC Delta；显式暴露 Token / Tailwind / Manifest 编译错误；将 `source-resolver.ts` 内 1400 行裸字符串脚本迁入 `runtime-src/` 正规 TypeScript 编译 | `@murasaki/core`、`apps/workbench` | F1 |
| F5 | 设计语言固定容器同构、交互体验补齐与技能对齐 | 落实设计体系“基础规范 JSON 固定容器渲染 + 扩展集合自由 JSX 画板”双层契约；补齐冷启动缓存封面占位、检视 `Alt` 间距红线与父子层级快捷键、专注预览（保留可折叠聊天栏）与纯净演示切换、`flows.json` Spotlight + 引导气泡 Tour 步进；对齐 `@murasaki/skills` 与 `AGENTS.md`（清理过期的 `main/` 目录描述） | `@murasaki/core`、`@murasaki/skills`、`apps/workbench` | F1、F2、F4 |
| F6 | 全量校验收口与本地 `~/.murasaki/` 存量数据无损迁移 | 全仓通过 `pnpm check`（`build` + `typecheck` + `biome check` + `vitest run`）；一次性将本地 `affectUI`（`ds-a8dc16` 全部 307 项资产与 `0.1.0` 快照）及 4 个工作区（含 `p-c9a1c1`）无损迁移至新结构，清理残留 `review-worktrees/` 与 `store/ds/` | 全仓、`~/.murasaki/` | F1~F5 |

不做的事：

- 在内核或后台单独配置、唤醒第二个“轻量工具模型”生成标题、提交说明或发版日志（用户，2026-12-17）
- 维护顶层独立的 `DesignSystem` 工作区类型、独立 IPC 族或前端 `workspaceMode: "design-system"` 状态分支（用户，2026-12-17）
- 在工作区内使用 `git tag` 或在 `ds.json` 中维护本地 `currentVersion / releases` 字段（用户，2026-12-16/17）
- 代码层保留旧目录结构（`projects/`、`design-systems/` 顶层工作区、单数 `design-system/`、`store/ds/`、`draftId`）的长期双轨兼容壳（用户，2026-12-17）
- 向磁盘上的用户 TSX 源码或静态 HTML 导出产物写入 `data-murasaki-source` 属性（仅限预览服务内存转译响应流）（用户，2026-12-17）

## 决定

### 共同约束

- **不可破坏的核心能力**：Prompt-First 首页秒开创建、统一跨端无限画布（`canvas.json` 跨端连线 + `apps[]` 全显式 DS 绑定 + 11 种设备外壳含 `watchos` / `macos-inset`）、`murasaki-ui-sdk` 零 `node_modules` 实时预览与静态 HTML 导出、画布活态交互与人工介入自动定格、评论防穿透与元素锚点实时跟随/越界停靠、富媒体附件回显、多 Harness 接入（Claude CLI / Codex / Pi / ACP）、外置 `.git` 线性时间轴与自动快照回退。
- **确定性内核与错误早暴露红线**：内核服务与 MCP 工具保持 100% 确定性，绝不反向调用 LLM；Manifest、DTCG Token 与 Tailwind CSS 解析/编译失败必须将明确错误抛回预览帧与页面体检传感器，严禁 `catch` 静默返回空样式掩盖故障。
- **存量资产零丢失验收标准**：本地 `~/.murasaki/` 迁移完成后，`affectUI`（`ds-a8dc16`）全部 307 个资产条目、254 个 Token 及引用它的 `p-c9a1c1` 工作区必须无需手工修补即可正常打开、渲染、检索与发版；全仓 `pnpm check` 零错误零警告。

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D1 | 彻底废除顶层 `DesignSystem` 工作区实体与 `AssetKind` 二分法，全系统唯一保留 `Workspace` 容器（`~/.murasaki/workspaces/<workspaceId>/`，外置 Git `git-stores/<workspaceId>.git`）；纯设计体系工作区即 `apps: []` + `design-systems/<dsId>/` | 用户，2026-12-17；见 [ADR-001](adr/001-unified-workspace-and-global-ds-registry.md) | 无 |
| D2 | 彻底删除全仓残留的 `draftId` / `draftKey` / `BASELINE_DRAFT_ID` / `readOnlyBaseline`、`permissionMode` 三态权限代码以及废弃的 `DesignSystemEditorService`（`ds-sync-service.ts`），所有会话、评论与 SQLite 表统一以单一 `workspaceId`（及 `threadId`）索引 | 用户，2026-12-17 | D1 |
| D3 | 废除 `~/.murasaki/store/ds/`、`git tag` 与 `ds.json` 版本字段；任意工作区下的 `design-systems/<dsId>/` 统一发布不可变 SemVer 快照至唯一全局目录 `~/.murasaki/registry/design-systems/<dsId>/<semver>/`，`WorkspaceService`、`resolver.ts`、`murasaki_ds_query` 与设置面板共用该唯一事实源 | 用户，2026-12-17；见 [ADR-001](adr/001-unified-workspace-and-global-ds-registry.md) | D1 |
| D4 | 设计体系资产集合层（默认 `组件 / 页面模式 / 参考页 / 动效` 及 `ds.json#collections` 自定义分组）统一收敛为单一 `DesignAssetSchema`（保留 `props / slots / triggers / usage / motion / responsive / keyboard / a11y` 等可选元数据字段），移除四套平行资产 Schema 与重复转换逻辑 | 用户，2026-12-17 | D1、D3 |
| D5 | 彻底砍掉全部工具模型抽象（移除 `SummaryGeneratorService` LLM 回调、`murasaki:utility:deriveMeta` 与 `utilityAdapterId` 设置）；新建工作区以固定 `ws-<6hex>` 目录 `0ms` 秒开绑定 `cwd`，由主 Agent 在首轮初始化/更新 `workspace.json` 时顺手写入提炼后的 `name`，依赖 `WorkspaceWatcher` 自动刷新界面标题 | 用户，2026-12-17；见 [ADR-002](adr/002-zero-utility-model-and-file-ssot-naming.md) | D1 |
| D6 | 时间轴定稿与设计体系发版说明不再走工具模型：AI 侧仅由主线程通过 `murasaki_commit` / `murasaki_ds_publish`（强制内联确认）提交语义摘要；UI 手动定稿/发版由确定性 Token/Asset/Canvas Diff 直接生成结构化变更清单 | 用户，2026-12-17；见 [ADR-002](adr/002-zero-utility-model-and-file-ssot-naming.md) | D3、D5 |
| D7 | 预览 ESM 运行时切换为 React 19 `development` 构建以输出可读运行时错误与真实组件名；源码行列定位采用 `preview-server.ts` 内存编译流注入 `data-murasaki-source="file:line:col"`（磁盘文件与静态导出零注入），不引入 `bippy` 并移除 `source-map-js` 栈反查 | 用户，2026-12-17；见 [ADR-003](adr/003-dev-react-runtime-and-in-memory-source-injection.md) | 无 |
| D8 | 移除 `preview-server.ts` 内部的第二套 `fs.watch`、350ms 防抖与 SSE `/__murasaki/events`，统一由 Electron 主进程唯一 `WorkspaceWatcher` 同步通知 `PreviewRuntimeManager` 失效转译缓存并向渲染进程推送 `workspace:delta` | 用户，2026-12-17 | D1 |
| D9 | 将 `source-resolver.ts` 内 1400 行裸模板字符串浏览器脚本迁入 `packages/core/runtime-src/` 纳入正规 TypeScript 编译与类型检查，消除重复的 DOM HTML 正则压缩与 Token 展平实现 | 用户，2026-12-17 | D7 |
| D10 | 设计体系内部坚持分层建模：基础设计语言（色彩、排版与图标、间距与形态、动效与交互）由 AI 仅维护结构化 JSON（`tokens.dtcg.json` / `foundation.json` / `perceptual.json`）；固定渲染容器内置于 `@murasaki/runtime`（不向工作区磁盘拷贝展示容器 TSX），统一通过 `SandboxRenderer` iframe 渲染以复用真实字体样式、评论、检视与全屏能力，而组件、页面模式、参考页、动效及自定义 `collections` 为 AI 自由绘制的 JSX 画板 | 用户，2026-12-17；见 [ADR-004](adr/004-runtime-hosted-design-language-and-unified-starter.md) | D1、D4 |
| D11 | 取消“建项目 vs 建设计体系”工程类型选择与双套初始化模板：Prompt-First 新建工作区共用单一极简空白 `Workspace` 起步骨架（初始 `apps: []`、空 `canvas.json`，不预塞无关假页面，0 帧时展示轻量空画布状态），由 AI 首轮按意图创建 `apps/` 或 `design-systems/`；首页保留 `DesignSystemPicker`（数据源统一读取全局已发布 SemVer Registry），下方快捷模板卡片统一为同一 `Workspace` 格式的示例 Preset | 用户，2026-12-17；见 [ADR-004](adr/004-runtime-hosted-design-language-and-unified-starter.md) | D1、D3 |
| D12 | 交互增强项（检视 `Alt` 间距红线与父子层级切换、专注预览/纯净演示拆分、冷启动封面占位、配置化 `flows.json` Spotlight + 引导气泡 Tour 步进）保留在本期方案后半段，在底座收敛与测试跑绿后一并交付 | 用户，2026-12-17 | D1、D7 |

## 待决事项

（无，全部待决事项已拍板收口。）
