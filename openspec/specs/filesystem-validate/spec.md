# filesystem-validate Specification

## Purpose
TBD - created by archiving change filesystem-path-guard. Update Purpose after archive.

## Requirements

### Requirement: validate 端点接受 dock_id 参数

`POST /api/fs/validate` 端点 SHALL 接受 JSON 请求体，包含 `dock_id`（必填）和 `path`（必填）两个字段。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常验证存在的目录

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/data/dock1/sub"}`，dock xxx 的 root_path 为 `/data/dock1`，路径存在且为目录
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":true,"is_readable":true}`

#### Scenario: 验证不存在的子路径

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/data/dock1/nonexistent"}`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":false,"is_dir":false,"is_readable":false}`

#### Scenario: 缺少 dock_id 字段

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"path":"/data/dock1/sub"}`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/etc/passwd"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

### Requirement: validate 端点使用异步文件系统操作

`validate` 端点 SHALL 使用 `tokio::fs` 异步 API 检查路径状态，避免阻塞异步运行时。

#### Scenario: 异步路径检查

 WHEN validate 端点处理请求
 THEN 路径存在性检查 SHALL 使用 `tokio::fs::try_exists` 或等效异步方法
 AND 元数据读取 SHALL 使用 `tokio::fs::metadata` 而非 `std::fs::metadata`
