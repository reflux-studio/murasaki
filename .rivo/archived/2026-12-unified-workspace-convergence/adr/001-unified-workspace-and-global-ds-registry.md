# 001：统一顶层 Workspace 容器与唯一全局只读 SemVer DS Registry

状态：接受（用户，2026-12-17）
依赖：无
影响模块：F1、F2、F6

## 背景

Murasaki 在前两轮迭代中将首页列表合并为不区分“项目 vs 设计体系”的画廊，并在工作区内引入了 Monorepo 多应用（`apps/<appId>/`）与多本地设计体系（`design-systems/<dsId>/`）。但底层代码仍停留在双轨分裂状态：
1. 磁盘与服务层并存 `workspaces/<id>/workspace.json`（`ProjectService`）与 `design-systems/<id>/ds.json`（`DesignSystemService`）两套顶层实体，迫使 IPC、Store Slice、预览启动与时间轴维护双份 `AssetKind` 分支。
2. 设计体系发版存在脑裂：新 UI 与 `murasaki_ds_publish` 将快照写入 `~/.murasaki/registry/design-systems/<id>/<ver>/`，而项目绑定、升级与 `resolver.ts` 仍在读取 `ds.json#currentVersion`、`git tag` 与旧目录 `~/.murasaki/store/ds/<id>@<ver>/`。

## 可行选项

1. **维持顶层 `Project` 与 `DesignSystem` 双实体，仅修补两边 Registry 路径**：短期改动文件较少，但“项目内的 `design-systems/<dsId>/`”与“顶层独立 `DesignSystem`”本质完全相同却走两套服务和 IPC，长期维护两套对称代码且极易再次出现 ID 传错与状态分裂。
2. **彻底收敛为顶层唯一 `Workspace` 容器 + 唯一全局只读 SemVer Registry**：所有工作区统一存放在 `~/.murasaki/workspaces/<workspaceId>/`（配套 `git-stores/<workspaceId>.git`）；纯设计体系工作区只是 `apps: []` 且包含 `design-systems/<dsId>/` 的普通工作区；任何工作区内的 `design-systems/<dsId>/` 发布时均导出只读快照至 `~/.murasaki/registry/design-systems/<dsId>/<semver>/`，彻底废除 `git tag`、`ds.json` 版本号与 `store/ds/`。

## 决定与理由

选择 **选项 2**。

在 Monorepo 工作区模型下，应用（`apps/`）、共享逻辑（`packages/`）与设计体系（`design-systems/`）都是工作区内部的同级资产。砍掉顶层 `DesignSystem` 工作区实体消除了多余的领域概念，使“在单工作区内边做产品边沉淀设计体系，成熟后一键发版给其他工作区引用”与“专门建一个空 App 工作区打磨设计体系”共享 100% 相同的底层服务、画布、预览、时间轴与 MCP 工具链。

## 后果

- 收益：可直接删除约 2,000+ 行对称重复的服务、IPC、状态切片及 `draftId` 兼容胶水代码；彻底修复发版与绑定脑裂及项目内发版报错。
- 代价：需要在收尾阶段执行一次本地 `~/.murasaki/` 存量目录迁移（将独立设计体系 `ds-a8dc16` 迁入 `workspaces/`，将其 `0.1.0` 快照迁入 `registry/design-systems/ds-a8dc16/0.1.0/`）。
