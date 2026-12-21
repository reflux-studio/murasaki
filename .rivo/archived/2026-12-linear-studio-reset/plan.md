# Murasaki 个人设计工程化工作室重构技术方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v1.0 |
| 依据 | [decisions.md](decisions.md)、[ADR 001–004](adr/)、[调研笔记](research/codebase-and-references.md)、[基线知识库](../../knowledge/README.md) |
| 涉及包 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/skills`、`apps/workbench` |

## 需求背景与范围

Murasaki 从“面向多人团队协作的设计治理平台”回归第一性原理，重定位为**面向个人创作者（独立开发者/设计师）的高审美设计工程化工作室**。

- **本期交付**：
  1. 彻底移除 worktree 改稿、分支合并、V1/V2 Diff、提案审批与单文件变体等重型机制，改为单一工作区线性迭代 + 唯一 AI 定稿工具（结构化提交 + 强制内联确认）+ 工作台时间轴一键回退；
  2. 将静态 `AuditService` 升级为基于 Playwright 的确定性页面体检传感器（输出三层客观事实，不做硬阻断裁判）；
  3. 重构 `@murasaki/skills` 为 `using-murasaki` 入口 + 完整设计工程化闭环（调研 → 方案 → 实施 → 审计 → 人工 UAT → 沉淀，含返工技能 `design-revise`），融合《设计体系》与 `Impeccable` / `Hallmark` / `Taste Skill` 精华；
  4. 在桌面工作台落地线性时间轴、Ryugi 式画布内选择组、T3Code 式原生 Subagent 折叠卡片，并全面对齐《设计体系》共享语言与感知性模式资产。
- **明确不做**：多人并行分支/worktree、自建跨进程 Subagent 编排器、企业级 `Proposed → Accepted` 提案审批流、向 AI 暴露原始 `git` 命令、MVP 旧版 `drafts/` 与旧字段存量兼容、第二套前端预览技术栈。

## 需求总览

| ID | 模块 | 本期交付结果 | 涉及包 |
| --- | --- | --- | --- |
| M1 | 线性工作区与时间轴内核 | 移除旧改稿/合并/Diff/治理/变体服务；提供 `TimelineService`（结构化 `commitMilestone`、非侵入式 `captureAutoCheckpoint`、安全 `restoreSnapshot`）与对应 CLI | `@murasaki/core`、`@murasaki/cli` |
| M2 | 确定性页面体检传感器 | 基于 `LivePreviewDiagnostics` 的 `PageCheckService`，返回 `floor` / `reflex` / `delta` 三层客观体检事实 | `@murasaki/core` |
| M3 | 极简 MCP 与原生 Subagent 识别 | 精简 MCP 工具面为 `murasaki_commit`、`murasaki_check_page`、`murasaki_timeline` 等；驱动层统一识别主流 Harness 原生 Subagent 为 `kind: "subagent"` | `@murasaki/core`、`@murasaki/mcp` |
| M4 | 设计工程化技能套件 | 交付 10 个新技能（`using-murasaki` + 5 主阶段 + `design-revise` + 3 独立场景）并更新 `skill-injector.ts` 工作区规则 | `@murasaki/skills`、`@murasaki/core` |
| M5 | 桌面工作台交互升级 | 移除 `ReviewDiffView` 与改稿切换器；新增时间轴抽屉、画布内选择组与浮动提交栏、`ChatTimeline` Subagent 折叠卡片 | `apps/workbench`、`@murasaki/core` |
| M6 | 《设计体系》术语与感知性模式升级 | 扩展 `design-system.ts` Schema 与模板；升级 `DesignSystemView`、`GLOSSARY.md` 与中英文 i18n | `@murasaki/core`、`apps/workbench` |

## 整体设计

```mermaid
flowchart LR
    subgraph WB["Murasaki Workbench (Electron)"]
        UI1["无限画布 + 选择组提交栏"]
        UI2["线性时间轴抽屉 (一键回退)"]
        UI3["活体设计体系浏览器"]
        UI4["侧栏对话 + Subagent 折叠卡片 + 定稿内联确认卡"]
    end

    subgraph Core["@murasaki/core + @murasaki/mcp"]
        C1["TimelineService\n(结构化 commit / 隐藏快照 / 安全回退)"]
        C2["PageCheckService\n(Playwright 渲染体检 + 反Slop + 体系Delta)"]
        C3["AcpSessionManager & Drivers\n(Claude/Codex/AGY/DSH/OpenCode 原生 Subagent)"]
        C4["Loopback HTTP MCP\n(commit / check_page / inspect / preview / comment / ask_user)"]
    end

    subgraph Skills["@murasaki/skills (设计方法论)"]
        S0["using-murasaki 路由"]
        S1["discover → architect → craft → audit → UAT → distill"]
        S2["design-revise (UAT 返工按层修订)"]
    end

    WB <--> Core
    Skills -.注入工作区.-> C3
    C3 <--> C4
    C4 --> C1
    C4 --> C2
