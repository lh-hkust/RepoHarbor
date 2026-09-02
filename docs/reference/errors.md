# 错误分类与同步异常

## 错误分类

| 分类 | HTTP 状态码 | 说明 |
|------|------------|------|
| `validation` | 400 | 输入或路径无效 |
| `not_found` | 404 | 资源未找到 |
| `conflict` | 409 | 冲突（如重复目标、正在同步） |
| `network` | 502 | Git 网络错误 |
| `auth` | 401 | 认证失败 |
| `git_error` | 502 | Git 操作失败 |
| `api_rate_limit` | 429 | GitHub API 限流 |
| `database` | 500 | 数据库错误 |

## 同步异常

当 `detect_exceptions` 发现问题时，预览响应包含 `exceptions` 数组：

| 类型 | 说明 |
|------|------|
| `MassDeletion` | 删除比例超过总文件数的 50% |
| `LicenseTypeChange` | LICENSE 文件类型变更（Warning 或 Critical 严重级别） |
| `SourceUnavailable` | 源仓库不可达 |

如果存在异常，预览任务以异常详情完成，通过 `task_completed` SSE 事件推送。用户可查看后决定是否继续执行。

## 409 冲突场景

- 对正在同步的项再次发起同步：`{ "error": "正在同步中", "category": "conflict" }`
- 渡口迁移进行中发起同步：`{ "error": "Dock migration in progress", "category": "conflict" }`
