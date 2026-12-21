# Agent 接入与桌面工作台

适用范围：`packages/core/src/acp/`、`packages/mcp/`、`packages/skills/`、`packages/cli/`、`apps/workbench/`

## 核心机制与数据落点

### 1. 多 Harness 驱动与会话管理
- `AcpSessionManager`（`packages/core/src/acp/client.ts`）统一管理本地 Coding Agent 会话，底层支持 4 种协议驱动（`packages/core/src/acp/drivers/`）：
  - `claude-cli`：无头 `claude -p --output-format stream-json --verbose` + `--resume` 续聊
  - `codex-app-server`：常驻 `codex app-server` JSON-RPC 2.0
  - `pi-rpc`：Pi JSONL RPC
  - `acp`：通用 Agent Client Protocol（OpenCode 等）
- 会话消息与评论持久化在 `<homeDir>/state/murasaki.db`（`packages/core/src/infra/state-db.ts`）。

### 2. Loopback HTTP MCP 与 Skill 注入
- Workbench 在主进程启动 `MurasakiLoopbackMcpServer`（`packages/mcp/src/http-server.ts`），并将鉴权后的 MCP 配置注入各 Harness。
- `skill-injector.ts` 将 `@murasaki/skills` 内的内置技能同步到 `<homeDir>/runtime/skills/`，并按各 CLI 约定软链至工作区（`.claude/skills`、`.opencode/skills`、`.pi/skills`、`.agents/skills`）及 Codex 隔离 `CODEX_HOME`。
- 权限守卫（`packages/core/src/acp/sandbox-guard.ts`）在协议层实施三档权限（`ask` / `supervised` / `auto`），已移除易冲突的外层 OS `sandbox-exec` 沙箱。

### 3. Electron Workbench 结构
- 主进程 IPC 统一桥接 `@murasaki/core` 与 `@murasaki/skills`（`apps/workbench/src/main/ipc.ts`），不在渲染进程重复业务状态逻辑。
- 渲染进程采用 React 19 + Zustand（`workbench-store.ts`）+ Tailwind v4 + shadcn/ui，核心视图包括：`StudioHomeView`（Prompt-First 首页）、`CanvasPreviewView`（无限画布、元素点选与批注）、`DesignSystemView`（活体体系浏览器）、`AcpSidebar` / `ChatTimeline`（侧边栏对话与工具调用轨迹）、`SettingsView`（偏好与 Harness 配置）。

## 约束与设计理由

- **纯确定性原语原则**：所有内核与 MCP 工具必须是纯确定性函数，禁止在确定性工具内部嵌套唤起 LLM。
- **不侵入用户全局 CLI 配置**：Codex 通过独立 `CODEX_HOME` 软链 `auth.json` 并注入 Murasaki MCP，避免污染 `~/.codex/config.toml`。

## 变更与运维（含已知缺口）

- 构建与全量校验命令：`pnpm check`（串联 `build`、`typecheck`、`biome check`、`vitest run`）。
- 关键测试：`packages/core/tests/agent-drivers.test.ts`、`packages/core/tests/acp-e2e-integration.test.ts`、`packages/core/tests/skill-injector.test.ts`、`packages/mcp/tests/mcp-server.test.ts`。
- **已知缺口**：会话管理、SQLite 表与 IPC 仍残留大量历史 `draftId` / `draftKey` / `permissionMode` 字段与分支，已在 `.rivo/issues/unified-workspace-convergence/` 立项彻底清零。

## 演进来源

- `2026-12-canvas-ui-sdk-runtime` 桌面工作台交互预研（2026-12）：[归档](../archived/2026-12-canvas-ui-sdk-runtime/)
- `2026-12-draft-isolation-and-prompt-first` 多 Harness 接入、去 OS 沙箱与三档权限守卫（2026-12）：[归档](../archived/2026-12-draft-isolation-and-prompt-first/)
- `2026-12-linear-studio-reset` 原生 Subagent 折叠卡片、画布选择组与 10 技能设计工程化套件（2026-12）：[归档](../archived/2026-12-linear-studio-reset/)
