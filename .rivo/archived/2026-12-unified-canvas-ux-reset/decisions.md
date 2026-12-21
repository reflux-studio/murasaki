# Murasaki 统一画布与工作台 UX 架构重构（Unified Canvas & UX Reset）：决定记录

依据：2026-12-16 多轮 UX 与架构深度评审（Converging Round 1–4）；源码调研涵盖 `murasaki`、`t3code`、`orca`、`multica`、`gui`、`whiteboard`、`open-design`、`artideck-reverse`、`open-affectui`、`react-grab`、`browser-use`；延续 [linear-studio-reset](../linear-studio-reset/decisions.md) 的个人设计工程化工作室定位。

## 范围

| ID | 模块 | 交付结果 | 涉及包 | 依赖 |
| --- | --- | --- | --- | --- |
| M0 | 历史“改稿”债务彻底清零 | 彻底移除残留的 `draftId` / `draftKey` / `readOnlyBaseline` / `switchThreadDraft` / `review.*` 死代码与 45+ 条“改稿” i18n 文案；MVP 阶段不做旧工作区格式兼容，直接清空旧格式负担 | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` | 共同约束 |
| M1 | Monorepo 工作区、物理隔离 `.git` 与无版本字段的 DS Registry | 取消首页“项目 vs 设计体系”分类；单工作区统一按 `workspace.json` + `apps/` + `design-systems/` 组织；真实 `.git` 仓库物理移至 `~/.murasaki/git-stores/<workspaceId>.git`（工作区零 `.git` 且不再使用 git tag）；设计体系发版与日常定稿解耦，工作区 `ds.json` 不维护 `version` 字段，发布时读取全局 Registry 最新 SemVer 递增（类 Changeset）；定稿/发版说明由配置的轻量工具模型基于 diff 自动生成结构化内容（类 Zed commit message）；消费端不做常驻强提醒，仅在设计体系设置面板内静默展示可用版本 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`apps/workbench` | M0 |
| M2 | 设计体系画布化、三级组件导航与 MCP 检索 | 设计体系与业务页共用 `canvas.json` 活体画布（底层仍以 `tokens / components / motions` 源码为单一事实源，一次改动全局生效）；采用 Cascader/分组树三级导航（`设计体系 → 组件 → 具体组件`）按需挂载；组件目录固定 `spec.json` + `index.tsx` + `board.tsx`，并提供 `murasaki_ds_query` MCP 检索工具 | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` | M1 |
| M3 | 统一事件分发（`AgentActionDispatch`）、附件与评论去冗 | 抽象 `AgentActionDispatch` 统一派发自由对话、画布选稿、评论打包修复、编译修复、定稿等类型化意图并纳入可回滚 Turn；参考 `t3code` 重构附件落盘与双轨传图；复用 `ComposerAttachmentTray` 统一聊天与评论上传，砍掉评论抽屉冗余切换与独立表单；遵循 YAGNI，砍掉多余的四级权限抽象，默认单一编辑允许策略 | `@murasaki/core`、`apps/workbench` | M0 |
| M4 | 顶栏精简、目标端声明与 Frame 级壳层组件 | 砍掉顶栏项目热切换下拉框；`canvas.json` 声明支持的 `targets`，每个 `frame` 声明对应 `shell`（`macos-window` / `macos-inset` / `win11` / `ubuntu` / `ios-iphone` / `ipados` / `android` / `harmony` / `web-safari` / `none`），画布即套壳、预览仅按声明端切换，壳层零污染业务代码 | `@murasaki/core`、`apps/workbench` | M0 |
| M5 | 专注预览、Figma 级检视叠层 + 右侧检视侧栏、`bippy` 定位与分层快照压缩 | 拆分“专注预览（右侧铺满 + 默认保留可折叠 AI 聊天框）”与“纯净演示”；重做检视叠层（蓝/紫语义色、四角手柄、底部 `W × H` + `Fill/Hug/Fixed` 胶囊、`Alt` 间距红线、滚轮/方向键层级切换）；新增**可折叠右侧检视侧栏**（与评论/时间轴共用右侧停靠槽位，展示源码定位、组件面包屑、盒模型、关键样式与 AI 上下文透明预览）；运行时接入 `bippy` + `esbuild jsxDev: true`；重做元素上下文快照压缩（拍图前隐藏叠层 + `gui` 样式简写折叠 + `browser-use` 语义骨架与自适应预算截断）；`flows.json` 升级为配置化 Tour 引导基座 | `@murasaki/core`、`apps/workbench` | M3、M4 |
| M6 | 主进程统一响应式 Watcher 与冷启动/进程治理 | 借鉴 `gui` 的 `BoardSession`，在 Electron 主进程建立唯一 `WorkspaceWatcher`（按 `meta / css / code` 分桶 settle + 串行对账），移除前端多层防抖、SSE 依赖与 `reloadFrameIdsStaggered`；补齐预览冷启动缓存图占位与垂悬进程清理 | `@murasaki/core`、`apps/workbench` | M0 |
| M7 | 技能与功能契约严格对齐 | 升级 `@murasaki/skills`：强制多状态全链路画板铺排（对标 Figma 状态流）、补全动效规范与 Specimen 契约、对齐去前缀后的 Monorepo 目录规范与全部 MCP 工具，增加契约一致性校验 | `@murasaki/skills`、`@murasaki/mcp` | M1、M2、M4、M5 |

