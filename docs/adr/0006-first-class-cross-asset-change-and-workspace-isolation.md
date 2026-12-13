# ADR-0006: 顶层一等公民 Change 实体、跨资产工作区覆盖与两层硬写隔离

- **Status**: superseded by [ADR-0007](./0007-independent-asset-drafts-pure-primitives-and-prompt-first-ux.md)
- **Date**: 2026-12-07
- **Related**: [ADR-0002](./0002-encapsulate-stateful-infra-behind-safe-agent-primitives.md), [ADR-0003](./0003-independent-versioned-design-systems-with-explicit-promote.md), [ADR-0004](./0004-canvas-manifest-and-scenes-harness.md), [ADR-0005](./0005-in-process-compiler-ui-sdk-runtime-and-static-html-artifacts.md)

> [!NOTE]
> 本文档已被 [ADR-0007](./0007-independent-asset-drafts-pure-primitives-and-prompt-first-ux.md) 正式取代：`1:N:N` 跨资产 `Change` 实体、跨库 `Workspace Override` 与外层 OS `sandbox-exec` 包装均已退休，架构回归独立资产 `Draft`（`1 改稿 = 1 Commit = 1 Tag`）、纯确定性原语、侧栏内联审批与 T3Code 式三档权限。

## Context

早期设计将隔离演进单元定义为附属于单一 `Project` 的 `Draft`（对应一个 Git worktree），在落地后暴露出五个相互耦合的结构性缺陷：

1. **独立 `DesignSystem` 无法走变更工作流**：`DesignSystem` 采用“工作区 + SemVer Tag 快照”模型，未接入 `Draft` 机制；而侧边栏 `ACP` 会话又强绑定 `(projectId, activeDraftId)`，导致在独立设计体系视图下无法开启对话或编辑，陷入死胡同。
2. **无法自然承载跨资产协同演进**：真实 1-to-N 迭代中，“第 11 个需求”经常同时需要修改 `DesignSystem`（例如新增 `Drawer` 组件）与 `Project`（在业务页中组装该组件）。如果二者被拆成互不相干的体系，要么被迫先发布半成品 `DesignSystem` 版本，要么只能靠临时文件拷贝绕过版本契约。
3. **底层工程术语与机制直接泄漏给设计师**：创建副本要求手填 `kebab-case` 唯一 ID，侧边栏空状态直接向用户展示 `ACP 会话`、`Git worktree` 等技术黑话；而在进入任何工程的基线视图时，甚至完全禁止开启只读对话。
4. **并行合并极易冲突卡死**：团队多人或单人多线并行推进变更时，UI 工程天然共享 `murasaki.canvas.json`、`ddr/index.json`、`patterns/index.json` 等核心索引文件；直接执行 `git merge --no-ff` 一旦冲突便只能整单报错中止，使并行能力形同虚设。
5. **跨工作区越界写入风险**：仅靠 `cwd` 指向目标 worktree 与 Skill 提示词约束无法阻拦拥有原生 `Bash` 或绝对路径写工具的 Agent 越界修改主基线或其他并行分支的文件。

## Decision

### 1. 统一顶层一等公民 `Change`（变更）

将演进隔离单元从单一 `Project` 下移出来，升级为与 `DesignSystem`、`Project` 并列的顶层一等公民 **`Change`**：

- **零门槛标识与三态模型**：用户只需输入自然语言标题（如“新增订单审批抽屉”），内部唯一标识（如 `chg_...`）由内核自动生成。状态机严格收口为 `Active`（进行中）→ `Merged`（已验收合入）或 `Discarded`（已废弃）。工作台提供独立的「变更」总览视图展示所有进行中/已归档变更、改动摘要与基线同步状态，界面全面采用“正式基线 / 进行中的变更 / 同步基线 / 验收并合入 / 丢弃”等设计语言，彻底隐藏 Git 与 `worktree` 概念。
- **1..N 资产工作区按需挂载**：单个 `Change` 可按需挂载一个 `Project`、一个 `DesignSystem`，或同时挂载 `DesignSystem` + `Project`（以及关联的多工程协同演进），底层由内核为每个挂载资产分配隔离 worktree。

### 2. 可选轻量级外部单据锚点（`Linked Ticket`）

在 `Change` 元数据中增加可选的 `linkedTicket` 结构（`provider`、`key`、`url`、`title`，如 Jira `PROJ-412`、Linear、飞书项目、GitHub Issue）：

- **绝不强制填写**：临时视觉调整与探索性改动可无单直接创建 `Change`。
- **只做锚点、不做工单系统**：单号徽章在变更列表、评审单（`DS Delta`）与 `MCP` 研发交接结果中透出并可直达原单据，支持后续通过外部 MCP 自动拉取需求描述作为上下文；坚决不自建 Sprint、看板、优先级、工时统计或脆弱的双向状态同步。

### 3. 跨资产依赖联动与原子收口（拒绝 `beta tag`）

当同一 `Change` 同时挂载 `Project` 与其引用的 `DesignSystem` 时，采用类似 `pnpm workspace` / `Cargo [patch]` 的**运行期工作区覆盖（Workspace Override）**，彻底避免产生任何临时 `beta` / prerelease Git Tag：

