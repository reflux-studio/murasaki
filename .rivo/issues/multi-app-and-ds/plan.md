# 多 App、共享包与可扩展设计体系技术方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v1.0 |
| 关联决策 | `.rivo/issues/multi-app-and-ds/decisions.md`（D-MA-1 ~ D-MA-7） |
| 涉及包 | `packages/core`、`packages/skills`、`apps/workbench` |

## 需求背景与范围

当前 Murasaki 工作区仍停留在单根 `canvas.json` + 单 `src/pages/` + 单本地 `design-system/` 结构，存在五处明确缺口：无法在同项目内管理多端 App 及按 App 配置目标端、跨端流转缺少共享代码层、设计体系 `collections` 仅在 Schema 与前端 UI 定义而核心读写层未接通、页面树暴露内部 DS ID、AI 技能未约束「多页面必须拆 Frame」。

**本期范围**：
- 工作区升级为「统一 `canvas.json` + Monorepo（`apps/`、`packages/`、`design-systems/`）」结构，代码层不做任何旧格式兼容壳（D-MA-7），完成后一次性迁移 `~/.murasaki/workspaces/` 已有项目目录。
- `workspace.json` 引入 `apps[]` 与 by App 目标端（新增 `watchos`、`responsive`）及**全显式 DS 绑定**（无隐式继承）。
- 彻底打通设计体系可扩展 `collections` 读写、校验与渲染链路，移除写死的 4 类资产硬编码；修复页面树 DS 名称展示。
- 补齐 `packages/skills` 与 `acp` 提示词规约（拆 Frame 硬约束、Monorepo 目录与当前激活 App 上下文注入）。

**明确不做**：
- 代码层不做旧项目目录的自动兼容读写或双轨并存。
- 不做跨 iframe 运行时状态同步桥（跨端共享聚焦在 `packages/` 源码、类型、状态机与 Mock 数据复用）。

## 需求总览

| ID | 模块 | 本期交付结果 | 涉及包 |
| --- | --- | --- | --- |
| F1 | Monorepo 项目模型与 App 管理 | `workspace.json#apps[]`、`apps/<appId>/`、`packages/`、`design-systems/<dsId>/` 及 App 增删改契约 | `packages/core`, `apps/workbench` |
| F2 | 跨端画布与 by App 外壳/Token 隔离 | `CanvasPage`/`CanvasFrame` 支持 `appId`，支持同画布跨端连线；聚焦预览按 `frame.appId → app.targets` 过滤壳层，新增 `watchos` 与 `responsive`；iframe 按 `appId` 仅加载该 App 显式绑定的 DS Token CSS | `packages/core`, `apps/workbench` |
| F3 | 可扩展 `collections` 与多本地 DS | `DesignSystemService` 与 `resolver.ts` 打通动态 `collections/<id>/` 与多 `design-systems/<dsId>/`；页面树 DS 徽标显示可读名称 | `packages/core`, `apps/workbench` |
| F4 | 项目设置与统一页面树 | 设置弹窗升级为「应用与目标端」管理（含 App 显式 DS 勾选）；页面树上半区按「跨端页 + App 分组」展示（单 App 自动展平） | `apps/workbench` |
| F5 | AI 技能与上下文规约 | `packages/skills` 与 `acp` 注入拆 Frame 硬规则、Monorepo 路径规范与当前激活 App 列表 | `packages/skills`, `packages/core` |

## 整体设计

将**代码与端配置层**和**画布编排层**解耦：

```text
<workspace>/
  workspace.json                  # apps[] (id, name, targets, designSystems[]) + designSystems[] (外部 DS 池)
  canvas.json                     # 唯一画布：pages[] (appId?) + frames{} (appId?) + edges[] (可跨端连线)
  packages/<pkg>/                 # 跨端共享状态机、流程引擎、类型与 Mock（支持 @packages/* 导入）
  apps/<appId>/src/pages/*.tsx    # 各端专属页面与 Frame 模块
  design-systems/<dsId>/          # 项目内可编辑的本地设计体系（支持多个，含 collections/<colId>/）
```

