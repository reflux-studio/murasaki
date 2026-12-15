# Murasaki 个人设计工程化工作室重构（Linear Studio Reset）：决定记录

依据：用户 2026-12-14 产品重定位讨论与文章 `www/src/content/posts/when-ai-makes-building-free-what-is-your-moat/index.mdx`；基线知识库 `.rivo/knowledge/`（2026-12-14 整理版）；调研笔记 [codebase-and-references.md](research/codebase-and-references.md)。

## 范围

| ID | 模块 | 交付结果 | 涉及系统 | 依赖 |
| --- | --- | --- | --- | --- |
| M1 | 线性工作区与时间轴内核 | 移除 worktree/分支/三路合并/Diff/提案治理/单文件变体及旧存量兼容逻辑；新增线性 `TimelineService`（结构化 `commit`、轮次前静默快照、一键安全回退） | `@murasaki/core`、`@murasaki/cli` | 共同约束 |
| M2 | 确定性页面体检传感器 | 将旧 `AuditService`/`analyzer.ts` 升级为基于 Playwright 的分层体检传感器（`floor` 渲染硬伤 / `reflex` 审美与反 Slop 预警 / `delta` 体系复用与新组件扫描），只吐客观事实不硬阻断 | `@murasaki/core`、`@murasaki/mcp` | M1 |
| M3 | 极简 MCP 工具面与原生 Subagent 支持 | 退役草稿与提案审批工具，收口为 `murasaki_commit`（任何可写模式均强制内联确认）、`murasaki_check_page`、`murasaki_inspect`、`murasaki_ask_user`、`preview_*`、`comment_*`；驱动层识别宿主原生 Subagent 调用 | `@murasaki/core`、`@murasaki/mcp` | M1、M2 |
| M4 | 设计工程化技能套件（含 UAT 与修订返工） | 重构 `@murasaki/skills` 为 `using-murasaki` 入口 + 完整交付闭环（`design-discover` / `design-architect` / `design-craft` / `design-audit` → 人工 UAT → `design-distill`）+ 修订返工技能（`design-revise`）+ 独立场景（`design-extract` / `design-deck` / `design-handoff`），融合《设计体系》与 Impeccable / Hallmark / Taste Skill 精华 | `@murasaki/skills` | M2、M3 |
| M5 | 画布内选择组、时间轴与 Subagent 桌面交互 | Workbench 移除 `ReviewDiffView` 与改稿切换器；新增线性时间轴抽屉与一键回退、Ryugi 式画布内选择组与底部浮动提交栏、`ChatTimeline` 原生 Subagent 折叠卡片 | `apps/workbench`、`@murasaki/core` | M1、M3 |
| M6 | 《设计体系》术语对齐与感知性模式升级 | 升级设计体系 Schema 与模板（优先级原则、体系严格度与旋钮、标志性模式与反面清单、色彩比例、排版留白档位、交互状态、动效与语气、标志性时刻），同步升级 `DesignSystemView`、`GLOSSARY.md` 与中英文 i18n | `@murasaki/core`、`apps/workbench` | M1、M4 |

不做的事：

- 多人团队协作、并行多分支 worktree 改稿、语义三路合并与 V1/V2 Diff 验收视图（用户 2026-12-14 明确砍掉）
- 在 Murasaki 内自建跨进程/跨 Provider 的 Subagent 编排器（借鉴 T3Code 取舍，直接复用宿主 Harness 原生能力）
- 企业级 `Proposed → Accepted` 提案审批中间态与重型特例台账审批流（单人工作室直达沉淀）
- 向 AI 暴露原始 `git` 命令（仅暴露 `murasaki_commit` 结构化定稿工具）
- 存量旧版 `drafts/` 工作树与旧 Schema 过渡兼容（用户 2026-12-14 明确 MVP 阶段不做历史兼容包袱）
- 引入第二套前端预览技术栈（继续保持 React + `murasaki-ui-sdk` 单栈锁定）

## 决定

### 共同约束

- **不可破坏的老功能**：Prompt-First 首页创建与自动起名、`Project` 与 `DesignSystem` 独立存在（含免绑设计体系项目）、`murasaki-ui-sdk` 零 `node_modules` 实时预览与静态 HTML 导出、画布元素点选定位与评论批注、多 Harness 本地接入（Claude CLI / Codex / Pi / ACP）与 Loopback HTTP MCP、以及 `pnpm check`（build + typecheck + lint + test）全绿。
- **确定性内核红线**：所有内核与 MCP 工具保持纯确定性，绝不在工具内部反向唤起 LLM 或子 Agent。
- **单工作区并发安全**：工作台仅在 Agent 空闲时允许执行时间轴回退，且回退前必须先自动保存当前工作区快照，防止误操作丢改动。
- **历史文档归档规范**：原 `docs/` 已按历史演进拆分为 `.rivo/archived/2026-11-core-and-ds-foundation/`、`2026-12-canvas-ui-sdk-runtime/`、`2026-12-draft-isolation-and-prompt-first/` 三次归档，仓库统一以 `.rivo/knowledge/` 与 `.rivo/issues/` 为唯一文档源。

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D1 | 放弃多人团队与并行分支假设，以个人创作者线性工作流为唯一产品北极星 | 用户，2026-12-14；见 [ADR-001](adr/001-linear-workspace-and-structured-timeline.md) | 无 |
| D2 | 严格区分平台本体（工作场地 + 体检传感器）与设计技能（设计工程化工作流） | 用户，2026-12-14；见 [ADR-002](adr/002-platform-sensors-vs-five-stage-design-skills.md) | D1 |
| D3 | MVP 阶段不做旧版 `drafts/` 与旧字段存量兼容，直接清理历史过渡代码与目录逻辑 | 用户，2026-12-14；见 [ADR-001](adr/001-linear-workspace-and-structured-timeline.md) | D1 |

