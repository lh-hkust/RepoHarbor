# 设置参考

## 设置

| 设置项 | 默认值 | 说明 |
|---------|---------|-------------|
| `default_proxy` | 无 | Git 操作的 HTTP 代理（如 `http://127.0.0.1:7890`） |
| `cache_ttl_days` | 7 | 缓存保留天数 |
| `db_path` | 无 | 自定义 SQLite 数据库路径 |
| `pause_timeout_hours` | 24 | 暂停的同步自动过期的小时数 |
| `git_path` | 无 | 自定义 git 可执行文件路径（未设置时使用 `PATH`） |
| `theme` | 系统 | `light` 或 `dark` |
| `language` | en | 界面语言：`en`（英文）或 `zh`（中文） |
| `font_size` | medium | 字体大小：`small` / `medium` / `large` |
| `log_retention_days` | 30 | 自动删除超过此天数的同步任务记录 |
| `log_retention_count` | 1000 | 保留的最大同步任务记录数 |
| `log_auto_cleanup_interval` | 300 | 自动清理间隔（秒） |
| `wizard_completed` | 无 | 设置向导完成时间戳 |
| `scheduled_checksum_action` | skip_mismatched | 定时 Release 同步的默认校验和不匹配处理策略：`overwrite`、`keep_existing` 或 `skip_mismatched` |
| `llm_api_key` | 无 | LLM 安全检查的 API 密钥（导出时不含） |
| `llm_model` | 无 | LLM 模型标识符 |
| `llm_endpoint` | 无 | LLM API 端点 URL |
| `llm_api_format` | 无 | LLM API 格式（如 `openai`） |
| `listen_port` | 8427 | 服务器监听端口 |
| `auto_start` | false | 系统启动时自动启动 |
| `api_quota_threshold` | 5 | API 配额警告阈值 |
| `disk_space_threshold_gb` | 1 | 磁盘空间警告阈值（GB） |
| `default_landing_page` | 无 | 登录后默认着陆页 |
| `runtime_config_retention_days` | 14 | 运行时配置保留天数 |

### 规划中：特性标志

以下特性标志字段为运行时功能开关系统规划内容（详见 [VOC 分析](../internal/analysis/2026-09-30-modular-features-voc-analysis.md)）：

| 设置项 | 默认值 | 说明 |
|---------|---------|-------------|
| `feature_storage_stats` | true | 存储统计看板及后台快照/缓存任务 |
| `feature_notifications` | true | 事件广播、Webhook 推送、通知持久化 |
| `feature_auto_start` | true | 操作系统自启动和系统托盘 |
| `feature_version_check` | true | 自动检查 GitHub Release 新版本 |
| `feature_csv_export` | true | 任务历史 CSV 导出按钮 |

## 数据位置

| 平台 | 数据库 | 缓存 |
|----------|----------|-------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

## 设置 API

| 方法 | 路径 | 说明 |
|--------|------|-------------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |
| `POST` | `/api/settings/restart` | 重启服务器（应用新设置） |