数据流：项目打开时，`ProjectService` 读取 `workspace.json` 获取 `apps[]` 与外部 `designSystems[]`；`CanvasService` 读取唯一 `canvas.json` 并扫描 `apps/*/src/**` 模块；`resolveWorkspaceDesignSystem` 按「显式声明生效」原则解析：
- **指定 `appId` 时（如渲染某 App 的帧或生成 `?appId=<appId>` 的 Token CSS）**：**严格只合并 `app.designSystems[]` 中显式列出的 DS ID**（可指向外部 DS 池或本地 `design-systems/<dsId>/`）；若 `app.designSystems` 为空，则不生效任何 DS（零隐式继承，即使本地存在 `design-systems/` 目录也不自动注入）。
- **未指定 `appId` 时（项目级 DS 资产浏览器/页面树管理视图）**：返回项目外部 DS 池与本地 `design-systems/*` 的完整资产清单，供用户检视、编辑与发版。

- **参照样板与复用**：
  - 核心服务参照 `packages/core/src/project/service.ts` 的 `bindDesignSystem` / `unbindDesignSystem`（写 `workspace.json` + 校验 + 返回最新快照）与 `packages/core/src/design-system/resolver.ts` 的分层合并模式。
  - 前端设置与页面树复用 `DesignSystemSettingsDialog.tsx`、`CanvasPageTreeMenu.tsx`、`DeviceViewportFrame.tsx` 与 `useWorkbenchStore`，不新建平行弹窗或第二套切换器。
- **方案取舍说明**：
  - 放弃「每 App 独立 `canvas.json`」：独立画布会阻断跨端连线（如 Watch → iOS），且迫使 `CanvasService`/`CommentsService`/`PreviewServer` 全部重写为多画布路由；保留单一 `canvas.json` + `frame.appId` 归属字段，以最小改动同时满足多端隔离与跨端流转。
  - 取消「默认继承」：全显式 `app.designSystems[]` 声明消除隐式耦合，任何 App 用不用 DS、用哪几套 DS，读 `workspace.json` 一目了然。

## 关键设计与契约

### 1. 核心 Schema 变更（`packages/core/src/schemas/`）

- **`project.ts`**
  - 新增 `AppConfigSchema`：`{ id: ProjectIdSchema, name: string, targets: TargetPlatform[], designSystems: z.array(z.string().min(1)).default([]) }`。
  - `ProjectManifestSchema` 新增 `apps: AppConfig[]`（默认空数组，初始化时写入默认 App），移除遗留单数 `designSystem` 字段，仅保留 `designSystems: DesignSystemRef[]`。
- **`canvas.ts`**
  - `TargetPlatformSchema` 新增 `"watchos"`、`"responsive"`；`FrameShellSchema` 新增 `"watchos"`。
  - `CanvasPageSchema` 新增 `appId?: string`（留空表示跨端流转页）；`CanvasPageKindSchema` 收敛为 `"page" | "ds-language" | "ds-collection"`（配合 `collectionId?: string`，不再写死 4 类资产枚举）。
  - `CanvasFrameSchema` 新增 `appId?: string`（未填时继承所属 `page.appId`）。
  - `CanvasDocumentSchema` 移除根级 `targets` 字段。
- **`design-system.ts`**
  - `DesignSystemManifestSchema` 保留 `collections?: DesignCollection[]`；`DEFAULT_DESIGN_COLLECTIONS` 包含 `components`、`patterns`、`exemplars`、`motions` 四个默认分组，允许任意 kebab-case 扩展。
  - `DesignAssetSchema` 作为所有 collection 资产的统一结构，落盘路径为 `collections/<collectionId>/<assetId>.json` 或 `collections/<collectionId>/index.json`。

### 2. 多本地 DS 与动态 `collections` 解析（`packages/core/src/design-system/`）

- **`resolver.ts`**：
  - 本地 DS 扫描路径从 `design-system/` 改为遍历 `design-systems/<dsId>/`（按目录名排序）；`ResolvedWorkspaceDesignSystem` 新增 `localDesignSystems: Array<{ id: string; name: string; rootDir: string }>`、`collections: DesignCollection[]`、`assets: ResolvedDesignAssetItem[]`。
  - `ProvenanceTag.sourceLabel` 统一取 `manifest.name`（仅当 `ds.json` 缺失时回退为 `sourceId`），彻底消除 `ds-a8dc1...` 原始 ID 暴露。
  - 读取每个 DS 层的 `collections` 声明与 `collections/<colId>/` 目录（同时将内置默认 4 个目录 `components/`、`patterns/`、`exemplars/`、`motions/` 映射到对应 `collectionId`，保证已发布外部 DS 包平滑可用），汇总至 `snapshot.collections` 与 `snapshot.assets`；`components`/`patterns`/`exemplars`/`motions` 字段由 `assets` 按 `collectionId` 派生，保证 `llms-compiler`、`diff`、`page-check` 零破坏。
  - `resolveWorkspaceDesignSystem({ workspaceDir, appId })`：当传入 `appId` 时，严格按 `apps[appId].designSystems[]` 显式列表按序合并对应层；若列表为空则返回空层（不隐式继承任何项目或本地 DS）。
