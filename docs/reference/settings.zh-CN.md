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
| `collection_removal_behavior` | `remove_only` | 移出船队时的默认行为（设置 → 常规 → 船队）：`remove_only` 仅移出成员关系；`ask` 每次移出前询问，提供「仅移出」与「查看删除选项」两条显式路径。移出永不删除仓库、同步项或文件（设计 D8/INV-RC-5）——删除仓库永远是独立的显式操作。不随配置导出；全量导入后回落默认值 |
| `collection_panel_visible` | `true` | 在仓库页显示船队面板。隐藏仅影响该页面；船队中心页与侧边栏导航入口保持可用。不随配置导出；全量导入后回落默认值 |
| `collection_filter_recursive` | `true` | 点击船队（仓库页面板或船队中心页）筛选时是否包含子船队；`false` 仅列出该船队的直属成员。不随配置导出；全量导入后回落默认值 |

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

## 船队

**常规**标签页的**船队**区块承载上文三个 `collection_*` 设置项。每个控件即时保存——无需「全部保存」——仓库页的船队面板、船队中心页与船队筛选都会实时读取，修改后无需重新加载即可生效。功能本身见[管理船队](../how-to/manage-collections.zh-CN.md)。

- **不随配置导出：**船队树、成员关系以及三个船队设置项都不在配置导出的内容里。全量导入会重建仓库表，从而清空全部成员关系（船队树本身保留），并使三个设置项回落默认值；增量导入不会改动这三个设置项。
- **恢复出厂设置会删除船队：**恢复出厂设置会删除全部船队及其成员关系，三个设置项回到默认值。

## 局域网访问配置

局域网访问有独立的配置文件 `<data_dir>/lan-config.json`，**不进 `Settings`**——`Settings` 是扁平的字符串映射模型，LAN 配置是嵌套 JSON。`lan-config.json` 也不包含在配置导出和 `config-backup.json` 中。

### 字段与默认值

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | 布尔 | `false` | 是否开启 LAN 访问。显式启用后跨进程重启保持为 `true`。启动失败不改写此值。 |
| `bind_address` | 字符串 \| null | `null` | 绑定网卡的 IP 字面量（如 `192.168.1.5`）。`enabled` 为 `true` 且 `bind_all_interfaces` 为 `false` 时必填。 |
| `bind_all_interfaces` | 布尔 | `false` | 绑定全部网卡。需要 `bind_all_confirmed_at`。 |
| `bind_all_confirmed_at` | 字符串（ISO-8601）\| null | `null` | owner 确认绑定全部网卡的时间。缺失表示未确认。 |
| `port` | 整数 | `8428` | LAN 监听端口。不得等于 8427。冲突失败关闭。 |
| `tls.material_dir` | 字符串 | `"lan-tls"` | CA 与服务器证书目录，相对 `<data_dir>`。只接受默认值 `lan-tls`。 |
| `tls.cert_fingerprint_sha256` | 字符串 \| null | `null` | 服务器证书的 SHA-256，签发时记录。 |
| `tls.generated_at` | 字符串（ISO-8601）\| null | `null` | 当前证书签发时间。 |
| `tls.not_after` | 字符串（ISO-8601）\| null | `null` | 当前证书到期时间。 |
| `tls.san` | 数组 | `[]` | 签发时的 SAN 条目。每项为 `{"type":"ip"|"dns","value":"..."}`。 |
| `pairing.invite_ttl_secs` | 整数 | `300` | 邀请码可兑换时长（秒）。 |
| `pairing.pending_ttl_secs` | 整数 | `900` | 未取走的配对记录保留时长（秒）。 |
| `pairing.max_concurrent_invites` | 整数 | `1` | 同时有效的邀请码上限。 |
| `session.absolute_ttl_secs` | 整数 | `604800` | 会话绝对生存期（7 天）。会话不续期。 |
| `session.renewal_allowed` | 布尔 | `false` | 必须为 `false`。会话不续期。 |
| `rate_limit.unauthenticated_per_minute_per_ip` | 整数 | `30` | 未认证非公开请求的每 IP 每分钟限速。 |
| `rate_limit.pairing_redeem_per_minute_per_ip` | 整数 | `5` | `POST /lan/pairing/redeem` 的每 IP 每分钟限速。 |
| `rate_limit.pairing_status_per_minute_per_ip` | 整数 | `30` | `POST /lan/pairing/status` 的每 IP 每分钟限速。 |
| `rate_limit.global_per_minute` | 整数 | `120` | 全部限速请求的全局每分钟上限。不得小于任一每 IP 限速。 |
| `rate_limit.backoff_max_secs` | 整数 | `30` | 失败 IP 的最大退避秒数。范围 1–30。不做长时锁定。 |

### 校验规则

非法配置失败关闭：LAN 不启动，`8427` 不受影响。以下情况被拒绝：

- `bind_address` 为 loopback、link-local IPv6（`fe80::/10`）、link-local IPv4（`169.254.0.0/16`）、multicast、unspecified（`0.0.0.0` 或 `::`）、broadcast 或带 zone id。
- `port` 为 0 或等于 8427。
- `bind_all_interfaces` 为 `true` 但 `bind_all_confirmed_at` 缺失。
- `global_per_minute` 小于任一每 IP 限速。
- `backoff_max_secs` 不在 1–30 范围内。
- `session.renewal_allowed` 为 `true`。
- `tls.material_dir` 不为 `"lan-tls"`。

### CLI 与环境变量

- `--lan-access=on` — 启用 LAN 并在本次启动时开始监听。需要 `--lan-bind <addr>` 或 `--lan-bind-all` 加 `--lan-bind-all-confirm`（二者互斥）。
- `--lan-access=off` — 停用 LAN：把 `enabled` 写为 `false` 并作废全部会话。跨进程重启保持关闭。
- `--lan-bind <addr>` — 设置绑定地址。
- `--lan-port <port>` — 设置 LAN 端口。
- `--lan-bind-all` — 绑定全部网卡（需要 `--lan-bind-all-confirm`）。
- `REPOHARBOR_LAN_ACCESS=off` — 仅在本次进程运行期间强制关闭 LAN。**不改写** `lan-config.json`；下次不带该变量启动时按持久化配置自动恢复。该变量生效时 `POST /api/lan/enable` 返回 `409 forced_off_by_env`。

### 生命周期行为

- **宿主暂停之后**：LAN 停止并作废全部会话。恢复后 LAN **不自动重启**——owner 需显式重新启用。
- **重启之后**（`POST /api/settings/restart` 或正常重启）：`enabled` 为 `true` 时 LAN **自动恢复**。已配对设备**无需重新配对**——会话在重启后仍然有效。
- **恢复出厂设置之后**：所有 LAN 物料被删除。LAN 完全关闭。owner 需重新配置并从头启用。
