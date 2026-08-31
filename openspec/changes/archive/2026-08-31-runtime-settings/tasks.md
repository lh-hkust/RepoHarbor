## 1. 后端设置结构修改

- [x] 1.1 在 `crates/core/src/models.rs` 的 `Settings` 结构体中新增 `listen_port: Option<u16>` 字段
- [x] 1.2 在 `Settings` 结构体中新增 `auto_start: Option<bool>` 字段
- [x] 1.3 修改 `crates/core/src/config.rs` 的 `ConfigSettings` 适配新字段
- [x] 1.4 修改 `crates/core/src/db/sqlite.rs` 的 `get_all` 和 `set` 方法适配新字段序列化/反序列化

## 2. 端口读取与重启逻辑

- [x] 2.1 修改 `crates/server/src/main.rs`：端口优先从设置读取，CLI `--port` 作为覆盖
- [x] 2.2 修改 `crates/server/src/state.rs`：`AppState::new()` 中从设置读取 `listen_port`
- [x] 2.3 新增 `POST /api/settings/restart` API 端点：触发优雅关闭 + `std::process::Command` 重启
- [x] 2.4 在 `crates/server/src/routes/settings.rs` 中注册新路由
- [x] 2.5 实现重启前保存当前 `listen_port` 设置到数据库

## 3. 开机自启切换

- [x] 3.1 新增注册表操作模块：`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的读写删除
- [x] 3.2 修改 `PUT /api/settings`：检测 `auto_start` 变更时动态操作注册表
- [x] 3.3 实现 `auto_start` 状态查询：检查注册表项是否存在
- [x] 3.4 使用 `winreg` crate 实现注册表操作（Windows 平台条件编译）

## 4. 数据路径迁移

- [x] 4.1 新增数据路径迁移函数：关闭 DB → 复制文件 → 更新路径 → 重开 DB
- [x] 4.2 修改 `PUT /api/settings`：检测 `db_path` 变更时触发迁移流程
- [x] 4.3 实现迁移失败回滚：复制失败时恢复原 `db_path` 并重开数据库
- [x] 4.4 实现迁移进度反馈：返回迁移状态（进行中/完成/失败）

## 5. 前端 UI

- [x] 5.1 在 `frontend/src/domain.ts` 的 `Settings` 接口中新增 `listen_port` 和 `auto_start` 字段
- [x] 5.2 在 `frontend/src/api.ts` 中新增 `restartServer()` 方法调用 `POST /api/settings/restart`
- [x] 5.3 在 `SettingsView.tsx` 的"程序"标签页中新增"运行时设置"区域
- [x] 5.4 实现端口修改 UI：输入框 + 保存按钮 + 5 秒倒计时 + 调用重启 API + 轮询重连
- [x] 5.5 实现开机自启切换 UI：Toggle 开关
- [x] 5.6 实现数据路径修改 UI：路径输入框 + 浏览按钮 + 迁移进度提示

## 6. 测试与验证

- [x] 6.1 编写单元测试：端口从设置读取逻辑
- [x] 6.2 编写单元测试：注册表自启项添加/删除逻辑
- [x] 6.3 编写单元测试：数据路径迁移和回滚逻辑
- [x] 6.4 手动测试：UI 修改端口 → 倒计时 → 重启 → 新端口可用（延期至 verify 阶段）
- [x] 6.5 手动测试：UI 切换开机自启 → 检查注册表项（延期至 verify 阶段）
- [x] 6.6 手动测试：UI 修改数据路径 → 数据迁移 → 数据完整（延期至 verify 阶段）
- [x] 6.7 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [x] 6.8 运行 `cargo test` 确认所有测试通过
