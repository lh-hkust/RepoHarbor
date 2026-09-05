# filesystem-browse Specification

## Purpose
TBD - created by archiving change filesystem-path-guard. Update Purpose after archive.

## Requirements

### Requirement: browse 端点接受 dock_id 参数

`GET /api/fs/browse` 端点 SHALL 接受 `dock_id`（查询参数，必填）和 `path`（查询参数，必填）两个参数。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常浏览 dock 子目录

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1/sub`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为该目录下的条目列表
 AND 每个条目 SHALL 包含 `name`（文件名）和 `is_dir`（是否为目录）字段

#### Scenario: 浏览 dock root 目录

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为 root_path 目录下的条目列表

#### Scenario: 缺少 dock_id 参数

 WHEN 客户端发送 `GET /api/fs/browse?path=/data/dock1/sub`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/etc`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

#### Scenario: 浏览不存在的子路径

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1/nonexistent`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

### Requirement: browse 端点使用异步文件系统操作

`browse` 端点 SHALL 使用 `tokio::fs` 异步 API 读取目录内容，避免阻塞异步运行时。

#### Scenario: 异步读取目录

 WHEN browse 端点处理请求
 THEN 目录读取 SHALL 使用 `tokio::fs::read_dir` 而非 `std::fs::read_dir`
