# Murasaki 单一工作区架构收敛与历史债务清零：任务清单

依据：[plan.md](plan.md) 定稿 v1.0，[test-plan.md](test-plan.md) 定稿 v1.0，[ADR-001](adr/001-unified-workspace-and-global-ds-registry.md)~[ADR-004](adr/004-runtime-hosted-design-language-and-unified-starter.md)，[decisions.md](decisions.md)（D1~D12）。

## 仓库与共同约定

- **仓库与分支**：`/Users/suziming/Documents/personal/murasaki`（`main` 分支，基线提交 `70cfff2`）；仅本地提交与验证，未经用户单独授权不执行 `git push` 或发包；在 `T5` 全量自动化检查通过并完成 `~/.murasaki.backup-before-convergence/` 物理备份前，严禁写入真实 `/Users/suziming/.murasaki/`。
- **工程与测试命令**：包管理器 `pnpm@10.28.2`；单包构建 `pnpm --filter <pkg> build`，类型检查 `pnpm typecheck`，规范检查 `pnpm lint`（Biome），测试 `pnpm test`（Vitest + `playwright-core`），全仓门禁 `pnpm check`。
- **执行与审阅模型策略**：按用户指示统一通过 `dsh-subagent`（`provider: "deepseek-account"`）调度独立子代理——核心架构/复杂实现与独立对抗式 `code-review` 使用 `deepseek-v4-pro`（`reasoning_effort: "high"`），机械改签与批量测试修复使用 `deepseek-flash`。
- **共用契约**：严格遵循 [plan.md](plan.md) F1~F6；不保留 `ProjectService` / `AssetKind` / `draftId` / `permissionMode` / `UtilityModelCompleter` 等过渡兼容壳；只在系统外部边界（文件 IO、用户编辑中半截 JSON/TSX、子进程通信）做显式错误捕获与诊断暴露，严禁裸 `catch` 返回空串/`null` 掩盖故障。

## 任务总览

| 任务 | 对应模块 | 依赖 | 人工验收 | 状态 |
| --- | --- | --- | --- | --- |
| T1 Core 领域底座：单一 `WorkspaceService`、唯一 SemVer DS Registry、同构 `DesignAsset`、单键 SQLite 与零工具模型 | F1、F2、F3 | 无 | — | `[x]` |
| T2 Core 运行时与预览引擎：Dev React 19、`.tsx/.jsx` 内存源码注入、错误早暴露、TS Bridge 与内置 `<DsLanguageBoard />` | F4、F5 | T1 | — | `[x]` |
| T3 跨包接口与技能同步：15 个 MCP 工具、30 个 CLI 子命令、10 个 Skills 与 Benchmark 对齐 | F1~F5 | T1、T2 | — | `[x]` |
| T4 Electron Workbench 收口：唯一 `WorkspaceWatcher`、单键 Store、统一首页与 D12 画布/演示/Tour 体验 | F1、F3、F4、F5 | T1、T2 | — | `[x]` |
| T5 存量异构数据幂等迁移器、全仓零残留门禁、`pnpm check` 全绿与本机 `~/.murasaki/` 备份迁移及整体验收 | F6、整体回归 | T3、T4 | 需要（`TC-26`） | `[x]` |

---

### T1 Core 领域底座：单一 `WorkspaceService`、唯一 SemVer DS Registry、同构 `DesignAsset`、单键 SQLite 与零工具模型

