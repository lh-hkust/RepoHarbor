## Purpose:

filesystem 系统级操作端点：为 dock 创建/编辑场景提供不受 dock 边界约束的文件系统操作能力，包括浏览目录、验证路径状态、获取规范路径、创建目录。供前端 FolderPickerModal 和 SettingsView 在 dock 不存在或 root_path 正在被选择时使用。

## ADDED Requirements

### Requirement: system-browse 端点

`GET /api/fs/system-browse` 端点 SHALL 接受 `path`（查询参数，必填），列出该目录下的内容。此端点不进行 dock 路径校验。

#### Scenario: 正常浏览目录

 WHEN 客户端发送 `GET /api/fs/system-browse?path=C:\data`（或 Unix 路径 `/data`）
 THEN 响应 SHALL 返回 HTTP 200，响应体为该目录下的条目列表
 AND 每个条目 SHALL 包含 `name` 和 `is_dir` 字段

#### Scenario: 路径不存在

 WHEN 客户端发送 `GET /api/fs/system-browse?path=/nonexistent`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

#### Scenario: 路径是文件不是目录

 WHEN 客户端发送 `GET /api/fs/system-browse?path=/some/file.txt`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

#### Scenario: 缺少 path 参数

 WHEN 客户端发送 `GET /api/fs/system-browse`，未提供 `path`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 path 必填

#### Scenario: 异步读取目录

 WHEN system-browse 端点处理请求
 THEN 目录读取 SHALL 使用 `tokio::fs::read_dir` 而非 `std::fs::read_dir`

### Requirement: system-validate 端点

`POST /api/fs/system-validate` 端点 SHALL 接受 JSON 请求体 `{"path":"xxx"}`，返回路径的验证状态。此端点不进行 dock 路径校验。

#### Scenario: 验证存在的目录

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/data/dock1"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":true,"is_readable":true}`

#### Scenario: 验证不存在的路径

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/nonexistent"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":false,"is_dir":false,"is_readable":false}`

#### Scenario: 验证文件路径

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/some/file.txt"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":false,"is_readable":true}`

#### Scenario: 异步路径检查

 WHEN system-validate 端点处理请求
 THEN 路径存在性检查 SHALL 使用 `tokio::fs::try_exists` 或等效异步方法
 AND 元数据读取 SHALL 使用 `tokio::fs::metadata`

### Requirement: system-canonical 端点

`GET /api/fs/system-canonical` 端点 SHALL 接受 `path`（查询参数，必填），返回规范路径。此端点不进行 dock 路径校验。

#### Scenario: 正常获取规范路径

 WHEN 客户端发送 `GET /api/fs/system-canonical?path=/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<canonical_path>"}`
 AND 在 Windows 上 SHALL 去除 `\\?\` 和 `\\?\UNC\` 前缀

#### Scenario: 路径不存在时回退

 WHEN 客户端发送 `GET /api/fs/system-canonical?path=/data/new/path`，路径不存在
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<normalized_path>"}`
 AND 规范化 SHALL 使用 `normalize_path` 解析 `.` 和 `..` 组件

#### Scenario: 缺少 path 参数

 WHEN 客户端发送 `GET /api/fs/system-canonical`，未提供 `path`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 path 必填

### Requirement: system-mkdir 端点

`POST /api/fs/system-mkdir` 端点 SHALL 接受 JSON 请求体 `{"path":"xxx"}`，创建目录。此端点不进行 dock 路径校验。

#### Scenario: 正常创建目录

 WHEN 客户端发送 `POST /api/fs/system-mkdir`，body 为 `{"path":"/data/new/sub"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"created"}`
 AND 目录 SHALL 被递归创建

#### Scenario: 目录已存在

 WHEN 客户端发送 `POST /api/fs/system-mkdir`，body 为 `{"path":"/data/existing"}`，路径已存在且为目录
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"exists"}`

#### Scenario: 路径已存在但不是目录

 WHEN 客户端发送 `POST /api/fs/system-mkdir`，body 为 `{"path":"/data/file"}`，路径已存在但不是目录
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径已存在但不是目录

#### Scenario: 异步创建目录

 WHEN system-mkdir 端点处理请求
 THEN 目录创建 SHALL 使用 `tokio::fs::create_dir_all`
