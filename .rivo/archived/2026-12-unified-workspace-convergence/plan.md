# Murasaki 单一工作区架构收敛与历史债务清零技术方案

| 项目 | 内容 |
| --- | --- |
| 状态 | 定稿 v1.0 |
| 需求依据 | [decisions.md](decisions.md)（D1~D12）、[ADR-001](adr/001-unified-workspace-and-global-ds-registry.md)~[ADR-004](adr/004-runtime-hosted-design-language-and-unified-starter.md) |
| 基线版本 | Git 提交 `70cfff2`；知识库 `.rivo/knowledge/`（2026-12-17） |
| 涉及包 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/skills`、`apps/workbench` |

## 需求背景与范围

连续三轮架构迭代后，Murasaki 底层停留在新旧模型并存的半成品状态：顶层仍分裂为 `Project` 与 `DesignSystem` 两套工作区目录与服务；设计体系发版写入新 `registry/design-systems/` 而绑定、升级与预览解析仍读取旧 `store/ds/` 与 `git tag`；预览运行时生产版 React 19 丢弃 `_source` 导致元素检视源码定位失效；主进程 `WorkspaceWatcher` 与 `PreviewRuntimeManager` 双重递归监听同一目录（且 `WorkspaceWatcher` 将 `tokens.dtcg.json` 误分入 `meta` 桶漏刷样式）；全仓残留 580+ 处 `draftId/draftKey`、44 处 `permissionMode` 与 1,400 行裸模板字符串浏览器脚本；基线 `pnpm check` 因滞后测试类型（`multi-app-and-ds.test.ts` 3 处）、旧路径回归失败（`runtime-preview.test.ts` 1 处）及 Biome 格式/未使用变量报错处于未绿状态。

- **本期做（F1~F6）**：
  1. 顶层收敛为唯一 `Workspace` 容器（`WorkspaceService`），共用单一空白起步骨架，彻底清除顶层 `DesignSystem` 工作区实体、`AssetKind`、`draftId/draftKey`、`permissionMode`、`ds-sync-service.ts` 及 SQLite 草稿复合键；
  2. 建立唯一只读全局 SemVer DS Registry（`~/.murasaki/registry/design-systems/<dsId>/<semver>/`），废除 `git tag`、`ds.json` 版本字段、`store/ds/` 与 `runtime/workspace-ds/`，将资产集合统一为同构 `DesignAssetSchema`，打通 `murasaki_ds_query` 与版本对比升级；
  3. 移除全部后台工具模型（`UtilityModelCompleter`、`deriveMeta`、`utilityAdapterId` / `utilityModel` / `utilityEffort`），以不可变目录 ID `ws-<6hex>` 秒开绑定 `cwd` + 主 Agent 首轮写入 `workspace.json#name` + 确定性结构化 Diff 闭环起名与定稿/发版说明；
  4. 预览运行时切为 React 19 `development` 构建，仅对 `.tsx/.jsx` 在内存转译流注入 `data-murasaki-source`；移除 `preview-server.ts` 内置 `fs.watch` 与 SSE，由唯一 `WorkspaceWatcher`（修正 `tokens.dtcg.json` 归入 `css` 桶）同步失效缓存并推送增量；显式暴露 Token/Tailwind/Manifest 错误；将 1,400 行裸字符串 Bridge 迁入 `runtime-src/preview-bridge.ts` 纳入 TypeScript 编译；
  5. 将自包含样式的设计语言固定渲染容器 `<DsLanguageBoard />` 内置于 `@murasaki/runtime` 跑在 `SandboxRenderer` iframe 内，补齐冷启动封面占位、检视 `Alt` 测距与层级切换、专注预览/纯净演示切换与帧内 Spotlight Tour 引导，全面同步 MCP、CLI、`@murasaki/skills`、`AGENTS.md` 与 `prompt-builder.ts`；
  6. 全仓跑绿 `pnpm check`（含全部既有测试集与 Benchmark 脚本同步升级），备份并一次性无损迁移本地 `~/.murasaki/`（含 `affectUI` 307 个源条目 / 313 个集合资产文件 / 254 个 Token、4 个活跃工作区、1 个回收站工作区及 `murasaki.db`）。
- **明确不做**：内核或后台配置/调用第二个工具模型；保留顶层独立 `DesignSystem` 工作区类型、`ProjectService` 兼容别名或 `AssetKind` 分支；工作区内维护 `git tag` 或 `ds.json` 版本号；向磁盘用户源码或静态 HTML 导出产物注入 `data-murasaki-source`；代码层保留旧目录或 `draftId` 长期兼容壳。

## 需求总览