- **交付结果与验收**：`@murasaki/core` 领域服务层完成统一（见 [plan.md](plan.md) F1、F2、F3）：
  1. `WorkspaceManifestSchema`（`apps` 允许 `[]`，`ExternalDsRef` 移除 `tag`）与同构 `DesignAssetSchema`（完整保留 14 个可选元数据字段，兼容归一 `entry / .tsx file -> specimen`）；
  2. `packages/core/src/workspace/{service.ts,templates.ts}`（`WorkspaceService`，替代原 `ProjectService` 与独立工作区版 `DesignSystemService`/`DesignSystemEditorService`/`ds-sync-service.ts`），单一空白起步骨架，`deleteApp` 允许删至 `apps: []` 并清理 `canvas.json#appId`，`ws-<6hex>` 跨回收站判重，`list()` 单工作区损坏 JSON 故障隔离；
  3. `DesignSystemRegistryService`（按 `dsId` 进程内串行互斥锁、`0o444` 安全清理、全集合 `queryDesignSystem`）、`resolver.ts`（读 `registry/design-systems/`、废除 `store/ds` 与 `runtime/workspace-ds`、移除 `BUILTIN_COLLECTION_IDS` 跳过并按 `${collectionId}:${id}` 去重）、`validator.ts`（仅 `ds.json` 必填，其余文件存在即严检，拦截循环别名、路径越界与重复 ID）、`diffDesignSystemSnapshots(fromSnapshot: null | ...)`、`WorkspaceService.previewUpgrade / upgradeDesignSystem` 与 5 格式 Token 导出（`css / tailwind / swiftui / compose / qss`）；
  4. `MurasakiStateDb` 职责切分：`agent_sessions(workspace_id PRIMARY KEY)` 仅存工作区默认偏好，`agent_threads` 唯一存线程级偏好（保留 `::t-*`、删 `bound_draft_id`），`comment_threads` 单键 `workspace_id`，内置旧库表平滑迁移（含孤儿线程清理与 `agent_provider_threads.cwd` 重写）；
  5. `TimelineService` 与 `summary-generator.ts` 彻底删除 `UtilityModelCompleter` 与 `releaseBump`；`AcpSessionManager`、`sandbox-guard.ts`、`prompt-builder.ts`、`skill-injector.ts` 彻底移除 `AssetKind`、`draftId/draftKey` 与 `permissionMode`（仅留软链安全路径守卫 + 高影响 MCP `prompt`）。
- **测试与验收**：
  - 引用用例：`TC-01`（集成）、`TC-03`（集成）、`TC-05`（单元）、`TC-06`（集成）、`TC-07`（集成）、`TC-08`（集成）、`TC-09`（Core 查询集成）、`TC-10`（`list()` 故障隔离集成）、`TC-11`（单元/集成）、`TC-20`（集成）、`TC-21`（单元/集成）、`TC-23`（ACP 驱动回路集成）。
  - 人工验收：`—` 无需中断，完成后进 T2。
- **参照与约定**：
  - 仓库与范围：`packages/core/src/{schemas,registry,workspace,design-system,infra,timeline,acp,workbench/canvas-service.ts,workbench/comments-service.ts,audit,index.ts}` 及对应 `packages/core/tests/`。
  - 参照样板：原 `packages/core/src/project/service.ts`、`packages/core/src/registry/ds-registry-service.ts`、`packages/core/src/infra/atomic-file.ts`。
- **进展与实测结论**：已完成并验证通过：`pnpm --filter @murasaki/core build` 退出码 0、`pnpm --filter @murasaki/core typecheck` 退出码 0、`vitest run --exclude tests/runtime-preview.test.ts` 13 文件 54 用例全绿。踩坑与加固：审阅抓出 `state-db.ts` 在 `foreign_keys=ON` 下 `DROP TABLE comment_threads` 会级联清空 `comment_messages`（已改为先关外键 + `BEGIN IMMEDIATE/COMMIT` 事务迁移 + 迁移后 `foreign_key_check` 并补齐消息/附件保留断言），补齐所有公共边界 ID/SemVer/路径穿越校验、`deleteApp` 与 `upgradeDesignSystem` 事务回滚、以及 `queryDesignSystem` 全局 Registry 回退与 `hasDesignSystem` 空目录误判修复。
- **独立审阅**：[t1-a.md](reviews/t1-a.md) 与 [t1-b.md](reviews/t1-b.md) 两路独立复核均**通过**（0 P0、0 高危 P1；残余 P2 备注项如旧注释术语、目录级 `chmod`、`publishLocalDesignSystem` 接线等按计划留至 T3/收尾处理）。

---

