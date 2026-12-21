# Murasaki 统一画布与工作台 UX 架构重构技术方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v2.1 |
| 依据 | [decisions.md](decisions.md)（D1–D19，已完成修订确认） |
| 涉及包 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/skills`、`apps/workbench` |

## 需求背景与范围

Murasaki 历经多轮快速迭代后，沉淀出六类系统性体验与架构问题：历史“改稿（Draft）”残留债务、元素/附件/评论交互割裂且发给 AI 的上下文黑盒失真、顶栏项目热切换与桌面自定义标题栏和固定 Safari 外壳冲突、设计体系与画布割裂、多层防抖/SSE 导致的实时响应漏刷新，以及技能规范与产品能力脱节。

- **本期交付（M0–M7）**：
  1. **M0 债务清零**：彻底移除 `draftId` / `draftKey` / `readOnlyBaseline` / `改稿` 文案与残留 IPC，MVP 阶段不做旧工作区兼容；
  2. **M1 Monorepo 工作区、物理隔离 `.git` 与静默 DS Registry**：取消首页“项目 vs 设计体系”分裂，统一按 `workspace.json` + `apps/` + `design-systems/` 组织；真实 `.git` 移出工作区；干掉 git tag 与 `ds.json` 本地 `version` 字段，发版直接读取全局 Registry 最新 SemVer 递增，并由轻量工具模型生成结构化定稿/发版说明；
  3. **M2 设计体系画布化与三级按需导航**：设计体系复用 `canvas.json` 活体画布，采用 Cascader/分组树三级导航按需挂载组件画板，提供 `murasaki_ds_query` MCP 检索；
  4. **M3 统一事件分发、附件重构与 YAGNI 极简权限**：所有内置动作统一走类型化 `AgentActionDispatch`（纳入可回滚 Turn）；附件借鉴 `t3code` 双轨落盘与持久化回显；聊天与评论共用 `ComposerAttachmentTray`；砍掉未使用的四级权限抽象；
  5. **M4 顶栏精简与 Frame 级设备壳层**：移除顶栏项目下拉框；`canvas.json` 声明 `targets`，`frame` 声明 `shell`（含 `macos-inset` 自定义标题栏安全区适配）；
  6. **M5 专注预览、Figma 级检视叠层 + 右侧检视侧栏、`bippy` 零侵入定位、分层快照压缩与 Tour 基座**：拆分专注预览与纯净演示；重做检视叠层与右侧统一停靠侧栏；运行时接入 `bippy` + `jsxDev: true`；重做透明分层上下文压缩；升级配置化 Tour 引擎；
  7. **M6 主进程统一 `WorkspaceWatcher` 与冷启动治理**：参考 `gui` 收口文件监听至主进程唯一 Watcher，移除前端多层防抖与错峰刷新，补齐冷启动缓存占位与进程清理；
  8. **M7 技能与契约严格对齐**：升级 `@murasaki/skills`（多状态全链路画板铺排、动效与 Specimen 契约、Monorepo 目录规范与 MCP 对齐）。
- **明确不做**：工作区内维护 git tag 或本地 `ds.json` 版本号；主画布/顶栏常驻红点催促升级；协议层工具黑名单、重型 OS 沙箱或四级权限状态机；旧版工作区存量迁移；自定义 AST 源码插桩；将壳层 DOM 混入业务源码。

## 需求总览

| ID | 模块 | 本期交付结果 | 涉及包 |
| --- | --- | --- | --- |
| M0 | 历史“改稿”债务清零 | 清空 `draftId` / `draftKey` / `readOnlyBaseline` / `review.*` 与 45+ 条“改稿”文案 | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` |
| M1 | Monorepo 工作区、物理 `.git` 隔离与 DS Registry | `workspace.json` + `apps/` + `design-systems/`；`~/.murasaki/git-stores/<id>.git` 物理隔离；无 tag / 无本地 version 的 SemVer Registry 发版；轻量工具模型生成结构化说明 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`apps/workbench` |
| M2 | 设计体系画布化、三级导航与 MCP 检索 | `canvas.json` 共用画布 + Cascader 三级组件按需挂载 + `spec.json` + `murasaki_ds_query` | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` |
| M3 | `AgentActionDispatch`、附件复用与极简权限 | 类型化事件分发 + 原生消息卡片 + `t3code` 式双轨附件 + `ComposerAttachmentTray` 复用 + 砍掉四级权限 | `@murasaki/core`、`apps/workbench` |
| M4 | 顶栏精简与 Frame 级壳层组件 | 移除顶栏项目切换器；`targets` 与 `frame.shell`（10 种平台壳层含 `macos-inset`） | `@murasaki/core`、`apps/workbench` |
| M5 | 专注预览、检视体系、右侧侧栏与 Tour 基座 | 专注预览/纯净演示拆分；Figma 级叠层 + 右侧统一停靠栏；`bippy` 定位 + `gui`/`browser-use` 透明分层压缩；配置化 Tour | `@murasaki/core`、`apps/workbench` |
| M6 | 主进程唯一 `WorkspaceWatcher` 与进程治理 | 分桶 `settle` + 串行对账 + 结构化 IPC Delta；冷启动缓存图占位；垂悬进程清理 | `@murasaki/core`、`apps/workbench` |
| M7 | 技能与功能契约严格对齐 | 升级 `@murasaki/skills` 全套规范与自动化契约校验测试 | `@murasaki/skills`、`@murasaki/mcp` |

## 整体设计

```mermaid
flowchart LR
    subgraph WB["Murasaki Workbench (Electron Renderer)"]
        L["左侧可折叠 AI 聊天栏\n(原生 Intent 卡片 / ComposerAttachmentTray)"]
        C["中央统一画布 & 专注预览\n(Frame 壳层 / Figma 级检视叠层 / Tour 引导)"]
        R["右侧统一停靠侧栏\n(检视与 AI 上下文透明预览 / 评论 / 时间轴)"]
    end

    subgraph Main["Electron Main + @murasaki/core"]
        W["WorkspaceWatcher\n(唯一监听 + 分桶 settle + IPC Delta)"]
        D["AgentActionDispatch\n(类型化 Intent → Auto-Checkpoint → Driver)"]
        G["Timeline & DS Registry\n(物理外置 .git / 无 tag SemVer 快照 / 工具模型写摘要)"]
        P["Preview Server & Runtime\n(esbuild jsxDev + bippy + 虚拟 Import Map)"]
    end

    subgraph FS["Local Disk"]
        WS["Workspace\n(workspace.json / apps / design-systems)"]
        GIT["~/.murasaki/git-stores/<id>.git"]
        REG["~/.murasaki/registry/design-systems/<id>/<semver>/"]
    end

    WB <--> Main
    W --> WS
    G --> GIT
    G --> REG
    P --> WS
    P --> REG
