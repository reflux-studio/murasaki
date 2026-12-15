# 封装全部有状态底层事务于内核，并以纯确定性原语约束 Agent 边界

Status: partially superseded by [ADR-0007](./0007-independent-asset-drafts-pure-primitives-and-prompt-first-ux.md)
Related: [ADR-0007](./0007-independent-asset-drafts-pure-primitives-and-prompt-first-ux.md)

> [!NOTE]
> 本决策中“内核封装 Git / Worktree / Dev Server 等有状态底层事务为纯确定性原语”的骨架继续有效；但下文涉及的外层 `@anthropic-ai/sandbox-runtime` OS 沙箱包装、跨资产 `Change` 模型以及“禁止 Agent 调用经人工内联审批的定稿/放弃原语”的部分已被 [ADR-0007](./0007-independent-asset-drafts-pure-primitives-and-prompt-first-ux.md) 取代。

所有强状态副作用与事务一致性操作（Git 暂存、提交、Worktree 建删、分支合并、Tag 发布、SemVer 升版、`Change` 生命周期调度、`Sandbox` 初始化与销毁、Dev Server 进程与动态端口管理、注册表落盘与异常回滚）全部由 Murasaki Core 以确定性代码原子托管，**严禁暴露原始 Git 或底层状态命令给 AI Agent**。

权责与隔离边界遵循四条铁律：
1. **基线态无限制只读咨询**：在任意基线视图可随时开启侧边栏对话，但会话强制处于只读态，拒绝一切写入类工具调用。
2. **托管提议建变更**：Agent 可在需要动手修改时调用高语义原语 `propose_change` 提交变更标题、涉及工程与可选 `Linked Ticket`，实际工作树建置与会话切入由内核原子完成。
3. **严禁 Agent 自行合并或发版**：分支合并（`Merge`）与 SemVer 发版（`Release`）涉及多人共享基线改写及 `DS Delta` / `Promote` 治理审批，**只能由人类在评审台显式点击确认并交由内核原子执行，绝对禁止 Agent 自主合并分支或发版**。
4. **两层硬写隔离（不依赖提示词自律）**：第一层为全平台默认生效的 ACP 协议级权限与路径守卫，拦截基线写入、跨 `Change` 越界路径及原语外 `git` 修改命令；第二层在 macOS / Linux 默认复用开源的 `@anthropic-ai/sandbox-runtime`（Seatbelt / `bubblewrap`）为 Agent 子进程施加 OS 级文件系统写沙箱，仅对当前 `Change` 挂载的工作区目录、Agent CLI 自身状态目录与 `/tmp` 开放写权限，对 `~/.murasaki/` 下的所有主基线、全局注册表及其他并行 `Change` 目录强制禁止写入，同时保留本地 CLI 登录态与模型 API 网络连通性。

Agent 仅可通过统一 MCP/CLI 调用四类受限高语义安全原语：资产与画布查询、提议创建 `Change`（`propose_change`）、当前 `Change` 挂载区内的受限纯 UI 编辑、触发 `Baseline Audit` 与提交 `Proposed` 治理提案。

## Considered Options

- **允许 Coding Agent 自由运行 shell/git 管理变更与合并分支**：否决。大模型在长会话下存在高概率漏调、误删分支、污染主干基线或绕过人工 `Promote` 审查直接自写自合的风险，难以通过提示词彻底根治。
- **采用 Multica 式的无沙箱宿主机委托执行，或从零自研 OS 沙箱封装**：否决。前者无法阻止拥有 Bash / 绝对路径写工具的 Agent 在同一工作区下跨 `Change` 改坏兄弟目录或主基线（Multica 之所以放弃内置沙箱是因为通用研发 Agent 需操作重型宿主 CLI，而 Murasaki 是零 `node_modules` 的纯 UI 沙箱，无此包袱）；后者重复造轮子，直接复用 Anthropic 开源的 `@anthropic-ai/sandbox-runtime` 即可获得经验证的 Seatbelt / `bubblewrap` 隔离能力。
- **在内核中硬编码复杂的扫盘、审美与语义审查引擎**：否决。存量代码提取、跨页一致性审查与研发交接需要极高上下文弹性，应交由可独立迭代的配套 Skills 处理，而非写死在内核中。

## Consequences

- 软件内核保持极薄，所有事务不变量与跨 `Change` 写隔离边界可通过真实文件系统与 Git 黑盒测试（Seam 1）完全锁死。
- 所有设计方法论与判断力集中在配套的 6 个 Skills 中持续调优，内核稳定性和策略迭代速度互不牵制。
- Agent 既能在基线视图零门槛答疑和起草需求，又无法破坏主基线或串联污染并行变更；任何规范新增、修改或破例提案均停留在 `Proposed` 状态，必须经由人工确认后才由内核事务正式合入与发布。