### T2 Core 运行时与预览引擎：Dev React 19、`.tsx/.jsx` 内存源码注入、错误早暴露、TS Bridge 与内置 `<DsLanguageBoard />`

- **交付结果与验收**：`@murasaki/core` 运行时与全部 14 个 Core 测试文件全绿（见 [plan.md](plan.md) F4、F5 §1）：
  1. `runtime-bundle.ts` 切为 `NODE_ENV: "development"`、`minify: false`（`esm-v8`），卸载 `source-map-js`，删除 `source-resolver.ts` 栈反查与重复 `compressDomHtml` / Token 展平逻辑；
  2. `preview-server.ts` 实现 `injectJsxSourceLocations`（仅限非 `vendor/` 的 `.tsx/.jsx`，逆序偏移切片，跳过 `<> / Fragment / *.Fragment / JSXNamespacedName` 与已注入节点，语法错误原样透传给 `esbuild.transform`），静态导出 `static-exporter.ts` 零注入；
  3. 删除 `preview-server.ts` 内置 `fs.watch`、`/__murasaki/events` SSE 与 `murasaki-runtime.tsx` 的 `EventSource`；移除 `getResolvedDsForSandbox`、`buildWorkspaceStylesCss`（排除 `vendor/` 与 `reference/`）、`/__murasaki/styles.css`、`/__murasaki/tokens.css` 静默 `catch`，HTTP 500 + 帧内显式渲染 `[data-murasaki-error="true"]` 诊断卡；实现 `resolveDefaultWorkspaceEntry` 四级兜底（`apps: []` 空舞台返回 `200` `data-murasaki-empty-stage="true"`）；
  4. 将 1,400 行浏览器脚本迁为 `packages/core/runtime-src/preview-bridge.ts`（纳入 `tsc` 与 esbuild 打包 `/__murasaki/runtime/bridge.js`），完整支持 `data-murasaki-source` 同步拾取 + Dev Fiber 面包屑、`Alt` 四向测距红线、`ArrowUp/ArrowDown` 与 `Alt + wheel` 层级游走（`#root` 子级钳位）、动画冻结、评论元素锚点滚动/隐藏追踪、以及帧内 `tour-highlight` Spotlight 镂空框与虚拟光标（缺失 `ref` 返回 `step-error`）；
  5. 新增自包含样式与双语字典的 `packages/core/runtime-src/ds-language-board.tsx`（导出 `DsLanguageBoard`），打通 `/__murasaki/ds-snapshot?dsId=`、`/__murasaki/styles.css?dsId=` 与 `/__murasaki/render?builtin=ds-language&dsId=&section=&locale=` 全 5 页及局部 `ErrorBoundary` 隔离的 `specimen` 动态 `import()`；
  6. `pnpm --filter @murasaki/core build && pnpm --filter @murasaki/core typecheck && pnpm --filter @murasaki/core test` 全量通过。
- **测试与验收**：
  - 引用用例：`TC-02`（集成）、`TC-12a`（单元）、`TC-12b`（集成）、`TC-13a`（集成）、`TC-13b`（集成）、`TC-14`（集成）、`TC-16`（运行时与 Chromium 5 页渲染集成）、`TC-17`（端到端）、`TC-24`（集成）。
  - 人工验收：`—` 无需中断，完成后并行推进 T3、T4。
- **参照与约定**：
  - 仓库与范围：`packages/core/package.json`、`packages/core/tsconfig.json`、`packages/core/runtime-src/`、`packages/core/src/runtime/`、`packages/core/src/workbench/source-resolver.ts`、`packages/core/tests/`。
  - 参照样板：`packages/core/runtime-src/murasaki-runtime.tsx`、原 `apps/workbench/src/renderer/src/components/design-system/DsFoundationPages.tsx`（提取布局逻辑改为自包含样式）。
