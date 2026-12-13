# ADR-0007: 独立资产改稿模型、纯确定性原语、对话审批闭环与 Prompt-First 体验

- **Status**: accepted
- **Date**: 2026-12-08
- **Supersedes**: [ADR-0006](./0006-first-class-cross-asset-change-and-workspace-isolation.md), partially supersedes [ADR-0002](./0002-encapsulate-stateful-infra-behind-safe-agent-primitives.md)
- **Related**: [ADR-0001](./0001-decoupled-pure-ui-preview-with-framework-agnostic-protocol.md), [ADR-0003](./0003-independent-versioned-design-systems-with-explicit-promote.md), [ADR-0004](./0004-canvas-manifest-and-scenes-harness.md), [ADR-0005](./0005-in-process-compiler-ui-sdk-runtime-and-static-html-artifacts.md)

## Context

在将 ADR-0006 落地至内核与 Workbench 的实践中，暴露了四个违背第一性原理与奥卡姆剃刀原则的结构性问题：

1. **强行引入 `1 Change : N Projects : N DesignSystems` 过度建模了现实协作**：实际产研迭代中，`Project` 与 `DesignSystem` 的演进节奏与维护者高度独立——例如项目做到一半发现设计体系缺少某种组件状态时，正确动作是在 `DesignSystem` 中独立发起一次组件迭代并发布新版，而不是将两者死锁在同一个多分支 `Change` 实体下并用 `Workspace Override` 强行联调。为此硬造出的第四种顶层工作区模式、多选挂载弹窗和顶栏资产胶囊，带来了沉重的理解与切换摩擦。
2. **自定义 OS 级写沙箱（`sandbox-exec`）与宿主 CLI 冲突且维护成本高**：通过 `@anthropic-ai/sandbox-runtime` 为第三方 Coding Agent 子进程强制套壳后，既频繁因 CLI 自身配置文件写入（如 `~/.dsh/profiles/acp/cordis.yml` 的 `EPERM`）中断连接，又与 Codex / DeepSeek Harness 等 CLI 自身内置的 macOS Seatbelt 沙箱发生嵌套冲突（`sandbox-exec: Operation not permitted`），实质上破坏了用户正常使用。
3. **按钮触发与对话触发双轨并行，诱发冗余点击与「Agent 套 Agent」**：如果在 UI 定稿按钮后又拉起独立 Agent 生成摘要再二次确认，既多出一次点击，也让确定性原语违背纯函数原则；另一方面，彻底禁止 Agent 调用受控生命周期原语，又迫使本应由主会话连贯解决的合并冲突与提交摘要割裂开来。
4. **内部工程黑话向设计师与产品用户泄漏**：无论是前端 UI 还是注入给 Agent 的会话上下文，直接透出了 `1:N:N`、`worktree`、`__baseline__`、`kebab-case ID`、`DDR`、`Exemplar`、`DS Delta`、`Pure-UI` 等工程内部名词，导致工作台与 AI 回复脱离设计语境、理解门槛极高。

## Decision

回归极简、原生 AI 协作的设计哲学，确立以下五项核心架构决策：

### 1. 独立资产模型（彻底解耦项目与设计体系）

工作台与内核仅保留两个一级资产主体：**`Project`（项目）** 与 **`DesignSystem`（设计体系）**，全面退役 `Change` 实体、跨资产 `Workspace Override` 及需求分组标签：

- **解除强绑定**：`Project` 不强制依赖 `DesignSystem`——既可以绑定指定版本的 `DesignSystem` 以复用规范，也可以零设计体系独立创建和运行（例如独立交互原型、活动页乃至幻灯片 / PPT）。
- **独立双态演进**：每个 `Project` 与每个 `DesignSystem` 各自独立拥有自己的 **`正式版`（Main 与不可变版本历史）** 和 **`改稿`（Draft）**，互不挂载、互不耦合。若项目迭代需要新增公共组件，直接在对应 `DesignSystem` 中新建改稿并定稿发版，项目再按需升级绑定版本即可。

### 2. 单行道改稿与版本模型（`1 改稿 = 1 Commit = 1 Tag`）

每个 `Draft`（面向用户统一称作「改稿」）严格遵循单行道三态生命周期：

