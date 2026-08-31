# Comet Design Handoff

- Change: runtime-settings
- Phase: design
- Mode: compact
- Context hash: d20db77875531e3f672aceb6dd4968f3ad3a0076de32958a1ab42bc3cf5ab7bf

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/runtime-settings/proposal.md

- Source: openspec/changes/runtime-settings/proposal.md
- Lines: 1-26
- SHA256: 728d6c82852e8854b07240e22cedbc2250c85a1d69bbb99595f7e2c6846a886f

```md
## Why

RepoHarbor 的监听端口仅通过 CLI `--port` 参数设置，无法在 UI 中修改；开机自启仅能在安装时选择，无法在 UI 中切换；数据路径 `db_path` 虽在 Settings 结构体中但未在 UI 暴露，且现有迁移逻辑仅提示重启而非自动复制数据。用户需要一个完整的运行时设置界面来管理这些配置。

## What Changes

- 新增 `listen_port` 设置项：持久化存储监听端口，UI 中可修改，修改后触发服务重启
- 新增 `auto_start` 设置项：UI 中可切换开机自启，修改注册表自启项
- 修改 `db_path` 设置项：UI 中暴露数据路径设置，修改时**自动复制现有数据**到新路径
- 新增端口变更优雅重启流程：前端倒计时→后端自动重启→监控检测新端口
- 修改前端 `SettingsView.tsx`：新增"运行时"设置区域（端口、自启、数据路径）

## Capabilities

### New Capabilities
- `runtime-settings`: 运行时设置管理，包括监听端口配置与重启、开机自启切换、数据路径设置与数据迁移

### Modified Capabilities
- `config-management`: 扩展设置项新增 `listen_port` 和 `auto_start`，`db_path` 迁移逻辑改为自动复制数据

## Impact

- **代码**：`crates/core/src/models.rs`（Settings 结构体新增字段）、`crates/server/src/routes/settings.rs`（API 适配）、`crates/server/src/main.rs`（端口从设置读取）、`crates/server/src/state.rs`（端口初始化逻辑）、`frontend/src/components/SettingsView.tsx`（新增 UI）
- **API**：`PUT /api/settings` 适配新字段；新增 `POST /api/settings/restart` 触发服务重启
- **安装程序**：注册表自启项需支持动态切换（运行时修改）
- **依赖**：无新增依赖

```

## openspec/changes/runtime-settings/design.md

- Source: openspec/changes/runtime-settings/design.md
- Lines: 1-77
- SHA256: 5d077c107ca87814fb50f061706a2950eba9d4d914d429cdd50892dce1c8bfb7

```md
## Context

当前 RepoHarbor 的运行时配置分散在多处：端口仅通过 CLI `--port` 参数传递（默认 8080），开机自启仅通过安装程序的注册表项实现，数据路径 `db_path` 在 `Settings` 结构体中但未在 UI 暴露。用户无法在运行时通过 UI 修改这些配置。

现有设置存储在 SQLite `settings` 表（key-value），通过 `GET/PUT /api/settings` API 读写。`Settings` 结构体（`crates/core/src/models.rs:177-190`）已有 16 个字段。前端 `SettingsView.tsx` 有 4 个标签页（程序、渡口、外观、高级）。

## Goals / Non-Goals

**Goals:**
- 监听端口可在 UI 中修改，修改后服务优雅重启
- 开机自启可在 UI 中切换，动态修改注册表项
- 数据路径可在 UI 中修改，修改时自动复制现有数据到新路径
- 端口变更采用前端倒计时 + 后端自动重启 + 监控检测流程

**Non-Goals:**
- 不新增 LLM 设置
- 不改变现有设置存储方式（仍为 SQLite key-value）
- 不修改现有的配置导入/导出 JSON 格式（`schemaVersion` 不变）
- 不实现 Linux 的 systemd 自启管理

## Decisions

### D1: 端口变更策略——优雅重启

**选择**：前端倒计时 → 后端自动重启 → 监控检测
**替代方案**：提醒用户手动重启、下次启动生效
**理由**：
- 优雅重启提供最佳用户体验，用户无需手动操作
- 前端倒计时给用户准备时间（5 秒）
- 后端通过 `std::process::Command::new(current_exe)` 重启自身
- 重启后前端轮询检测新端口可用性，自动重连
- 实现复杂度可控，重启逻辑已在 `background-daemon-tray` 中设计

### D2: 开机自启实现——动态修改注册表

**选择**：在 `PUT /api/settings` 中检测 `auto_start` 字段变更，动态添加/删除注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor` 项
**替代方案**：仅在安装时设置，运行时不可变
**理由**：用户需要在运行时切换自启，注册表操作简单直接