- **进展与实测结论**：已完成并验证通过：`pnpm --filter @murasaki/core build`、`pnpm --filter @murasaki/core typecheck`（含新增 `tsconfig.runtime.json`）、`pnpm --filter @murasaki/core test`（16 文件 68 用例全绿，含 Playwright E2E `TC-02/12a/12b/13a/13b/14/16/17/24`）及 `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` 退出码 0。踩坑与加固：审阅抓出 `resolveSingleDsLayer` 缺 `DesignSystemIdSchema` 与 `realpath` 路径穿越校验、`/__murasaki/tokens.css` 对 CSS 语法错误漏返回 500、`TC-12a` 跳过耗时断言被放宽及 `pnpm-lock.yaml` 滞后，已全部修复闭环并抽出共享 `default-app-entry.ts`、增加 `cacheGeneration` 并发失效保护及 Tour 目标卸载防遮罩泄露清理。
- **独立审阅**：[t2-a.md](reviews/t2-a.md) 与 [t2-b.md](reviews/t2-b.md) 两路独立复核均**通过**（0 P0、0 P1；残余 P2 备注项不阻断）。

---

### T3 跨包接口与技能同步：15 个 MCP 工具、30 个 CLI 子命令、10 个 Skills 与 Benchmark 对齐

- **交付结果与验收**：`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/skills` 与 `benchmarks/` 全面对齐新 `{ workspaceId }` 契约（见 [plan.md](plan.md) F5 §3）：
  1. `packages/mcp/src/server.ts` 全部 15 个注册工具（8 `murasaki_*` + 4 `preview_*` + 3 `comment_*`）统一 `{ workspaceId }` 签名（`murasaki_ds_publish` 支持可选 `dsId`，`murasaki_ds_query` 支持 `appId / dsId / collectionId / kind / query`）；
  2. `packages/cli/src/cli.ts` 对齐 `workspace`（19 子命令）、`ds`（7 子命令：`list / inspect / validate / publish / query / diff / export-tokens`）、`preview`（4 子命令：`start / stop / status / capture`）共 30 个子命令；
  3. `packages/skills/skills/*/SKILL.md` 全部 10 个技能同步移除 `main/`、`../design-systems/`、`assetKind`、`permissionMode`，补入首轮 `workspace.json#name` 命名规约与拆独立 Frame 硬规则；
  4. `benchmarks/b2b-admin-10pages/reset.mjs` 与 `packages/mcp/tests/`、`packages/cli/tests/` 全部跑绿。
- **测试与验收**：
  - 引用用例：`TC-09`（MCP 过滤断言）、`TC-18`（单元契约扫描）、`TC-25`（CLI & MCP E2E + Benchmark 脚本执行）。
  - 人工验收：`—` 无需中断。
- **参照与约定**：
  - 仓库与范围：`packages/mcp/`、`packages/cli/`、`packages/skills/`、`benchmarks/`（与 T4 写入目录零重叠）。
- **进展与实测结论**：已完成并验证通过：`@murasaki/skills` / `@murasaki/mcp` / `@murasaki/cli` 全量 `build + typecheck` 退出码 0；`@murasaki/mcp` 7/7 通过（覆盖 `TC-09` MCP 作用域过滤、`TC-18` 全部 15 个工具与 10 个 `SKILL.md` 契约扫描、`murasaki_ds_publish` 自动 `dsId` 选中与确定性 diff 摘要）；`@murasaki/cli` 7/7 通过（覆盖 `TC-25` 全部 30 个子命令、5 格式 Token 导出、10 页 B 端 1-to-N 闭环与 `benchmarks/b2b-admin-10pages/reset.mjs` 对齐）。
- **独立审阅**：随整仓收尾合并进入 `reviews/final-1.md` 两路整体审阅。

---

### T4 Electron Workbench 收口：唯一 `WorkspaceWatcher`、单键 Store、统一首页与 D12 画布/演示/Tour 体验