| ID | 模块 | 本期交付结果 | 涉及包 |
| --- | --- | --- | --- |
| F1 | 顶层唯一 `Workspace` 与死代码清零 | 唯一 `workspaces/<workspaceId>/` + `WorkspaceService`（无过渡别名）+ 单一空白起步模板（允许 `apps: []`）；清空 `draftId`、`permissionMode`、`ds-sync-service.ts` 与 SQLite 草稿列 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`apps/workbench` |
| F2 | 唯一 SemVer DS Registry 与同构 `DesignAsset` | 发版/绑定/升级统一走 `registry/design-systems/<dsId>/<semver>/`（带进程内互斥锁）；单一 `DesignAssetSchema`；`murasaki_ds_query` 与 `diffDesignSystemSnapshots` 全集合打通 | `@murasaki/core`、`@murasaki/mcp`、`apps/workbench` |
| F3 | 零工具模型、文件事实源起名与确定性摘要 | 全链路删除 `UtilityModelCompleter` / `deriveMeta` / `utilityAdapterId`；`ws-<6hex>` 跨回收站判重秒开 + 主 Agent 写 `workspace.json#name`；确定性 Diff 摘要 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/skills`、`apps/workbench` |
| F4 | Dev React 运行时、内存源码注入、单一 Watcher 与 TS Bridge | React 19 Dev Bundle + `.tsx/.jsx` 内存注入 `data-murasaki-source`；唯一 `WorkspaceWatcher`（`tokens.dtcg.json` 归 `css` 桶）；错误早暴露；Bridge 迁入 `runtime-src/` | `@murasaki/core`、`apps/workbench` |
| F5 | 运行时内置设计语言画板、体验补齐与全栈契约对齐 | `@murasaki/runtime` 自包含 `<DsLanguageBoard />`（跑在 `SandboxRenderer`）；冷启动封面、`Alt` 红线/层级游走、专注预览/纯净演示、帧内 Spotlight Tour；MCP/CLI/Skills/Prompt 对齐 | `@murasaki/core`、`@murasaki/mcp`、`@murasaki/cli`、`@murasaki/skills`、`apps/workbench` |
| F6 | 全量 `pnpm check` 收口与本地数据一次性迁移 | 5 包构建/类型/Lint/测试全绿；`~/.murasaki/` 全量备份并幂等迁移活跃库、回收站、外置 Git 与 `murasaki.db` | 全仓、`~/.murasaki/` |

## 整体设计

```mermaid
flowchart LR
    subgraph Renderer["Electron Renderer (Workbench)"]
        Home["StudioHomeView\n(单一空白起步 / Registry DS 选择器 / Presets)"]
        Chat["AcpSidebar + ChatTimeline\n(单一 workspaceId / Intent 卡片 / 附件库)"]
        Canvas["CanvasPreviewView + SandboxRenderer\n(App 画板 / Collection 画板 / 内置 DsLanguageBoard)"]
        Insp["RightInspectorSidebar\n(0ms data-murasaki-source / 盒模型 / 样式)"]
    end

    subgraph Main["Electron Main + @murasaki/core"]
        WS["WorkspaceService & TimelineService\n(唯一工作区 CRUD / 外置 Git / 确定性 Diff 摘要)"]
        REG["DesignSystemRegistryService & Resolver\n(唯一只读 SemVer 快照发布 / 绑定 / 升级 / 查询)"]
        WATCH["WorkspaceWatcher\n(唯一 fs.watch 分桶 settle → 同步清缓存 + IPC Delta)"]
        PREV["PreviewRuntimeManager\n(React 19 Dev ESM + TSX 内存源码注入 + TS Bridge + Tour Spotlight)"]
        ACP["AcpSessionManager & Loopback MCP\n(workspaceId 单键会话 / 线程级偏好存 agent_threads)"]
    end

    subgraph Disk["~/.murasaki/"]
        WDIR["workspaces/<wsId>/\n(workspace.json / canvas.json / flows.json / apps / packages / design-systems)"]
        GDIR["git-stores/<wsId>.git"]
        RDIR["registry/design-systems/<dsId>/<semver>/"]
        SDB["state/murasaki.db\n(workspace_id 单键表)"]
    end

    Renderer <--> Main
    WATCH --> WDIR
    WATCH --> PREV
    WS --> WDIR
    WS --> GDIR
    REG --> RDIR
    PREV --> WDIR
    PREV --> RDIR
    ACP --> SDB