```

- **参照样板与复用**：
  - `PageCheckService` 直接复用 `packages/core/src/runtime/live-preview-diagnostics.ts` 现有的无头 Chromium 复用池与路由渲染链路；
  - `TimelineService` 复用 `packages/core/src/infra/git-sandbox.ts` 的 `execa("git", ...)` 封装，隐藏快照机制参照 `t3code` 的临时 `GIT_INDEX_FILE` + `commit-tree` 做法；
  - 画布内选择组直接扩展 `packages/core/src/schemas/canvas.ts` 已有的 `CanvasGroupSchema`（复用 `recommend` 字段），交互与色标参照 `ryugi-1.51.2`；
  - Subagent 折叠卡片直接复用 `apps/workbench/src/renderer/src/components/ChatTimeline.tsx` 的 `TraceCollapsible` 组件体系。
- **方案取舍说明**：不新增独立后台守护进程或自研 Subagent 编排器；选择结果通过 Workbench 内置侧栏直发，Subagent 直接复用宿主 Harness 原生工具，保持架构零多余实体。

## 关键设计与契约

### M1：单一工作区与 `TimelineService`

- **退役模块**：直接删除 `packages/core/src/draft/`、`packages/core/src/workbench/diff-service.ts`、`packages/core/src/governance/service.ts`、`packages/core/src/workbench/variation-service.ts`、`apps/workbench/src/renderer/src/views/ReviewDiffView.tsx` 及所有 `draftId` / `activeDraft` / `BASELINE_DRAFT_ID` 分支路径。
- **单一工作区**：每个 `Project` 与 `DesignSystem` 直接在其唯一工作区目录（`sandboxPath`）内线性读写；`PreviewRuntimeManager`、`CanvasService`、`CommentService`、`DesignSystemEditorService`、`AcpSessionManager` 均按 `(assetKind, assetId)` 寻址，不再接受 `draftId`。
- **结构化定稿契约（`TimelineService.commitMilestone`）**：
  - 入参：`{ assetKind: "project" | "design-system", assetId: string, type: "milestone" | "page" | "system" | "polish" | "refactor", title: string, summary: string, pages?: string[], systemUpdates?: string[], releaseBump?: "patch" | "minor" | "major" }`
  - Commit Message 固定结构：
    ```text
    <type>: <title>

    <summary>

    Murasaki-Type: <type>
    Murasaki-Title: <title>
    Murasaki-Pages: <pages.join(", ")>
    Murasaki-System: <systemUpdates.join(", ")>
    ```
  - 行为：无改动时抛出 `NOTHING_TO_COMMIT`；有改动时原子提交；若为 `design-system` 且传入 `releaseBump`，同步更新 manifest 版本、打 SemVer tag 并导出只读快照至 `<homeDir>/store/ds/<id>@<version>/`。
- **非侵入式自动快照（`TimelineService.captureAutoCheckpoint`）**：
  - 触发时机：每次 Agent 发起可写轮次前，以及用户点击“回到此版本”前；
  - 实现：使用临时索引文件 `GIT_INDEX_FILE` 执行 `git read-tree HEAD` → `git add -A` → `git write-tree` → `git commit-tree` 写入隐藏 ref `refs/murasaki/checkpoints/<epochMs>-<seq>`（不修改用户真实 index 与 `git log`），保留最近 30 条并清理超限旧 ref。
- **安全回退（`TimelineService.restoreSnapshot`）**：
  - 门禁：IPC 层校验目标资产当前无进行中的 Agent 轮次（否则返回 `TURN_BUSY`）；
  - 流程：先对当前工作区执行 `captureAutoCheckpoint("恢复前自动备份")`，再执行 `git read-tree --reset -u <ref>` 并清理工作区多余未跟踪源码文件（保护 `.git/` 不被触碰），返回最新时间轴状态。

### M2：确定性页面体检传感器（`PageCheckService`）

- 替换旧 `AuditService` / `analyzer.ts`，新增 `packages/core/src/audit/page-check-service.ts`：
  - 入参：`{ projectId: string, route?: string, frameId?: string, viewports?: ViewportSpec[], runTypecheck?: boolean }`（默认视口：桌面 `1440×900` + 窄屏 `390×844`）。
  - 返回结构（纯事实对象，**无 `blocking` 阻断字段**）：
    - `floor`：`typecheckErrors[]`、`syntaxErrors[]`、`consoleErrors[]`、`pageErrors[]`、`failedRequests[]`、`brokenImages[]`、`horizontalOverflows[]`（按视口记录 `scrollWidth > clientWidth` 及越界节点）、`lowContrastTexts[]`（基于计算前景色与有效背景色计算 WCAG 对比度，正文 `< 4.5` 或大字 `< 3.0`）。
    - `reflex`：`rawStyleHardcodes[]`（排除 `tokens.css` 的裸色/裸 px）、`rawHtmlControls[]`（如已注册 `Button` 却用裸 `<button>`）、`slopSignals[]`（假人名/Lorem 占位、空图框、疑似 AI 模板套路）。
    - `delta`：`reusedComponents[]`、`reusedPatterns[]`、`unregisteredComponents[]`（扫描页面 JSX 中未登记到设计体系的自定义组件名）、`changedPages[]`（对比 `HEAD` 变更的页面文件）。
  - 失败降级：若 Playwright 无法启动浏览器（如无 Chromium 环境），返回静态扫描结果并在 `runtimeUnavailableReason` 明确标示，不静默吞错。

### M3：极简 MCP 工具面、权限门禁与原生 Subagent 识别

- **MCP 工具清单（`packages/mcp/src/server.ts`）**：
  - 保留并简化（移除 `draftId` 参数）：`murasaki_inspect`、`preview_console`、`preview_screenshot`、`preview_inspect`、`preview_interact`、`comment_list`、`comment_reply`、`comment_close`、`murasaki_ask_user`。
  - 新增：`murasaki_commit`、`murasaki_check_page`、`murasaki_timeline`。
  - 移除：`murasaki_open_draft`、`murasaki_finalize_draft`、`murasaki_discard_draft`、`murasaki_propose_governance`、`murasaki_run_audit`。
- **权限门禁（`packages/core/src/acp/sandbox-guard.ts`）**：
  - 移除 `isBaseline` 只读基线概念；
  - `murasaki_commit` 归入 `HIGH_IMPACT_COMMIT_MCP_RE`：`ask` 模式直接拒绝（`ASK_MODE`）；**`supervised` 与 `auto` 模式下均返回 `{ action: "prompt", highImpact: true }`**，强制渲染侧栏内联确认卡（展示里程碑类型、标题、摘要与涉及页面/体系项，用户点确认后执行）。
- **原生 Subagent 识别（`packages/core/src/acp/drivers/`）**：
  - 新增共享工具 `classifySubagentToolCall(toolName, rawInput)`：匹配 Claude Code（`Agent`、`Task`）、Codex（`spawn_agent`、`collabAgentToolCall`）、Antigravity（`invoke_subagent`）、DeepSeek Harness（`subagent`、`subagent_fork`）、OpenCode（`task`），将工具记录标记为 `kind: "subagent"` 并提取可读角色名（如 `Role` / `subagent_type` / `description`）写入 `title`。

### M4：设计工程化技能套件（`@murasaki/skills`）

- 10 个内置技能及其职责与流转关系：
  - `using-murasaki`（入口路由）：区分“随手微调”（直接改画布 → 确认定稿）与“完整交付闭环”（`discover → architect → craft → audit → 人工 UAT → distill`）。
  - `design-discover`：对齐表面模式（`operate/persuade/read/experience`）、三颗旋钮（变化度/动效/密度）与严格度；支持参考链接/截图 `study` 采样；在画布生成 2–3 块**元素拼贴**并用 `choose: true` 选择组请用户拍板。
  - `design-architect`：确定 3–5 条有观点且排优先级的原则、标志性模式与反面清单、用户关键行为与非模板化宏观版式、按具体性尺度盘点复用与新增模块。
  - `design-craft`：内置现代视觉工艺（OKLCH、带色温中性灰、4/8pt 韵律、真实业务文案与素材、视觉音量、全局交互状态与标志性时刻）及精修动词（`bolder` / `quieter` / `polish` / `distill` / `typeset` / `delight`）。
  - `design-audit`：先跑 `murasaki_check_page` 获取 `floor`/`reflex`/`delta` 事实，再调用宿主原生 Subagent 启动独立设计总监审阅（无原生 Subagent 时降级为基于事实的清单核对并如实标明），发现 `floor` 问题自动修复（最多 3 轮）；**审阅通过后必须停下来交由用户做 UAT 验收，禁止直接沉淀或定稿**。
  - `design-revise`（对标 Rivo `revising`）：UAT 返工或局部修改时，先定位触及的最上游层级（视觉微调 → `design-craft`；结构/组件/原则变更 → `design-architect`；方向推翻 → `design-discover`），自上而下逐层修改并重跑 `design-audit` 与 UAT。
  - `design-distill`：UAT 通过后，按《设计体系》二次/三次复用律筛选候选资产，经 `murasaki_ask_user` 确认后直接写入设计体系并校验，最后调用 `murasaki_commit`（弹出内联确认卡）定稿。
  - 独立场景：`design-extract`、`design-deck`、`design-handoff`（同步移除旧 `Draft` / `propose_governance` 引用）。

### M5：桌面工作台交互（`apps/workbench`）

- **时间轴抽屉（`TimelineDrawer.tsx`）**：顶栏提供“时间轴”按钮（有未定稿改动时显示状态点），列表分区展示结构化里程碑与可展开的自动快照，每项提供“回到此版本”按钮（Agent 运行中禁用，点击前二次确认，恢复后自动刷新画布与设计体系视图）。
- **画布内选择组（`CanvasPreviewView.tsx` + `CanvasGroupSchema`）**：
  - `CanvasGroupSchema` 新增可选字段 `choose?: boolean`；
  - 当页面存在 `choose: true` 分组时，组内每个画板顶部左侧渲染暖橙色（`#c65d3b`）单选圈（区别于蓝色的元素检视选框），推荐项显示 `Recommended` 胶囊，选中画板显示 3px 暖橙描边，再次点击取消并回退至推荐/未选；
  - 画布底部居中浮出深色提交栏（汇总已选数、默认采用推荐项与关联批注），点击“确认并发送给 AI”后将结构化选择文本直接发送至侧栏当前会话。
