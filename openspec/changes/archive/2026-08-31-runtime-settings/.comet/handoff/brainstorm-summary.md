# Brainstorm Summary

- Change: runtime-settings
- Date: 2026-08-29

## Confirmed Technical Approach

### 1. 端口读取与重启机制
- `Settings` 结构体新增 `listen_port: Option<u16>` 和 `auto_start: Option<bool>`
- `main.rs`：CLI `--port` > `settings.listen_port` > 8080
- `AppState` 新增 `shutdown_flag: Arc<AtomicBool>` 字段
- 新增 `POST /api/settings/restart` API：设置 flag → spawn 新进程 → 返回 200

### 2. 数据路径迁移（重启迁移方案）
- 在默认数据目录放置 `repoharbor-location.json` 追踪 DB 实际位置
- 启动时：读取位置文件 → 打开 DB → 比较位置文件与设置中的 `db_path`
  - 一致 → 无需迁移
  - 不一致 → 关闭 DB → 复制数据到新路径 → 更新位置文件 → 在新路径打开 DB
- 迁移失败回滚：恢复位置文件，在原路径继续运行

### 3. 开机自启
- 新增 `winreg` crate（0.52）
- 新增 `crates/server/src/autostart.rs` 模块（`#[cfg(target_os = "windows")]`）
- `enable_autostart(exe_path)` / `disable_autostart()` / `is_autostart_enabled() -> bool`
- 集成到 `PUT /api/settings`：检测 `auto_start` 变更 → 操作注册表
- `GET /api/settings` 返回 `auto_start` 状态（从注册表查询）

### 4. 前端 UI
- `domain.ts`：`Settings` 接口新增 `listen_port: number` 和 `auto_start: boolean`
- `api.ts`：新增 `restartServer()` 方法
- `SettingsView.tsx` "程序"标签页新增"运行时设置"区域：
  - `auto_start`：Toggle 即时生效（onChange 保存 + 注册表操作）
  - `listen_port`：输入框 + "保存并重启"按钮 + 5秒倒计时 + restart API + 轮询重连
  - `db_path`：输入框 + 浏览 + "保存并重启"按钮 + 同端口重启流程

### 5. 范围界定
- 当前 change 只实现新增设置项，不重构现有设置交互
- 现有设置的"即时生效"重构留给独立 change（`settings-ux-refinement`）

## Key Trade-offs and Risks

- **[风险] 端口重启期间服务短暂不可用** → 前端倒计时 5 秒 + 轮询重连，最长中断约 10 秒
- **[风险] 数据路径迁移中途中断** → 迁移前校验目标路径可写；失败回滚到原路径
- **[风险] 位置文件损坏** → JSON 解析失败时回退到默认路径
- **[权衡] 重启迁移有短暂中断** → 低频操作，不需零中断优化
- **[权衡] winreg 新增依赖** → 仅 ~2KB，安全封装，值得

## Testing Strategy

- 单元测试（含边界）：端口读取（None/0/65535/70000）、注册表往返、迁移检测（文件缺失/损坏）、迁移执行（不可写/空间不足/源不存在）
- 集成测试（含边界）：重启 API、设置 API 适配、同时传 auto_start + listen_port
- 手动测试：端口修改→重启、自启切换→注册表、数据路径→迁移
- 编译验证：`cargo build --release` + `cargo test`

## Spec Patches

无 — delta spec 已包含足够的验收场景，无需补充