```

- **参照样板与复用**：
  - 工作区服务与原子落盘：以 `packages/core/src/project/service.ts` 为基底一步重命名为 `packages/core/src/workspace/service.ts`（`WorkspaceService`），复用 `infra/atomic-file.ts`；
  - 内存 AST 解析：复用 `@murasaki/core` 已安装的 `@babel/parser`（参照 `workbench/canvas-service.ts` 的单文件 AST 扫描）；
  - 预打包运行时多入口编译：复用 `packages/core/src/runtime/runtime-bundle.ts` 的 esbuild `splitting: true` 管线，将 `murasaki-runtime.tsx`、`ds-language-board.tsx` 与 `preview-bridge.ts` 统一纳入 `packages/core/runtime-src/` 编译；
  - 确定性变更摘要：升级并复用 `packages/core/src/design-system/diff.ts`（`diffDesignSystemSnapshots`）与 `git-sandbox.ts`（`listChangedWorkingFiles`）。
- **方案取舍说明**：
  - **一步到位移除旧实体与别名**：全仓仅 5 个内部包，直接删除独立工作区版 `DesignSystemService`、`DesignSystemEditorService`、`AgentPermissionMode`、`UtilityModelCompleter` 及 `ProjectService` 旧名，不留双轨过渡壳；
  - **仅对 `.tsx/.jsx` 执行内存偏移切片注入**：跳过纯 `.ts`（规避 `<Type>expr` 尖括号断言与 JSX 语法冲突）以及 `.js` / `vendor/` 预编译大文件（规避 500KB+ 产物百毫秒级无意义解析），保持业务 TSX 单文件 `< 3ms` 转译与 `0ms` 浏览器同步定位；
  - **Spotlight 与虚拟光标下沉至 `preview-bridge.ts` 帧内叠层**：`@ui-sdk/core` 在 iframe 内部通过 `window.__MURASAKI_AGENT__` WeakRef 维护元素引用而不写 DOM 属性；将 Tour 高亮遮罩与虚拟光标直接绘制在 iframe 内部叠层，天然规避宿主 `presentScale` 缩放、设备壳边框偏移与帧内滚动换算误差。

## 关键设计与契约

### F1：顶层唯一 `Workspace` 模型、统一空白模板与死代码清零

1. **磁盘、外置 Git 与 Schema 契约（`packages/core/src/schemas/`、`registry/home-store.ts`、`infra/git-sandbox.ts`）**：
   - 唯一工作区路径：`~/.murasaki/workspaces/<workspaceId>/`；回收站路径：`~/.murasaki/.trash/workspaces/<workspaceId>/`；外置 Git 路径：`~/.murasaki/git-stores/<workspaceId>.git`。`resolveExternalGitDir(workTreeDir)` 按 `<homeDir>/workspaces/<id>` 或 `<homeDir>/.trash/workspaces/<id>` 确定性反查 `<homeDir>/git-stores/<id>.git`。
   - `WorkspaceManifestSchema`（`workspace.json`）：
     ```ts
     {
       schemaVersion: "1",
       id: WorkspaceIdSchema, // /^[a-z0-9][a-z0-9-]{1,62}$/
       name: string, // min(1)
       description: string,
       createdAt: string,
       runtime?: "murasaki-ui-sdk",
       apps: AppConfig[], // { id, name, targets: TargetPlatform[], designSystems: string[] }，允许 []
       designSystems: ExternalDsRef[], // { id: string, version: string }（无 tag 字段）
     }
     ```
   - **App 增删契约（`WorkspaceService`）**：`createApp` / `updateApp` 保持 `id` 唯一性与显式 `designSystems` 存在性校验；**`deleteApp(workspaceId, appId)` 允许删除最后一个 App**（删后 `apps: []`，工作区合法退化为无 App 状态或纯设计体系工作区），并事务性清除 `canvas.json` 中指向该 `appId` 的页面与画板 `appId` 字段。
   - **单一初始化模板（`packages/core/src/workspace/templates.ts`）**：
     - 合并原 `project/templates.ts` 与 `design-system/templates.ts`。默认 `template: "blank"` 创建 `workspace.json`（`apps: []`，`designSystems` 写入首页选中的外部 Registry DS）、`canvas.json`（单页 `overview`、`frames: {}`）、`flows.json`（`flows: []`）、`package.json`（`zeroNodeModules: true`）、`tsconfig.json`（含 `@packages/*` 路径映射）及空的 `apps/`、`packages/`、`design-systems/` 目录；
     - 3 套示例 Preset（`pitch-deck`、`event-poster`、`saas-app`）输出同一 `Workspace` 结构；保留 `writeStarterLocalDesignSystem(targetDsDir, { id, name, description })` 供在工作区 `design-systems/<dsId>/` 内快速生成起步规范文件；
     - `WorkspaceService.duplicate(sourceId)` 直接复制工作区目录（排除 `.git / node_modules / dist`）并初始化新外置 Git，不再拷贝已废弃的 `runtime/workspace-ds/`。
2. **SQLite 表职责切分与全链路单键化（`infra/state-db.ts`、`acp/client.ts`、`workbench/comments-service.ts`、`apps/workbench/`）**：
   - **职责切分消除主键冲突**：
     - `agent_sessions(workspace_id TEXT PRIMARY KEY, active_adapter_id TEXT NOT NULL, active_model TEXT, active_effort TEXT, updated_at TEXT NOT NULL)`：**仅存工作区级最近一次默认 Adapter/Model/Effort 偏好**（不再以 `::t-<hex>` 线程键写入该表）；
     - `agent_threads(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL, active_adapter_id TEXT NOT NULL, active_model TEXT, active_effort TEXT, is_active INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`：**唯一承载每条对话线程的 Adapter/Model/Effort 偏好**（移除 `bound_draft_id` 列），`AcpSessionManager` 切换或恢复线程时直接读写 `agent_threads`；
     - `agent_provider_threads(thread_id TEXT NOT NULL, adapter_id TEXT NOT NULL, native_thread_id TEXT NOT NULL, last_synced_seq INTEGER NOT NULL DEFAULT 0, cwd TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (thread_id, adapter_id))`；
     - `comment_threads(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, route TEXT NOT NULL, anchor_kind TEXT NOT NULL, anchor_json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`（移除 `draft_key`、`project_id`、`draft_id`）。
   - 全仓（Core、MCP、CLI、Electron IPC、Preload、Zustand Store）移除 `AssetKind`、`draftId`、`draftKey`、`BASELINE_DRAFT_ID`、`readOnlyBaseline`、`switchThreadDraft`、`workspaceMode: "design-system"`、`selectedDsId`、`ds-sync-service.ts`（含 `saveFoundation` / `saveComponentAndSync`）及 `design-system-slice.ts`，前端会话与线程字典统一以 `workspaceId` 为唯一 Key。
   - 移除 `AgentPermissionMode`、`defaultPermissionMode` 及各 Driver 的 `setPermissionMode`：`sandbox-guard.ts` 仅保留工作区写路径边界校验（`realpathSync` 防软链逃逸，拦截写工作区外、`.git`、`.murasaki` 及全局只读 `registry/`）与高影响 MCP（匹配裸名及 `mcp__murasaki__*` / `murasaki:*` 前缀的 `murasaki_commit`、`murasaki_ds_publish`）强制返回 `{ action: "prompt", highImpact: true }`。

### F2：唯一只读 SemVer DS Registry 与同构 `DesignAsset`

1. **唯一全局只读 Registry（`packages/core/src/registry/ds-registry-service.ts`）**：
   - 唯一路径：`~/.murasaki/registry/design-systems/<dsId>/<semver>/`（内含只读快照文件树 + `release.json`：`{ dsId, name, description, version, publishedAt, summary }`）。彻底删除 `git-sandbox.ts` 的 `createAnnotatedTag / deleteTag / listTags`、`ds.json` 的 `currentVersion / releases` 字段、`store/ds/` 及 `runtime/workspace-ds/` 二次缓存副本。
   - **进程内串行互斥与权限安全清理**：`DesignSystemRegistryService` 内部维护按 `dsId` 分桶的 `publishQueues: Map<string, Promise<unknown>>` 串行化并发 `publish` 调用，杜绝同版本号竞争；临时目录写入异常或删除快照时先调 `makeTreeWritableRecursive` 恢复写权限再 `rm`，防止 `0o444` 只读文件导致 `EACCES` 残留。
   - **轻量友好的 DS 目录校验（`validateDesignSystemDir(dsDir)`）**：
     - 必填项仅为合法的 `ds.json`（`{ schemaVersion: "1", id, name, description, createdAt, collections? }`）；
     - `tokens/tokens.dtcg.json`（或 `tokens.json`）、`foundation/foundation.json`、`foundation/perceptual.json`、`foundation/principles.md`、`ddr/index.json`、`shared-language/*.json` 均为**存在即严格校验 Schema 与 DTCG 别名无环/无断链，不存在则允许省略**（支持工作区内渐进式沉淀局部设计体系）；
     - 校验同集合内 `DesignAsset.id` 唯一无重复，且所有声明的 `specimen.file` / `sourceFile` 必须位于该 `dsDir` 内部（拦截 `../` 路径越界）且物理文件存在。
   - **绑定、升级预览与静默检测（`WorkspaceService`、`resolver.ts`、`DesignSystemSettingsDialog.tsx`）**：
     - `listRegistryDesignSystems()` 汇总全局 Registry 中每个 `<dsId>` 的最新版本、历史版本数组、预览色板与资产/Token 数量，直接驱动首页 `DesignSystemPicker` 与工作区设置面板；
     - `resolver.ts` 直接从 `~/.murasaki/registry/design-systems/<id>/<version>/` 读取外部 DS 层；若对应版本目录缺失则记入 `missingUpstreams` 供顶部横幅提示解绑或重绑，不阻塞本地层解析；
     - `WorkspaceService.previewUpgrade(workspaceId, dsId, targetVersion)` 与 `upgradeDesignSystem(workspaceId, dsId, targetVersion)` 直接对比/切换全局 Registry 下 `currentVersion` 与 `targetVersion` 两个快照目录（`diffDesignSystemSnapshots`），写 `workspace.json` 失败时回滚；
     - 设置面板在已绑定外部 DS 旁通过 `checkUpdateStatus(dsId, pinnedVersion)` 静默展示新版本提示；「发布版本」Tab 列出当前工作区 `design-systems/*` 下的本地体系选择器，按选中的具体 `dsId` 发布。
2. **同构 `DesignAssetSchema`、统一 Diff 与 `murasaki_ds_query`**：
   - 废除独立的 `ProductComponentSchema / PatternSchema / ExemplarSchema / MotionAssetSchema` 以及 `resolver.ts` / 旧 `design-system/service.ts` 中跳过 `BUILTIN_COLLECTION_IDS`（`BUILTIN_COLLECTIONS`）的旧逻辑，统一为单一 `DesignAssetSchema`（`usage.whenToUse` 默认 `[]` 不强制非空；预处理阶段自动将旧条目中的 `entry` 或 `.tsx` 结尾的 `file` 归一为 `specimen`，忽略未知冗余字段）：
     ```ts
     {
       id: KebabIdSchema,
       collectionId: KebabIdSchema,
       name: string,
       category?: string,
       description: string,
       sourceFile?: string,
       specimen?: RenderTarget,
       props?: AssetProp[],
       slots?: PatternSlot[],
       triggers?: string[],
       components?: string[],
       patterns?: string[],
       route?: string,
       duration?: string,
       easing?: string,
       reducedMotion?: string,
       usage?: AssetUsage,
       motion?: string[],
       responsive?: string[],
       keyboard?: string[],
       a11y?: string[],
       related?: string[],
     }
     ```
   - 同一 DS 层内同时读取 `collections/<colId>/`（支持 `<id>.json`、`index.json`、`<id>/spec.json`）与内置四目录简写（`components/*.json`、`patterns/index.json`、`exemplars/index.json`、`motions/index.json`），按 `${collectionId}:${id}` 去重（`collections/<colId>/` 优先）汇入 `snapshot.assets: DesignAsset[]`。
   - `diffDesignSystemSnapshots(fromSnapshot: DesignSystemSnapshot | null, toSnapshot: DesignSystemSnapshot)` 升级为支持首次发版 `fromSnapshot === null` 基线，并基于统一的 `snapshot.tokens` 与 `snapshot.assets`（按 `collectionId:id` 键）输出结构化新增/修改/移除清单。
   - `murasaki_ds_query` 入参：`{ workspaceId, appId?, dsId?, collectionId?, kind?: "all" | "asset" | "token", query? }`。传入 `appId` 时严格按 `apps[appId].designSystems` 显式绑定范围过滤；传入 `dsId` 时优先匹配工作区本地 `design-systems/<dsId>`，未命中则查已绑定或全局 Registry 最新版 `<dsId>`。

### F3：零工具模型、文件事实源起名与确定性摘要

1. **全链路清除工具模型残留**：
   - 删除 `packages/core/src/timeline/summary-generator.ts` 中的 `UtilityModelCompleter` 及 LLM 分支（保留纯确定性摘要函数）、`timeline/service.ts` 的 `llmFn` 参数、`packages/core/src/index.ts` 的 `UtilityModelCompleter` 导出；
   - 删除 `apps/workbench/src/main/ipc/acp-handlers.ts` 的 `murasaki:utility:deriveMeta`、`preload/index.ts` 的 `utility.deriveMeta`、`shared/ipc-types.ts` 的 `UtilityDeriveMetaResult` 及 `WorkbenchSettings` 中的 `utilityAdapterId / utilityModel / utilityEffort`、`main/ipc/context.ts` 的对应设置清洗、`workbench-store.ts` 的 `polishTitleInBackground` 以及 `SettingsView.tsx` 的工具模型选择器。
2. **跨回收站判重秒开与文件事实源起名**：
   - 新建工作区分配 `ws-<6hex>` 时同时检查 `workspaces/` 与 `.trash/workspaces/` 确保零碰撞，以 Prompt 首行前 26 字符写入 `workspace.json#name` 秒开画布；
   - 当 `workspace.json` 在 Agent 编辑中途出现空 `name` 或瞬时畸形 JSON 时，`WorkspaceService.list()` 对单工作区解析异常做局部隔离（回退目录名或保留上次缓存摘要并标记诊断错误，不崩掉整个工作区列表），同时在预览与体检侧显式暴露该 `workspace.json` 错误；
   - 在 `MURASAKI_AGENTS_MD_CONTENT`、`prompt-builder.ts` 与 `using-murasaki` 技能中写明：新工作区首轮构建时，主 Agent 在更新 `workspace.json` 的同一步将 `name` 提炼为 4~14 字正式名称，由 `WorkspaceWatcher` `meta` 事件自动刷新顶栏与首页列表。
3. **确定性定稿与发版摘要**：
   - `TimelineService.commitMilestone` 移除 `releaseBump` 参数；
   - 手动定稿摘要直接基于 `listChangedWorkingFiles` 分类汇总变更的 App 页面、`packages/` 模块与 `design-systems/` 文件；手动 DS 发版摘要调用 `diffDesignSystemSnapshots(latestRegistrySnapshot, currentLocalSnapshot)` 生成新增/修改/移除条目与推荐 `bump`（首次发布默认 `minor`；含移除 Token/资产推荐 `major`；含新增推荐 `minor`；其余 `patch`）。

### F4：Dev React 运行时、内存源码注入、单一 Watcher、错误早暴露与 TS Bridge

1. **React 19 Development 运行时（`runtime/runtime-bundle.ts`）**：
   - esbuild 预打包改为 `"process.env.NODE_ENV": '"development"'`、`minify: false`（缓存版本升级为 `esm-v8`），删除手写 `_source` 垫片，直接导出官方 `react`、`react/jsx-runtime`、`react/jsx-dev-runtime`、`react-dom`、`react-dom/client`、`@ui-sdk/*`、`lucide-react` 与 `@murasaki/runtime`。
2. **仅限 `.tsx/.jsx` 的内存编译流源码位置注入（`runtime/preview-server.ts`）**：
   - `injectJsxSourceLocations(source: string, canonicalRel: string): string` **仅在文件扩展名为 `.tsx` 或 `.jsx` 且路径不含 `/vendor/` 时执行**（纯 `.ts` 与 `.js` 直接跳过交 `esbuild.transform`）；静态导出 `static-exporter.ts` 全程不调用该函数。
   - 使用 `@babel/parser`（`plugins: ["typescript", "jsx"]`）解析 AST，收集所有 `JSXOpeningElement`：跳过空名短语法 `<>`、标识符 `Fragment`、成员表达式 `*.Fragment`（如 `React.Fragment`）、命名空间标签 `JSXNamespacedName`（如 `<svg:path />`）以及已含 `data-murasaki-source` 属性的节点；按 `name.end`（或泛型参数 `typeParameters.end`，正确支持 `<Select<Option>>...</Select>`）字符偏移**从大到小逆序**原地切片插入 ` data-murasaki-source="${canonicalRel}:${line}:${col}"`。
   - 若用户正在编辑导致文件存在未闭合语法错误、`@babel/parser` 抛错时，`injectJsxSourceLocations` 直接捕获并返回原始 `source`，交由下游 `esbuild.transform` 产出标准行号 `SyntaxError` 帧内错误卡，绝不在 AST 阶段 500 崩溃。
   - 卸载 `source-map-js` 依赖，删除 `source-resolver.ts` 中 `parseReactDebugStack / isFrameworkStackFrame / resolveSourceMapPosition` 栈反查逻辑；当自定义组件未透传 `...props` 时，浏览器端通过 `el.closest('[data-murasaki-source]')` 获取渲染节点精确位置，同时结合 Dev React Fiber 函数名填充组件面包屑。
3. **单一 `WorkspaceWatcher` 与错误显式暴露**：
   - 删除 `preview-server.ts` 内部 `fs.watch`、`debounceTimer`、`/__murasaki/events` SSE 路由与 `murasaki-runtime.tsx` 的 `installLiveReload / EventSource`。
   - 修正 `apps/workbench/src/main/workspace-watcher.ts`：
     - 事件负载统一为 `{ workspaceId, bucket: "css" | "meta" | "code", paths, timestamp }`，删除 `murasaki.canvas.json` / `murasaki.flows.json` 旧分支；
     - **`classifyPath` 将 `tokens.dtcg.json`、`tokens.json`、`*.css`、`*.scss` 统一归入 `"css"` 桶**；
     - 文件事件到达时**先同步调用** `previewManager.invalidateWorkspacePaths(workspaceId, [relPath])`（精确清除 `transformCache`、`${key}::local:${dsId}:*`、`cachedStylesCssByApp` 与 `cachedResolvedDsByApp`），再在 settle 计时结束后发出 `murasaki:workspace:delta`；
     - 渲染端收到 `"css"` 桶事件时，对所有挂载帧调用 `reloadCss()`（刷新 `styles.css` 链接时间戳）并同步刷新 `workspaceResolvedDs`；收到 `"meta"` 桶事件时刷新 `canvas.json`、`workspace.json` 与 `workspaceResolvedDs`（使页面树与内置 `<DsLanguageBoard />` 数据实时更新）。
   - **错误早暴露与样式扫描边界**：
     - `buildWorkspaceStylesCss` 排除 `vendor/` 与 `reference/` 目录（避免误扫 `affectUI` 的 506KB vendor JS 与 309 个独立组件级 CSS 碎片）；
     - 移除 `getResolvedDsForSandbox`、`buildWorkspaceStylesCss`、`/__murasaki/styles.css` 与 `/__murasaki/tokens.css` 中的静默 `catch`。当 `workspace.json`、`ds.json`、`tokens.dtcg.json`（含非法 JSON、Schema 违规或断链/循环别名）或 Tailwind 编译失败时：HTTP `/__murasaki/tokens.css` 与 `/__murasaki/styles.css` 返回 `500` 状态码及错误详情（同时预览帧在收到样式加载失败或通过 `/__murasaki/render` 预检发现配置异常时，直接在帧内渲染显式 `[data-murasaki-error="true"]` 诊断卡片并输出 `console.error`），确保人眼、`preview_console` 与 `murasaki_check_page` 的 `floor` 层均能第一时间看到精确报错路径。
   - **0-App / 空工作区默认路由兜底**：`resolveDefaultWorkspaceEntry(workspaceDir)` 按以下优先级解析 `/` 默认入口：① `canvas.json` 当前页首帧 → ② `apps/*/src/pages/*.tsx` 或 `apps/*/src/App.tsx`（动态遍历实际 `apps/*`，不再写死 `apps/main`） → ③ 若存在本地或已绑定 DS，回退至首套 DS 的内置设计语言 `overview` 页 → ④ 全空空白工作区返回 `200` 轻量空舞台页（`<div data-murasaki-empty-stage="true" />`），保证 `preview_console` 与 `murasaki_check_page` 在 `apps: []` 工作区上调用零 404 报错。
4. **Bridge 脚本 TypeScript 化**：
   - 将 `source-resolver.ts` 中 1,400 行浏览器脚本迁为 `packages/core/runtime-src/preview-bridge.ts`，纳入 `tsc` 检查并由 `runtime-bundle.ts` 打包为 `/__murasaki/runtime/bridge.js`；删除 Node 侧重复的正则 `compressDomHtml` 与重复 Token 展平代码，统一复用 `flattenDtcgTokens`。

### F5：运行时内置设计语言画板、交互体验补齐与全栈契约对齐

1. **自包含的 `@murasaki/runtime` 内置设计语言画板（ADR-004）**：
   - 新增 `packages/core/runtime-src/ds-language-board.tsx`（导出 `DsLanguageBoard`），**自带独立轻量 CSS 变量与双语文案字典（`locale: "zh-CN" | "en"`），零依赖 Electron 宿主 `useI18n()` 与宿主 `index.css`**；刪除 `apps/workbench/src/renderer/src/components/design-system/DsFoundationPages.tsx` 及 `CanvasPreviewView.tsx` 的 `activeDsLangSection / presentDsLangSection` 宿主 DOM 分支。
   - 预览服务端点闭环：
     - `GET /s/<wsId>/__murasaki/ds-snapshot?dsId=<dsId>`：从工作区本地 `design-systems/<dsId>` 或已绑定的全局 Registry 快照读取并返回 `{ snapshot, flatTokens, tokenSources }`；
     - `GET /s/<wsId>/__murasaki/styles.css?dsId=<dsId>`：编译输出 `@ui-sdk/core/web.css` + 该 `<dsId>` 自身的 DTCG Token CSS 变量与自定义字体样式；
     - `GET /s/<wsId>/__murasaki/render?builtin=ds-language&dsId=<dsId>&section=<overview|colors|typography|spacing|motion>&locale=<zh-CN|en>`：无需 `file` 参数，直接输出加载 `styles.css?dsId=<dsId>` 与 `bridge.js` 的标准舞台 HTML 并挂载 `DsLanguageBoard`。当条目含 `specimen: { file, export, props }` 时，同帧通过原生 `import()`（本地走 `/__murasaki/module/design-systems/<dsId>/<file>`，外部走 `/__murasaki/ds/<dsId>/<file>`）隔离在局部 `ErrorBoundary` 内渲染真实交互组件。
   - 页面树与多 DS 路由：为工作区每套可见 DS（本地 `design-systems/*` + `workspace.json#designSystems[]`）合成 5 张标准画布页 `__ds_lang__:<dsId>:<overview|colors|typography|spacing|motion>` 与各 `collections` 页 `__ds_col__:<dsId>:<collectionId>:<assetId>`；单 DS 时 `CanvasPageTreeMenu` 直接平铺「设计语言（5）+ 各集合」，≥2 套 DS 时按 DS `manifest.name` 分组折叠。
2. **交互体验补齐**：
   - **冷启动封面占位**：当预览服务尚未就绪或画板首帧未触发 `onReady`，且工作区已有 `previewDataUrl`（`runtime/previews/<wsId>.jpg`）时，帧容器叠加展示带柔和过渡的封面占位图（`data-cold-start-cover`），`onReady` 触发后淡出卸载；
   - **检视 `Alt` 间距红线与父子层级快捷键**：在 `preview-bridge.ts` 检视态且已单选元素时，按住 `Alt` 悬停其他元素（支持兄弟关系与父子内边距关系）实时绘制四向 `#F24822` 测距红线与像素胶囊（`[data-murasaki-overlay="redline"]`）；按 `ArrowUp` 或 `Alt + 滚轮上` 沿 DOM 祖先链上移选中父节点（钳位至 `#root` 直接子节点），按 `ArrowDown` 或 `Alt + 滚轮下` 沿记忆路径回退子节点；
   - **统一 `dispatchAgentAction` 收口**：画布帧内错误卡“让 Agent 修复”（`fix-issue`）、画布 `choose: true` 选择组提交（`canvas-choice`）、评论批量处理（`review-comments`）全部收口走 `dispatchAgentAction`；
   - **专注预览 vs 纯净演示 + 帧内 Spotlight Tour 引导**：
     - 右上角「演示」默认进入**专注预览**（保留左侧可折叠 `AcpSidebar` 与顶部交互/检视/评论/设备壳控制条）；顶栏提供「纯净演示」开关一键隐藏左右侧栏与顶部工具栏（仅留右上角极简半透明退出胶囊，按 `Esc` 先退回专注预览、再按退回画布）；
     - `flows.json` Tour 引擎支持「自动播放」与「上一步 / 下一步」手动步进：每步由宿主向 `SandboxRenderer` 发送 `{ type: "tour-highlight", ref, narrate }`，`preview-bridge.ts` 通过 `window.__MURASAKI_AGENT__`（回退 `[data-agent-ref]` 选择器）定位目标元素，自动平滑滚动至视口中心并在**帧内叠层**绘制半透明暗角聚光灯镂空框（`[data-murasaki-overlay="tour-spotlight"]`）与虚拟光标圆点，宿主同步展示步进控制条与 `narrate` 气泡；若目标 `ref` 不存在则向宿主返回明确 `step-error` 暂停步进并提示。
3. **MCP、CLI、Skills 与 Prompt 全量契约对齐**：
   - **MCP 工具统一 `{ workspaceId }` 签名**（移除 `assetKind` 与 `projectId`）：`murasaki_inspect({ kind: "workspaces" | "workspace" | "registry-ds", workspaceId?, dsId?, version? })`、`murasaki_timeline({ workspaceId, limit? })`、`murasaki_commit({ workspaceId, type, title, summary, pages?, systemUpdates?, sessionKey? })`、`murasaki_ds_query({ workspaceId, appId?, dsId?, collectionId?, kind?, query? })`、`murasaki_ds_publish({ workspaceId, dsId?, bump, title?, notes?, sessionKey? })`、`murasaki_check_page({ workspaceId, route?, frameId?, runTypecheck?, skipRuntime? })`、`murasaki_ask_user({ workspaceId, ... })`、`murasaki_plan({ workspaceId, ... })`、`preview_console/screenshot/inspect/interact({ workspaceId, ... })`、`comment_list/reply/close({ workspaceId, ... })`；
   - **CLI 子命令完整映射（`packages/cli/src/cli.ts`）**：
     - `murasaki workspace <init|list|inspect|rename|duplicate|trash|restore|delete|create-app|update-app|delete-app|bind-ds|unbind-ds|upgrade-ds|timeline|commit|restore-snapshot|check|export>`；
     - `murasaki ds <list|inspect|validate|publish|query|diff|export-tokens>`（其中 `validate/publish` 接收 `--workspace <wsId> [--ds <dsId>]`，`list/inspect/diff/export-tokens` 支持全局 Registry 或指定工作区内本地 DS）；
     - `murasaki preview <start|stop|status|capture>`（接收 `<workspaceId>`）；
   - **Prompt 与 10 个 Skills 全面同步**：更新 `packages/core/src/acp/prompt-builder.ts`（`buildContextualPrompt` 移除 `kind=${assetKind}`、`Permission Mode` 及旧 `main/`、`../design-systems/` 文本）、`acp/skill-injector.ts`（`MURASAKI_AGENTS_MD_CONTENT`）以及 `packages/skills/skills/` 下全部 10 个技能（`using-murasaki`、`design-discover`、`design-architect`、`design-craft`、`design-audit`、`design-revise`、`design-distill`、`design-extract`、`design-deck`、`design-handoff`），统一对齐 `{ workspaceId }` MCP 参数、无 `main/` 子目录的单一 `Workspace` 路径规范、首轮 `workspace.json#name` 命名规约与拆独立 Frame 硬规则。

### F6：本地 `~/.murasaki/` 存量数据一次性幂等无损迁移

编写独立可测试的迁移模块 `packages/core/src/workspace/home-migrator.ts`（在单测夹具验证幂等通过后，再对真实 `/Users/suziming/.murasaki/` 执行）：
1. **前置物理备份**：将 `~/.murasaki/` 完整拷贝至 `~/.murasaki.backup-before-convergence/`（仅跳过可随时重建的 `runtime/esm-runtime` 预打包缓存）；**完整保留** `state/attachments/*`（不破坏历史消息内已持久化的图片绝对路径）与 `runtime/previews/*.jpg`（供冷启动封面直接使用）；
2. **全局 Registry 快照迁移（`store/ds/*` → `registry/design-systems/`）**：
   - 对 `store/ds/ds-a8dc16@0.1.0/`：先调 `makeTreeWritableRecursive` 解锁 `0o444` 权限，将 `murasaki.ds.json` 重命名为 `ds.json` 并剥离 `currentVersion / releases`（提取其中的 `0.1.0` 发版说明生成标准 `release.json`），移除旧 `.murasaki-store-ready` 文件，迁入 `registry/design-systems/ds-a8dc16/0.1.0/` 并重新加锁只读 `0o444`；
3. **顶层独立设计体系迁为标准工作区（`design-systems/ds-a8dc16` → `workspaces/ds-a8dc16`）**：
   - 创建 `workspaces/ds-a8dc16/`，写入 `workspace.json`（`{ schemaVersion: "1", id: "ds-a8dc16", name: "affectUI", description: ..., apps: [], designSystems: [] }`）、`canvas.json`、`flows.json`、`package.json`、`tsconfig.json` 及空 `apps/`、`packages/`；
   - 将原工作区级 `.agents/` 与 `AGENTS.md` 留在 `workspaces/ds-a8dc16/` 根目录，其余设计体系资产整体移入 `workspaces/ds-a8dc16/design-systems/ds-a8dc16/` 并清理 `ds.json` 中的 `currentVersion / releases`；
   - 将 `git-stores/design-system-ds-a8dc16.git` 迁为 `git-stores/ds-a8dc16.git`，删除其中的历史 `v0.1.0` git tag 并提交一次结构迁移记录；
4. **活跃工作区与回收站工作区规整**：
   - 将 `.trash/projects/<id>/`（如 `.trash/projects/p-29d263/`：展平 `main/` 内容至工作区根，将内嵌 `main/.git` 迁出为外置 `git-stores/<id>.git`，将旧 `murasaki.{project,canvas,flows}.json` 重命名并升级为 `{workspace,canvas,flows}.json`，保留 `.trashed.json` 并重新注入 `.agents` 技能）迁入 `.trash/workspaces/<id>/`；
   - 将全部 `git-stores/project-<id>.git` 重命名为 `git-stores/<id>.git`；
   - 清理 `workspaces/*/workspace.json#designSystems[]` 中的遗留 `tag` 字段；
   - 针对 `workspaces/p-32b053/design-systems/local/`：将 `manifest.json` 重命名为合规 `ds.json`（`id: "local"`），将 `motions/index.json` 中的非标 `file` 清理规整，修复 6 个 `components/*.component.json` 中的断链路径（`design-system/specimens/PaperInkSpecimens.tsx` → `specimens/PaperInkSpecimens.tsx`；并将原组件源码对齐至有效相对路径或 `apps/main/src/components/` 清理断链 `sourceFile`），确保 `validateDesignSystemDir` 100% 零错误通过；