### D3: 数据路径迁移——自动复制

**选择**：修改 `db_path` 时，关闭数据库连接 → 复制所有数据文件到新路径 → 更新 `db_path` → 重新打开数据库 → 提示用户重启
**替代方案**：仅修改路径，不复制数据
**理由**：用户期望修改路径后数据完整保留，不复制会导致数据丢失

### D4: 新增 `POST /api/settings/restart` API

**选择**：新增独立的重启 API 端点
**替代方案**：在 `PUT /api/settings` 中检测端口变更并自动重启
**理由**：独立 API 更清晰，前端可以在倒计时后显式调用重启，而非隐式触发

### D5: 前端新增"运行时"设置区域

**选择**：在 `SettingsView.tsx` 的"程序"标签页中新增"运行时设置"区域
**替代方案**：新增第 5 个标签页
**理由**：运行时设置属于程序配置，放在"程序"标签页内逻辑清晰，避免标签页过多

## Risks / Trade-offs

- **[风险] 端口重启期间服务短暂不可用** → 前端倒计时 5 秒 + 轮询重连，最长中断约 10 秒
- **[风险] 数据路径迁移过程中断导致数据损坏** → 迁移前校验目标路径可写，迁移失败回滚到原路径
- **[风险] 注册表操作需要权限** → 使用 `HKCU`（当前用户）而非 `HKLM`，不需要管理员权限
- **[权衡] 自动复制数据可能耗时较长（大数据量）** → 显示迁移进度，异步执行

## Migration Plan

1. 在 `Settings` 结构体新增 `listen_port: Option<u16>` 和 `auto_start: Option<bool>` 字段
2. 修改 `main.rs`：端口优先从设置读取，CLI `--port` 作为覆盖
3. 新增 `POST /api/settings/restart` API 端点
4. 修改 `PUT /api/settings`：检测 `auto_start` 变更时操作注册表
5. 新增数据路径迁移函数：关闭 DB → 复制文件 → 更新路径 → 重开 DB
6. 修改 `SettingsView.tsx`：新增运行时设置 UI

## Open Questions

- 端口重启的倒计时时长：5 秒是否合适？
- 数据路径迁移是否需要在托盘菜单中也提供入口？（建议：是，但可后续迭代）

```

## openspec/changes/runtime-settings/tasks.md

- Source: openspec/changes/runtime-settings/tasks.md
- Lines: 1-48
- SHA256: 27c426489f1e72235aa7aaefa40b20021c63eaea25b089c9f6dda187df606271

```md
## 1. 后端设置结构修改

- [ ] 1.1 在 `crates/core/src/models.rs` 的 `Settings` 结构体中新增 `listen_port: Option<u16>` 字段
- [ ] 1.2 在 `Settings` 结构体中新增 `auto_start: Option<bool>` 字段
- [ ] 1.3 修改 `crates/core/src/config.rs` 的 `ConfigSettings` 适配新字段
- [ ] 1.4 修改 `crates/core/src/db/sqlite.rs` 的 `get_all` 和 `set` 方法适配新字段序列化/反序列化

## 2. 端口读取与重启逻辑

- [ ] 2.1 修改 `crates/server/src/main.rs`：端口优先从设置读取，CLI `--port` 作为覆盖
- [ ] 2.2 修改 `crates/server/src/state.rs`：`AppState::new()` 中从设置读取 `listen_port`
- [ ] 2.3 新增 `POST /api/settings/restart` API 端点：触发优雅关闭 + `std::process::Command` 重启
- [ ] 2.4 在 `crates/server/src/routes/settings.rs` 中注册新路由
- [ ] 2.5 实现重启前保存当前 `listen_port` 设置到数据库

