# Decisions: Multi-App, Shared Packages & Extensible Design Systems

Last updated: 2026-12-17
Status: 已全部确认（方案定稿 v1.0）

## 已确认决策

### D-MA-1: 统一画布 + Monorepo 项目结构（项目与画布解耦）
- 根目录保留唯一 `canvas.json`，避免多画布隔离导致无法跨端连线；
- 代码与资产按 Monorepo 组织：
  - `workspace.json`：`apps[]`（各 App 的 `id` / `name` / `targets` / 显式 `designSystems`）+ `designSystems[]`（项目级外部 DS 资产池）；
  - `apps/<appId>/src/pages/`：各 App 专属页面与 Frame 模块；
  - `packages/<pkg>/`：跨端共享的状态机、流程引擎、类型、Mock 数据与纯逻辑（支持 `@packages/*` 引入）；
  - `design-systems/<dsId>/`：项目内可编辑的本地设计体系（支持多个，取代旧的单数 `design-system/`）；
- `CanvasPage` 可选 `appId`：有值则归属该 App，留空则为跨端流转页；
- `CanvasFrame` 归属 `appId`（未填时继承所属 `page.appId`，跨端页上按 Frame 显式指定），聚焦预览外壳与生效 DS 由 `frame.appId` 决定。

### D-MA-2: 设计体系绑定粒度（全显式绑定，无隐式继承）
- 取消“默认继承”或自动生效机制：无论外部 DS 还是本地 `design-systems/<dsId>/`，**必须显式声明在 `workspace.json` 的对应 `apps[].designSystems` 数组中才会对该 App 生效**；
- `apps[].designSystems` 为空数组 `[]` 表示该 App 未绑定任何设计体系（不注入任何 DS Token）；
- 解绑项目外部 DS 时，同步从各 `apps[].designSystems` 中移除该 ID（保持剩余显式绑定，不会隐式回退继承其他 DS）。

### D-MA-3: 页面树切换器语义
- 画布态与全屏聚焦态共用 `CanvasPageTreeMenu`；
- 上半区：跨端流转页（如有，排顶部）+ 按 App 分组的单端页面树（单 App 项目自动展平，不增加多余层级）；
- 下半区：设计体系（设计语言 + 动态 `collections`），多 DS 时右侧徽标显示 DS 人类可读名称（不再暴露 `ds-xxx` 原始 ID），单 DS 时隐藏徽标。

### D-MA-4: 目标端（`TargetPlatform`）与设备壳层扩展
- 在现有 8 端基础上补齐：
  - `watchos`（Apple Watch 手表端，配套手表外壳 `watchos`）；
  - `responsive`（无壳自由画幅，适配 PPT、海报、自由响应式画板，对应外壳仅 `none`）。

### D-MA-5: 设计体系可扩展 `collections` 底层彻底打通
- `packages/core`（`DesignSystemService`、`resolver.ts`、`validator.ts`、`CanvasPreviewView`）全面支持动态 `collections` 与通用 `DesignAsset`（目录 `collections/<collectionId>/`），移除写死的 4 类资产硬编码限制与 `CanvasPageKind` 固定 4 类枚举。

### D-MA-6: AI 技能与 Prompt 规约补齐
- 在 `packages/skills/skills/` 与 `packages/core/src/acp/skill-injector.ts` 补齐硬约束：
  - 多页面必须拆分为独立 Frame 文件并在 `canvas.json` 独立注册（禁止单 TSX 内用 React state 切换整页）；
  - 同步 Monorepo（`apps/` + `packages/` + `design-systems/`）、显式 DS 绑定与动态 `collections` 目录规约；
  - AI 上下文注入当前激活 App（`id` / `name` / `targets` / `designSystems`）及项目全量 `apps[]` 列表。

### D-MA-7: 不保留旧格式兼容壳 + 完成后一次性迁移本地目录
- 代码层不做任何旧格式兼容逻辑；全部代码开发与验证完成后，一次性将 `~/.murasaki/workspaces/` 下已有测试项目目录迁移至新 Monorepo 结构。
