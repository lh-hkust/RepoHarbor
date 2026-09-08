## 1. 后端 — 无截断遍历函数

- [x] 1.1 在 `crates/core/src/paths.rs` 新增 `count_files_and_size_unbounded(path) -> (u64, u64)` 函数，与 `count_files_and_size` 逻辑相同但去掉 10K 上限和 truncated 标记；验证单元测试通过
- [x] 1.2 在 `crates/core/src/paths.rs` 添加单元测试：空目录、小目录、含符号链接目录；验证 `cargo test` 通过

## 2. 后端 — 存储统计 API

- [x] 2.1 在 `crates/server/src/routes/` 新增 `stats.rs` 模块，定义 `StorageStatsResponse` 和 `DockStorageStats` 响应结构体；验证编译通过
- [x] 2.2 实现 `GET /api/stats/storage` 全局统计 handler：遍历所有 dock，对每个 dock `root_path` 调用 `count_files_and_size_unbounded`（spawn_blocking），聚合 DB 查询同步项数和最近同步时间，统计 cache 目录大小；验证 `cargo build` 通过
- [x] 2.3 实现 `GET /api/stats/storage?dock_id=<id>` 单 dock 统计 handler：dock 不存在返回 404；验证 `cargo build` 通过
- [x] 2.4 在 `crates/server/src/routes/mod.rs` 注册 stats 路由；验证 API 可访问
- [x] 2.5 添加 API 集成测试：全局统计（空数据/有数据）、单 dock 统计（存在/不存在）；验证 `cargo test` 通过

## 3. 前端 — 存储统计仪表盘

- [x] 3.1 在 `frontend/src/api.ts` 添加 `getStorageStats(dockId?)` API 调用函数；验证 TypeScript 编译通过
- [x] 3.2 新增 `frontend/src/components/StorageStatsView.tsx` 组件：展示全局汇总（总文件数、总大小、cache 大小）和各 dock 统计卡片；验证组件渲染无报错
- [x] 3.3 在 `frontend/src/components/Sidebar.tsx` 添加"存储统计"导航项，在 `App.tsx` 添加 `storage-stats` view 路由；验证导航切换正常
- [x] 3.4 添加国际化文本：在 `frontend/src/i18n/` 的 en.ts 和 zh.ts 中添加存储统计相关翻译键值；验证中英文切换正常

## 4. 文档与集成验证

- [x] 4.1 更新 `README.md` 和 `README.zh-CN.md`，在功能列表中添加存储统计仪表盘说明；验证文档内容正确
- [x] 4.2 集成验证：`cargo build` + `cargo test` + 前端 `npm run build`（如可执行）全部通过
