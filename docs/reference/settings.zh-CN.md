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

以下特性标志字段为运行时功能开关系统规划内容（详见 [产品决策摘要](../explanation/product-decisions.md)）：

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

## 平台令牌

**同步**标签为每个平台提供了一个平台令牌输入框。平台令牌是 RepoHarbor 自身调用平台 API 时使用的凭据——用于镜像仓库、检查 Release 或分类仓库。它与下方的账号令牌互相独立，不能互相代替。

- **先校验再保存：**令牌输入框有令牌时，点击**验证**会先调用 `POST /api/platforms/:platform/verify` 校验令牌，不先存库。只有平台接受令牌后才通过 `PUT /api/platforms/:platform/token` 保存。无效令牌不会写入存储。输入框为空时，**验证**校验已存储的令牌。
- **失败提示：**校验失败时显示的文案与账号路由使用相同的错误码映射（`account_invalid_token`、`account_insufficient_permissions`、`account_rate_limited`、`account_upstream_unavailable`、`account_timeout`），与账号区块的文案一致。令牌无效或权限不足时清空输入框；连接类失败保留输入以便重试。
- **配额不变：**配额显示（`GET /api/platforms/:platform/quota`）不受影响——仍为尽力而为，不因令牌有效性而阻塞。

## 平台账号

设置页的**同步**标签在平台令牌之后有一个**账号**区块。账号是某个平台的登录名，RepoHarbor 通过它读取该登录名的星标与关注列表，以便把列表中的仓库加入渡口。添加、校验或移除账号都即时生效，不属于需要一并保存的设置。

- **所需权限：**账号的个人访问令牌至少需要该平台的 *Starring*（星标）与 *Watching*（关注）两项读取权限。
- **创建令牌：**令牌输入框提示文字旁有「创建细粒度令牌 →」外链，在新标签页打开 GitHub 的细粒度令牌创建页；其下一行灰色小字列出关键步骤——登录 GitHub、为令牌命名并设置有效期、Repository access 保持“All repositories”、在 Account permissions 中开启 Starring 与 Watching 两项读取权限、生成令牌后粘贴到此处（令牌只显示一次）。添加账号因权限不足而失败时，错误文案末尾附有同样的链接。
- **头像经服务端转发：**账号行的头像由服务端加载（`GET /api/platform-accounts/:id/avatar`）并转发到页面——与所有账号请求一样经全局代理设置——不再依赖浏览器直连平台图床。无头像或图片加载失败时，该行按 login 字符串哈希从预设色板取色，显示登录名首字母圆，回退的账号之间靠颜色区分。
- **平台与类型标签：**每个账号行的名称旁带有平台小标签（如 GitHub）与账号类型标签——个人或组织，类型来自平台的上报（GitHub `GET /user` 的 `type` 字段），作为 `account_type` 保存在账号上。
- **与平台令牌的区别：**平台令牌是 RepoHarbor 自身调用平台 API 时使用的凭据，例如用于镜像仓库、检查 Release 或分类仓库；账号的令牌只属于该登录名，只用于读取它的星标与关注列表。两者不能互相代替。
- **不随配置导出：**账号、账号的令牌以及已保存的列表都不在配置导出的内容里，因此在其他安装上导入配置不会带来任何账号。
- **恢复出厂设置会删除账号：**恢复出厂设置会删除全部账号及其令牌和列表，重置前所做的备份也不包含它们。之后如需继续使用，请重新添加账号。
