# 故障排查与常见问题

## 错误类别

| 类别 | HTTP 状态码 | 说明 | 排查方法 |
|------|------------|------|---------|
| `validation` | 400 | 无效输入或路径 | 检查请求参数和路径格式 |
| `not_found` | 404 | 资源未找到 | 验证 ID 是否正确 |
| `forbidden` | 403 | 访问被禁止 | 检查用户权限 |
| `conflict` | 409 | 冲突 | 等待进行中的同步完成 |
| `auth` | 401 | 认证失败 | 检查 Git 凭证（SSH 密钥或令牌） |
| `network` | 502 | Git 网络错误 | 检查网络连接和代理设置 |
| `git_error` | 502 | Git 操作失败 | 检查 `cargo run` 终端输出 |
| `api_rate_limit` | 429 | GitHub API 速率限制 | 等待限制重置或使用令牌 |
| `quota` | 507 | 磁盘空间不足 | 释放磁盘空间后重试 |
| `server` | 500 | 内部服务器错误 | 检查服务器日志获取详情 |
| `database` | 500 | 数据库错误 | 检查磁盘空间和数据库文件 |

## 同步异常

以下异常可能在同步过程中被检测到：

| 类型 | 说明 | 操作 |
|------|------|---------|
| `MassDeletion` | 删除比例超过总文件数的 50% | 查看删除列表，然后强制同步或跳过 |
| `LicenseTypeChange` | LICENSE 文件类型已变更 | 确认许可证变更是否符合预期 |
| `SourceUnavailable` | 源仓库不可达 | 检查网络和仓库是否存在 |

如果存在异常，预览任务会带着异常详情完成，通过 `task_completed` SSE 事件推送。用户可以查看并决定是否继续。

## 常见问题

### 同步显示 "Sync in progress"（409）

同一个同步项不能并发同步。等待当前任务完成或通过 `POST /api/tasks/:id/cancel` 取消。

### 私有仓库无法同步

确保本地 Git 已通过认证（SSH 密钥或凭证助手）。RepoHarbor 不存储令牌。

### 调度器不工作

1. 检查 `scheduler_enabled` 是否为 `true`
2. 检查 dock 级别的 `scheduler_enabled`
3. 检查同步项的 `sync_frequency` 是否已设置

### Release 资产校验和不匹配

选择处理方式：
- `overwrite` — 覆盖本地文件
- `keep_existing` — 保留本地文件
- `skip_mismatched` — 跳过不匹配的文件（默认）
