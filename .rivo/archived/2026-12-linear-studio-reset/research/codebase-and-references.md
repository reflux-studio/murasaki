# 调研笔记：代码现状、外部参考与设计质量方法论

调研日期：2026-12-14  
适用需求：`.rivo/issues/linear-studio-reset/`

---

## 1. Murasaki 现有代码耦合与复杂度盘点

在 `packages/core/src`（总计约 23,586 行）中，为“并行改稿、三路合并、Diff 验收与企业提案治理”服务的代码体量如下：

| 模块 | 路径 | 代码行数 | 当前职责 | 重构处置 |
|---|---|---|---|---|
| 改稿工作树管理 | `packages/core/src/draft/service.ts` | 683 | worktree 建删、分支切换、`1 Draft = 1 Commit = 1 Tag` | 替换为轻量化线性 `TimelineService`（`commit` / `checkpoint` / `restore`） |
| 语义三路合并 | `packages/core/src/draft/semantic-merge.ts` | 328 | 并行修改时合并 JSON/画布坐标 | 直接移除 |
| V1/V2 视觉 Diff | `packages/core/src/workbench/diff-service.ts` + `ReviewDiffView.tsx` | 552+ | 双开 worktree 对比 V1/V2 | 直接移除 |
| 提案审批治理 | `packages/core/src/governance/service.ts` | 561 | `Proposed → Accepted/Rejected` 审批流 | 去掉审批中间态，沉淀改为直接读写 + 校验 |
| 单文件多方案切换 | `packages/core/src/workbench/variation-service.ts` | 333 | 单文件切换变体并落盘原内容 | 移除，统一改为画布内多画板选择组 |
| 静态基线审计 | `packages/core/src/audit/analyzer.ts` + `service.ts` | 611 | Babel/PostCSS 正则扫裸色/裸 px/裸 `<button>` 并硬阻断 | 升级为基于 Playwright 的确定性体检传感器（输出事实而非硬阻断裁判） |

同时核实到两项可直接复用的现成底座：
- `packages/core/src/runtime/live-preview-diagnostics.ts` 已内置 `playwright-core` 无头 Chromium 复用机制，可直接扩展像素对比度、溢出裁切、坏图与未入库组件扫描，无需引入新依赖。
- `packages/core/src/schemas/canvas.ts` 的 `CanvasGroupSchema` 已存在 `kind: "variants"` 与 `recommend?: string`，扩展画布内选择组改造成本极低。

---

## 2. `ryugi-1.51.2` 画布内多方案选择机制

源码位置：`/Users/suziming/Documents/personal/third-party/apps-and-sites/ryugi-1.51.2`

- **数据协议**：在画布分组上声明 `choose: true` 与可选 `recommend: "<frameId>"`；同一页内位于同一个标题节点下方的选择组构成一轮（Round）。
- **视觉编码严格区分**：
  - 暖橙色（`#c65d3b`）专用于方案选择（画板左上角单选圈、`Recommended` 胶囊标签、3px 选中描边）；
  - 蓝色（`#0D99FF`）专用于 DOM 元素检视选中，互不混淆。
- **交互闭环**：
  - 点击已选中的单选圈可取消选择（回退到推荐项或未选）；
  - 画布底部居中悬浮深色提交栏（`已选 1/2 · 其余采用推荐 [确认提交]`），用户一次确认后将选择结果与评论打包回传 Agent；
  - 保留历史画板或由 Agent 清理未选方案均可清晰追溯。
- **Murasaki 适配优势**：Murasaki Workbench 本身内置侧边栏会话管理器，无需借鉴 Ryugi 复杂的外部文件轮询 Watcher，点击底部提交栏可直接把结构化选择结果注入当前对话轮次。

---

## 3. `t3code` Subagent 与 Checkpoint 机制

源码位置：`/Users/suziming/Documents/personal/third-party/agents-and-harnesses/t3code`