- **交付结果与验收**：`apps/workbench` 主进程、Preload、Zustand Store 与 React 视图全面收口并编译测试全绿（见 [plan.md](plan.md) F1、F3、F4 §3、F5 §1~2）：
  1. 主进程 `workspace-watcher.ts` 将 `tokens.dtcg.json` 归入 `"css"` 桶、移除 `murasaki.canvas.json/flows.json` 旧名、文件变动先同步调 `previewManager.invalidateWorkspacePaths` 再推送 `{ workspaceId, bucket, paths, timestamp }`；
  2. IPC / Preload / `ipc-types.ts` / `SettingsView.tsx` 移除 `AssetKind`、`draftId`、`permissionMode`、`murasaki:utility:deriveMeta`、`utilityAdapterId / utilityModel / utilityEffort`；
  3. Store 删除 `design-system-slice.ts` 与 `polishTitleInBackground`，全链路以 `workspaceId` 单键管理会话、线程、评论与画布；`dispatchAgentAction` 统一收口 `fix-issue / canvas-choice / review-comments / commit-milestone / publish-ds` 并在发送时原子清空选中态与待发附件；
  4. `StudioHomeView.tsx` 去掉工程类型选择开关（保留基于全局 Registry 的 `DesignSystemPicker` 与 3 套 Preset）；
  5. 删除宿主 `DsFoundationPages.tsx`，`CanvasPreviewView.tsx` 与 `CanvasPageTreeMenu.tsx` 统一通过 `SandboxRenderer` 渲染 `__ds_lang__:<dsId>:<overview|colors|typography|spacing|motion>` 与 `__ds_col__:<dsId>:<colId>:<assetId>`（≥2 套 DS 按 `manifest.name` 折叠分组）；
  6. 落地冷启动 `previewDataUrl` 封面占位过渡（`data-cold-start-cover`）、专注预览（含可折叠聊天侧栏）vs 纯净演示（`Esc` 逐级退回）、`flows.json` Tour 引导控制条与气泡（驱动 iframe `tour-highlight`）、以及 `DesignSystemSettingsDialog.tsx` 本地 `dsId` 发布选择器 + 外部 Registry 新版静默提示与升级预览。
- **测试与验收**：
  - 引用用例：`TC-10`（Watcher 热更新）、`TC-15`（集成）、`TC-16`（`CanvasPageTreeMenu` 分组）、`TC-22`（11 种 `FrameShell` 单元）、`TC-23`（Store 原子清空与 `dispatchAgentAction` 单元）。
  - 人工验收：`—` 无需在此停顿，随 T5 一并进入桌面端最终验收。
- **参照与约定**：
  - 仓库与范围：`apps/workbench/`（与 T3 写入目录零重叠）。
  - 参照样板：`apps/workbench/src/renderer/src/views/CanvasPreviewView.tsx`、`DeviceViewportFrame.tsx`、`SandboxRenderer.tsx`、`CanvasCommentPin.tsx`。
- **进展与实测结论**：已完成并验证通过：`pnpm --filter @murasaki/workbench build`（`electron-vite build` main/preload/renderer 全绿）、`pnpm --filter @murasaki/workbench typecheck` 退出码 0、`pnpm --filter @murasaki/workbench test` 5 文件 25 用例全绿（覆盖 `TC-15` `WorkspaceWatcher` `tokens.dtcg.json` 归 `css` 桶 + 同步 `invalidateWorkspacePaths` + `{ workspaceId }` 负载、`TC-16` 单/双 DS 页面树分组、`TC-22` 11 种 `FrameShell`、`TC-23` Store 原子清空与 `dispatchAgentAction` 5 意图、以及 `i18n` 双语校验）。删除了 `DsFoundationPages.tsx`、`design-system-slice.ts`、`project-slice.ts`、`project-handlers.ts`，落地冷启动封面、专注预览/纯净演示 `Esc` 切换与 `flows.json` Tour 控台。
- **独立审阅**：随整仓收尾合并进入 `reviews/final-1.md` 两路整体审阅。

---

### T5 存量异构数据幂等迁移器、全仓零残留门禁、`pnpm check` 全绿与本机 `~/.murasaki/` 备份迁移及整体验收