- **三态定义**：`active`（进行中，持有独立隔离工作区目录）→ `merged`（已定稿：将改动以 `git merge --squash` 合并为 `main` 上的 1 条干净提交 + 1 个不可变版本 Tag，立即销毁 worktree 与临时分支，关联对话转为只读归档，**绝不允许二次编辑或二次合入**）或 `discarded`（已放弃：立即销毁 worktree 与临时分支，正式版分毫不动）。
- **零分支切换与无感冲突交接**：资产主目录（`projects/<id>/` 或 `design-systems/<id>/`）永远停留在 `main`（正式版），绝不执行 `git checkout` 污染主目录；活跃改稿始终落在独立的 `worktrees/<draftId>/` 目录。执行 `finalize` 原语时：
  1. 先在 `worktrees/<draftId>/` 内将最新 `main` 合入改稿分支；
  2. 若存在冲突，**`main` 保持完全未动**，纯函数立即中止并将结构化冲突文件列表返回给当前会话的主 Agent；
  3. 当前主 Agent 本身持有全部设计上下文与改稿目录写权限，直接解决冲突后重新调用 `finalize --continue`；
  4. 无冲突后，主目录直接执行 `git merge --squash` + `git commit` + `git tag`，随即清理临时 worktree 与分支。

### 3. 纯确定性原语与对话审批闭环（严禁工具内嵌套唤起 Agent）

- **100% 纯函数原语**：内核对外提供给 CLI 与 MCP 的全部原语（`create_project`、`create_design_system`、`open_draft`、`finalize_draft`（支持 `--continue`）、`discard_draft`、`inspect`、`audit`、`preview_*`）**全部是纯确定性代码事务**（执行文件/Git/SQLite/进程操作并吐出结构化结果），**严禁在任何工具或 CLI 内部反向唤起 LLM 或启动子 Agent**。
- **确定性操作与对话审批的职责切分**：
  - **界面按钮只保留极简只读导航与状态观测**：首页入口、顶栏在 `正式版 / 改稿 / 历史版本` 间一键切换、打开视觉对比视图、切换三档权限开关。
  - **状态写迁移统一由主 Agent 调用纯函数原语 + 内联审批卡收口**：开改稿、定稿、放弃等动作均由当前主 Agent 准备人话改动摘要与参数并调用原语；其中高影响原语（在正式版发起 `open_draft`、`finalize_draft`、`discard_draft`）在侧栏对话流内强制渲染 **`AskUserQuestion` 风格的内联批准卡**——人类只点 1 次确认即可直达完成，零二次点击，且冲突能就地交回主 Agent 闭环消化。
- **可选工具模型（Utility Model）的唯一边界**：沿用同构 Harness 封装，用户可在设置中指定低成本快模型（如 DeepSeek Flash、Gemini Flash），**但仅限无主会话介入的纯粹 UI 辅助场景**（例如根据首页用户输入的一句话需求自动生成中文显示名与内部标识、为新建对话自动总结短标题），绝不嵌入任何工具内部调用链。

### 4. T3Code 式三档权限开关（与画布版本正交）并移除自定义 OS 沙箱

- **撤除自定义 OS 沙箱外壳**：从内核与进程启动链路彻底移除 `@anthropic-ai/sandbox-runtime` / `sandbox-exec` 包装层，不再干扰本地 CLI 的配置写入、登录态或其内置原生沙箱；改为依靠协议层审批门禁与清晰的工作目录边界实现可控协作。
- **侧边栏三档权限与画布版本完全正交**：在对话输入框旁提供类似 T3Code 的三档权限选择器——**`仅咨询`（Ask）**、**`需确认`（Supervised）**、**`自动执行`（Auto）**：
  - 该权限只控制 Agent 调用写入工具与命令前是否拦截或弹窗审批，与当前画布正在浏览「正式版」还是「改稿」完全正交；
  - 当处于 `正式版` 时，`仅咨询` 禁止一切变更原语；`需确认` 下由主 Agent 通过内联批准卡询问是否开启新改稿；高影响终态原语（`finalize_draft`、`discard_draft`）在任何档位下均保留显式人工内联确认。

### 5. Prompt-First 首页与《设计体系》共享语言（Shared Language）

