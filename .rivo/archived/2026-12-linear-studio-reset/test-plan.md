# Murasaki 个人设计工程化工作室重构测试方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v1.0 |
| 依据 | [decisions.md](decisions.md)、[plan.md](plan.md)、[调研笔记](research/codebase-and-references.md) |
| 环境与数据前提 | 本地真实临时目录 + 真实 `git` 仓库（绝不 Mock 文件系统与 Git）；Playwright 无头 Chromium 用于 M2 渲染体检集成测试；Fake Agent 驱动用于 M3/M5 权限与 Subagent 识别测试 |

## 测试分层与平台约定

- **静态检查与单元测试（Vitest）**：覆盖结构化 Commit Message 格式化与解析、Slop/裸样式/未注册组件静态扫描、Subagent 工具名分类、`CanvasGroupSchema` 与 `PerceptualPatternsSchema` 校验、技能索引与 frontmatter 完整性、中英文 i18n 键对齐。
- **集成测试（Vitest + 真实 Git / Playwright / Loopback MCP）**：覆盖 `TimelineService` 完整事务（提交、隐藏快照、安全回退、设计体系发版）、`PageCheckService` 真实无头浏览器渲染检测（溢出、坏图、低对比度、Console 报错）、MCP 工具注册与 `murasaki_commit` 全可写模式内联确认门禁、CLI 命令闭环。
- **人工验收（Workbench 桌面端）**：验证画布内选择组视觉与交互手感、时间轴抽屉一键回退、Subagent 折叠卡片呈现、`DesignSystemView` 感知性模式展示，以及用真实 Harness 跑通一次“调研元素拼贴 → 实施 → 审计 → UAT → 沉淀定稿”。

## 功能测试矩阵

### M1：线性工作区与时间轴内核

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-01 | 结构化定稿提交 | 项目工作区存在页面修改 | 调用 `TimelineService.commitMilestone({ type: "page", title: "新增概览页", summary: "...", pages: ["Overview"] })` | 返回新 `sha`；`git log -1` 包含 `page: 新增概览页` 与 `Murasaki-Type`/`Murasaki-Title`/`Murasaki-Pages` trailers；`listTimeline()` 首条为该里程碑且 `hasUncommittedChanges === false` | P0 | 集成 |
| TC-02 | 无改动时定稿拒绝 | 工作区干净 | 调用 `commitMilestone` | 抛出错误码 `NOTHING_TO_COMMIT`，不产生空提交 | P1 | 集成 |
| TC-03 | 非侵入式自动快照 | 工作区有未提交修改且有暂存内容 | 调用 `captureAutoCheckpoint("编辑前快照")` | 写入 `refs/murasaki/checkpoints/*`；`git log` 提交数不变；工作区文件与 `git status` 保持原样；超 30 条时自动清理最旧快照 | P0 | 集成 |
| TC-04 | 一键回退与回退前自动保护 | 已定稿 M1，随后修改页面并新增未跟踪文件 | 调用 `restoreSnapshot(M1.sha)` | 先生成 1 条恢复前自动快照；工作区文件完全恢复到 M1，多余未跟踪源码文件被清理；再次回退到恢复前快照可找回刚才的改动 | P0 | 集成 |
| TC-05 | 设计体系定稿联动发版 | 设计体系工作区修改组件 | 调用 `commitMilestone({ assetKind: "design-system", releaseBump: "minor", ... })` | 生成新 commit 与 `v0.1.0` tag；manifest 记录新 release；`<homeDir>/store/ds/<id>@0.1.0` 只读快照存在 | P0 | 集成 |
| TC-06 | Agent 运行中禁止回退 | 资产存在进行中的 Agent 轮次 | 通过 IPC 触发 `restoreSnapshot` | 返回 `TURN_BUSY` 错误，工作区文件零改动 | P0 | 集成 |

### M2：确定性页面体检传感器

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-07 | 真实渲染硬伤检测（`floor`） | 测试页面含 `width: 2000px` 溢出元素、坏图 `<img src="/missing.png">`、白底浅灰低对比文字与 `console.error` | 调用 `PageCheckService.checkPage` | `floor.horizontalOverflows.length >= 1`、`floor.brokenImages.length >= 1`、`floor.lowContrastTexts.length >= 1`、`floor.consoleErrors.length >= 1`；不抛出阻断异常 | P0 | 集成 |
| TC-08 | 审美预警与体系变动扫描（`reflex` & `delta`） | 页面含 `#ff00aa` 硬编码、`John Doe` 占位文案、复用已注册 `Button` 且引入未注册 `<CustomBanner />` | 调用静态分析与 `checkPage` | `reflex.rawStyleHardcodes` 命中 `#ff00aa`、`reflex.slopSignals` 命中 `John Doe`；`delta.reusedComponents` 含 `button`、`delta.unregisteredComponents` 含 `CustomBanner` | P0 | 单元 |
| TC-09 | Playwright 不可用优雅降级 | 无效浏览器可执行路径 | 调用 `checkPage` | 返回完整静态 `reflex`/`delta` 结果，且 `runtimeUnavailableReason` 为非空字符串 | P1 | 集成 |

