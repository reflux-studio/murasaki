# `brijr/gui` 架构预研与 Murasaki 借鉴决策笔记

- **调研对象:** `brijr/gui` (`Apache-2.0`, commit `main` 分支源码分析)
- **目标:** 为 Murasaki Phase 2 本地可视化工作台（`@murasaki/workbench`）与 Core 预览/选区/ACP 接入能力提炼可复用的桌面工程模式，并划清与 Murasaki 领域边界冲突的陷阱红线。
- **关联文档:** [PRD.md](../PRD.md)、[GLOSSARY.md](../../GLOSSARY.md)、[ADR-0001](../adr/0001-decoupled-pure-ui-preview-with-framework-agnostic-protocol.md)、[ADR-0002](../adr/0002-encapsulate-stateful-infra-behind-safe-agent-primitives.md)

---

## 1. 一句话选型结论

Murasaki Workbench 采用与 `brijr/gui` 相同的 **单一统一 `electron-vite` 桌面壳架构**（Main Process 负责进程/端口/文件系统/`@murasaki/core`/ACP/CDP，Preload 通过 `contextBridge` 暴露强类型 IPC，Renderer 跑 React 19 + Tailwind v4 + `shadcn/ui`），绝不将 UI 与 Electron 拆成两套应用；同时保持所有关键协议模块（ACP 客户端、元素源码定位、多方案快照、`V1/V2` Diff 控制）**零 Electron 运行时依赖**，下沉到 `@murasaki/core`，使自动化测试可以在 Node/Vitest + Headless Chromium（Seam 2）中直接跑通。

---

## 2. 可直接借鉴的核心工程模式

### 2.1 单一桌面壳 + 渲染隔离（`electron-vite` + `webview` / `WebContentsView`）
- **观察事实（`brijr/gui/package.json`、`src/main/window.ts`、`src/main/ipc-handler.ts`）:**
  - `brijr/gui` 使用 `electron-vite` 统一构建 `main`、`preload`、`renderer` 三端产出，并在主进程集中挂载 IPC handlers，彻底避免“网页套壳另起本地 HTTP API Server 再手动桥接权限与子进程”的双重复杂度。
  - 预览画布直接承载真实的浏览器渲染目标，主进程可通过 Electron debugger / CDP 或受控脚本注入完成 DOM 检查与视口切换，而不把被测业务代码直接 `import` 进工作台 Renderer（避免样式污染与崩溃传染）。
- **Murasaki 落地:**
  - 工作台位于 `apps/workbench`，通过 `src/main/ipc.ts` **100% 透传调用 `@murasaki/core`**，Main/Renderer 严禁各自维护第二套 `DesignSystem`/`Project`/`Draft`/治理台账状态。

### 2.2 动态空闲端口 + 独立进程组 + 孤儿进程清理（`dev-server.ts` / `ports.ts` / `process-groups.ts` / `atomic-file.ts`）
- **观察事实:**
  - `brijr/gui` 在启动目标项目 Dev Server 前动态探测可用回环端口，使用 detached 子进程组并把状态落盘以便非正常退出后下次启动可清理遗留孤儿进程，配置与状态全部通过临时文件 + `rename` 原子写入。
- **Murasaki 落地（Phase 1 已建基座，Phase 2 扩展复用）:**
  - `@murasaki/core` 已实现 `DevServerManager`（动态端口、detached process group、`cleanupOrphans()`）与 `writeJsonAtomic`。
  - Workbench 对每个 `Project` 主线、`Draft` 以及评审时的只读对照基准（`V1`）分别由手动开关或评审流程按需启停，绝不后台空转；工作台 `before-quit` / `SIGINT` / `SIGTERM` 时统一调用 Core 清理受管 Dev Server 与临时对照工作树。

### 2.3 DOM 选区到源码与组件的映射（`source-resolver.ts`）
- **观察事实（`brijr/gui/src/main/source-resolver.ts`）:**
  - 当用户在预览页面点选元素时，仅靠 CSS Selector 无法让 Agent 精确修改源码。
  - `brijr/gui` 的解决路径值得复用：
    1. 采集元素运行时 React 19 Fiber / `_debugStack`（以及 JSX transform 留下的栈信息）；
    2. 过滤掉 `node:`、`node_modules/`、`/.vite/deps/`、`/@vite/`、`/@react-refresh`、React jsx-runtime 等框架帧；
    3. 规范化 URL/file path 并结合 `source-map-js` 映射回相对于 `projectRoot` 的 POSIX `file:line:column`；
    4. 同时提取视觉边界框（`getBoundingClientRect`）、组件显示名和文本摘要。
- **Murasaki 增强适配:**
  - 除 React `_debugStack` + `source-map-js` 之外，Murasaki 的纯 UI `Project` 模板和 `Product Component` 可自带高信噪比显式锚点（`data-murasaki-component="<ComponentName>"`、`data-murasaki-source="<relPath>:<line>"`），使选区既能定位到 `Product Component` 契约身份（供 Sidebar 直接关联组件文档/禁忌与 `DDR`），也能精确定位到页面源码行号。

### 2.4 元素/局部多候选方案实时切换条（`variations.ts`）
- **观察事实（`brijr/gui/src/main/variations.ts`）:**
  - 做局部视觉微调时，设计师往往想先并排/快速切换看 A/B/C 效果再决定保留哪一个，而不是反复 `git reset` 或聊天返工。
  - `brijr/gui` 将 `Original` 保留为第 0 号快照，在预览页叠加轻量化切换 bar，用户可随时点击切换不同候选并真实交互；点击保留某个方案时清理其余候选；放弃则干净恢复原始状态。
