# 纯 UI 运行时与无限画布

适用范围：`packages/core/src/runtime/`、`packages/core/src/schemas/canvas.ts`、`packages/core/src/workbench/canvas-service.ts`、`packages/core/runtime-src/`、`apps/workbench/src/renderer/src/views/CanvasPreviewView.tsx`

## 核心机制与数据落点

### 1. 协议跨端无关 + 预览单栈锁定
- 上层设计体系协议（W3C DTCG Token、组件契约与 `targetMapping`、功能模式、设计约定、MCP 查询）保持框架与终端平台无关。
- 内部活体预览严格锁定单一技术栈：React 19 + 进程内实时编译 + 预打包 Native ESM 运行时（`runtime: "murasaki-ui-sdk"`），零 `node_modules` 安装。
- 预打包运行时（`packages/core/src/runtime/runtime-bundle.ts`）通过 Import Map 提供 `react`、`react-dom`、`lucide-react`、`@murasaki/runtime` 及 `@ui-sdk/core` / `@ui-sdk/react/*` 无头交互原语；`PreviewRuntimeManager`（`packages/core/src/runtime/preview-server.ts`）负责按需启停、动态空闲端口分配及孤儿进程清理。
- 静态导出（`packages/core/src/runtime/static-exporter.ts`）可将项目打包为独立可运行的静态 HTML 产物与研发交接包。

### 2. 无限画布协议（`murasaki.canvas.json`）与 `UI = f(props)`
- 页面文件位于 `src/pages/*.tsx`，每个导出组件按 `UI = f(props)` 编写，通过不同 `props` 表达空态、弹窗、标签页等状态，不生成冗余 `.scenes.tsx` 包装文件。
- `murasaki.canvas.json`（Schema 见 `packages/core/src/schemas/canvas.ts`）声明画布上的多页（`pages`）、画板（`frames`：`page`、`title`、`stateTag`、`file`、`export`、`props`、`x/y/w/h`）、分组（`groups`：`flow` / `states` / `variants` / `responsive` / `verify`，含可选 `recommend`）、连线（`edges`）与便签/标题（`notes`）。
- 交互演示流位于 `murasaki.flows.json`（Schema 见 `packages/core/src/schemas/project.ts`），供 Present Mode 自动回放端到端路径。

### 3. 实时浏览器诊断（Playwright）
- `LivePreviewDiagnostics`（`packages/core/src/runtime/live-preview-diagnostics.ts`）基于 `playwright-core` 复用单一空闲自动回收的无头 Chromium 实例，向 MCP 暴露 `preview_console`、`preview_screenshot`、`preview_inspect`、`preview_interact`。
- `viewport-capture.ts` 支持桌面端（`1440×900`）与窄屏（`390×844`）多视口截图与运行时报错采集。

## 约束与设计理由

- **严禁耦合生产业务逻辑**：设计工作区只运行纯 UI 与结构化 Mock 数据，绝不接入后端 API、鉴权守卫或生产全局 Store，保证预览轻快且上下文干净。
- **单工作区零 `node_modules`**：通过进程内编译与预打包 ESM 运行时，避免每个设计项目重复安装数百 MB 依赖。

## 变更与运维（含已知缺口）

- 修改预打包运行时依赖时需同步检查 `packages/core/src/runtime/runtime-bundle.ts` 与 `packages/core/runtime-src/murasaki-runtime.tsx`。
- 关键测试：`packages/core/tests/runtime-preview.test.ts`、`packages/core/tests/canvas-scenes.test.ts`。
- **已知缺口**：预览运行时仍使用生产版 React bundle 导致报错信息被压缩，且 `PreviewRuntimeManager` 内部文件监听与 Electron 主进程 `WorkspaceWatcher` 尚处于双轨并存状态（已在 `unified-workspace-convergence` 立项收敛）。

## 演进来源

- `2026-11-core-and-ds-foundation` 协议层跨端无关与预览解耦（2026-11）：[归档](../archived/2026-11-core-and-ds-foundation/)
- `2026-12-canvas-ui-sdk-runtime` 无限画布协议、`murasaki-ui-sdk` 进程内编译运行时与静态导出（2026-12）：[归档](../archived/2026-12-canvas-ui-sdk-runtime/)
- `2026-12-linear-studio-reset` `PageCheckService`（`floor` / `reflex` / `delta`）确定性体检传感器与画布选择组（2026-12）：[归档](../archived/2026-12-linear-studio-reset/)