- **Subagent 折叠卡片（`ChatTimeline.tsx`）**：遇到 `toolCall.kind === "subagent"` 时渲染独立紧凑卡片（角色标题、运行中脉冲/完成/失败状态灯、耗时、展开查看输入任务与审阅摘要）。

### M6：《设计体系》术语与感知性模式升级

- **Schema 扩展（`packages/core/src/schemas/design-system.ts`）**：
  - `FoundationSchema`：支持结构化原则（`{ id, title, statement, priority, example? }`，兼容纯字符串简写）、`surfaceMode`（`operate | persuade | read | experience`）、`strictness`（`strict | balanced | loose`）、`dials`（`{ variance, motion, density }` 1–5）；
  - 新增 `PerceptualPatternsSchema`：`signaturePatterns[]`、`antiPatterns[]`、`colorRatio[]`、`densityTiers`（`spacious / regular / compact`）、`interactionStates[]`、`motionFeel`、`signatureMoments[]`；
  - 新增 `GlossaryTermSchema`（`{ term, meaning, avoid? }`）与 `ExperimentNoteSchema`（`{ id, page, title, reason, reuseCount }`）；
  - `DesignSystemSnapshot` 挂载上述结构（文件落盘在 `foundation/perceptual.json`、`shared-language/glossary.json`、`shared-language/experiments.json`）。
