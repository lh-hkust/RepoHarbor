# filesystem-canonical Specification

## Purpose
TBD - created by archiving change filesystem-path-guard. Update Purpose after archive.

## Requirements

### Requirement: canonical 端点接受 dock_id 参数

`GET /api/fs/canonical` 端点 SHALL 接受 `dock_id`（查询参数，必填）和 `path`（查询参数，必填）两个参数。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常获取规范路径

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/data/dock1/sub`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<canonical_path>"}`
 AND 在 Windows 上 SHALL 去除 `\\?\` 前缀

#### Scenario: 缺少 dock_id 参数

 WHEN 客户端发送 `GET /api/fs/canonical?path=/data/dock1/sub`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/etc/passwd`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

#### Scenario: 路径不存在

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/data/dock1/nonexistent`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在

### Requirement: canonical 端点使用异步文件系统操作

`canonical` 端点 SHALL 使用异步文件系统 API 获取规范路径，避免阻塞异步运行时。

#### Scenario: 异步规范化

 WHEN canonical 端点处理请求
 THEN 路径规范化 SHALL 使用异步文件系统方法而非 `std::fs::canonicalize`
