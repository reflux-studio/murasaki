# Murasaki 统一画布与工作台 UX 架构重构：任务清单

依据：[plan.md](plan.md)（定稿 v2.1）、[decisions.md](decisions.md)（D1–D19）

| 任务 | 对应模块 | 核心交付 | 验证方式 | 状态 |
| --- | --- | --- | --- | --- |
| T0 | M0 | 彻底清理残留 `draftId` / `draftKey` / `BASELINE_DRAFT_ID` / `readOnlyBaseline` / `switchThreadDraft` / `review.*` 与 45+ 条“改稿” i18n 文案；移除旧版工作区兼容分支 | 全仓 `grep` 零残留 + `tsc --noEmit` | done |
| T1 | M1 | 落地 Monorepo 工作区目录与去前缀 Schema（`workspace.json` / `apps/` / `design-systems/` / `ds.json` 无 `version`）；将真实 `.git` 物理移至 `~/.murasaki/git-stores/<id>.git` 并彻底移除 git tag；实现全局 SemVer Registry 发版与 `SummaryGeneratorService`（轻量工具模型生成结构化定稿/发版说明）；落地 `murasaki_commit` / `murasaki_ds_publish` 与消费端静默设置面板 | `core` / `mcp` / `cli` 单测（含物理隔离防绕过、回退后递增发版、结构化摘要降级） | done |
| T2 | M6 | 在 Electron 主进程实现唯一 `WorkspaceWatcher`（`meta/css/code` 分桶 `settle` + 串行对账 + `murasaki:workspace:delta` IPC）；移除 `preview-server` SSE 推送及前端多层防抖与 `reloadFrameIdsStaggered`；补齐冷启动缓存缩略图占位与垂悬进程清理 | Watcher 批量写入 + `EMFILE` 容错验证 | done |
| T3 | M3 | 抽象 `AgentActionDispatch`（类型化 `UserTurnIntent`）并接入 Auto-Checkpoint；重构附件持久化与双轨传图（参考 `t3code`），修复发送后未清空元素/附件/评论勾选及聊天气泡不回显问题；抽离 `ComposerAttachmentTray` 复用至聊天与评论，砍掉评论冗余切换；遵循 YAGNI 砍掉四级权限枚举与菜单 | `acp-slice` / `prompt-builder` / Driver 多模态单测 + 聊天与评论打通 | done |
| T4 | M2 | 取消首页“项目 vs 设计体系”分类；将设计体系迁移至 `canvas.json` 统一画布基建；实现 Cascader / 分组树三级导航按需挂载组件画板；落地组件目录 `spec.json` + `index.tsx` + `board.tsx` 规范与 `murasaki_ds_query` MCP 检索工具 | `canvas` / `ds-query` 单测全绿 | done |
| T5 | M4 | 砍掉顶栏项目热切换下拉框；扩展 `CanvasSchema` 的 `targets` 与 `FrameSchema.shell`（10 种平台壳层含 `macos-inset`）；升级 `DeviceViewportFrame` 画布套壳与 `--murasaki-safe-top` 安全区变量注入，预览仅限声明端间切换 | Schema 单测 + 桌面端（含 `macos-inset`）与移动端壳层落地 | done |
| T6 | M5 | 拆分“专注预览（保留可折叠 AI 聊天栏）”与“纯净演示”，Inspect/Comment 下沉至 `SandboxRenderer`；重做 Figma 级检视叠层（蓝/紫语义色、四角手柄、`W × H` + `Fill/Hug/Fixed` 胶囊、`Alt` 红线、`Shift` 编号、父子层级切换、框选截图）；新增右侧统一停靠侧栏（检视与 AI 上下文透明预览 / 评论 / 时间轴）；运行时接入 `jsxDev: true`；重做元素快照压缩（隐藏叠层拍图 + `gui` 样式折叠 + `browser-use` 语义骨架与自适应预算）；升级 `flows.json` 配置化 Tour 引擎 | `source-resolver` / 快照压缩单测全绿 + 桌面端构建通过 | done |
| T7 | M7 | 升级 `@murasaki/skills`（多状态全链路画板铺排、动效与 Specimen 契约、去前缀 Monorepo 规范、全部 MCP 对齐）；新增技能与 MCP/Schema 契约一致性自动化测试 | 契约一致性测试全绿（`unified-canvas-reset.test.ts`） | done |
| T8 | 全部 | 第一轮全量 `build` + `typecheck` + `biome check` + `vitest run` 收口 | `tsc` + `electron-vite build` + `biome check` + `vitest run` | done |
| T9 | M2 / M7 (D15–D16) | 资产层重构为可扩展 `collections` + 同构 `DesignAsset`（含设计语言条目 `specimen` 逃生舱），同步更新 `core` Schema/Loader、`mcp` `murasaki_ds_query`、动态分组树菜单与 `@murasaki/skills`；统一设计语言帧壳（去掉内部跳转链接）并修复设计体系帧全屏预览 | `core` / `mcp` / `workbench` 单测 + 契约校验 | done |
| T10 | M5 / M6 (D11 / D13) | 修复 `extractBoxModel` 与 `compressDomHtml` (`cla =`) 缺陷；在画布检视叠层渲染 Margin（橙）/ Padding（绿）盒模型；将右侧检视侧栏升级为 Chrome DevTools 嵌套盒模型并移除“发给 AI 的上下文”三个复选框；移除画布帧右上角手动刷新按钮 | `source-resolver` 单测 + 视觉核验 | done |
| T11 | M3 (D17) | 重构聊天气泡与评论区附件展示：图片缩略图 + 点击 Lightbox 大图预览 + 一键下载，非图片类型图标 + 友好文件名 + 下载（消灭 `file-xxx` / `element-xxx`）；修复 `acp-slice.ts` 发送后自动调用 `clearSelectedElements` | `acp-slice` 单测 + UI 验证 | done |
| T12 | M5 (D18 / D19) | 落地画板默认活态交互 + 人工介入自动定格（`bridge.js` 冻结 CSS/WAAPI/rAF/定时器、`Ctrl/Cmd+wheel` 与非输入态 `Space` 透传、画布态跨页路由拦截）；画布工具栏区分「交互 / 拖拽 / 检视 / 评论」；修复评论态下拉菜单 Portal 穿透；实现元素评论 `bridge.js` 实时坐标追踪、单节点越界停靠画板右侧与飞回动效，以及 Hover/点击原地浮层展开评论卡片 | `bridge` / `canvas` 单测 + 全量构建验证 | done |
| T13 | 全部 | 第二轮全量 `build` + `typecheck` + `biome check` + `vitest run` 收口与代码自审 | `pnpm build` + `typecheck` + `biome check` + `vitest run` | done |

## 验证命令

- 增量开发期：按涉及包运行 `pnpm --filter <pkg> typecheck` 与 `pnpm --filter <pkg> test`
- 交付收口前：运行根目录全量 `pnpm check`（在本地非沙箱终端运行可完整覆盖 3 个 Headless Chrome Playwright 用例）

## 人工验收节点

- **节点 A（T0–T3 完成后）**：确认“改稿”文案零残留、工作区目录无 `.git`、聊天气泡完整回显图片/附件/选中元素且发送后自动清空、定稿与发版由轻量工具模型自动填好结构化说明且消费端无常驻升级弹窗。
- **节点 B（T4–T6 完成后）**：确认统一 Monorepo 工作区与三级组件画布流畅挂载、`macos-inset` 自定义标题栏无双红绿灯冲突、Figma 级检视叠层与右侧检视侧栏可透明预览发给 AI 的压缩上下文、配置化 Tour 引导正常运行。
- **节点 C（T7–T8 完成后）**：在本地终端跑一次 `pnpm test` 覆盖 3 个 Headless Chrome 用例，并用新版技能端到端新建一个含设计体系与多状态业务页的工作区验收闭环。