5. **SQLite `state/murasaki.db` 平滑迁移**：
   - `agent_sessions`：去掉 `ds:` 前缀与 `::t-*` 后缀后按 `workspace_id` 分组，每个 `workspace_id` 仅保留 `updated_at` 最新的一行写入新单键表，清理既不在 `workspaces/` 也不在 `.trash/workspaces/` 的孤儿记录（如历史已删的 `shadcn-ui`、`kibo-ui`）；
   - `agent_threads`：主键 `id` 仅剥离前导 `ds:` 而**保留 `::t-*` 线程后缀**，`asset_key` 剥离 `ds:` 与 `::t-*` 写入 `workspace_id`，删除 `bound_draft_id` 列，并同步清理 `workspace_id` 既不在 `workspaces/` 也不在 `.trash/workspaces/` 的孤儿线程行（连带清理其 `agent_provider_threads` 关联行）；
   - `agent_provider_threads`：`thread_id` 同步剥离前导 `ds:`，并将 `cwd` 列中的旧 `/design-systems/<id>`、`/projects/<id>(/main)?` 统一重写为 `<homeDir>/workspaces/<id>`；
   - `comment_threads`：以剥离 `ds:` 后的 `project_id` 写入 `workspace_id`，删除 `draft_key` 与 `draft_id` 列；