```

- **参照样板与复用**：
  - 附件持久化与双轨传图参照 `t3code`（`chatAttachment.ts`、`attachmentPrompt.ts`）；
  - 主进程文件监听分桶 `settle` 与串行队列参照 `gui`（`src/main/board-session.ts`）；
  - 元素拾取叠层避让、拍图前隐藏叠层、样式简写折叠参照 `gui`（`src/renderer/src/pick/overlay.tsx`、`src/main/inspector.ts`）；
  - DOM 可见性过滤、语义骨架与 80/20 预算截断参照 `browser-use`（`browser_use/ax.py`）；
  - 零编译侵入 React 组件栈与源码定位参照 `react-grab`（`bippy`）；
  - 原生消息卡片与交互组件视觉规范参照 `open-affectui`。

## 关键设计与契约

### M0：历史“改稿”债务彻底清零

- 清理 `apps/workbench/src/renderer/src/i18n/zh-CN.ts`（及 `en.ts`）中全部 45+ 条残留“改稿”与 `review.*` 词条（包括 `ds.readOnlyNotice`）；
- 移除 `ipc.ts`、`acp-handlers.ts`、`project-handlers.ts`、`system-handlers.ts`、`acp-slice.ts`、`canvas-slice.ts`、`prompt-builder.ts` 中所有 `draftId` / `draftKey` / `BASELINE_DRAFT_ID` / `readOnlyBaseline` / `switchThreadDraft` 透传与分支；
- MVP 阶段不保留旧版工作区目录结构兼容层，统一由新工作区初始化流程创建。

### M1：Monorepo 工作区、物理 `.git` 隔离与无版本字段 DS Registry

- **统一目录与去前缀命名规范**：
  ```text
  <workspaceRoot>/
  ├── workspace.json                  # { id, name, dependencies: { "<dsId>": "<semver>" } }
  ├── apps/
  │   └── <appSlug>/
  │       ├── canvas.json             # targets, pages, frames(含 shell), groups
  │       ├── flows.json              # 配置化 Tour 引导脚本
  │       └── pages/
  └── design-systems/
      └── <dsSlug>/
          ├── ds.json                 # { id, name, public: boolean, ... } (无 version 字段)
          ├── canvas.json             # 活体设计体系画布（Overview / Tokens / Components）
          ├── tokens/                 # tokens.css / tokens.json（单一事实源）
          ├── motions/                # 动效 Token 与 Specimen
          └── components/
              └── <compSlug>/
                  ├── spec.json       # whenToUse / props / states / a11y / examples
                  ├── index.tsx       # 真实可复用组件源码
                  └── board.tsx       # 多状态 Specimen 活体画板
  ```
- **物理 `.git` 隔离**：
  - 真实仓库目录位于 `~/.murasaki/git-stores/<workspaceId>.git`，工作区源码目录内不生成 `.git`；
  - `GitSandbox` 所有 git 命令显式传入 `--git-dir <storePath> --work-tree <workspaceRoot>`，从物理上彻底阻断 Agent 在工作区内直接或间接重写历史；
  - 彻底移除 git tag 写入与读取逻辑。
- **解耦的定稿（Commit）与发版（Publish）**：
  - `TimelineService.commitMilestone`：单工作区线性时间轴提交，不再耦合 `releaseBump`；
  - `DesignSystemRegistryService.publish(workspaceId, dsSlug, { bump: "patch" | "minor" | "major", notes })`：
    1. 校验 `ds.json` 中 `public === true`；
    2. 扫描 `~/.murasaki/registry/design-systems/<dsId>/` 已有目录，取最大 SemVer 按 `bump` 计算新版本号（首次为 `0.1.0`）；
    3. 将 `design-systems/<dsSlug>/` 导出为只读不可变快照并写入 `release.json`（含结构化变更说明与时间戳）；
  - **轻量工具模型摘要服务（`SummaryGeneratorService`）**：配置独立轻量模型（如快速小模型，未配置时降级为基于文件变更清单的确定性模板），基于 `git diff`（定稿）或“最新快照 vs 当前 DS 目录”diff（发版）在 1–2 秒内生成结构化标题、推荐 SemVer 级别与分类变更清单（`Tokens / Components / Breaking / Notes`）；
  - **双通道触发**：UI 提供轻量确认浮层（时间轴定稿 / DS 发布新版本），主 Agent 亦可通过 `murasaki_commit` / `murasaki_ds_publish`（均强制内联确认）调用同一套确定性后端；
  - **静默消费端体验**：同工作区内直接本地 `import` 实时联动；跨工作区引用在 `workspace.json` 的 `dependencies` 锁定精确 SemVer，由 Preview Server 通过虚拟 ESM Import Map 映射到对应只读快照；主画布与顶栏零常驻升级提醒，仅在工作区设置 / 设计体系抽屉内静默展示当前锁定版本、最新可用版本与可选升级操作。

### M2：设计体系画布化、可扩展 `collections` 与 `specimen` 逃生舱（D15、D16）

- **设计语言层（数据驱动 + 逃生舱）**：概览 / 色彩 / 排版与图标 / 间距与形态 / 动效与交互 5 页继续由 `tokens.dtcg.json` + `foundation.json` + `perceptual.json` 渲染，任意规则/动效条目支持可选 `specimen?: { file, export, props }` 挂载复杂多元素 TSX 演示；设计语言画板与普通画板共用统一画布帧外壳（移除内部冗余跳转链接，修复 `openPresentMode` 中合成帧查不到导致全屏无法点击的问题）；
- **资产层（可扩展 `collections` + 同构 `DesignAsset`）**：废除写死的 `components / patterns / exemplars / motions` 四类枚举与特判，在 `ds.json` 中声明有序、可自由增删/改名/合并的 `collections`（默认起步分组：`组件 / 页面模式 / 参考页`，可自由扩展 `动效`、`反例` 等）；分组下所有资产共享统一 `DesignAsset` Schema，走同一套 `SandboxRenderer`、动态 Cascader 分组树导航与 `murasaki_ds_query` MCP 检索。

### M3：`AgentActionDispatch`、双轨附件与 YAGNI 极简权限

- **类型化事件分发（`AgentActionDispatch`）**：
  - 定义 `UserTurnIntent` 联合类型：`freeform_chat`、`canvas_selection_pick`、`resolve_comments`、`fix_compile_error`、`commit_milestone`、`publish_design_system`；
  - 全部内置交互均通过 `dispatchAgentAction(intent)` 走标准 Turn（自动绑定 Turn 前 `captureAutoCheckpoint`），彻底废除富文本/魔法注释拼接；
  - `ChatTimeline` 为结构化 Intent 与用户消息渲染原生卡片（含回显附件缩略图、选中元素 Chip、关联评论摘要）。
- **附件富媒体体验与发送状态修复（D17，参考 `t3code`）**：
  - 附件落盘生成稳定 `attachmentId` 并持久化至消息记录（`attachmentsJson`），彻底消灭 `file-xxx` / `element-xxx` 原始临时名纯文本胶囊；
  - 聊天气泡与评论区图片附件直接渲染缩略图，支持点击打开大图 Lightbox 预览与一键下载/另存为；非图片附件展示文件类型图标 + 友好文件名 + 下载按钮；
  - 发送时所有支持多模态的 Driver（含 `claude-cli`、`codex-app-server`、`acp-driver`）统一优先发送原生 `image` ContentBlock，同时在文本保留受保护的文件路径兜底；
  - 发送成功后原子清空 `inputText`、`pendingAttachments`、`checkedCommentIds`、`selectedElements`；
  - 抽离通用 `ComposerAttachmentTray`（拖拽、粘贴、点击上传、压缩落盘、预览删除），聊天框与评论框共用同一组件。
- **YAGNI 极简权限**：移除 `permissionMode` 四级枚举（`ask / supervised / accept-edits / auto`）及对应设置项与前端菜单，所有 Driver 默认采用单一工作区编辑允许策略，高影响 MCP（`murasaki_commit`、`murasaki_ds_publish`）固定走内联人类确认卡。

### M4：顶栏精简、目标端声明与 Frame 级设备壳层

- 移除顶栏左上角项目热切换下拉菜单（返回工作室首页切换项目）；
- `CanvasSchema` 扩展：
  - 页面/画布级声明 `targets?: TargetPlatform[]`（如 `["macos-desktop", "ios-mobile"]`）；
  - 每个 `FrameSchema` 声明 `shell?: FrameShell`：`macos-window` | `macos-inset` | `win11` | `ubuntu` | `ios-iphone` | `ipados` | `android` | `harmony` | `web-safari` | `none`；
- `DeviceViewportFrame` 升级为纯外观壳层组件：
  - 画布态直接按 `frame.shell` 渲染对应平台壳层；
  - `macos-inset` 壳层以透明叠加层绘制红绿灯并向 iframe 注入 `--murasaki-safe-top` / `--murasaki-traffic-light-width` CSS 变量，解决自定义标题栏双红绿灯冲突；
  - 预览态仅允许在当前画布声明的 `targets` 之间切换设备，禁止将非响应式桌面应用强切为手机。

### M5：默认活态交互、自动定格、检视与评论重做及 Tour 基座（D11、D18、D19）

- **默认活态交互与工具栏模型（D19）**：
  - 画布工具栏提供「交互（默认）/ 拖拽（含长按空格）/ 检视 / 评论」四项；画板右上角移除刷新按钮与手动播放/暂停按钮，仅保留「全屏（⤢）」按钮；
  - 交互模式下画板不加默认遮罩，直接体验当前页交互；`@murasaki/runtime` 拦截跨页路由跳转并弹轻提示（全屏专注预览/纯净演示才放开完整路由）；
  - `bridge.js` 拦截并向宿主转发 `Ctrl/Cmd + wheel` 缩放事件与非输入态 `Space` 键（长按空格瞬时拉起透明拖拽层）；
  - **人工介入自动定格（Human-Attention Freeze）**：检视与评论共用底层拾取器，维护帧级 `freezeReasons` 引用计数（检视/评论模式悬停画板、元素选中锁定、或评论浮层展开任一成立即冻结帧内 CSS 动画、Web Animations 与 rAF/定时器；归零时原地无缝恢复）。
- **Figma + Chrome DevTools 级检视叠层与右侧侧栏（修订 D11）**：
  - 叠层升级：普通元素蓝色（`#0D99FF`）、设计体系组件紫色（`#9747FF`），同时在画布内叠加渲染 **Margin（半透明橙）与 Padding（半透明绿）盒模型区域**；四角手柄、底部 `W × H` + `Fill/Hug/Fixed` 胶囊、`Alt` 间距红线、`Shift` 多选编号、方向键/滚轮父子微调、拖拽框选截图；
  - 修复 `extractBoxModel` 四边拼串与 `compressDomHtml` 误删 `ss` 导致 `cla =` 的缺陷；
  - 右侧检视侧栏展示源码定位、组件面包屑、**Chrome DevTools 风格嵌套盒模型图示**与折叠后关键样式；去掉“发给 AI 的上下文”三个手动复选框（选中即默认附带完整上下文）。
- **评论防穿透、实时跟随与原地浮层展开（D18）**：
  - 下拉弹层 Portal 补齐 `data-canvas-chrome` 标记、阻断指针穿透与短时间窗护栏，彻底消除评论模式切换画板穿透落点；
  - 元素评论仅保存语义 `selector`；`bridge.js` 在存在元素评论且未冻结时通过 `IntersectionObserver` / `ResizeObserver` / `MutationObserver` + 节流 rAF 上报 `{ visible, inViewport, rect }`；
  - 宿主层单 DOM 节点通过 `transform` 过渡在“锚点实时跟随”与“越界/隐藏停靠画板右侧轨道叠号”之间丝滑切换；Hover/点击气泡通过 Floating UI 自动避让方位原地展开评论浮层卡片（直接支持阅读、回复、让 AI 修改、标记解决，展开同时触发帧冻结）。
- **专注预览 vs 纯净演示 & 配置化 Tour 基座**：
  - 专注预览保留左侧可折叠 AI 聊天栏及 Inspect/Comment 能力；纯净演示隐藏全部工作台 UI；`flows.json` 提供 Spotlight + 虚拟光标 + 引导气泡 Tour 体验。

### M6：主进程唯一 `WorkspaceWatcher` 与冷启动治理（修订 D13）