## 3. 开机自启切换

- [ ] 3.1 新增注册表操作模块：`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的读写删除
- [ ] 3.2 修改 `PUT /api/settings`：检测 `auto_start` 变更时动态操作注册表
- [ ] 3.3 实现 `auto_start` 状态查询：检查注册表项是否存在
- [ ] 3.4 使用 `winreg` crate 实现注册表操作（Windows 平台条件编译）

## 4. 数据路径迁移

- [ ] 4.1 新增数据路径迁移函数：关闭 DB → 复制文件 → 更新路径 → 重开 DB
- [ ] 4.2 修改 `PUT /api/settings`：检测 `db_path` 变更时触发迁移流程
- [ ] 4.3 实现迁移失败回滚：复制失败时恢复原 `db_path` 并重开数据库
- [ ] 4.4 实现迁移进度反馈：返回迁移状态（进行中/完成/失败）

## 5. 前端 UI

- [ ] 5.1 在 `frontend/src/domain.ts` 的 `Settings` 接口中新增 `listen_port` 和 `auto_start` 字段
- [ ] 5.2 在 `frontend/src/api.ts` 中新增 `restartServer()` 方法调用 `POST /api/settings/restart`
- [ ] 5.3 在 `SettingsView.tsx` 的"程序"标签页中新增"运行时设置"区域
- [ ] 5.4 实现端口修改 UI：输入框 + 保存按钮 + 5 秒倒计时 + 调用重启 API + 轮询重连
- [ ] 5.5 实现开机自启切换 UI：Toggle 开关
- [ ] 5.6 实现数据路径修改 UI：路径输入框 + 浏览按钮 + 迁移进度提示

## 6. 测试与验证

- [ ] 6.1 编写单元测试：端口从设置读取逻辑
- [ ] 6.2 编写单元测试：注册表自启项添加/删除逻辑
- [ ] 6.3 编写单元测试：数据路径迁移和回滚逻辑
- [ ] 6.4 手动测试：UI 修改端口 → 倒计时 → 重启 → 新端口可用
- [ ] 6.5 手动测试：UI 切换开机自启 → 检查注册表项
- [ ] 6.6 手动测试：UI 修改数据路径 → 数据迁移 → 数据完整
- [ ] 6.7 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [ ] 6.8 运行 `cargo test` 确认所有测试通过

```

## openspec/changes/runtime-settings/specs/config-management/spec.md

- Source: openspec/changes/runtime-settings/specs/config-management/spec.md
- Lines: 1-43
- SHA256: a50544446e27f579544be693fc92ffc114427acac3a4cc3d2c4282fa23263cb7

```md
## MODIFIED Requirements

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：cache_ttl_days（缓存保留天数，默认 7）、db_path（数据库路径，默认平台数据目录）、pause_timeout_hours（异常暂停超时小时数，默认 24）、listen_port（监听端口，默认 8080）、auto_start（开机自启，默认 false）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。

#### Scenario: Default data directory

- **WHEN** 系统首次启动且 db_path 未设置
- **THEN** 系统使用平台数据目录作为数据存储路径
- **AND** Windows 上为 %APPDATA%/repomirror/
- **AND** macOS 上为 ~/Library/Application Support/repomirror/
- **AND** Linux 上为 ~/.local/share/repomirror/

#### Scenario: Custom database path with data migration

- **WHEN** 用户在设置中修改 db_path 为自定义路径
- **THEN** 系统将数据库文件和缓存目录复制到新路径
- **AND** 更新 db_path 设置
- **AND** 在新路径重新打开数据库
- **AND** 提示用户需要重启服务

#### Scenario: Listen port configuration

- **WHEN** 用户修改 listen_port 设置
- **THEN** 系统触发优雅重启流程，在新端口上重新启动

#### Scenario: Auto-start toggle

- **WHEN** 用户修改 auto_start 设置
- **THEN** 系统动态添加或删除注册表自启项

#### Scenario: Cache TTL configuration

- **WHEN** 用户修改 cache_ttl_days 设置
- **THEN** 系统在下次缓存清理周期使用新的 TTL 值
- **AND** 已存在的缓存条目按新 TTL 重新计算过期时间

#### Scenario: Pause timeout configuration

- **WHEN** 用户修改 pause_timeout_hours 设置
- **THEN** 系统在下次暂停超时检查周期使用新的超时值
- **AND** 已存在的暂停状态按新超时重新计算

```

