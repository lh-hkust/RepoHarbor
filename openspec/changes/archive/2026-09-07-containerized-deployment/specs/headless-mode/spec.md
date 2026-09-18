> **Note:** This archived spec references port 8080, which has since been changed to 8427.

## Purpose

无头运行模式使 RepoHarbor 服务端能在无 GUI 环境（Linux 服务器、Docker 容器）中运行，通过条件编译去除 tray-icon、webbrowser 等桌面专有依赖。

## ADDED Requirements

### Requirement: headless feature flag 控制 GUI 依赖

`repoharbor-server` crate SHALL 提供 `headless` Cargo feature。启用该 feature 时，`tray-icon`、`webbrowser`、`windows-sys`、`winreg` 等 GUI/平台专有依赖 SHALL NOT 被编译。未启用时，现有行为保持不变。

#### Scenario: headless 模式编译成功

 WHEN 使用 `cargo build --no-default-features --features headless` 编译 repoharbor-server
 THEN 编译 SHALL 成功完成，不引入 tray-icon 或 webbrowser 依赖

#### Scenario: 默认模式编译成功

 WHEN 使用 `cargo build`（不带 headless feature）编译 repoharbor-server
 THEN 编译 SHALL 成功完成，tray-icon 和 webbrowser 依赖正常引入

### Requirement: headless 模式下无 tray 启动

当 headless feature 启用时，`main.rs` SHALL 跳过 tray-icon 初始化和 `webbrowser::open` 调用，直接启动 HTTP 服务。服务 SHALL 通过 `--port` CLI 参数或环境变量配置监听端口。

#### Scenario: headless 模式启动服务

 WHEN 以 headless 模式启动 `repoharbor-server --port 8080`
 THEN 服务 SHALL 在指定端口监听 HTTP 请求，不尝试创建系统托盘图标，不尝试打开浏览器

#### Scenario: headless 模式优雅关闭

 WHEN headless 模式服务收到 Ctrl+C 信号
 THEN 服务 SHALL 优雅关闭，等待进行中的任务完成后再退出

### Requirement: 环境变量配置数据目录

服务 SHALL 支持通过 `REPOHARBOR_DATA_DIR` 环境变量指定数据存储目录（包含 SQLite 数据库和缓存）。未设置时使用默认路径（`dirs::data_dir()` 返回值）。

#### Scenario: 环境变量指定数据目录

 WHEN 设置 `REPOHARBOR_DATA_DIR=/data/repoharbor` 并启动服务
 THEN SQLite 数据库 SHALL 创建在 `/data/repoharbor/repoharbor.db`，缓存目录 SHALL 为 `/data/repoharbor/cache/`

#### Scenario: 未设置环境变量使用默认路径

 WHEN 未设置 `REPOHARBOR_DATA_DIR` 环境变量并启动服务
 THEN 数据目录 SHALL 使用 `dirs::data_dir()` 返回的默认路径

### Requirement: REPOHARBOR_PORT 环境变量配置监听端口

服务 SHALL 支持通过 `REPOHARBOR_PORT` 环境变量指定监听端口。优先级为：CLI `--port` 参数 > `REPOHARBOR_PORT` 环境变量 > settings `listen_port` > 默认 8080。未设置环境变量时使用 CLI 参数或 settings 中的配置。

#### Scenario: 环境变量指定端口

 WHEN 设置 `REPOHARBOR_PORT=9090` 并启动服务（未提供 `--port` CLI 参数）
 THEN 服务 SHALL 在 9090 端口监听 HTTP 请求

#### Scenario: CLI 参数优先于环境变量

 WHEN 设置 `REPOHARBOR_PORT=9090` 并以 `repoharbor-server --port 8080` 启动
 THEN 服务 SHALL 在 8080 端口监听（CLI 参数优先于环境变量）

#### Scenario: 环境变量优先于 settings

 WHEN 设置 `REPOHARBOR_PORT=9090`，settings 中 `listen_port=8080`，未提供 `--port` CLI 参数
 THEN 服务 SHALL 在 9090 端口监听（环境变量优先于 settings）
