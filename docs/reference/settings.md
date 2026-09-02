# 设置项参考

## 设置项

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| `default_proxy` | 无 | Git 操作的 HTTP 代理（如 `http://127.0.0.1:7890`） |
| `cache_ttl_days` | 7 | 缓存保留天数 |
| `pause_timeout_hours` | 24 | 暂停同步自动过期的小时数 |
| `git_path` | 无 | 自定义 git 可执行程序路径（不设则用 `PATH`） |
| `theme` | 跟随系统 | `light` 或 `dark` |
| `language` | en | 界面语言：`en`（英文）或 `zh`（中文） |
| `font_size` | medium | 字体大小：`small` / `medium` / `large` |
| `scheduler_enabled` | true | 是否启用同步调度器 |
| `log_retention_days` | 30 | 自动删除超过此天数的同步任务记录 |
| `log_retention_count` | 1000 | 最多保留的同步任务记录数 |
| `llm_api_key` | 无 | LLM 安全检查的 API 密钥（永不导出） |
| `llm_model` | 无 | LLM 模型标识 |
| `scheduled_checksum_action` | skip_mismatched | 定时调度 Release 同步的默认校验和不匹配处理策略：`overwrite`、`keep_existing` 或 `skip_mismatched` |

## 数据位置

| 平台 | 数据库 | 缓存 |
|------|--------|------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

## 设置 API

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |
