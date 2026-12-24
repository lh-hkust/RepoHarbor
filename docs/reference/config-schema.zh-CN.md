# 配置 JSON Schema (v4)

## 完整 Schema 示例

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "dbPath": null,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark",
    "language": "en",
    "fontSize": "medium",
    "logRetentionDays": 30,
    "logRetentionCount": 1000,
    "logAutoCleanupInterval": 300,
    "wizardCompleted": null,
    "listenPort": null,
    "autoStart": null
  },
  "rootDirectories": [
    { "id": "root-1", "path": "D:/mirrors" }
  ],
  "folderGroups": [
    { "rootId": "root-1", "path": "github" }
  ],
  "items": [
    {
      "sourceUrl": "https://github.com/octocat/Hello-World",
      "repoUrl": "https://github.com/octocat/Hello-World",
      "branch": "main",
      "sourcePath": "",
      "type": "repo",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "destinations": [
        {
          "rootId": "root-1",
          "folderGroup": "github",
          "destinationName": "octocat/Hello-World",
          "mode": "direct"
        }
      ],
      "schedule": { "cron": "0 2 * * *", "enabled": true }
    }
  ],
  "llm": {
    "model": "gpt-4o",
    "endpoint": "https://api.openai.com/v1",
    "apiFormat": "openai"
  }
}
```

## 字段说明

### 顶层字段

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `schemaVersion` | number | Schema 版本，当前为 `4`（v3 自动迁移） |
| `settings` | object | 全局设置（见下文） |
| `rootDirectories` | array | 根目录定义 |
| `folderGroups` | array | 根目录下的文件夹组定义 |
| `items` | array | 同步项（仓库、目录或 Release） |
| `llm` | object | LLM 配置（用于安全检查） |

### settings

| 字段 | 类型 | 默认值 | 说明 |
|-------|------|---------|-------------|
| `defaultProxy` | string \| null | null | Git 操作的 HTTP 代理 |
| `cacheTtlDays` | number | 7 | 缓存保留天数 |
| `dbPath` | string \| null | null | 自定义 SQLite 数据库路径 |
| `pauseTimeoutHours` | number | 24 | 暂停的同步自动过期的小时数 |
| `gitPath` | string \| null | null | 自定义 git 可执行文件路径 |
| `theme` | string \| null | null | `light` 或 `dark` |
| `language` | string \| null | null | `en` 或 `zh` |
| `fontSize` | string \| null | null | `small` / `medium` / `large` |
| `logRetentionDays` | number | 30 | 自动删除超过此天数的任务记录 |
| `logRetentionCount` | number | 1000 | 保留的最大任务记录数 |
| `logAutoCleanupInterval` | number | 300 | 自动清理间隔（秒） |
| `wizardCompleted` | string \| null | null | 设置向导完成时间戳 |
| `listenPort` | number \| null | null | 服务器监听端口（默认：8427） |
| `autoStart` | boolean \| null | null | 系统启动时自动启动 |

### rootDirectories

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `id` | string | 唯一的根目录 ID |
| `path` | string | 绝对文件系统路径 |

### folderGroups

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `rootId` | string | 父根目录 ID |
| `path` | string | 相对于根目录的子文件夹路径（不能包含 `.` 或 `..` 段） |

### items

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `sourceUrl` | string | 源 URL（GitHub 仓库或 tree/branch/path URL） |
| `repoUrl` | string | 基础仓库 URL；导入时按该值与仓库 URL 精确匹配，把同步项链接到对应仓库，使按仓库过滤的任务历史能查到它 |
| `branch` | string | 分支名（Release 项为空） |
| `sourcePath` | string | 仓库内的子目录路径（完整仓库则为空） |
| `type` | string | `repo`、`directory` 或 `release` |
| `mirror` | boolean | 是否以裸克隆方式镜像 |
| `proxy` | string \| null | 单项代理覆盖 |
| `excludePatterns` | string[] | 排除的 glob 模式 |
| `releaseFilter` | object \| null | Release 制品过滤器 |
| `destinations` | array | 目标定义（见下文） |
| `schedule` | object \| null | Cron 定时计划（见下文） |

### items[].destinations

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `rootId` | string | 目标根目录 ID |
| `folderGroup` | string | 目标文件夹组路径 |
| `destinationName` | string | 目标文件夹名称 |
| `mode` | string | `direct`、`copy` 或 `symlink` |

### items[].schedule

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `cron` | string | 定时同步的 Cron 表达式 |
| `enabled` | boolean | 是否启用定时计划 |

### llm

| 字段 | 类型 | 说明 |
|-------|------|-------------|
| `apiKey` | string | API 密钥（导出时不含，`skip_serializing`） |
| `model` | string \| null | LLM 模型标识符 |
| `endpoint` | string \| null | LLM API 端点 URL |
| `apiFormat` | string \| null | API 格式（如 `openai`） |

## 验证规则

- `schemaVersion` 必须为 `3` 或 `4`（v2 被拒绝）
- 目录项（`type: "directory"`）的 `sourceUrl` 必须包含 `/tree/`
- Release 项（`type: "release"`）不能有 `branch` 或 `sourcePath`
- 一个项最多只能有一个 `direct` 目标
- 目标路径在所有项中必须唯一
- 文件夹组路径不能包含 `.` 或 `..` 段
- 目标 `mode` 必须是以下之一：`direct`、`copy`、`symlink`

## v3 到 v4 迁移

v3 配置在导入时自动迁移到 v4：

- 每个 v3 项的单个目标被包装到 `destinations` 数组中
- `type` 从 `sourcePath` 和 URL 结构推断
- `llm.apiKey` 始终被丢弃
- 新字段（`logRetentionDays`、`logRetentionCount` 等）使用默认值

## LAN 配置（`lan-config.json`）

局域网访问的配置存储在独立文件 `<data_dir>/lan-config.json` 中，不属于主配置 schema，也不包含在配置导出和备份中。文件使用 `#[serde(default)]`，缺失文件或缺失字段时默认为关闭 LAN。

