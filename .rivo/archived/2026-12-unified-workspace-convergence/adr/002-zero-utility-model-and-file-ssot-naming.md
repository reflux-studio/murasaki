# 002：彻底砍掉独立工具模型，以不可变目录 ID + `workspace.json` 文件事实源解决异步起名

状态：接受（用户，2026-12-17）
依赖：001
影响模块：F3

## 背景

此前引入 `murasaki:utility:deriveMeta`、`utilityAdapterId` 与 `SummaryGeneratorService`（`UtilityModelCompleter`），初衷是解决两个问题：
1. 首页一句话创建工作区时，需要立刻落盘目录并把路径作为 `cwd` 绑定给 Agent Harness，不能阻塞等待主 Agent 想好名字再建目录，也不希望额外暴露专用改名 MCP 工具让 Agent 多绕一轮调用；同时此前还需猜测用户要建 `Project` 还是 `DesignSystem`。
2. 手动定稿或发版时自动填充说明文案。

但这与“确定性内核不反向调 LLM”红线冲突，且本地 CLI 用户（Claude CLI / Codex）通常只有 CLI 登录态而无独立小模型 API Key，导致后台要么额外拉起完整 CLI 进程耗时数秒，要么退化为硬编码模板。

## 可行选项

1. **保留后台工具模型 Adapter 配置**：需要维护双模型配置、鉴权失败兜底与额外进程开销。
2. **新增 `murasaki_rename_workspace` MCP 工具由主 Agent 调用**：增加 MCP 工具面，主 Agent 首轮需要多发一次工具调用。
3. **不可变目录 ID（`ws-<6hex>`）+ 主 Agent 首轮编辑 `workspace.json#name` + 确定性结构化 Diff 摘要**：
   - 目录名固定为 `ws-<6hex>`，`0ms` 创建并绑定 Harness `cwd` 与外置 Git，物理路径终身不变；
   - `HomeStore` 以 `workspace.json` 为唯一元数据事实源，首屏先用输入首句截断作为初始 `name`；主 Agent 在首轮读取/配置 `workspace.json` 时顺手将 `name` 改为精炼标题，`WorkspaceWatcher` 监听到 `meta` 变更后自动热更新顶栏与首页卡片；
   - 定稿与发版：AI 触发时由主线程直传摘要（`murasaki_commit` / `murasaki_ds_publish`）；UI 手动触发时由现成 Token / Asset / Canvas 确定性 Diff 生成结构化变更清单。

## 决定与理由

选择 **选项 3**。

顶层统一为唯一 `Workspace` 后，“猜资产类型”的需求已不存在；将物理目录标识（`id`）与人类可读名称（`workspace.json#name`）解耦后，普通文件编辑天然就完成了无阻塞重命名，零额外进程、零配置负担、零新增 MCP 工具。

## 后果

- 收益：彻底删除 `murasaki:utility:deriveMeta`、`utilityAdapterId` 设置页配置项与 `UtilityModelCompleter`，内核回归 100% 纯确定性。
- 代价：需在注入的 `AGENTS.md` 与 `using-murasaki` 冷启动规约中明确要求主 Agent 在新建工作区首轮更新 `workspace.json` 时同步提炼 `name`。
