## 1. 后端 — 依赖与基础设施

- [x] 1.1 在 `crates/core/Cargo.toml` 添加 `fs2` crate 依赖；验证 `cargo build` 通过
- [x] 1.2 在 `crates/core/src/` 新增 `disk_space.rs` 模块，实现 `get_disk_usage(path: &Path) -> (u64, u64, u64)`（total, used, available）函数；验证编译通过
- [x] 1.3 在 `crates/core/src/lib.rs` 注册 `pub mod disk_space;`；验证 `cargo build` 通过

## 2. 后端 — 错误类型扩展

- [x] 2.1 在 `crates/core/src/error.rs` 的 `SyncError` 枚举新增 `DiskSpace { required_space: u64, available_space: u64 }` 变体；在 `category()` 返回 `"disk_space"`；验证编译通过
- [x] 2.2 添加单元测试：验证 `DiskSpace` 错误的 `category()` 返回 `"disk_space"`；验证 `cargo test` 通过

## 3. 后端 — 同步引擎磁盘空间检查

- [x] 3.1 在 `crates/core/src/disk_space.rs` 新增 `check_disk_space(path: &Path, required: u64, threshold: u64) -> Result<(), SyncError>` 函数；空间不足时返回 `SyncError::DiskSpace`；验证编译通过
- [x] 3.2 在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` Phase 1 clone 前添加 cache_dir 磁盘空间检查（使用 `count_files_and_size_unbounded` 获取源目录大小 + 安全阈值）；验证编译通过
- [x] 3.3 在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` Phase 3 apply 前添加目标目录磁盘空间检查（使用 compare 后的 changes 总大小 + 安全阈值）；验证 `cargo build` 通过
- [ ] 3.4 添加集成测试：磁盘空间充足时正常同步；磁盘空间不足时返回 `disk_space` 错误；验证 `cargo test` 通过

## 4. 后端 — 磁盘使用查询 API

- [x] 4.1 在 `crates/server/src/routes/` 新增 `disk_usage.rs` 模块，定义 `DiskUsageResponse` 和 `DockDiskUsage` 响应结构体；验证编译通过
- [x] 4.2 实现 `GET /api/disk-usage` 全局查询 handler：遍历所有 dock，查询各自磁盘使用情况；验证 `cargo build` 通过
- [x] 4.3 实现 `GET /api/disk-usage?dock_id=<id>` 单 dock 查询 handler：dock 不存在返回 404；验证 `cargo build` 通过
- [x] 4.4 在 `crates/server/src/routes/mod.rs` 注册 disk_usage 路由；验证 API 可访问
- [ ] 4.5 添加 API 集成测试：全局查询（空数据/有数据）、单 dock 查询（存在/不存在）；验证 `cargo test` 通过

## 5. 前端 — 磁盘使用展示

- [x] 5.1 在 `frontend/src/domain.ts` 添加 `DiskUsage` 和 `DockDiskUsage` 接口；验证 TypeScript 编译通过
- [x] 5.2 在 `frontend/src/api.ts` 添加 `getDiskUsage(dockId?)` API 调用函数；验证 TypeScript 编译通过
- [x] 5.3 新增 `frontend/src/components/DiskUsageBar.tsx` 组件：进度条样式展示已用/剩余比例，空间不足时变红警告；验证组件渲染无报错
- [ ] 5.4 在 dock 详情区域和同步预览中展示 `DiskUsageBar`；空间不足时给出明确提示；验证界面交互正常
- [x] 5.5 添加国际化文本：在 `frontend/src/i18n.ts` 添加磁盘使用相关翻译键值（en + zh）；验证中英文切换正常

## 6. 文档与集成验证

- [ ] 6.1 更新 `README.md` 和 `README.zh-CN.md`，在功能列表中添加磁盘空间保护说明；验证文档内容正确
- [ ] 6.2 集成验证：`cargo build` + `cargo test` + 前端 `npm run build`（如可执行）全部通过