- 在 Electron 主进程实现唯一 `WorkspaceWatcher`（参考 `gui/src/main/board-session.ts`）：
  - 对工作区文件变更按 `meta`（`workspace.json` / `canvas.json` / `flows.json` / `ds.json`）、`css`（`*.css`）、`code`（`*.tsx` / `*.ts`）分桶执行 per-key `settle` 与串行队列对账；
  - 通过单条类型化 IPC 事件 `murasaki:workspace:delta` 精准推送增量（`css` 热替换不重载 iframe、`meta` 仅更新画布结构、`code` 精准重载受影响 frame）；
  - 移除 `preview-server.ts` 的 SSE 文件推送、`CanvasPreviewView.tsx` 与 `DesignSystemView.tsx` 的多层防抖、`reloadFrameIdsStaggered` 及画布帧右上角手动刷新按钮；
- 补齐冷启动缓存预览图占位（启动 Dev Server 期间先展示上次缓存缩略图再平滑切真画面）及窗口关闭/异常退出时的垂悬子进程清理。

### M7：技能与功能契约严格对齐

- 升级 `@murasaki/skills` 全套技能文档：
  - 强制要求业务页按多状态全链路画板铺排（正常态 / 空态 / 加载态 / 错误态 / 关键弹窗与抽屉，对标 Figma 状态流）；
  - 补全动效规范（时长、缓动、微交互）与 Specimen 画板契约；
  - 全面对齐去前缀后的 Monorepo 目录结构（`workspace.json`、`apps/`、`design-systems/`、`spec.json`）及新增 MCP 工具（`murasaki_ds_query`、`murasaki_ds_publish`、`murasaki_commit`）；
