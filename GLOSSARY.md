# Murasaki

面向 1-to-N B 端产品迭代的设计工程化工作台，通过结构化的五层活体设计体系、变更隔离与显式治理沉淀，保障持续新增业务页面时视觉、组件契约与历史设计决策的跨页一致性。

## Language

### 核心资产实体

**DesignSystem**:
独立存在、带语义化版本号的活体设计体系资产包，可被多个项目按指定版本引用。
_Avoid_: Brand, Theme, UI Kit, Style Guide

**Project**:
面向单个产品或应用线的纯 UI 设计工程，显式锁定所依赖的 `DesignSystem` 版本并承载该应用的页面、示例数据与局部治理台账。
_Avoid_: App, Production Repo, Codebase

**Production Repo**:
承载真实业务逻辑、后端接口、鉴权与状态管理的生产研发代码仓库，与 `Project` 运行态严格解耦。
_Avoid_: Design Workspace, Target App

**Change**:
顶层一等公民变更单元，拥有内核自动生成的内部标识与自然语言标题，支持挂载单个资产（`Project` 或 `DesignSystem`）或跨资产联动（`DesignSystem` + `Project`）的隔离工作区，承载多人/多任务并行迭代、基线同步、对比评审、废弃或原子验收合入（`Active` → `Merged` / `Discarded`）。
_Avoid_: Branch, Draft, Copy, Worktree, v1/v2 File

**Linked Ticket**:
挂载于 `Change` 上的可选轻量级外部工作项锚点（记录 `provider`、`key`、`url` 与可选 `title`，如 Jira `PROJ-412`、Linear、飞书项目、GitHub Issue），用于串联业务需求、设计评审与研发交接，而不将工作台变为工单管理系统。
_Avoid_: Issue Tracker, Sprint Task, Epic

**Sandbox**:
为每个 `DesignSystem` 或 `Project` 划定的独立资产与依赖隔离边界，并面向 Agent 会话实施两层运行期写隔离（ACP 协议路径守卫 + 基于 `@anthropic-ai/sandbox-runtime` 的 OS 级轻量文件系统写沙箱），确保只读基线会话不可写入、活跃 `Change` 会话无法越界修改主基线或其他并行 `Change`。
_Avoid_: Container, VM, Environment

### 五层活体设计体系

**Foundation**:
决定产品整体气质与跨页骨架一致性的基础规约，包含设计原则、语调与页面布局框架。
_Avoid_: Brand Doc, DESIGN.md

**Token**:
平台无关的语义化设计变量（色板、字号、间距、圆角、阴影等），构成全体系唯一的视觉样式真相源。
_Avoid_: CSS Variable, Style Constant, Hex

**Product Component**:
面向本产品收口约束后的活体纯 UI 组件资产，包含合法变体矩阵、使用场景边界与跨端目标映射。
_Avoid_: Widget, Element, Specimen

**Visual Twin**:
从 `Production Repo` 剥离业务逻辑后提取出的纯 UI 组件孪生体，仅依赖示例输入即可在设计侧 1:1 复现生产视觉与基础交互。
_Avoid_: Mockup, Mirror, Stub

**Pattern**:
面向高频业务场景的多组件固定组合蓝图与槽位契约（如筛选列表、抽屉编辑、危险确认流）。
_Avoid_: Block, Snippet, Template

**Exemplar**:
经人工验收并纳入体系的典型标杆页面，用作后续新增需求与跨页一致性审查的视觉和结构参照。
_Avoid_: Demo Page, Sample, Reference Screenshot

### 治理与演进

**DDR**:
Design Decision Record（设计决策记录），结构化记录团队设计习惯与架构拍板，生命周期在 `Proposed`、`Accepted` 与 `Superseded` 之间流转。
_Avoid_: Design ADR, Rule Note, Chat Memory

**Exception**:
单个业务页面因特殊场景经审批偏离既有规范或 `DDR` 的受控特例，仅作用于本页而不污染全局默认规则。
_Avoid_: Override, Hack, Drift

**Exception Ledger**:
集中登记并追踪 `Project` 内全部页面级 `Exception` 的受控台账，用于识别跨页重复出现的待升级模式。
_Avoid_: Waiver List, Tech Debt Log

**DS Delta**:
需求评审阶段生成的结构化设计体系差异清单，明示本次改动复用的既有资产、新增破例以及待审治理提案。
_Avoid_: Visual Diff, Pixel Diff, Git Diff

**Promote**:
经人工显式确认的治理升级动作，将评审沉淀的新决策、新 `Pattern` 或新组件变体正式合入 `Project` 或发布为上游 `DesignSystem` 新版本。
_Avoid_: Auto-learn, Sync, Save Memory

**Baseline Audit**:
交付评审前执行的确定性底线核验，用于捕获构建故障、运行异常、布局破损与绕过体系的裸样式。
_Avoid_: Linter, Critique, Visual Review