- **2026 Prompt-First 首页**：工作台首页以居中的自然语言输入框为核心（“描述你想做的页面、产品或设计体系…”），底部仅保留极轻选项（`做项目` / `做设计体系`、可选设计体系、模型选择），下方展示既有项目与设计体系卡片；**全部内部标识（slug / id）由系统自动生成，不再向用户索取 `kebab-case ID`**。
- **对齐《设计体系》（Alla Kholmatova）的共享语言表**：保持底层存储 Schema 与兼容字段稳定的同时，前台 UI 文案与注入给 AI 的系统语境严格执行“共享语言”映射，彻底屏蔽研发黑话：

| 底层 Schema / 工程概念 | 前台 UI 与 AI 对话共享语言 |
|---|---|
| `Project` / `Pure-UI Project` | **项目** |
| `DesignSystem` | **设计体系**（可简称组件库） |
| `main` / `__baseline__` | **正式版** |
| `Draft` / `worktree` | **改稿**（内部标识与目录完全隐藏） |
| `Foundation` | **设计原则**（与全局布局框架） |
| `Tokens`（颜色/字体/间距等） | **设计变量 / 感知模式** |
| `Product Component` | **组件** |
| `Business Pattern` | **功能模式** |
| `Exemplar` | **参考页** |
| `DDR` | **设计约定** |
| `Exception Ledger` | **特例说明** |
| `SemVer Tag` | **版本号** |
| `DS Delta` / `Promote` | **体系变动说明** / **沉淀到设计体系** |

- **AI 设计师搭档人设约束**：在会话上下文构造阶段显式注入对话准则，要求 Agent 面向设计师和产品经理说话，聚焦页面、组件、交互与规范本身，严禁主动透出 `__baseline__`、本地文件路径、`worktree`、MCP 工具名称或底层命令行报错。

## Considered Options

- **继续保留 `1:N:N Change` 与 `Workspace Override`**：否决。实际使用证明跨资产捆绑是低频伪需求，强行抬升了 90% 日常单项目/单体系迭代的操作与理解成本。
- **在 `finalize` CLI / MCP 工具内部唤起轻量 Agent 总结 Diff 与生成提交信息**：否决。主 Agent 调工具、工具再套娃唤起 Agent，破坏工具纯函数语义、增加延迟与失败面；由拥有完整上下文的主 Agent 自行撰写摘要传入纯确定性原语最简洁可靠。
- **保留自定义 `@anthropic-ai/sandbox-runtime` 外层 `sandbox-exec` 沙箱并逐一为各 CLI 打补丁**：否决。无法根治与第三方 CLI 自带 Seatbelt 沙箱嵌套时的内核级冲突，MVP 阶段属于低 ROI 过度设计。
- **为已定稿的 `Draft` 支持类似 GitLab MR 的重新打开与二次合入**：否决。破坏 `1 改稿 = 1 Commit = 1 Tag` 的不可变历史心智，增加大量状态分支；任何定稿后需要继续演进的需求直接基于最新正式版一键开启新改稿即可。

## Consequences

- **架构大幅减负**：核心域只剩 `Project`、`DesignSystem` 与各自的 `Draft`，彻底消除第 4 种工作区模式与双轨（历史草案 vs 变更）状态并存的割裂感。
- **交互直觉与人机协同顺畅度显著提升**：首页直接对话冷启动、独立项目免绑设计体系（原生支持独立原型与幻灯片）、侧栏三档权限与内联审批卡形成统一闭环，AI 回复与全站文案回归设计师自然语言。
- **待执行的重构清理范围**（将在随后的重构计划中分步落地）：
  1. 从 `@murasaki/core` 移除 `ChangeService`、`Workspace Override`、以及 `@anthropic-ai/sandbox-runtime` OS 沙箱包装层，将单资产 `DraftService` 升级为 `1 改稿 = 1 Commit = 1 Tag`（含冲突自动转交 + `--continue`）纯确定性原语；
  2. 为 `AcpSessionManager` 接入三档权限策略、内联原语审批卡及「设计师搭档」去黑话上下文提示；
  3. 精简 `packages/mcp` 与 `packages/cli`，退役 `propose_change` / `change_*` 等跨资产指令，暴露 `open_draft` / `finalize_draft` / `discard_draft` 纯函数原语；
  4. 重构 `apps/workbench`：移除 `ChangesView` 与 `workspaceMode: "change"`、实现 Prompt-First 首页（含可选 Utility Model 自动起名与独立项目支持）、T3Code 式三档权限选择器、内联审批卡及全站「共享语言」文案替换。
