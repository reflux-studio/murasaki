# 003：采用画布内选择组替代单文件变体，并复用宿主原生 Subagent 做独立审计

状态：接受（用户，2026-12-14）
依赖：001、002
影响模块：M3、M5、M6

## 背景

在单人设计工作流中有两类高频协同需求：
1. **多方案比选**（例如调研期的元素拼贴、实施期的 2–3 种布局候选）：原有 `VariationService` 通过在单一源码文件上覆盖切换内容实现，无法同时并排看见多个方案，且绑定了 `draftId` worktree。
2. **独立设计审计**（审计阶段避免画图 Agent 自己审自己）：需要一个干净上下文的独立审阅者。

经调研 `ryugi-1.51.2` 与 `t3code` 源码，结合奥卡姆剃刀原则，需要确定最轻量且原生好用的落地形态。

## 可行选项

### 多方案比选
- **选项 A（保留 `VariationService`）**：继续做单文件切换条。无法横向对比，且强耦合旧 `DraftService`。
- **选项 B（借鉴 Ryugi 的画布内选择组）**：在 `murasaki.canvas.json` 的 `CanvasGroupSchema` 中新增 `choose?: boolean`（复用已有 `recommend?: string`）。画布渲染时为选择组内每个画板顶部挂载暖橙色（`#c65d3b`）单选圈、`Recommended` 标签与选中 3px 描边，并在画布底部浮出统一提交栏，一键将所选画板与批注发回当前侧栏对话。

### 独立审计 Subagent
- **选项 A（借鉴 T3Code 自建 `OrchestratorMcpService`）**：在 Murasaki 内自建跨进程子代理编排器、任务调度与子线程存储。改动量巨大（数千行），属于面向多机并发的过度设计。
- **选项 B（复用宿主 Harness 原生 Subagent + 工作台轻量可视化卡片）**：已核实本地主流 Harness 均原生支持干净上下文 Subagent：Claude Code（`Agent` / `Task`）、Codex（`spawn_agent` / `collabAgentToolCall`）、**Antigravity（`agy acp`，`invoke_subagent`）**、**DeepSeek Harness（`dsh --profile acp`，内置 `@deepseek-ai/dsh-tool-subagent`，工具名 `subagent` / `subagent_fork`）**、OpenCode（`task`）。`design-audit` 技能直接指引调用宿主原生 Subagent 执行独立设计总监审阅（仅对确实不支持原生 Subagent 的轻量 CLI 如 `pi-rpc` 降级为传感器驱动的清单自检）；Murasaki 在驱动解析层（`claude-cli`、`codex-app-server`、`acp-driver`）统一识别上述工具名并标记 `kind: "subagent"`，在 `ChatTimeline.tsx` 中渲染为类似 T3Code `V2LifecycleRow` 的紧凑折叠卡片（角色标题、状态灯、耗时、展开看摘要；Antigravity 不流式回传子步骤，仅展示状态与最终审阅结论，不逆向读其本地私有数据库）。

## 决定与理由

多方案比选采用**选项 B（画布内选择组）**，独立审计采用**选项 B（复用宿主原生 Subagent + 轻量折叠卡片）**。

- 画布内并排选择本身就是设计师最自然的直觉，且完全复用 Murasaki 现有的 `murasaki.canvas.json` 分组与内嵌侧栏会话，无需额外外部文件监控进程。
- 复用 Harness 原生 Subagent 彻底省去自研编排器的维护成本，同时通过驱动层识别与 UI 折叠卡片保证用户能清晰看见“独立审计代理正在工作”的体感。

## 后果

- **收益**：可彻底删除 `VariationService`（333 行）；画布选择体验与调研期“元素拼贴”严丝合缝；Subagent 支持以极小代码量覆盖 Claude Code / Codex / ACP 主流 Harness。
- **代价**：对于本身不具备原生 Subagent 能力的轻量 CLI（如 `pi-rpc`），独立审阅仍需降级为同会话清单核对（并在审计报告中如实标明）。