```json
{
  "enabled": false,
  "bind_address": null,
  "bind_all_interfaces": false,
  "bind_all_confirmed_at": null,
  "port": 8428,
  "tls": {
    "material_dir": "lan-tls",
    "cert_fingerprint_sha256": null,
    "generated_at": null,
    "not_after": null,
    "san": []
  },
  "pairing": {
    "invite_ttl_secs": 300,
    "pending_ttl_secs": 900,
    "max_concurrent_invites": 1
  },
  "session": {
    "absolute_ttl_secs": 604800,
    "renewal_allowed": false
  },
  "rate_limit": {
    "unauthenticated_per_minute_per_ip": 30,
    "pairing_redeem_per_minute_per_ip": 5,
    "pairing_status_per_minute_per_ip": 30,
    "global_per_minute": 120,
    "backoff_max_secs": 30
  }
}
```

### 校验规则

- `enabled` 默认 `false`。显式设为 `true` 后跨进程重启保持。
- `bind_address` 必须是非 loopback、非 link-local、非 multicast、非 unspecified 的 IP 字面量，且不带 zone id。
- `port` 不得为 0，不得等于 `8427`。
- `bind_all_interfaces=true` 要求 `bind_all_confirmed_at` 存在。
- `tls.material_dir` 必须为 `"lan-tls"`（唯一支持的值；恢复出厂设置只删除 `<data_dir>/lan-tls`）。
- `rate_limit.global_per_minute` 不得小于任一每 IP 限速。
- `rate_limit.backoff_max_secs` 必须在 1–30 范围内。
- `session.renewal_allowed` 必须为 `false`。

非法配置失败关闭：LAN 监听器不启动，本机端口 8427 不受影响。
