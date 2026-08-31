---
comet_change: runtime-settings
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-31-runtime-settings
status: final
---

# Runtime Settings 技术设计文档

## 1. 概述

为 RepoHarbor 新增运行时设置能力：监听端口配置与重启、开机自启切换、数据路径设置与迁移。用户可在 UI 中修改这些配置，无需手动编辑配置文件或重新安装。

## 2. 架构设计

### 2.1 端口读取与重启机制

#### 端口优先级

```
CLI --port  >  settings.listen_port  >  8080
```

`main.rs` 修改流程：
1. 解析 CLI `--port`（可选）
2. `AppState::new()` 打开 DB，读取设置（含 `listen_port`）
3. 确定端口：CLI 有值用 CLI，否则用 `settings.listen_port`，都无则 8080
4. 绑定 `TcpListener`

#### 重启 API

新增 `POST /api/settings/restart` 路由，handler 逻辑：
1. 设置 `shutdown_flag` 为 true
2. `std::process::Command::new(current_exe).spawn()` 启动新进程
3. 立即返回 `200 OK`
4. 当前进程通过 `tray::shutdown_signal` 优雅关闭

`AppState` 新增字段：
```rust
pub shutdown_flag: Arc<AtomicBool>,
```

由 `main()` 创建并注入 `AppState`。重启 handler 和 tray restart 共用同一 flag。

### 2.2 数据路径迁移（重启迁移）

#### 位置追踪文件

在默认数据目录下放置 `repoharbor-location.json`：
```json
{"db_path": "C:/Users/data/repoharbor"}
```
或 `{"db_path": null}` 表示使用默认路径。

#### 启动迁移流程

`AppState::new()` 修改：

```
1. 读取 default_data_dir/repoharbor-location.json
   - 文件不存在或 db_path 为 null → 当前路径 = 默认路径
   - 文件存在且 db_path 有值 → 当前路径 = 该值
   - JSON 解析失败 → 当前路径 = 默认路径（记录警告日志）

2. 在当前路径打开 DB（repoharbor.db）

3. 读取所有设置，获取 settings.db_path

4. 比较 位置文件 db_path 与 settings.db_path：
   - 一致（或都为 None）→ 无需迁移，继续初始化
   - 不一致 → 执行迁移：
     a. 校验目标路径：可写、磁盘空间 > 当前数据大小
     b. 关闭当前 DB 连接
     c. 复制数据目录（repoharbor.db + cache/）到新路径
     d. 更新 repoharbor-location.json 指向新路径
     e. 在新路径打开 DB
     f. 如果步骤 c-e 失败：回滚位置文件，在原路径重开 DB

5. 继续正常初始化（构造 Settings、cache_dir、task_manager 等）
```

#### 迁移触发流程

```
用户修改 db_path → PUT /api/settings 保存到 DB → 前端倒计时
→ POST /api/settings/restart → 新进程启动
→ AppState::new() 检测到位置文件与设置不一致 → 执行迁移
```

#### 边界情况处理

| 情况 | 处理 |
|------|------|
| 首次启动（无位置文件） | 使用默认路径，创建位置文件 |
| 位置文件 JSON 损坏 | 回退默认路径，记录警告 |
| 目标路径不可写 | 回滚，在原路径继续运行，返回错误 |
| 目标路径已有数据 | 覆盖（先删除再复制），迁移操作视为用户确认 |
| 源路径 DB 不存在 | 报错，无法迁移 |

### 2.3 开机自启

#### 依赖

`crates/server/Cargo.toml` 新增：
```toml
winreg = "0.52"
```

#### 新模块 `crates/server/src/autostart.rs`

```rust
#[cfg(target_os = "windows")]
pub fn enable_autostart(exe_path: &str) -> Result<(), Box<dyn std::error::Error>> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_SET_VALUE,
    )?;
    run.set_value("RepoHarbor", &exe_path)?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_SET_VALUE,
    )?;
    run.delete_value("RepoHarbor")?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_autostart_enabled() -> bool {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run");
    run.and_then(|k| k.get_value::<String, _>("RepoHarbor")).is_ok()
}

#[cfg(not(target_os = "windows"))]
pub fn enable_autostart(_: &str) -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
#[cfg(not(target_os = "windows"))]
pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
#[cfg(not(target_os = "windows"))]
pub fn is_autostart_enabled() -> bool { false }
```

#### API 集成

`PUT /api/settings` 修改：
- 检测 `auto_start` 字段
- `Some(true)` → `autostart::enable_autostart(current_exe_path)`
- `Some(false)` → `autostart::disable_autostart()`
- `None` → 不操作

