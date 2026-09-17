# 错误类别与同步异常

## 错误类别

| 类别 | HTTP 状态码 | 说明 |
|----------|------------|-------------|
| `validation` | 400 | 无效输入或路径 |
| `not_found` | 404 | 资源未找到 |
| `forbidden` | 403 | 访问被禁止 |
| `conflict` | 409 | 冲突（如目标重复、同步进行中） |
| `auth` | 401 | 认证失败 |
| `network` | 502 | Git 网络错误 |
| `git_error` | 502 | Git 操作失败 |
| `api_rate_limit` | 429 | GitHub API 速率限制 |
| `quota` | 507 | 磁盘空间不足 |
| `server` | 500 | 内部服务器错误 |
| `database` | 500 | 数据库错误 |

## 同步异常

当 `detect_exceptions` 检测到问题时，预览响应会包含 `exceptions` 数组：

| 类型 | 说明 |
|------|-------------|
| `MassDeletion` | 删除比例超过总文件数的 50% |
| `LicenseTypeChange` | LICENSE 文件类型已变更（警告或严重级别） |
| `SourceUnavailable` | 源仓库不可达 |

如果存在异常，预览任务会带着异常详情完成，通过 `task_completed` SSE 事件推送。用户可以查看并决定是否继续执行。

## 409 冲突场景

- 对正在同步的项发起同步：`{ "error": "Sync in progress", "category": "conflict" }`
- 在 dock 迁移期间发起同步：`{ "error": "Dock migration in progress", "category": "conflict" }`