6. **清理废弃目录**：删除空的 `~/.murasaki/design-systems/`、`~/.murasaki/store/`、`~/.murasaki/review-worktrees/`、`~/.murasaki/.trash/projects/` 与 `~/.murasaki/runtime/workspace-ds/`。

## 关键假设与风险

- **最脆弱假设（`.tsx/.jsx` 内存 JSX 源码位置注入的语法与性能边界）**：假设仅对非 `vendor/` 的 `.tsx/.jsx` 执行 `@babel/parser` AST 逆序偏移切片注入，不会破坏泛型 JSX、Fragment 或命名空间标签，也不会在语法未闭合时中断预览错误反馈。
  - **验证与应对**：严格限制仅处理 `.tsx/.jsx`（跳过 `.ts` 与 `.js` / `vendor/`），显式跳过 `<>`、`Fragment`、`*.Fragment`、`JSXNamespacedName` 及已注入节点；解析抛错时原样回退给 `esbuild.transform` 产出标准语法错误；在单测中覆盖泛型 `<Select<Option>>...</Select>`、Fragment、多字节中文行列号及未闭合语法透传。
- **风险 1（5 包同步移除 `AssetKind`、`draftId` 与 `ProjectService` 的大范围重构回归）**：
  - **应对**：按 Core Schemas/StateDb → Core Workspace/Registry/Runtime/ACP → MCP/CLI/Skills → Workbench Main/Preload/Store/Views 自底向上推进，同步改签全部 17 个既有测试文件与 `benchmarks/b2b-admin-10pages/reset.mjs`，每层即时跑通 `tsc --noEmit` 与对应单测。