`GET /api/settings` 修改：
- `auto_start` 从注册表查询（`autostart::is_autostart_enabled()`），非 DB 值

### 2.4 前端 UI

#### 类型定义

`frontend/src/domain.ts`：
```typescript
export interface Settings {
  // ... 现有字段 ...
  listen_port: number;
  auto_start: boolean;
}
```

#### API 方法

`frontend/src/api.ts`：
```typescript
restartServer: () => req('/settings/restart', { method: 'POST' }),
```

#### UI 组件

`SettingsView.tsx` "程序"标签页新增"运行时设置"区域：

**开机自启**：
- Toggle 开关
- onChange 即时调用 `PUT /api/settings`（仅传 `auto_start` 字段）
- 无需额外保存按钮

**监听端口**：
- `<input type="number">` 输入框
- "保存并重启"按钮
- 流程：`PUT /api/settings`（保存 `listen_port`）→ 5秒倒计时 → `POST /api/settings/restart` → 轮询新端口 → 自动重连

**数据路径**：
- `<input>` 输入框 + "浏览"按钮（复用 FolderPickerModal）
- "保存并重启"按钮
- 流程：`PUT /api/settings`（保存 `db_path`）→ 5秒倒计时 → `POST /api/settings/restart` → 轮询重连

## 3. 文件变更清单

| 文件 | 变更类型 | 说明 |
|------|---------|------|
| `crates/core/src/models.rs` | 修改 | Settings 新增 `listen_port`, `auto_start` |
| `crates/core/src/config.rs` | 修改 | ConfigSettings 适配新字段 |
| `crates/core/src/db/sqlite.rs` | 修改 | get_all/set 适配新字段 |
| `crates/server/Cargo.toml` | 修改 | 新增 `winreg` 依赖 |
| `crates/server/src/autostart.rs` | 新增 | 注册表操作模块 |
| `crates/server/src/state.rs` | 修改 | 迁移检测 + shutdown_flag 注入 |
| `crates/server/src/main.rs` | 修改 | 端口从设置读取 |
| `crates/server/src/routes/settings.rs` | 修改 | 新增 restart 端点 + 适配新字段 |
| `crates/server/src/routes/mod.rs` | 修改 | 注册 restart 路由 |
| `frontend/src/domain.ts` | 修改 | Settings 接口新增字段 |
| `frontend/src/api.ts` | 修改 | 新增 restartServer 方法 |
| `frontend/src/components/SettingsView.tsx` | 修改 | 新增运行时设置区域 |

## 4. 测试策略

### 4.1 单元测试

| 测试 | 覆盖点 |
|------|--------|
| 端口读取优先级 | CLI > settings > 8080 |
| 端口边界值 | None→8080, 0→8080, 65535→正常, 70000→8080 |
| 注册表往返 | enable→is_enabled==true, disable→is_enabled==false |
| 注册表边界 | 重复 enable 不报错, 不存在时 disable 不报错 |
| 迁移检测 | 位置文件与设置一致→跳过, 不一致→触发 |
| 迁移检测边界 | 位置文件不存在→默认路径, JSON损坏→默认路径 |
| 迁移执行 | 复制完整性, 回滚机制 |
| 迁移边界 | 目标不可写→回滚, 空间不足→回滚, 源不存在→报错 |

### 4.2 集成测试

| 测试 | 覆盖点 |
|------|--------|
| 重启 API | POST /api/settings/restart 返回 200 |
| 设置 API | GET/PUT 包含 listen_port 和 auto_start |
| 组合操作 | PUT 同时传 auto_start + listen_port |

### 4.3 手动测试

| 测试 | 步骤 |
|------|------|
| 端口修改 | UI改端口→倒计时→重启→新端口可用 |
| 自启切换 | UI切换→检查注册表 HKCU\...\Run |
| 数据路径 | UI改路径→重启→迁移→数据完整 |

### 4.4 编译验证

- `cargo build --release -p repoharbor-server`
- `cargo test`

## 5. 风险与缓解

| 风险 | 缓解措施 |
|------|---------|
| 端口重启期间服务不可用 | 前端倒计时 5 秒 + 轮询重连 |
| 数据迁移中断导致损坏 | 校验目标路径 + 失败回滚 |
| 位置文件损坏 | JSON 解析失败回退默认路径 |
| 注册表权限不足 | 使用 HKCU（当前用户），不需要管理员权限 |

## 6. 范围界定

本 change 只实现新增运行时设置项。现有设置的"即时生效"交互重构（theme/language/font_size 改为 onChange 保存）留给独立 change `settings-ux-refinement`。