- **Murasaki 适配:**
  - Murasaki 在 `@murasaki/core` 新增 `VariationService`，将方案快照状态存储在 `<home>/state/variations/<projectId>/<draftId>.json`（工作树之外，不污染 Git 历史），切换时通过 `writeFileAtomic` 触发 Vite HMR 秒级刷新。点击 `Keep` 原子写入目标版本并移除其余候选；点击 `Discard` 原子写回 `originalContent` 并清理状态。

### 2.5 Electron 无关的 ACP 客户端架构（`agent-protocol.ts` + `@agentclientprotocol/sdk`）
- **观察事实（`brijr/gui/src/main/agent-protocol.ts`、`package.json`）:**
  - `brijr/gui` 引入官方 `@agentclientprotocol/sdk`（基于 JSON-RPC 2.0 over stdio），并在代码顶部明确注释：*“No Electron here, so tests can load it on its own.”*
  - 将不同本地 Coding Agent（Claude Code、Codex、OpenCode 等）的配置发现、stdio 启动、`session/new`（挂载 MCP servers 与工作目录）、流式 `session/update`、交互式 `session/request_permission` 以及 `session/cancel` 抽成纯 Node 模块，工作台仅作 UI 渲染和事件转发。
- **Murasaki 落地:**
  - `@murasaki/core` 直接封装 `AgentAdapterRegistry` 与 `AcpSessionManager`（零 Electron 依赖），严格保证 **每个 `Draft` 绑定 1:1 隔离会话**（`cwd` 锁定到 `draft.worktreePath`，自动注入 `@murasaki/mcp` 启动配置、`@murasaki/skills` 指引、选中元素锚点、元素评论与多视口截图）。
  - Vitest（Seam 2）通过确定的 Fake ACP Agent（同样使用 `@agentclientprotocol/sdk` `AgentSideConnection`）无需启动 Electron 即可全自动验证流式响应、权限放行/拒绝、选区透传与回合中断。

---

## 3. 结合 Murasaki 架构必须避开的陷阱

| `brijr/gui` 中的模块/做法 | 为何在 Murasaki 中必须避开 | Murasaki 正确边界 |
| :--- | :--- | :--- |
| **`accounts/` 云端账号体系、订阅配额与远端代理** | Murasaki 定位为本地优先工具，不自建云端代理/账号网关 | 零云端登录网关、零自研大模型代理；仅连接用户本机已安装的 Coding Agent |
| **`recording-*` 录屏、光标轨迹与音频转写链** | 属于演示录屏产品特性，偏离“1-to-N 设计工程治理闭环”，会显著膨胀主进程复杂度 | Phase 2 聚焦活体体系工作台、Chromium 选区评论、`V1/V2` Diff、与 ACP 闭环，不做录屏转写 |
| **`native/` macOS Swift 桥接工程与打包签名** | 引入平台原生编译依赖，破坏纯 Node/TS Monorepo 的简洁度与跨平台测试速度 | 保持 100% TypeScript / Electron / Node 实现，无 `native/*.swift` 构建脚本 |
| **将 Agent 直接指向生产全栈仓库做设计** | 会把 API 鉴权、全局 Store 和业务逻辑带入设计迭代上下文，导致预览报错与风格漂移 | 严格遵循 `ADR-0001`，设计期只运行与 `Production Repo` 解耦的纯 UI `Project` + 隔离 `Draft` |
| **让 Agent 直接接触 Git / Worktree / 发版工具** | Agent 误调用极易造成 worktree 损坏、版本串扰或“静默写入规范” | 严格遵循 `ADR-0002` / `ADR-0003`：Agent 仅接触 `@murasaki/mcp` 四类安全原语；一切规范沉淀必须人工显式 `Promote` |
| **多候选/评论隐式修改规范库** | 未经评审的临时对话与选区评论如果直接覆盖规则，会污染团队 `DDR` 与组件库 | 评论与局部多方案均随 `Draft` 隔离存储；唯有审查后人工确认 `Promote` 才会写入 `Project` 或上游 `DesignSystem` 新 SemVer 版本 |

---

## 4. 模块落位清单（Phase 2 映射）

- **Core (`packages/core`, 无 Electron 依赖，Seam 2 可直接测试):**
  - `src/workbench/comments-service.ts` — 元素锚定评论与图片附件持久化
  - `src/workbench/variation-service.ts` — 局部多候选方案快照切换与原子 `Keep` / `Discard`
  - `src/workbench/source-resolver.ts` — React `_debugStack` + `source-map-js` 溯源 + DOM 选区/Diff 注入脚本
  - `src/workbench/diff-service.ts` — 同路由双工作树（`V1` 只读对照 + `V2` 活跃 `Draft`）并发启停、DOM Diff 计算与一键 `Promote` 合并回收
  - `src/workbench/ds-sync-service.ts` — 活体体系组件编辑与引用 `Project` 热同步
  - `src/acp/adapters.ts` & `src/acp/client.ts` — 本地 Coding Agent 发现与基于 `@agentclientprotocol/sdk` 的 1:1 隔离会话管理
- **Workbench (`apps/workbench`, 单一 `electron-vite` 桌面应用):**
  - `src/main/` — BrowserWindow、`before-quit` 进程清理与透传 `@murasaki/core` 的 IPC handler
  - `src/preload/` — 安全 `contextBridge` 暴露 `window.murasaki`
  - `src/renderer/` — `shadcn/ui` 驱动的一级导航、`DesignSystem` 五层活体交互工作台、Chromium `<webview>` 选区/评论/切换条、同路由 `V1/V2` Diff + `DS Delta` 评审台、ACP 侧边栏
