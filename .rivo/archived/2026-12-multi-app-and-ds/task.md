# 多 App、共享包与可扩展设计体系：任务清单

依据：`plan.md` 定稿 v1.0，`test-plan.md` 定稿 v1.0，`decisions.md`（D-MA-1 ~ D-MA-7）。

## 仓库与共同约定

- **仓库**：`/Users/suziming/Documents/personal/murasaki`（主代码库）；`/Users/suziming/.murasaki`（本地数据目录，仅在 T7 迁移已有工作区）。
- **构建与检查命令**（执行前需 `export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"`）：
  - 代码规范：`npx biome check`
  - 核心单测：`npm --prefix packages/core test`
  - 工作台类型检查与构建：`npm --prefix apps/workbench run typecheck && npm --prefix apps/workbench run build`
- **共用契约**：
  - 全显式 DS 绑定：仅 `apps[].designSystems` 显式声明的 DS 对该 App 生效，空数组 `[]` 表示无 DS（零隐式继承）。
  - 代码层不保留旧格式（单 `src/pages/`、单 `design-system/`、`canvas.json#targets`、单数 `workspace.json#designSystem`）兼容壳。

## 任务总览

| 任务 | 对应模块 | 依赖 | 人工验收 | 状态 |
| --- | --- | --- | --- | --- |
| T1 核心 Schema 与类型契约升级 | F1 / F2 / F3 | 无 | - | `[x]` |
| T2 多本地 DS、动态 `collections` 与全显式绑定解析 | F3 / F2 | T1 | - | `[x]` |
| T3 Monorepo 项目服务、App CRUD 与画布/审计路径升级 | F1 / F2 | T1, T2 | - | `[x]` |
| T4 预览编译与静态导出（`@packages/*`、`design-systems/`、`?appId` Token 隔离） | F1 / F2 / F3 | T2, T3 | - | `[x]` |
| T5 工作台 IPC、Store、手表/无壳外框、页面树与项目设置 UI | F1 / F2 / F3 / F4 | T3, T4 | - | `[x]` |
| T6 AI 技能与 ACP 上下文规约补齐 | F5 | T3 | - | `[x]` |
| T7 全量验证与本地 `~/.murasaki/workspaces/` 一次性迁移 | 全模块 | T1 ~ T6 | 需要 | `[x]` |

---

### T1 核心 Schema 与类型契约升级

- **交付结果与验收**：升级 `packages/core/src/schemas/` 全部 Zod Schema 与导出类型（对应 `plan.md` §1）：`AppConfigSchema`、`ProjectManifestSchema#apps[]`（移除单数 `designSystem`）、`TargetPlatformSchema` 新增 `watchos` / `responsive`、`FrameShellSchema` 新增 `watchos`、`CanvasPageSchema`/`CanvasFrameSchema` 新增 `appId`、`CanvasPageKindSchema` 收敛为 `"page" | "ds-language" | "ds-collection"`、`CanvasDocumentSchema` 移除根级 `targets`、`DEFAULT_DESIGN_COLLECTIONS` 补齐 `motions`。
- **测试与验收**：
  - 引用用例：`TC-03`（单元）、`TC-07`（单元）
  - 人工验收：`-`
- **参照与约定**：
  - 范围：`packages/core/src/schemas/project.ts`、`canvas.ts`、`design-system.ts`、`packages/core/src/index.ts`
  - 特有契约：`AppConfigSchema.designSystems` 默认 `[]`（必填数组语义，无隐式继承）。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T2 多本地 DS、动态 `collections` 与全显式绑定解析

- **交付结果与验收**：`resolver.ts` 改为遍历 `design-systems/<dsId>/`、支持 `appId` 全显式白名单过滤（空数组返回空层）、`sourceLabel` 统一使用 `manifest.name`、全面读写动态 `collections/<colId>/` 与 `DesignAsset`；`DesignSystemService` 与 `validator.ts` 支持动态 `collections` 读取与 `specimen.file` 校验（对应 `plan.md` §2）。
- **测试与验收**：
  - 引用用例：`TC-11`（集成）、`TC-12`（集成）、`TC-13`（集成）、`TC-14`（集成）、`TC-22`（集成）
  - 人工验收：`-`
- **参照与约定**：
  - 范围：`packages/core/src/design-system/resolver.ts`、`service.ts`、`validator.ts`、`diff.ts`、`templates.ts`
  - 参照样板：沿用 `resolver.ts` 现有分层合并与 `tokenSources` 溯源结构。
  - 特有契约：兼容外部已发布 DS 包的 `components/`、`patterns/`、`exemplars/`、`motions/` 目录自动映射到对应 `collectionId`，保证已发布包无需重发即可解析。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T3 Monorepo 项目服务、App CRUD 与画布/审计路径升级

- **交付结果与验收**：新建项目模板落盘 `apps/main/src/pages/HomePage.tsx` + `packages/` + `workspace.json#apps[]`；`ProjectService` 新增 `createApp` / `updateApp` / `deleteApp`（禁删最后一个 App 并清理 `canvas.json` 归属），`unbindDesignSystem` 同步清理 `apps[].designSystems`；`CanvasService.listModules` 扫描 `apps/*/src/**` 并附带 `appId`；`audit/page-check-service.ts` 与 `slop-rules.ts` 迁移路径判定（对应 `plan.md` §3）。
- **测试与验收**：
  - 引用用例：`TC-01`（集成）、`TC-02`（集成）、`TC-03`（单元）、`TC-04`（集成）、`TC-05`（集成）、`TC-19`（集成）、`TC-23`（集成）
  - 人工验收：`-`
