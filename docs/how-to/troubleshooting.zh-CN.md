# 常见问题与故障排查

## 错误分类

| 分类 | HTTP 状态码 | 说明 | 排查方向 |
|------|------------|------|---------|
| `validation` | 400 | 输入或路径无效 | 检查请求参数和路径格式 |
| `not_found` | 404 | 资源未找到 | 确认 ID 是否正确 |
| `conflict` | 409 | 冲突 | 等待正在进行的同步完成 |
| `network` | 502 | Git 网络错误 | 检查网络连接和代理设置 |
| `auth` | 401 | 认证失败 | 检查 Git 凭据（SSH 密钥或 token） |
| `git_error` | 502 | Git 操作失败 | 查看 `cargo run` 终端输出 |
| `api_rate_limit` | 429 | GitHub API 限流 | 等待限制重置或使用 token |
| `database` | 500 | 数据库错误 | 检查磁盘空间和数据库文件 |

## 同步异常

同步过程中可能检测到以下异常：

| 类型 | 说明 | 处理方式 |
|------|------|---------|
| `MassDeletion` | 删除比例超过总文件数的 50% | 查看删除列表，确认后强制同步或跳过 |
| `LicenseTypeChange` | LICENSE 文件类型变更 | 确认协议变更是否符合预期 |
| `SourceUnavailable` | 源仓库不可达 | 检查网络和仓库是否存在 |

如果存在异常，预览任务以异常详情完成，通过 `task_completed` SSE 事件推送。用户可查看后决定是否继续执行。

## 常见问题

### 同步提示 "正在同步中" (409)

同一同步项不能并发同步。等待当前任务完成或通过 `POST /api/tasks/:id/cancel` 取消。

### 私有仓库无法同步

确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储 token。

### 调度器不工作

1. 检查 `scheduler_enabled` 是否为 `true`
2. 检查渡口级 `scheduler_enabled`
3. 检查同步项的 `sync_frequency` 是否已设置

### Release 资产校验和不匹配

选择处理方式：
- `overwrite` — 覆盖本地文件
- `keep_existing` — 保留本地文件
- `skip_mismatched` — 跳过不匹配的文件（默认）
