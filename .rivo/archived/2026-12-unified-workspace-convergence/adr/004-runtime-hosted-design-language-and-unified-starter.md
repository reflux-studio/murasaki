# 004：设计语言固定容器内置于 `@murasaki/runtime` 及单一空工作区起步模板

状态：接受（用户，2026-12-17）
依赖：001
影响模块：F1、F2、F5

## 背景

统一顶层 `Workspace` 模型后，还剩两个紧密关联的边界问题：
1. 设计体系的基础设计语言层（概览 / 色彩 / 排版与图标 / 间距与形态 / 动效与交互）数据由 AI 维护在 `tokens.dtcg.json`、`foundation.json` 与 `perceptual.json` 中，由固定容器渲染。该容器应放在 Electron 工作台宿主 DOM、拷贝进每个工作区磁盘模板，还是内置于预览运行时 `@murasaki/runtime`？
2. 原系统存在 `project/templates.ts`（预塞假 `HomePage.tsx`）与 `design-system/templates.ts` 两套初始化模板及首页类型分流；统一为单一 `Workspace` 后，初始化模板与首页的“选择设计体系”选择器应如何收敛？

## 可行选项

1. **把设计语言展示组件 TSX 拷贝进每个工作区模板目录**：能跑在 `SandboxRenderer` 内，但每个工作区磁盘都会多出上千行展示容器代码，AI 检索工作区时容易误改展示容器而非修改 JSON 数据，且后续升级 Murasaki 无法惠及已有工作区。
2. **维持 Electron 宿主侧 `DsFoundationPages.tsx` 直出 DOM**：工作区磁盘干净，但吃不到工作区真实 `styles.css` 与字体，无法复用画布评论锚点、检视与截图能力，且迫使 `CanvasPreviewView.tsx` 保留大量特判。
3. **固定渲染容器内置于 `@murasaki/runtime`（跑在 `SandboxRenderer` iframe 内）+ 全场景共用单一空白 `Workspace` 起步骨架**：
   - 工作区磁盘上只存放纯 JSON 数据（`tokens.dtcg.json` / `foundation.json` / `perceptual.json`），零样板 TSX 拷贝；预览服务通过 `@murasaki/runtime` 内置规范画板模块在 `SandboxRenderer` iframe 内渲染，天然加载真实 `tokens.css` 与字体、原生动态 `import()` 渲染 `specimen` 逃生舱，并 100% 复用画布评论、检视、全屏与截图管线；
   - 合并两套初始化模板：Prompt-First 新建工作区统一落盘极简空白 `Workspace` 骨架（`workspace.json` 初始 `apps: []`、`canvas.json` 空画布 + `apps/`、`packages/`、`design-systems/`），不再区分工程类型，也不预塞与用户需求无关的假 `HomePage.tsx`（画布 0 帧时展示轻量构建空态），由 AI 首轮按用户意图在 `apps/` 或 `design-systems/` 落子；
   - 首页保留 `DesignSystemPicker`，其数据源统一读取全局已发布 SemVer Registry（`~/.murasaki/registry/design-systems/`），选中后写入新工作区的 `workspace.json#designSystems[]`；首页预设模板卡片统一为同一 `Workspace` 结构下的示例 Preset。

## 决定与理由

选择 **选项 3**。

该方案在保证工作区磁盘数据 100% 纯净的同时，彻底消除了画布渲染层与工程初始化层的最后两处特例分支，使“做应用”、“做设计体系”与“边做应用边沉淀设计体系”从创建那一刻起就是同一套容器模型。

## 后果

- 收益：可删除宿主侧 `DsFoundationPages.tsx`（1,021 行）在画布中的全部特判分支，并将两套初始化模板（共 1,400+ 行）收敛为一套统一骨架；AI 首轮不再浪费上下文读取和删除无关的默认占位 `HomePage.tsx`。
- 代价：需在 `@murasaki/runtime` 中打入内置设计语言画板视图，并在 `CanvasPreviewView` 为 0 帧新工作区提供清晰轻量的空画布提示。