### M1 线性工作区与时间轴内核

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D4 | 单一工作区线性迭代，彻底移除 `DraftService` worktree、`semantic-merge.ts`、`diff-service.ts`、`GovernanceService`、`VariationService` | 用户，2026-12-14；见 [ADR-001](adr/001-linear-workspace-and-structured-timeline.md)、[ADR-004](adr/004-design-systems-terminology-and-perceptual-patterns.md) | D1、D3 |
| D5 | 对 AI 仅暴露一个版本工具 `murasaki_commit`，强制结构化提交格式（里程碑类型、标题、摘要、页面、体系变动），且**在任何可写模式下均强制弹出人工内联确认卡**（`ask` 模式禁止） | 用户，2026-12-14；见 [ADR-001](adr/001-linear-workspace-and-structured-timeline.md) | D4 |
| D6 | 工作台在每轮 Agent 编辑前用非侵入式 Git plumbing（临时 index + 隐藏 refs）自动留轻快照，支持在时间轴一键回退 | 用户，2026-12-14；见 [ADR-001](adr/001-linear-workspace-and-structured-timeline.md) | D4 |

### M2 确定性页面体检传感器

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D7 | `murasaki_check_page` 基于现有 Playwright 预览诊断，输出 `floor`（渲染/对比度/溢出/坏图/报错）、`reflex`（裸样式与 AI Slop 信号）、`delta`（组件复用与新组件清单）三层客观事实，不再硬阻断 | 用户，2026-12-14；见 [ADR-002](adr/002-platform-sensors-vs-five-stage-design-skills.md) | D2 |

### M3 极简 MCP 工具面与原生 Subagent 支持

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D8 | 复用宿主 Harness 原生 Subagent（已核实覆盖 Claude Code `Agent`/`Task`、Codex `spawn_agent`、Antigravity `invoke_subagent`、DeepSeek Harness `subagent`/`subagent_fork`、OpenCode `task`），在驱动层统一识别并标记 `kind: "subagent"`，不自建编排器 | 用户，2026-12-14；见 [ADR-003](adr/003-in-canvas-choice-groups-and-native-subagent-review.md) | D2 |

### M4 设计工程化技能套件（含 UAT 与修订返工）

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D9 | 提供 `using-murasaki` 入口路由，按任务规模自动分流“随手微调”与“完整设计工作流（调研 → 方案 → 实施 → 审计 → 人工 UAT → 沉淀）” | 用户，2026-12-14；见 [ADR-002](adr/002-platform-sensors-vs-five-stage-design-skills.md) | D2 |
| D10 | 审计通过后强制停在人工验收（UAT）环节；新增对标 Rivo `revising` 的修订返工技能 `design-revise`，按返工影响的最上游层级（`craft` / `architect` / `discover`）逐层修订并重跑审计与 UAT | 用户，2026-12-14；见 [ADR-002](adr/002-platform-sensors-vs-five-stage-design-skills.md) | D5、D9 |
| D11 | 调研引入表面模式、三颗旋钮、`study` 参考采样与画布“元素拼贴”；实施内置反 AI Slop 工艺与精修动词；审计结合传感器事实与独立 Subagent 审阅（最多 2–3 轮自动修复）；沉淀遵循二次/三次复用律 | 用户，2026-12-14；见 [ADR-002](adr/002-platform-sensors-vs-five-stage-design-skills.md)、[ADR-003](adr/003-in-canvas-choice-groups-and-native-subagent-review.md) | D7、D8、D9 |

### M5 画布内选择组、时间轴与 Subagent 桌面交互

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D12 | 借鉴 `ryugi-1.51.2`，在 `CanvasGroupSchema` 新增 `choose?: boolean`，画布内提供暖橙色单选圈、`Recommended` 标签、3px 选中描边及底部浮动提交栏，将选择直发侧栏对话 | 用户，2026-12-14；见 [ADR-003](adr/003-in-canvas-choice-groups-and-native-subagent-review.md) | D4 |
| D13 | 借鉴 `t3code` 的 `V2LifecycleRow`，在 `ChatTimeline.tsx` 为 `kind: "subagent"` 工具调用渲染紧凑可折叠子代理卡片（状态灯、角色名、耗时与摘要） | 用户，2026-12-14；见 [ADR-003](adr/003-in-canvas-choice-groups-and-native-subagent-review.md) | D8 |

### M6 《设计体系》术语对齐与感知性模式升级

| 编号 | 决定 | 来源 | 依赖 |
| --- | --- | --- | --- |
| D14 | 术语全面对齐《设计体系》（目的与设计原则、感知性模式、功能性模式、标杆示例、共享语言与约定、小规模试验），扩充感知性模式资产并同步更新 `DesignSystemView`、`GLOSSARY.md` 与中英文 i18n | 用户委托 AI，2026-12-14；见 [ADR-004](adr/004-design-systems-terminology-and-perceptual-patterns.md) | D2、D3 |

## 待决事项

（无，全部待决事项已拍板收口。）