- **参照与约定**：
  - 范围：`packages/core/src/project/service.ts`、`templates.ts`、`packages/core/src/workbench/canvas-service.ts`、`source-resolver.ts`、`packages/core/src/audit/page-check-service.ts`、`slop-rules.ts`
  - 参照样板：参照 `ProjectService.bindDesignSystem` 的 `workspace.json` 原子写入与 Git 提交模式。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T4 预览编译与静态导出（`@packages/*`、`design-systems/`、`?appId` Token 隔离）

- **交付结果与验收**：`preview-server.ts` 与 `static-exporter.ts` 支持 `@packages/*` 模块解析与越界保护、本地多 DS 路由 `/__murasaki/module/design-systems/<dsId>/...`、Frame 入口与 `/__murasaki/tokens.css?appId=<appId>` 按 App 显式绑定输出隔离样式、文件监听覆盖 `apps/**` / `packages/**` / `design-systems/**`（对应 `plan.md` §3）。
- **测试与验收**：
  - 引用用例：`TC-06`（单元）、`TC-23`（集成）、`TC-24`（集成）
  - 人工验收：`-`
- **参照与约定**：
  - 范围：`packages/core/src/runtime/preview-server.ts`、`static-exporter.ts`
  - 特有契约：当 `?appId` 对应 App 的 `designSystems` 为 `[]` 时，`tokens.css` 返回空样式（零隐式继承）。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T5 工作台 IPC、Store、手表/无壳外框、页面树与项目设置 UI

- **交付结果与验收**：打通 `project.createApp` / `updateApp` / `deleteApp` IPC 与 Store；`DeviceViewportFrame.tsx` 新增 `watchos` 壳层与 `responsive` 映射并按 `frame.appId → app.targets` 过滤；`CanvasPageTreeMenu.tsx` 上半区按「跨端页 + App 分组」展示（单 App 自动展平），下半区按动态 `collections` 渲染且 DS 徽标显示 `sourceLabel`（单 DS 隐藏）；`DesignSystemSettingsDialog.tsx` 升级为「应用与目标端」Tab（含 App 显式 DS 勾选）；`CanvasPreviewView.tsx` 透传 `?appId`（对应 `plan.md` §4）。
- **测试与验收**：
  - 引用用例：`TC-08`（单元）、`TC-09`（单元）、`TC-10`（人工）、`TC-15`（单元/人工）、`TC-16`（单元/人工）、`TC-17`（人工）、`TC-21`（人工）、`TC-22`（人工）
  - 人工验收：`-`（并入 T7 整体验收）
- **参照与约定**：
  - 范围：`apps/workbench/src/shared/ipc-types.ts`、`main/`、`preload/`、`renderer/src/store/workbench-store.ts`、`components/DeviceViewportFrame.tsx`、`components/canvas/CanvasPageTreeMenu.tsx`、`components/DesignSystemSettingsDialog.tsx`、`views/CanvasPreviewView.tsx`
  - 参照样板：严格复用现有 `CanvasPageTreeMenu`、`DesignSystemSettingsDialog`、`DeviceViewportFrame`，不新建平行弹窗或第二套切换器。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T6 AI 技能与 ACP 上下文规约补齐

- **交付结果与验收**：更新 `packages/skills/skills/`（`using-murasaki`、`design-craft`、`design-architect`）与 `skill-injector.ts` 的 `MURASAKI_AGENTS_MD_CONTENT`，写入「多页面必须拆独立 Frame，禁止单 TSX 内用 React state 切换整页」硬规约与 Monorepo（`apps/`、`packages/`、`design-systems/`、显式 DS 绑定、动态 `collections`）规范；`prompt-builder.ts` 与 `AcpContextPayload` 注入当前激活 `activeApp` 与项目全量 `apps[]`（对应 `plan.md` §5）。
- **测试与验收**：
  - 引用用例：`TC-18`（单元）
  - 人工验收：`-`
- **参照与约定**：
  - 范围：`packages/skills/skills/*/SKILL.md`、`packages/core/src/acp/skill-injector.ts`、`prompt-builder.ts`、`session-types.ts`
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。

---

### T7 全量验证与本地 `~/.murasaki/workspaces/` 一次性迁移

- **交付结果与验收**：全仓库通过 `biome check`、`packages/core` 单测与集成测试、`apps/workbench` `typecheck` & `build`；将 `/Users/suziming/.murasaki/workspaces/` 下已有旧格式项目一次性迁移为 `apps/main/` + `packages/` + `design-systems/` + `workspace.json#apps[]` 并验证通过 Schema 校验（对应 `plan.md` 发布计划）。
- **测试与验收**：
  - 引用用例：`TC-20`（人工）+ 全量回归（`TC-01 ~ TC-24`）
  - 人工验收：**需要** — 完成后请用户在桌面端验收：跨端同画布连线、Watch/无壳聚焦预览、项目设置「应用与目标端」与显式 DS 勾选、自定义 `collections` 与可读名称徽标、以及迁移后的本地项目正常打开。
- **进展与实测结论**：待实施。
- **代码审阅**：待审阅。
