# filesystem-mkdir Specification

## Purpose
TBD - created by archiving change filesystem-path-guard. Update Purpose after archive.

## Requirements

### Requirement: mkdir 端点接受 dock_id 参数

`POST /api/fs/mkdir` 端点 SHALL 接受 JSON 请求体，包含 `dock_id`（必填）和 `path`（必填）两个字段。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常创建子目录

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/new/sub"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"created"}`
 AND 目录 `/data/dock1/new/sub` SHALL 被递归创建

#### Scenario: 目录已存在

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/existing"}`，路径已存在且为目录
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"exists"}`

#### Scenario: 路径已存在但不是目录

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/file"}`，路径已存在但不是目录
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径已存在但不是目录

#### Scenario: 缺少 dock_id 字段

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"path":"/data/dock1/new"}`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/etc/new_dir"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

### Requirement: mkdir 端点使用异步文件系统操作

`mkdir` 端点 SHALL 使用 `tokio::fs::create_dir_all` 异步 API 创建目录，避免阻塞异步运行时。

#### Scenario: 异步创建目录

 WHEN mkdir 端点处理请求
 THEN 目录创建 SHALL 使用 `tokio::fs::create_dir_all` 而非 `std::fs::create_dir_all`
