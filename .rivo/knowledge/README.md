# Murasaki 项目知识库

本知识库按系统与能力域组织，记录 Murasaki 当前已核实的架构机制、契约边界与运维约定。

## 维护约定

1. 按系统或能力域合并更新，不按需求单号新建结项总结；只在出现独立新系统或全新能力域时新建专题。
2. 只写核实后的当前现状，被推翻的旧逻辑直接在原处删改，未验证的边界标进“已知缺口”。
3. 跨页面共用的协议只写一处，其他页面用链接引用。

## 专题导航

- [纯 UI 运行时与无限画布](runtime-and-canvas.md)：说明 `murasaki-ui-sdk` 零 `node_modules` 预览运行时、静态 HTML 导出、`murasaki.canvas.json` 画布协议、交互演示流与 Playwright 实时诊断机制。
- [设计体系与工作区存储](design-system-and-workspace.md)：说明独立资产模型（`Project` / `DesignSystem`）、五层设计体系 Schema、W3C DTCG 变量导出，以及当前待重构的改稿/审计/治理层现状。
- [Agent 接入与桌面工作台](agent-harness-and-workbench.md)：说明本地多 Harness 驱动（Claude CLI / Codex / Pi / ACP）、Skill 注入、权限守卫、Loopback HTTP MCP 与 Electron Workbench 结构。