- **Subagent 双源架构（`provider_native` vs `app_owned`）**：
  - T3Code 自建 `OrchestratorMcpService` 是为了支撑跨机器、跨 Provider、独立 worktree 后台并发任务；对于同 Provider 的子代理，仍优先复用宿主 Harness 原生能力（Claude `Agent`、Codex `spawn_agent`）。
  - UI 呈现上不把子代理工具流硬塞进父时间线，而是渲染为紧凑的**折叠子代理行（`V2LifecycleRow`：状态灯、角色标题、单行进度/结论预览、计时器）**。
  - **Murasaki 结论**：不重复造跨进程 Orchestrator，优先复用宿主 Harness 原生 Subagent 执行独立审计，并在驱动层与 `ChatTimeline.tsx` 补齐原生 Subagent 折叠卡片呈现；对不支持原生 Subagent 的 Harness（如 `pi-rpc`），技能层诚实降级为基于确定性传感器证据的独立清单自检。
- **Checkpoint 非侵入式快照（`GitVcsDriver` / `CheckpointCaptureService`）**：
  - T3Code 使用临时 Git index（`GIT_INDEX_FILE`）结合 `git write-tree` / `git commit-tree` 将快照写入隐藏 refs，完全不污染用户的 `git log` 与工作区暂存区。
  - T3Code 在线性工作区禁用文件回退仅因它允许多线程并发改同一目录；Murasaki 为单人单活跃轮次线性工作区，**只要在 Agent 运行中禁用回退按钮，并在回退前先自动留一次保护快照，即可安全支持一键回退**。

---

## 4. 《设计体系：数字产品设计的系统化方法》核心缺口提炼

来源：`/Users/suziming/Documents/文章/电子书/设计体系：数字产品设计的系统化方法.pdf`（Alla Kholmatova）

1. **有观点、可排序的设计原则（第 2 章）**：限 3–5 条，敢说“不”，显式标明冲突优先级（如“清晰 > 高效 > 一致 > 美观”），并绑定真实案例，使其在审计阶段可执行。
2. **感知性模式不止是 Token 数值（第 4、9、10.3.2 章）**：必须补充**标志性模式（Signature Patterns）与反面清单**、**色彩比例**、**排版-留白三档密度（宽大/常规/紧凑）**、**视觉音量梯队**、**全局交互状态总表**、**动效感受与语气语调**以及**标志性时刻（Signature Moments）**。
3. **调研期的样式叠片 / 元素拼贴（第 4.2 节）**：先在画布输出 2–3 块轻量化元素拼贴画板（字阶 + 色彩比例 + 核心控件标本），人眼选定后再画完整页面。
4. **功能性模式的具体性尺度与二次/三次复用律（第 8.5 & 10.4.2 节）**：用“改 A 时是否希望 B 跟着变”决定是否合并组件；新样式先做单页小规模试验，跨页第二次复用或高通用基础件才在沉淀阶段入库。
5. **体系严格度旋钮（第 6 章）**：显式支持“严格 ↔ 宽松”、“模块化 ↔ 集成化”配置，适应不同类型项目。

---

## 5. 三款热门设计 Skill 拆解与融合点

- **Impeccable（`impeccable.style`）**：4 种表面模式（`Operate` / `Persuade` / `Read` / `Experience`）；反 AI Slop 硬禁令与现代视觉工艺（OKLCH 均匀色空间、带色温中性灰、4/8pt 韵律）；精修动词（`bolder` / `quieter` / `polish` / `distill` / `typeset` / `delight`）；60+ 规则确定性检测器。
- **Hallmark（`usehallmark.com`）**：宏观版式库（Macrostructures）与材质主题解耦；`study` 参考站点/截图提取设计 DNA；三级 `sloplint`（`Floor` 必过底线 / `Reflex` 默认习惯提醒 / `Finish` 细节打磨）+ 多视口真实渲染对比度检测。
- **Taste Skill（`tasteskill.dev`）**：三颗调参旋钮（`Design Variance` / `Motion Intensity` / `Visual Density`）；真实浏览器 `gate.mjs` 自动修复循环（最多 3 轮直至通过）；禁假人名、禁空图框与廉价占位符。
- **融合结论**：三者均强在 0→1 审美上限、弱在 1→N 活体画布与体系演进；将其能力分别嵌入 Murasaki 的**调研（旋钮 + study + 元素拼贴）**、**实施（现代视觉工艺 + 精修动词）**、**审计（平台三级体检传感器 + 独立视角审阅修复循环）**，形成 0→1 审美与 1→N 工程化的完整闭环。