- **`service.ts`**：
  - `loadSnapshotFromReaders` 与 `validate` 同步支持扫描和校验 `collections/<colId>/` 下的资产 JSON 与 `specimen.file` 路径存在性。

### 3. Monorepo 运行时、审计与预览编译（`packages/core/src/runtime/`、`workbench/`、`audit/`）

- **`preview-server.ts` & `static-exporter.ts`**：
  - esbuild 模块解析新增 `@packages/*` → `<workspace>/packages/*` 映射（含路径越界拦截）。
  - 本地 DS 模块路由改为 `/__murasaki/module/design-systems/<dsId>/<relPath>`，对应磁盘 `<workspace>/design-systems/<dsId>/<relPath>`。
  - Frame 预览入口与 Token 样式路由支持 `?appId=<appId>`（`/__murasaki/tokens.css?appId=<appId>`），按 `resolveWorkspaceDesignSystem({ workspaceDir, appId })` 生成该 App 显式绑定的 CSS 变量（未绑定 DS 时返回空样式）。
  - 文件监听覆盖 `workspace.json`、`canvas.json`、`apps/**`、`packages/**`、`design-systems/**`。
- **`canvas-service.ts` & `audit/`**：
  - `CanvasService.listModules` 扫描 `apps/*/src/pages/**` 与 `apps/*/src/**`，并在 `DiscoveredModule` 上附带 `appId?: string`（从 `apps/<appId>/...` 解析）。
  - `audit/page-check-service.ts` 与 `audit/slop-rules.ts` 同步更新页面路径判定（匹配 `apps/*/src/pages/`）与本地 DS 代码目录扫描（匹配 `design-systems/*/code`）。
- **`project/service.ts` & `project/templates.ts`**：
  - 新建项目模板默认创建 `apps/main/src/pages/HomePage.tsx`、`packages/` 目录与 `workspace.json#apps: [{ id: "main", name: "主应用", targets: [...], designSystems: [/* 仅当创建时选择了 DS 才写入 */] }]`。
  - 新增 3 个显式接口（对应 IPC `project.createApp` / `project.updateApp` / `project.deleteApp`）：
    - `createApp(projectId, { id, name, targets, designSystems? })`：校验 `id` 唯一性与 kebab-case，原子写入 `workspace.json` 并创建 `apps/<id>/src/pages/`。
    - `updateApp(projectId, appId, patch)`：更新 `name` / `targets` / `designSystems`（校验 `designSystems` 引用的 ID 存在于项目外部或本地 DS 池）。
    - `deleteApp(projectId, appId)`：若为最后一个 App 则拒绝删除（抛业务错误）；删除时从 `workspace.json` 移除，并事务性清除 `canvas.json` 中引用该 `appId` 的页面/帧归属字段。
  - `unbindDesignSystem(projectId, designSystemId)` 同步从各 `apps[].designSystems` 中剔除该 `designSystemId`（若清空则保持 `[]`，不再隐式继承其他 DS）。

### 4. 工作台 UI 与 IPC 契约（`apps/workbench/`）

- **IPC & Store**：
  - `apps/workbench/src/shared/ipc-types.ts`、`main` IPC handler、`preload` 暴露 `project.createApp` / `updateApp` / `deleteApp`；`ProjectSummary` 透出 `apps: AppConfig[]`；移除旧的 `updateCanvasTargets`。
- **设备外壳（`DeviceViewportFrame.tsx`）**：
  - 新增 `watchos` 外壳（圆角表身 + 数码表冠 + 侧边键，含外框尺寸计算）与 `responsive` 目标映射（仅 `["none"]`）。
  - `getCompatibleShellsForFrame(frame, appTargets)` 入参 `appTargets` 来自 `resolveFrameApp(frame, page, apps)?.targets ?? []`；DS 资产仍强制隐藏外壳选择器且锁定 `"none"`。
