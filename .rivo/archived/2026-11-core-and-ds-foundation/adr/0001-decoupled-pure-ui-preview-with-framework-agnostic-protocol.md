# 采用“协议层跨端无关 + 预览层纯 UI 单栈”双层分离架构

Status: superseded by [ADR-0005](./0005-in-process-compiler-ui-sdk-runtime-and-static-html-artifacts.md) (protocol separation preserved; Vite + `UiLibraryPreset` preview runtime superseded by Murasaki's in-process compiler & pre-bundled `@ui-sdk` runtime)

Murasaki 将设计工作区定义为与 `Production Repo` 解耦的纯 UI 前端工程；上层设计体系协议（W3C DTCG `Token`、组件元信息与 `targetMapping`、`Pattern`、`DDR`、MCP 契约）保持 100% 框架与平台无关，而 MVP 内部活体预览渲染引擎严格锁定单一栈 **React + Vite + pnpm**（默认采用 Base UI 无样式原语，支持按需引入 Ant Design、shadcn/ui 等纯 UI 库及 `Visual Twin`）。这一分离既防止生产侧业务逻辑拖垮预览画布，又避免在单人可承受的 MVP 周期内同时维护多套跨端渲染运行时。

## Considered Options

- **纯原始 HTML/CSS 散装画布**：否决。无组件实例机制，无法实现改一次组件全站联动；难以承载 B 端复杂交互（如 `Drawer`、`Table`、日期范围选择）；也无法可靠地结构化算出 `DS Delta`。
- **直接挂载 `Production Repo` 运行**：否决。生产仓库通常耦合后端接口、鉴权守卫、全局 Store 与历史构建配置，导致画布脆弱、Agent 上下文过载且难以独立复用。
- **MVP 同时维护 React + Vue + 原生端多套预览运行时**：否决。每增加一套预览栈，元素选区、活体渲染与依赖管理维护成本成倍膨胀，违背最小可行内核约束。

## Consequences

- React / Web / Tauri 团队可直接获得零损耗的活体预览与近乎直出的纯 UI 源码交付。
- Vue / iOS / Android / Qt 团队在设计评审期仍以单栈 Web 近似交互完成确认，交付期则依据协议层导出的语义 `Token`、`DDR` 与组件 `targetMapping` 由目标端 Coding Agent 原生实现，无需从散装样式中逆向猜测组件语义。