- 在测试套件中增加技能与 MCP/Schema 契约一致性自动化校验，防止后续文档再次漂移。

## 关键假设与风险

- **假设 1（`bippy` 与当前 `esbuild` 内联 SourceMap 配合精度）**：`preview-server.ts` 开启 `jsxDev: true` 后，React Dev Fiber 的 `_debugStack` 在绝大多数业务组件中能直接映射到原始 `file:line`。
  - **应对**：保留 `source-map-js` 行列反查与 `data-murasaki-component` 兜底，遇到未解析源码时自动切入 `1200` 字符 80/20 语义骨架预算。
- **风险 1（M0 + M1 大范围移除旧字段与目录结构导致全仓类型级联报错）**：涉及 5 个包与大量既有测试。
  - **应对**：严格按阶段自底向上推进（M0 → M1 → M2/M3/M6 → M4/M5 → M7），每个里程碑完成后立即跑 `pnpm typecheck` 与定向单测，不积压红灯。
- **风险 2（主进程 `WorkspaceWatcher` 在 macOS `fs.watch` 下出现事件风暴或重复触发）**：AI 批量写入多文件时短时间产生大量变更事件。
  - **应对**：严格落实 per-key `settle` 窗口与串行对账队列，并在单元测试中构造批量写入用例验证事件合并与零漏刷。

