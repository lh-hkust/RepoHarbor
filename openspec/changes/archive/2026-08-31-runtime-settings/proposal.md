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