- **风险 2（本地真实 `~/.murasaki/` 异构历史数据迁移遗漏）**：
  - **应对**：先在自动化测试中按真实磁盘发现的全部异构特征（`0o444` `murasaki.ds.json`、`p-32b053` `manifest.json` 断链、`.trash/projects/p-29d263/main`、`murasaki.db` 11 行 `agent_sessions` 与旧 `cwd`）构造复刻夹具验证二次幂等执行与 Playwright 真渲染；真实迁移前先落盘完整物理备份。

## 发布计划

1. 在基线提交 `70cfff2` 上按模块自底向上重构代码与全部既有测试套件；
2. 执行根目录全量 `pnpm check`（`pnpm build && pnpm typecheck && pnpm lint && pnpm test`），确保构建、类型、Biome 与全部自动化测试 0 错误 0 警告；
3. 生成 `~/.murasaki.backup-before-convergence/` 备份，对本地 `~/.murasaki/` 执行幂等迁移并跑通真数据全量校验（含 `affectUI` 313 资产文件 / 254 Token 解析与 Specimen 浏览器无头渲染校验）；
4. 请用户在桌面端 Workbench 完成端到端人工验收；
5. **回滚方式**：代码层 `git reset --hard 70cfff2`；本地数据层将 `~/.murasaki.backup-before-convergence/` 原子移回 `~/.murasaki/`。

