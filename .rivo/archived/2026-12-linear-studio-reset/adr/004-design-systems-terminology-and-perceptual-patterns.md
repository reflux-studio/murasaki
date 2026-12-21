# 004：对齐《设计体系》共享语言与感知性模式，移除企业级提案审批中间态

状态：接受（用户委托 AI，2026-12-14）
依赖：002
影响模块：M1、M4、M5、M6

## 背景

原有设计体系 Schema 与前台文案中混杂了较多工程自造名词（`DDR`、`Exception Ledger`、`DS Delta`、`Baseline Audit`、`Promote`、`Draft`），同时 `GovernanceService`（561 行）与 `murasaki_propose_governance` 强制要求每次沉淀先提交 `Proposed` 提案再由人工在另一套面板点审批——这是为“设计师提单、体系管理员审批”的多人团队设计的官僚流程。

此外，对照《设计体系：数字产品设计的系统化方法》，现有设计体系仅记录了 DTCG Token 数值与组件列表，缺少决定产品质感的核心“感知性模式”语法（标志性模式、色彩比例、排版-留白档位、视觉音量、全局交互状态与动效/语气感受）。

## 可行选项

1. **保持原有 Schema 与 `GovernanceService` 审批流，仅修改中文文案**：表面去黑话，但底层仍背负 `proposals.json` 审批状态机，且感知性模式资产依然缺失。
2. **全面对齐《设计体系》术语，扩充感知性模式 Schema，并移除 `GovernanceService` 审批中间态**：
- **术语与导航统一**：前台 UI（`DesignSystemView`、i18n）、`GLOSSARY.md` 与技能全面对齐书内概念——**目的与设计原则**（带优先级与正反例 + 体系严格度/表面模式/旋钮）、**感知性模式**（标志性模式、反面清单、色彩比例、排版留白档位、交互状态总表、动效感受、语气语调、标志性时刻 + DTCG 变量）、**功能性模式**（基础组件 + 场景模式 + 具体性尺度）、**标杆示例（Exemplars）**、**共享语言与约定**（术语表 + 已拍板约定）、**小规模试验 / 特例备注**（轻量记录，按二次/三次复用律决定是否沉淀）。
- **MVP 零历史兼容包袱**：不保留旧版 `proposals.json`、`activeDraft`、`__baseline__` 等过渡字段，保持 Schema 与模板从头干净。
   - **沉淀直达**：在单人工作室模型下，移除 `GovernanceService` 与 `murasaki_propose_governance` 审批状态机；在 `design-distill` 阶段由 Agent 列出候选沉淀项并经 `murasaki_ask_user` 或对话确认后，直接写入设计体系文件并通过 `validateDesignSystemSnapshot` 校验，随后调用 `murasaki_commit` 定稿。

## 决定与理由

采用**选项 2**。

- 所有概念与《设计体系》一书保持单一事实来源，降低独立创作者的心智成本，也让 AI 更容易理解并执行设计意图。
- 去掉 `Proposed → Accepted` 审批中间态后，单人沉淀一步到位，直接删减 500+ 行冗余治理代码与对应弹窗交互。
- 底层 Schema 对已有 `foundation.json` / `ddr/index.json` 保持字段可选与向后兼容，不破坏存量项目加载。

## 后果

- **收益**：设计体系从“冰冷的变量与组件清单”升级为真正能指导审美与一致性的“活体设计语言”；`GovernanceService` 与 `murasaki_propose_governance` 退役。
- **代价**：需要同步更新 `packages/core/src/schemas/design-system.ts`、`DesignSystemView.tsx` 与中英文 i18n 文案。
