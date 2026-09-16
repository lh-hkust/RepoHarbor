# 配置 JSON Schema (v4+)

## 完整 Schema 示例

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark",
    "language": "en",
    "fontSize": "medium"
  },
  "docks": [
    {
      "id": "dock-1",
      "name": "Main Harbor",
      "rootPath": "D:/mirrors",
      "namingStrategy": "{owner}/{repo}",
      "defaultProxy": null,
      "defaultSyncFrequency": null
    }
  ],
  "repositories": [
    {
      "id": "repo-1",
      "url": "https://github.com/octocat/Hello-World",
      "owner": "octocat",
      "repo": "Hello-World"
    }
  ],
  "dockRepositories": [
    { "dockId": "dock-1", "repoId": "repo-1" }
  ],
  "syncItems": [
    {
      "repoId": "repo-1",
      "dockId": "dock-1",
      "itemType": "repo",
      "branch": "main",
      "sourcePath": "",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "localPathOverride": null,
      "syncFrequency": null
    }
  ],
  "llm": {
    "model": "gpt-4o"
  }
}
```

## 字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `schemaVersion` | number | Schema 版本，当前为 4 |
| `settings.defaultProxy` | string \| null | Git 操作的 HTTP 代理 |
| `settings.cacheTtlDays` | number | 缓存保留天数 |
| `settings.pauseTimeoutHours` | number | 暂停同步自动过期的小时数 |
| `settings.gitPath` | string \| null | 自定义 git 路径 |
| `settings.theme` | string | `light` 或 `dark` |
| `settings.language` | string | `en` 或 `zh` |
| `settings.fontSize` | string | `small` / `medium` / `large` |
| `docks[].id` | string | 渡口 ID |
| `docks[].name` | string | 渡口名称 |
| `docks[].rootPath` | string | 根路径 |
| `docks[].namingStrategy` | string | 命名策略 |
| `docks[].defaultProxy` | string \| null | 渡口级代理 |
| `docks[].defaultSyncFrequency` | string \| null | 默认同步频率 |
| `repositories[].id` | string | 仓库 ID |
| `repositories[].url` | string | GitHub URL |
| `repositories[].owner` | string | 仓库 owner |
| `repositories[].repo` | string | 仓库名 |
| `syncItems[].repoId` | string | 关联仓库 ID |
| `syncItems[].dockId` | string | 关联渡口 ID |
| `syncItems[].itemType` | string | `repo` 或 `release` |
| `syncItems[].branch` | string | 分支 |
| `syncItems[].mirror` | boolean | 镜像模式 |
| `syncItems[].proxy` | string \| null | 逐项代理 |
| `syncItems[].excludePatterns` | string[] | 排除规则 |
| `syncItems[].releaseFilter` | object \| null | 制品过滤 |
| `syncItems[].localPathOverride` | string \| null | 本地路径覆盖 |
| `syncItems[].syncFrequency` | string \| null | 同步频率 |
| `llm.model` | string | LLM 模型标识 |

## v3 → v4 迁移

v3 配置会自动迁移：
- `rootId` / `folderGroup` / `destinationName` 通过 root_directories → docks 迁移映射到渡口
- `llm.apiKey` 始终被丢弃
- Release 项导出干净（无 `branch` / `source_path`）