- **交付结果与验收**：完成存量迁移模块、全仓门禁、整体审阅与真实 `~/.murasaki/` 无损迁移（见 [plan.md](plan.md) F6 与发布计划）：
  1. 实现 `packages/core/src/workspace/home-migrator.ts`（`migrateMurasakiHome`），覆盖 `0o444` `murasaki.ds.json -> ds.json + release.json`、`design-systems/ds-a8dc16 -> workspaces/ds-a8dc16`（`.agents` 留根、删 `v0.1.0` git tag）、`p-32b053` `manifest.json` 与 6 个组件断链及 `motions` 非标字段修复、`.trash/projects/p-29d263/main` 展平与内嵌 `.git` 转外置 `git-stores/p-29d263.git`、`murasaki.db` 线程去重/孤儿清理/`cwd` 重写、保留 `state/attachments/*` 与 `runtime/previews/*.jpg`、清理废弃空目录；
  2. 新增 `TC-04` 全仓零残留门禁单测与 `TC-19` 复刻异构夹具双次幂等 + Playwright Specimen 渲染测试；
  3. 跑绿全仓 `pnpm check`（`pnpm build && pnpm typecheck && pnpm lint && pnpm test`，0 error / 0 warning / 100% tests pass）；
  4. 完成两路独立整体代码审阅（写入 `reviews/final-1.md`）；
  5. 先生成完整物理备份 `/Users/suziming/.murasaki.backup-before-convergence/`，再对 `/Users/suziming/.murasaki/` 执行幂等迁移并实测校验 `affectUI`（313 个集合资产文件 / 254 个 Token + Specimen 无头渲染）及全部 5 个工作区（含回收站 `p-29d263`），产出 `evidence/test-report.md` 交用户桌面端验收。
- **测试与验收**：
  - 引用用例：`TC-04`（Gate）、`TC-19`（集成）、`TC-25`（全仓 18+ 测试套件与 `pnpm check`）、`TC-26`（本机迁移演练与桌面端人工验收）。
  - 人工验收：**需要**。全部自动化门禁、整体审阅与本机备份迁移校验完成后停下，请用户在桌面端 Workbench 按 `TC-26` 验收开箱迁移资产、统一首页自动起名、设计语言画板评论、检视源码定位与测距、专注预览/纯净演示与 Tour 引导。
- **参照与约定**：
  - 仓库与范围：`packages/core/src/workspace/home-migrator.ts`、`packages/core/tests/{home-migrator.test.ts,zero-residue-gate.test.ts}`、全仓门禁与本机 `/Users/suziming/.murasaki/`（备份后执行）。
- **进展与实测结论**：已完成全部自动化交付与本机无损迁移，详见验证报告 [test-report.md](evidence/test-report.md)：
  1. 落地 `packages/core/src/workspace/home-migrator.ts`、`packages/core/tests/home-migrator.test.ts`（`TC-19`）与 `packages/core/tests/zero-residue-gate.test.ts`（`TC-04`）；
  2. 全仓 `pnpm check`（5 包构建 + typecheck + Biome 209 文件 0 错 0 警 + 28 测试文件 114 测试）100% 通过；
  3. 已物理备份 `~/.murasaki.backup-before-convergence/`（517M）并执行双次幂等迁移，实测全部 6 个工作区（含回收站 `p-29d263`）、`affectUI`（313 资产 / 254 Token）、`p-32b053` 与 `murasaki.db` 历史评论零丢失，且无头 Chrome 实测 `<DsLanguageBoard />`、`affectUI` `ButtonSpecimen` 与 `p-32b053` `PaperInkSpecimens` 零报错零 404；
  4. 当前等待用户在桌面端完成 `TC-26` 人工验收。
- **独立审阅**：[final-1-a.md](reviews/final-1-a.md) 与 [final-1-b.md](reviews/final-1-b.md) 两路整体独立审阅均**通过**（已闭环 `SandboxRenderer` 无 `target` 发空 `set-props` P0、`presentFrameReady` 切换重置、`meta/css` delta 刷新内置语言画板、Core 单一 DS 发版摘要收口、`p-32b053` Specimen 跨目录 import 改写及真实 `PreviewRuntimeManager` + `WorkspaceWatcher` 集成断言；剩余 `A-06~A-09/A-11` 与 `B-03~B-06` 为非阻塞 P2 备注项）。