- **页面树（`CanvasPageTreeMenu.tsx` & `CanvasPreviewView.tsx`）**：
  - 上半区：无 `appId` 的跨端流转页置顶；其余页面按 `apps[]` 分组折叠；当 `apps.length <= 1` 时自动展平。
  - 下半区：基于 `resolvedDs.snapshot.collections` 动态渲染所有分组，右侧徽标展示 `sourceLabel`（仅当 `sources.length > 1` 时显示）。
  - `CanvasPreviewView` 渲染每个 Frame iframe 时自动透传有效 `appId` 参数，确保跨端同画布页各帧按显式绑定隔离样式。
- **项目设置弹窗（`DesignSystemSettingsDialog.tsx`）**：
  - 原「目标端」Tab 升级为「应用与目标端」Tab：支持新增/重命名/删除 App、为选中 App 勾选 `targets`（含 `watchos`、`responsive`）、为选中 App **显式勾选绑定的设计体系**（可多选，不勾选即未绑定）。

### 5. AI 技能与上下文（`packages/skills/` & `packages/core/src/acp/`）

- 更新 `packages/skills/skills/using-murasaki/SKILL.md`、`design-craft/SKILL.md`、`design-architect/SKILL.md` 与 `skill-injector.ts` 的 `MURASAKI_AGENTS_MD_CONTENT`：
  - 明确硬规约：每个独立页面/界面状态必须拆分为独立的 TSX Frame 模块放入 `apps/<appId>/src/pages/` 并在 `canvas.json` 独立注册，禁止在单个 TSX 内用 React state 切换整页。
  - 同步 `apps/<appId>/`、`packages/`、`design-systems/<dsId>/`、显式 `apps[].designSystems` 绑定与动态 `collections/` 目录规约。
- `prompt-builder.ts` 与 `AcpContextPayload` 注入当前激活的 `activeApp`（`id` / `name` / `targets` / `designSystems`）及项目全部 `apps[]` 摘要。

## 关键假设与风险

- **本地存量项目迁移**：代码层按 D-MA-7 不做旧格式兼容壳，全部代码开发验证完成后，一次性将 `~/.murasaki/workspaces/` 下已有旧结构项目迁移至 `apps/main/` + `packages/` + `design-systems/` + `workspace.json#apps[]`。
- **风险 2（`design-systems/` 命名歧义）**：外部只读 DS 缓存位于 `<workspaceRoot>/design-systems/`（`main/` 的兄弟目录），项目内可编辑本地 DS 位于 `<workspaceRoot>/main/design-systems/<dsId>/`。在 `MURASAKI_AGENTS_MD_CONTENT` 与 `preview-server.ts` 中显式以 `main/` 相对路径区分，并在 `resolver.ts` 中严格基于 `sandboxPath` 拼路径。
- **风险 3（跨端删除 App 或解绑 DS 导致孤儿引用）**：`deleteApp` 事务性清理 `canvas.json` 中对应 `appId` 字段并禁止删除最后一个 App；`unbindDesignSystem` 同步从 `apps[].designSystems` 移除已解绑 ID。

## 发布计划

1. 按自底向上顺序修改并验证：`packages/core`（schemas → design-system → project/canvas → runtime/audit → acp）→ `packages/skills` → `apps/workbench`（shared/main/preload → store → components/views）。
2. 每阶段执行 `biome check`、单测（`vitest`）、`npm --prefix apps/workbench run typecheck` 与 `build`。
3. 全部代码验收通过后，执行一次 `~/.murasaki/workspaces/` 下已有测试项目的目录与清单迁移。
4. 回滚方式：所有变更在独立 Git 提交内，如遇阻塞可直接 `git revert` 回退至改动前提交。

## 修订记录

| 版本 | 日期 | 改动与理由 | 关联决定 |
| --- | --- | --- | --- |
| 定稿 v1.0 | 2026-12-17 | 按用户评审确认改为全显式 DS 绑定（取消隐式继承），并补充完成后一次性迁移 `~/.murasaki/workspaces/` | D-MA-1 ~ D-MA-7 |
| 草稿 v0.2 | 2026-12-17 | 根据对抗性审阅补齐 `unbindDesignSystem` 级联清理、预览服务 `?appId` Token 隔离与 `audit/` 路径更新 | D-MA-1 ~ D-MA-7 |
| 草稿 v0.1 | 2026-12-17 | 初版方案 | D-MA-1 ~ D-MA-7 |