## 发布计划

1. 按 T0（M0 清债）→ T1（M1 工作区/物理 `.git`/Registry/工具模型摘要）→ T2（M6 主进程 Watcher 与进程治理）→ T3（M3 `AgentActionDispatch`/附件/极简权限）→ T4（M2 设计体系画布与三级导航）→ T5（M4 顶栏与设备壳层）→ T6（M5 专注预览/检视叠层/右侧侧栏/`bippy`/快照压缩/Tour）→ T7（M7 技能与契约校验）→ T8（全量回归与人工验收）顺序推进；
2. 每个任务完成即跑对应包 `typecheck` + 单元测试；
3. 全量通过 `pnpm check`（`build` + `typecheck` + `lint` + `test`）后，在桌面端完成端到端人工验收；
4. 验收通过后更新 `.rivo/knowledge/` 并归档本需求目录。

## 修订记录

| 版本 | 日期 | 改动与理由 | 关联决定 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-16 | 初版方案草稿 | D1–D10 |
| v2.0 | 2026-12-16 | 依据 `rivo:converging` 全部定稿重写：补全 Monorepo 去前缀规范、物理 `.git` 隔离、无 tag / 无本地 version 的 SemVer Registry + 工具模型结构化摘要、YAGNI 极简权限、Figma 级检视叠层 + 右侧统一停靠栏、`bippy` + `gui`/`browser-use` 透明分层快照压缩、主进程 `WorkspaceWatcher` 与技能契约对齐 | D1–D14 |
| v2.1 | 2026-12-16 | 修订 D11/D13 并合入 D15–D19：设计语言 `specimen` 逃生舱与统一全屏帧壳、资产层可扩展 `collections` + 同构 `DesignAsset`、富媒体附件预览与下载 + 发送清空选区、Chrome DevTools 盒模型与画布 margin/padding 叠加、评论防穿透/实时跟随/原地浮层展开/越界停靠、默认活态交互 + 人工介入自动定格 | D11、D13、D15–D19 |