明确不做：

- 在工作区内维护 git tag 或在 `ds.json` 里维护易漂移的 `version` 字段（以全局 Registry 最新 SemVer 为唯一事实源，类 Changeset）
- 在画布或顶栏挂常驻红点/横幅催促老项目升级设计体系（仅在设计体系设置面板静默展示）
- 在协议层维护脆弱的工具黑名单、重型 OS 沙箱，或无实际场景的四级权限状态机（遵循 YAGNI；Git 安全由物理移出 `.git` 兜底）
- 存量旧版工作区数据的自动迁移与双格式兼容（MVP 阶段直接干净起步）
- 自写自定义 AST/esbuild 插件往源码注入 `data-murasaki-loc`（改用 `bippy` + React Dev Fiber 零侵入方案）
- 将壳层红绿灯/灵动岛 DOM 混入用户业务源码

## 决定

### 共同约束

- **单一事实源原则**：Token、CSS 变量、组件源码与动效定义是机器与画布共享的唯一事实源，画布上的设计体系页是其活体渲染视图（Live Spec Boards），一次改动全局生效。
- **不催促、低干扰原则**：底层用不可变快照、物理 `.git` 隔离、结构化契约保证可靠性；消费端默认尊重项目已锁定版本，不以常驻提示推送升级。
- **业务组件复用原则**：附件上传（拖拽、剪贴板粘贴、压缩落盘、缩略图预览）、元素拾取、评论锚点作为跨场景通用组件建设，杜绝聊天框与评论框各写一套交互。
- **确定性内核与可回滚红线**：所有由 Murasaki 内置按钮触发的 Agent 动作均通过类型化 `AgentActionDispatch` 走标准 Turn，自动绑定 Turn 前 Auto-Checkpoint，确保代码与业务状态一致可回滚。

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D1 | 在任何新功能前先执行 Phase 0（M0），彻底清零 `draftId` / `draftKey` / `readOnlyBaseline` / `改稿` 文案与残留 IPC；MVP 阶段不做旧工作区格式兼容，直接干净起步 | 用户，2026-12-16 | 无 |
| D2 | 取消“项目 vs 设计体系”首页分类；单工作区演化为类 Monorepo 容器（`apps/` + `design-systems/`），支持单工作区多应用与多设计体系并存；文件命名去掉多余的 `murasaki.` 前缀，统一为 `workspace.json`、`canvas.json`、`flows.json`、`ds.json` 及组件目录下固定 `spec.json` + `index.tsx` + `board.tsx` | 用户，2026-12-16 | D1 |
| D3 | 同工作区内引用直接靠本地 `import` 实时联动（零发版门槛）；跨工作区引用在底层 `workspace.json` 的 `dependencies` 显式锁定 SemVer 版本（未声明不自动隐式引入，锁定版本绝不自动静默升级）；时间轴坚持**工作区级单条线性时间轴** | 用户，2026-12-16 | D2 |
| D4 | **设计体系发版与定稿解耦 + 无 tag / 无本地 version（类 Changeset）+ 轻量工具模型写结构化说明**：(1) 彻底干掉 git tag，工作区 `ds.json` 不维护 `version` 字段；(2) 保留 SemVer，发版时直接读取全局 Registry（`~/.murasaki/registry/design-systems/<id>/`）最新已发布版本并递增（`patch/minor/major`），自然免疫时间轴回退冲突；(3) 定稿与发版说明均由配置的轻量工具模型基于 diff 自动生成结构化文案（类 Zed 生成 commit message），不要求人手写；(4) 触发机制保持“轻量确定性入口（时间轴定稿 / DS 发版）+ 主 Agent MCP 工具（带确认）”双通道，避免为了简单定稿唤醒昂贵主 Agent；(5) 消费端零常驻升级提醒，仅在设计体系设置面板静默显示当前锁定版本与可用新版 | 用户，2026-12-16 | D2、D3 |
| D5 | **Git 物理隔离 + YAGNI 极简权限**：将真实 `.git` 仓库物理移出工作区至 `~/.murasaki/git-stores/<workspaceId>.git`（工作区零 `.git`，后台显式传 `--git-dir` + `--work-tree`），从物理上杜绝 Agent 篡改历史；遵循 YAGNI，**彻底砍掉未使用的四级权限枚举与前端菜单**，各 Driver 统一默认单一编辑允许策略（`accept-edits`），不再维护工具黑名单或重型 OS 沙箱 | 用户，2026-12-16 | D1 |
| D6 | 设计体系与业务页面共用同一套画布基建（`canvas.json`），采用 Cascader/分组树二级、三级导航，单个组件拆为独立三级画布（`设计体系 → 组件 → 具体组件`）以按需挂载兼顾性能；组件根目录固定 `spec.json` 并提供 `murasaki_ds_query` MCP 检索工具 | 用户，2026-12-16 | D2 |
| D7 | 聊天/评论/选稿/修错/定稿等全部 Agent 触发入口统一收口为 `AgentActionDispatch`（类型化 `UserTurnIntent`），展示层渲染原生卡片（参考 `open-affectui`），彻底废弃富文本/魔法注释拼装指令 | 用户，2026-12-16 | D1 |
| D8 | 附件与图片上传参考 `t3code`：落盘生成稳定 `attachmentId` 持久化进消息体以完整回显；支持原生多模态的驱动直传原生 `image` block，同时在文本保留受保护的路径兜底；发送后必须同步清空文本、附件、评论勾选与选中元素 | 用户，2026-12-16 | D7 |
| D9 | 砍掉顶栏项目切换下拉框；设备外壳由 `canvas.json` 全局声明 `targets`、每个 `frame` 声明 `shell`，画布内直接套壳，预览仅允许在声明的端间切换；支持桌面自定义标题栏（`macos-inset`）安全区叠层适配 | 用户，2026-12-16 | D1 |
| D10 | 演示拆为“专注预览（右侧全屏 + 默认保留可折叠 AI 聊天框）”与“纯净演示（隐藏全部工作台 UI）”；Inspect 与 Comment 下沉至 `SandboxRenderer` 通用层 | 用户，2026-12-16 | D7、D9 |
| D11 | **现代检视叠层 + 右侧检视侧栏 + `bippy` 零侵入定位 + 分层上下文压缩**（2026-12-16 修订）：(1) 检视 UI 对标 Figma Dev Mode + Chrome DevTools：蓝色普通元素 / 紫色设计体系组件语义框、四角手柄、底部 `W × H` + `Fill/Hug/Fixed` 胶囊、画布叠层同步渲染 Margin（半透明橙）与 Padding（半透明绿）盒模型区域、按住 `Alt` 显示间距红线、`Shift` 多选编号、方向键/滚轮沿父子层微调、拖拽框选截图；(2) 右侧可折叠检视侧栏展示源码定位、组件面包屑、**Chrome DevTools 风格嵌套盒模型图**与折叠后关键样式；去掉“发给 AI 的上下文”手动勾选框，选中元素即自动附带裁剪图 + 折叠样式 + 精简 DOM；(3) 预览运行时层引入 `bippy` + `esbuild jsxDev: true` 零侵入定位；(4) 重做元素快照压缩（拍图前隐藏叠层限宽 `1024px` + 四边简写折叠 + 可见性过滤与自适应预算） | 用户，2026-12-16 | D10 |
| D12 | 自动演示升级为配置化 Tour 引擎（Spotlight 聚光灯 + 虚拟光标 + 引导气泡 + 手动/自动双模式），替代当前无反馈的瞬移式 `agentAct` | 用户，2026-12-16 | D10、D11 |
| D13 | 响应式更新收口到 Electron 主进程唯一 `WorkspaceWatcher`（参考 `gui` 分桶 settle + 串行对账），移除前端多层防抖、SSE 依赖、错峰刷新以及画布帧右上角手动刷新按钮，同时补齐预览冷启动缓存占位与垂悬进程治理 | 用户，2026-12-16 | D1 |
| D14 | 升级 `@murasaki/skills`：强制多状态交互链路画板铺排（对标 Figma 状态流）、补全动效与 Specimen 契约、对齐去前缀目录规范与全部 MCP 工具契约 | 用户，2026-12-16 | D2、D6、D9、D12 |
| D15 | **设计语言数据驱动 + 条目级 `specimen` 逃生舱 + 统一画布帧外壳**：设计语言 5 页（概览 / 色彩 / 排版与图标 / 间距与形态 / 动效与交互）继续由 `tokens.dtcg.json` + `foundation.json` + `perceptual.json` 数据驱动，保证规范与零漂移；任意规则/动效条目支持可选 `specimen?: { file, export, props }` 逃生舱以渲染复杂多元素交互样例；画布态统一走标准画布帧外壳（移除内部跳转链接，修复设计体系帧全屏预览） | 用户，2026-12-16 | D6 |
| D16 | **资产层统一为可扩展 `collections` + 同构 `DesignAsset`**：废除写死的 `components / patterns / exemplars / motions` 4 类枚举与特判，改为在 `ds.json` 声明有序可自由增删、改名、合并的 `collections`（新建默认提供 `组件 / 页面模式 / 参考页` 三个起步分组，如 `动效`、`反例` 等均按自定义分组扩展）；所有分组下的条目共享统一同构 `DesignAsset` Schema，全仓复用同一套 `SandboxRenderer`、动态分组树与 `murasaki_ds_query` | 用户，2026-12-16 | D2、D6、D15 |
| D17 | **聊天气泡与评论区附件富媒体体验（修订 D8）**：彻底移除 `file-xxx` / `element-xxx` 原始临时文件名与元素 ID 纯文本胶囊；图片附件直接渲染缩略图卡片，支持点击弹层大图预览与一键下载/另存为；非图片附件展示文件类型图标 + 友好文件名 + 下载按钮；发送消息后自动清空已选元素 | 用户，2026-12-16 | D8 |
| D18 | **评论模式防穿透、实时跟随与原地浮层展开**：(1) 修复评论工具激活时点击画布下拉菜单等 Portal 弹层穿透触发画布评论的问题；(2) 元素评论仅存语义 `selector`（不记录死坐标），由 `bridge.js` 实时同步锚点 `{ visible, inViewport, rect }`，宿主层单节点随元素移动，元素滚出视口/隐藏/卸载时平滑飞移至画板右侧停靠轨道并叠号，重新出现时丝滑飞回；(3) Hover/点击气泡原地以 Floating UI 风格平滑展开评论浮层卡片（支持阅读、回复、让 AI 修改、标记解决，不必依赖侧边栏） | 用户，2026-12-16 | D11、D19 |
| D19 | **画板默认活态交互 + 人工介入自动定格（Human-Attention Freeze）**：(1) 取消画板默认遮罩与手动播放/暂停按钮，画板右上角仅保留「全屏（⤢）」按钮；画布工具栏区分为「交互（默认）/ 拖拽（含长按空格）/ 检视 / 评论」；(2) `bridge.js` 透传 `Ctrl/Cmd + wheel` 缩放与非输入态 `Space` 键拖拽，并在画布态拦截跨页路由跳转（弹轻提示，全屏才放开完整路由）；(3) 检视与评论共用同一套拾取底层，通过引用计数 `freezeReasons` 在人工介入时（检视/评论工具悬停画板、元素被选中锁定、或评论浮层展开）自动暂停帧内 CSS 动画、Web Animations 与 rAF/定时器，取消选中/发完消息/关闭评论后自动原地恢复 | 用户，2026-12-16 | D10、D11、D15 |

## 待决事项

- [x] 确认 D4（保留 SemVer + 砍掉 git tag 与本地 `version` + 工具模型生成结构化说明 + 静默更新展示）与 D11（右侧统一检视/评论/时间轴侧栏）无异议（2026-12-16 已确认）；
- [x] 关闭 `rivo:converging`，按本 `decisions.md` 重写定稿版 `plan.md` 与 `task.md`（2026-12-16 已完成）；
- [x] 确认 D15–D19（设计语言数据驱动 + `specimen` 逃生舱、可扩展 `collections` 资产层、富媒体附件与自动清空选区、评论实时跟随/原地展开/越界停靠/防穿透、默认活态交互 + 人工介入自动定格）（2026-12-16 已确认）。
