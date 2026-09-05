# filesystem-path-validation Specification

## Purpose
TBD - created by archiving change filesystem-path-guard. Update Purpose after archive.

## Requirements

### Requirement: 路径边界校验函数

系统 SHALL 提供一个路径校验函数，接受 `dock_id` 和 `raw_path` 两个参数，执行以下校验逻辑：

1. 校验 `raw_path` 非空且为绝对路径
2. 根据 `dock_id` 查询 dock 的 `root_path`
3. 将 `raw_path` 规范化（解析 `.` 和 `..` 组件）
4. 对比规范化后的路径与 dock `root_path`，判断是否为 `root_path` 的子路径或自身
5. 若路径不在 `root_path` 子树内，返回校验失败

系统 SHALL 复用 `crates/core/src/paths.rs` 中的 `is_path_descendant` 和 `normalize_path` 函数实现路径校验。`is_path_descendant` SHALL 在比对前去除 Windows `\\?\` 和 `\\?\UNC\` 前缀，并在 Windows 上做大小写不敏感比对。

#### Scenario: 子路径校验通过

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1/sub/dir`
 THEN 校验 SHALL 返回成功，规范化路径为 `/data/dock1/sub/dir`

#### Scenario: dock root 自身校验通过

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1`
 THEN 校验 SHALL 返回成功，规范化路径为 `/data/dock1`

#### Scenario: 路径遍历攻击被拒绝

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1/../../../etc/passwd`
 THEN 校验 SHALL 返回失败，规范化后路径 `/etc/passwd` 不在 `/data/dock1` 子树内

#### Scenario: 绝对路径越界被拒绝

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/etc/passwd`
 THEN 校验 SHALL 返回失败，路径不在 dock root_path 子树内

#### Scenario: 不存在的 dock_id

 WHEN 调用路径校验函数，`dock_id` 为数据库中不存在的 ID
 THEN 校验 SHALL 返回失败，错误信息为 dock 不存在

#### Scenario: 空路径被拒绝

 WHEN 调用路径校验函数，`raw_path` 为空字符串
 THEN 校验 SHALL 返回失败，错误信息为路径不能为空

#### Scenario: 相对路径被拒绝

 WHEN 调用路径校验函数，`raw_path` 为相对路径（如 `sub/dir`，不以 `/` 或盘符开头）
 THEN 校验 SHALL 返回失败，错误信息为路径必须为绝对路径

#### Scenario: Windows 前缀 mismatch 不影响校验

 WHEN 在 Windows 上，dock root_path 为 `C:\data\dock1`（存在，canonicalize 返回 `\\?\C:\data\dock1`），`raw_path` 为 `C:\data\dock1\newdir`（不存在，normalize_path 返回 `C:\data\dock1\newdir`）
 THEN 校验 SHALL 返回成功，因为去除 `\\?\` 前缀后路径匹配

#### Scenario: Windows 大小写不敏感

 WHEN 在 Windows 上，dock root_path 为 `C:\Data\Dock1`，`raw_path` 为 `c:\data\dock1\sub`
 THEN 校验 SHALL 返回成功，因为 Windows 文件系统大小写不敏感

### Requirement: 路径校验失败响应

当路径校验失败时，API 端点 SHALL 返回 `403 Forbidden` 状态码，响应体包含 `error` 和 `category` 字段，但不泄露被拒绝路径是否存在。

#### Scenario: 越界访问返回 403

 WHEN 客户端请求 filesystem 端点，路径校验失败
 THEN 响应 SHALL 返回 HTTP 403，响应体为 `{"error": "Path is outside dock root", "category": "forbidden"}`
 AND 响应 SHALL NOT 在错误信息中包含被拒绝的路径内容

### Requirement: 符号链接逃逸防护

路径校验函数 SHALL 在路径校验时检测符号链接逃逸：如果规范化后的路径通过符号链接指向 dock root_path 之外的路径，校验 SHALL 失败。

#### Scenario: 符号链接逃逸被拒绝

 WHEN dock root_path 为 `/data/dock1`，`/data/dock1/link` 是指向 `/etc` 的符号链接，`raw_path` 为 `/data/dock1/link/passwd`
 THEN 路径校验 SHALL 失败，因为 `canonicalize` 后的路径 `/etc/passwd` 不在 `/data/dock1` 子树内

### Requirement: 异步路径校验

路径校验函数 SHALL 使用 `tokio::task::spawn_blocking` 包装 `is_path_descendant` 调用，避免阻塞异步运行时。

#### Scenario: 非阻塞路径校验

 WHEN 路径校验函数在异步 handler 中被调用
 THEN `is_path_descendant` 的阻塞 I/O 调用 SHALL 通过 `spawn_blocking` 在阻塞线程池执行
