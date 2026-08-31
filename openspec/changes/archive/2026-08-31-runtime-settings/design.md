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
