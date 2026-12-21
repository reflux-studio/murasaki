# 003：预览运行时采用 React 19 Development 构建 + 内存编译流注入 `data-murasaki-source`

状态：接受（用户，2026-12-17）
依赖：无
影响模块：F4

## 背景

画布元素检视需要将用户点击的 DOM 节点精确映射回工作区源码 `file:line:col`，同时 AI 的 `preview_console` 与 `murasaki_check_page` 需要获取可读的 React 运行时错误。现有实现用 `NODE_ENV: "production"` 打包 React 19，并手写 `jsxDEV` 试图往 `ReactElement._source` 挂载位置信息；但生产版 React 19 在创建 Fiber 时完全丢弃 `_source` 且不生成 `_debugStack`，导致源码行号定位在运行期失效，且运行时报错被压缩为 `Minified React error #xxx`。

## 可行选项

1. **仅切换为 React 19 Development 构建 + 解析 Fiber `_debugStack` + `source-map-js` 反查**：React 19 已移除 `fiber._debugSource`，仅保留 Error Stack 形式的 `_debugStack`；每次点选需跨进程读取内联 SourceMap 反查，且遇到 `@ui-sdk` 或设计体系封装组件时需沿 Owner 链猜测业务调用层级。
2. **引入第三方 `bippy` 嗅探 Fiber**：同样受限于 React 19 `_debugStack` 与 SourceMap 反查链路，且增加对 React 内部私有字段版本的耦合。
3. **预览运行时切为 React 19 Development 构建 + `preview-server.ts` 内存转译时通过 Babel AST 注入 `data-murasaki-source="file:line:col"`**：
   - 磁盘上的用户 TSX 文件与 `static-exporter.ts` 导出的静态 HTML 产物均**不注入**任何属性，保持 100% 纯净；
   - `preview-server.ts` 单文件按需编译（按 `mtimeMs` 缓存）时在内存中为 JSX 元素注入精确 `data-murasaki-source`；浏览器内 `el.closest('[data-murasaki-source]')` `0ms` 同步取得精确行列号；
   - React 19 Development 构建负责提供完整可读的 Hook/Render 报错堆栈与未压缩的组件函数名。

## 决定与理由

选择 **选项 3**。

`@murasaki/core` 已内置 `@babel/parser` 与 `@babel/traverse`，内存转译注入仅需数十行确定性代码，不污染磁盘用户源码，同时消除了异步 SourceMap 解码与栈帧猜测，能够卸载 `source-map-js` 并删掉两百余行脆弱的栈解析逻辑。

## 后果

- 收益：元素检视 `0ms` 同步定位到精确 `file:line:col`；`preview_console` 输出完整可读的 React 开发态报错；减少外部依赖与维护复杂度。
- 代价：预打包的 ESM `react-dom` 开发态体积比生产态略大约 200KB，但在本地 `127.0.0.1` 强缓存（`max-age=31536000, immutable`）下仅首次加载读取一次，实测延迟可忽略。