1. **进行期（`Active`）**：`murasaki.project.json` 保持原有干净的锁定 SemVer 版本不变；`resolveWorkspaceDesignSystem()` 在感知到当前 `Change` 同时挂载了对应 `DesignSystem` 时，在运行期透明将该 `DesignSystem` 的解析路径重定向至本 `Change` 内的 DS 挂载目录。由此实现业务页预览对在研组件的毫秒级热更新，同时对其他并行 `Change` 与主基线 100% 隔离。
2. **验收合入期（`Merged`）**：仅包含单个资产的 `Change` 直接合入对应主线；跨资产 `Change` 在人工评审确认后，由内核按依赖顺序原子收口：**① 先合入 `DesignSystem` 挂载区并由人工选定 SemVer 级别（`patch` / `minor` / `major`）发布正式不可变版本 → ② 内核自动更新 `Project` 清单将该依赖锁定升级至刚发布的新版本 → ③ 再合入 `Project` 挂载区**。由此保证主基线上的任意 `Project` 永远只锁定已发布的正式 `DesignSystem` 版本。

### 4. 三层无感冲突合并策略

为使多人/多任务并行真正可用，合并与同步基线按三层处理：

1. **结构化 JSON 语义三路合并**：`murasaki.canvas.json`、`ddr/index.json`、`patterns/index.json`、`exceptions.json` 等索引文件由内核按实体 ID 执行语义级三路合并，绝不依赖 Git 行级文本合并；当并行变更在画布新增的画板坐标重叠时，内核自动向空白区域偏移平铺。
2. **文件级隔离约定**：鼓励业务页面与独立组件采用单文件隔离与自动发现机制，减少对集中式路由/索引源码文件的碰撞概率。
3. **罕见 UI 源码同段冲突的托管整合**：同步基线时若遇同一组件/页面源码冲突，内核不向用户暴露 `<<<<<<< HEAD` 等冲突标记，而是在沙箱中将基线差异交由当前 `Change` 绑定的 Agent 做语义级代码整合，并自动重跑 `Baseline Audit` 后以实时视觉 Diff 呈现给人工确认。

### 5. 基线只读自由对话、托管建变更、严禁 Agent 合分支与两层硬隔离

1. **权责边界**：基线视图允许随时开展无限制只读对话；需要修改时可由用户点击创建或由 Agent 调用高语义原语 `propose_change` 向内核申请创建并切入 `Change`；**严禁 Agent 调用任何合并（`Merge`）或发版（`Release`）动作**，合入与发版必须由人类在评审台显式确认后由内核原子执行。
2. **两层硬写隔离**：
   - **第一层（ACP 协议权限守卫，全平台生效）**：基线态拒绝全部写入操作；变更态校验路径白名单（仅允许读写本 `Change` 挂载的工作区目录）并拦截原语外的 `git` 写命令。
   - **第二层（OS 级轻量写沙箱，macOS / Linux 默认启用）**：直接复用成熟开源包 `@anthropic-ai/sandbox-runtime`（`SandboxManager`，分别调用 macOS Seatbelt 与 Linux `bubblewrap`）包裹 Coding Agent 子进程。只做文件系统写边界锁定（放行当前 `Change` 挂载目录、Agent CLI 自身状态目录与 `/tmp`，显式 `denyWrite` 锁死 `~/.murasaki/` 下的其他并行 `Change`、主基线与全局注册表），不阻断大模型 API 网络与本地 CLI 认证，在特殊环境可配置降级回第一层守卫。

## Considered Options

- **方案 1：取消并行机制，退回单工作区线性修改**：否决。虽然能消除分支概念与合并冲突，但无法支撑团队多人并行设计以及同时推进互不干扰的多项需求，与 Murasaki 面向产研融合团队的长期定位相悖。
- **方案 2：为跨资产变更生成临时 `beta` / prerelease Git Tag 供 Project 引用**：否决。未验收或最终被废弃的变更会产生大量垃圾 Tag 污染设计体系版本历史，每次改一行组件代码还需重打 Tag，破坏 SemVer 的不可变契约。
- **方案 3：借鉴 Multica 彻底不做文件系统沙箱，或自行封装 `sandbox-exec`/`bwrap`**：否决。Multica 面对的是需要操纵各类宿主运维 CLI 的通用研发场景，只能将安全隔离外包给宿主机账号或 VM；而 Murasaki 运行在零 `node_modules` 的纯 UI 沙箱内，没有重型宿主 CLI 包袱，且直接复用 `@anthropic-ai/sandbox-runtime` 可避免重复造轮子并消除跨 `Change` 越界写隐患。
- **方案 4：在 Murasaki 内自建完整任务/Sprint 看板替代外部工单系统**：否决。过度增加产品复杂度与状态同步负担，违背奥卡姆剃刀原则；轻量 `Linked Ticket` 锚点已足够打通全链路可追溯性。

## Consequences

- **正向收益**：`DesignSystem` 与 `Project` 获得完全同构、零黑话的演进体验；跨资产需求可无缝闭环验证并守住正式发版契约；并行 `Change` 真正具备可合并性与防越界安全底线；可选单据锚点自然连接上游需求与下游 `MCP` 研发交接。
- **后续工程改造范围**：需在内核将现有 `DraftService` 演进为支持跨资产挂载、自动 ID、`Linked Ticket` 与语义合并的 `ChangeService`；在 `resolveWorkspaceDesignSystem()` 中增加同 `Change` 工作区覆盖解析；升级 `AcpSessionManager` 支持基线只读模式并集成 `@anthropic-ai/sandbox-runtime`；在 Workbench 补齐一等公民「变更」视图、跨资产验收发版引导及无感“开口即建”交互。