## 修订记录

| 版本 | 日期 | 改动与理由 | 关联决定 |
| --- | --- | --- | --- |
| 草稿 v0.1 | 2026-12-17 | 初版方案 | D1~D12 |
| 草稿 v0.2 | 2026-12-17 | 根据独立技术审阅（`reviews/plan-1.md`）修复全部 4 项 P0、4 项 P1 与 1 项 P2：明确 `agent_sessions` 与 `agent_threads` 偏好职责切分及去重规则；补全 F6 真实存量数据（`murasaki.ds.json`、`p-32b053` `manifest.json` 断链、`.trash/projects`、`ds-a8dc16` `.agents` 与旧 tag、`agent_provider_threads.cwd`）迁移契约；闭环内置 `<DsLanguageBoard />` 自包含样式、多 DS 页面 ID 与 `apps: []` 默认路由/删末个 App 规则；将 `tokens.dtcg.json` 归入 `WorkspaceWatcher` `css` 桶并限定 AST 注入仅处理非 `vendor/` 的 `.tsx/.jsx`；将 Tour Spotlight 下沉至帧内 `preview-bridge.ts`；移除 `ProjectService` 别名并补全 CLI/Skills/`prompt-builder.ts` 全量改造清单 | D1~D12 |
| 定稿 v1.0 | 2026-12-18 | DeepSeek 独立复核通过，顺手补齐孤儿线程清理与回收站内嵌 `.git` 迁出细节，用户批准定稿 | D1~D12 |