### M3：极简 MCP 工具面与原生 Subagent 识别

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-10 | MCP 工具面收口验证 | 启动 `MurasakiMcpServer` | 列举已注册工具名 | 包含 `murasaki_commit`、`murasaki_check_page`、`murasaki_timeline`；不包含 `murasaki_open_draft`、`murasaki_finalize_draft`、`murasaki_discard_draft`、`murasaki_propose_governance`、`murasaki_run_audit` | P0 | 集成 |
| TC-11 | `murasaki_commit` 三档权限门禁 | 构造 `ask` / `supervised` / `auto` 三种 `AgentSandboxPolicy` | 调用 `evaluateToolPermissionGuard` 校验 `murasaki_commit` | `ask` 返回 `deny (ASK_MODE)`；`supervised` 与 `auto` **均返回** `prompt (highImpact: true)` | P0 | 单元 |
| TC-12 | 主流 Harness 原生 Subagent 识别 | 构造 Claude `Agent`/`Task`、Codex `spawn_agent`、Antigravity `invoke_subagent`、DSH `subagent`/`subagent_fork`、OpenCode `task` 的工具调用载荷 | 调用 `classifySubagentToolCall` | 全部返回 `kind: "subagent"` 并提取出可读角色标题；普通工具（`Read`/`Write`/`preview_screenshot`）返回非 `subagent` | P0 | 单元 |

### M4：设计工程化技能套件

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-13 | 10 个内置技能完整性与注入 | 调用 `listBundledSkills()` 与 `materializeProviderSkills` | 读取所有技能并检查 frontmatter 与软链 | 精确存在 10 个技能（含 `using-murasaki`、`design-discover/architect/craft/audit/revise/distill`、`design-extract/deck/handoff`）；每个 `SKILL.md` 均含合法 `name`/`description` 且零残余 `open_draft`/`propose_governance` 引用；`AGENTS.md` 反映单一工作区规则 | P0 | 单元 |

### M5：画布内选择组、时间轴与 Subagent 桌面交互

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-14 | 画布选择组 Schema 与提交格式 | `murasaki.canvas.json` 含 `choose: true` 与 `recommend` | `CanvasDocumentSchema.parse` 校验；在 Workbench 选择某画板并点击底部提交栏 | Schema 解析通过；点击已选单选圈可清除；提交后侧栏收到包含组标题、选中画板 ID 与备注的结构化消息 | P0 | 单元 + 人工 |
| TC-15 | 时间轴抽屉与 Subagent 卡片呈现 | 项目存在定稿里程碑、自动快照及 `kind: "subagent"` 对话记录 | 打开 Workbench 查看顶栏时间轴抽屉与侧栏消息流 | 时间轴清晰区分里程碑与自动快照并可一键回退；Subagent 显示紧凑折叠卡片（角色名、状态灯、耗时、展开见摘要） | P1 | 人工 |

### M6：《设计体系》术语对齐与感知性模式升级

| 用例编号 | 场景 | 前置条件 | 输入与操作 | 预期结果（可断言） | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-16 | 新版设计体系 Schema 与模板初始化 | 调用 `DesignSystemService.initDesignSystem` | 校验新建模板的 `foundation`、`perceptual`、`glossary`、`experiments` 与 `validateDesignSystemSnapshot` | Schema 校验 100% 通过，DTCG 别名零错误；中英文 i18n（`i18n.test.ts`）键完全对齐且无旧术语残留 | P0 | 集成 |

## 老功能影响面与回归范围

| 用例编号 | 受影响的老功能 | 波及原因（关联底层改动） | 检查要点 | 优先级 | 层级 |
| --- | --- | --- | --- | --- | --- |
| TC-17 | Prompt-First 首页创建项目/设计体系 | 移除 `activeDraft` 与 `DraftService` 后初始化流程变动 | 创建独立免绑体系项目、绑定体系项目及设计体系均成功，预览服务正常启动 | P0 | 集成 |
| TC-18 | `murasaki-ui-sdk` 实时预览与静态 HTML 导出 | `PreviewRuntimeManager` 移除 `draftId` 参数 | 预览服务动态端口启动/停止、ESM 编译与 `exportStaticHtmlBundle` 输出完整静态包 | P0 | 集成 |
| TC-19 | 画布评论批注与元素定位 | `CommentService` 与 `CanvasService` 改为单一工作区寻址 | 添加/回复/关闭评论持久化到 SQLite，元素源码定位正常 | P0 | 集成 |
| TC-20 | 多 Harness 连接与 Loopback MCP | 驱动层新增 Subagent 分类、`sandbox-guard` 规则调整 | `agent-drivers.test.ts` 与 `acp-e2e-integration.test.ts` 全绿，三档权限正常流转 | P0 | 集成 |
| TC-21 | 回收站软删与恢复 | `ProjectService` / `DesignSystemService` 清理旧路径 | `trash-lifecycle.test.ts` 全绿 | P1 | 集成 |

## 不测范围与已知限制

- 真实外部 LLM API（Claude / Codex / Antigravity / DSH 线上模型）的审美生成质量不纳入 CI 自动化测试，改由人工验收环节在实际 Workbench 中端到端体验验证。
- MVP 阶段明确不测旧版 `~/.murasaki/` 存量 `drafts/` 目录迁移兼容（见 `decisions.md` D3）。

## 修订记录

| 版本 | 日期 | 改动与理由 |
| --- | --- | --- |
| v1.0 | 2026-12-14 | 初版草稿 |