- **UI 与词表**：升级 `DesignSystemView.tsx` 分区导航与展示卡片、更新仓库根目录 `GLOSSARY.md` 及 `zh-CN.ts` / `en.ts`，全站消除 `Draft` / `Baseline Audit` / `DDR` / `DS Delta` / `Promote` 等旧黑话。

## 关键假设与风险

- **最脆弱的假设**：各宿主 Harness（尤其是 Antigravity `agy acp` 与 DeepSeek Harness `dsh --profile acp`）通过 ACP 暴露原生 Subagent 工具调用时，其工具名和 `rawInput` 结构可能随 CLI 版本微调。
  - **应对**：`classifySubagentToolCall` 采用宽松正则/白名单匹配 + 多字段回退提取角色名，并保留原始工具卡片兜底，即使字段变化也不会丢失显示或报错。
- **风险 1（工作区大范围删除导致 IPC/Store/测试链式报错）**：同时移除 `DraftService`、`DiffService`、`GovernanceService`、`VariationService` 涉及 4 个包与 18 个测试文件。
  - **应对**：按依赖层自底向上推进（`core` → `mcp` + `cli` → `skills` → `workbench`），每层改完立刻跑 `pnpm typecheck` 与定向测试，最后跑全量 `pnpm check`。
- **风险 2（Playwright 体检在无桌面/无浏览器测试环境失败）**：
  - **应对**：`PageCheckService` 将纯静态扫描（语法、裸样式、Slop 规则、组件 Delta）与实时渲染扫描（溢出、坏图、对比度、Console 报错）解耦，支持在单元测试独立测静态规则、在集成测试用真实 Playwright 测渲染规则。

## 发布计划

1. 按 `core`（M1/M2/M6）→ `mcp` + `cli`（M1/M3）→ `skills`（M4）→ `workbench`（M5/M6）顺序实施；
2. 清理旧测试并补齐新单测/集成测试，运行 `pnpm check`（`build` + `typecheck` + `lint` + `test`）全绿；
3. 启动 Workbench 桌面端完成端到端人工验收（创建项目 → 元素拼贴选择组 → 实施 → 页面体检与 Subagent 审计 → UAT 返工/确认 → 沉淀 → 内联确认定稿 → 时间轴回退）；
4. 验收通过后按 Rivo `knowledge-management` 更新 `.rivo/knowledge/` 并归档本需求目录。

## 修订记录

| 版本 | 日期 | 改动与理由 | 关联决定 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | 初版草稿 | D1–D14 |