## openspec/changes/runtime-settings/specs/runtime-settings/spec.md

- Source: openspec/changes/runtime-settings/specs/runtime-settings/spec.md
- Lines: 1-64
- SHA256: 596df75bebb21423c3c2fc46717ec389a2b7c6e4f46951642b679ca5a9dcab63

```md
## ADDED Requirements

### Requirement: 监听端口配置

系统 SHALL 在设置中持久化存储监听端口 `listen_port`，默认值为 8080。用户 SHALL 能通过 UI 修改监听端口。端口修改后系统 SHALL 触发优雅重启流程使新端口生效。CLI `--port` 参数 SHALL 作为覆盖，优先级高于设置值。

#### Scenario: 从设置读取端口
- **WHEN** 服务启动且未提供 `--port` CLI 参数
- **THEN** 服务从数据库 `settings` 表读取 `listen_port` 值并绑定该端口

#### Scenario: CLI 参数覆盖设置
- **WHEN** 服务启动且提供了 `--port 9090` CLI 参数
- **THEN** 服务使用 9090 端口，不读取设置中的 `listen_port`

#### Scenario: UI 修改端口触发重启
- **WHEN** 用户在 UI 中修改 `listen_port` 为 9090 并保存
- **THEN** 前端显示 5 秒倒计时
- **AND** 倒计时结束后调用 `POST /api/settings/restart` 触发服务重启
- **AND** 服务在新端口 9090 上重新启动
- **AND** 前端轮询检测新端口可用后自动重连

### Requirement: 开机自启切换

系统 SHALL 在设置中存储 `auto_start` 布尔值。用户 SHALL 能通过 UI 切换开机自启。切换为开启时系统 SHALL 在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值。切换为关闭时系统 SHALL 删除该注册表项。

#### Scenario: 开启开机自启
- **WHEN** 用户在 UI 中将 `auto_start` 切换为开启
- **THEN** 系统在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值，指向安装路径下的启动脚本

#### Scenario: 关闭开机自启
- **WHEN** 用户在 UI 中将 `auto_start` 切换为关闭
- **THEN** 系统删除注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor` 键值

#### Scenario: 查询自启状态
- **WHEN** 前端加载设置页面
- **THEN** 系统返回 `auto_start` 当前状态（注册表项存在为 true，不存在为 false）

### Requirement: 数据路径设置与迁移

系统 SHALL 在 UI 中暴露 `db_path` 数据路径设置。用户修改数据路径时系统 SHALL 自动将现有数据（数据库文件和缓存目录）复制到新路径。迁移过程中系统 SHALL 关闭数据库连接、复制文件、更新路径设置、重新打开数据库。迁移失败时系统 SHALL 回滚到原路径并提示错误。

#### Scenario: 修改数据路径触发迁移
- **WHEN** 用户在 UI 中修改 `db_path` 为新路径并保存
- **THEN** 系统关闭当前数据库连接
- **AND** 将所有数据文件（数据库和缓存）复制到新路径
- **AND** 更新 `db_path` 设置为新路径
- **AND** 重新在新路径打开数据库
- **AND** 提示用户需要重启服务以完全生效

#### Scenario: 迁移失败回滚
- **WHEN** 数据路径迁移过程中文件复制失败
- **THEN** 系统回滚 `db_path` 到原值
- **AND** 在原路径重新打开数据库
- **AND** 返回错误信息提示用户迁移失败

### Requirement: 服务重启 API

系统 SHALL 提供 `POST /api/settings/restart` API 端点。调用该端点后系统 SHALL 触发优雅关闭流程并立即重新启动服务进程。重启前系统 SHALL 保存当前 `listen_port` 设置。

#### Scenario: 调用重启 API
- **WHEN** 前端调用 `POST /api/settings/restart`
- **THEN** 系统触发优雅关闭流程
- **AND** 通过 `std::process::Command::new(current_exe)` 重新启动服务
- **AND** 新进程使用设置中的 `listen_port` 绑定端口

```
