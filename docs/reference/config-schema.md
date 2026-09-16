# Configuration JSON Schema (v4+)

## Full Schema Example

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

## Field Descriptions

| Field | Type | Description |
|-------|------|-------------|
| `schemaVersion` | number | Schema version, currently 4 |
| `settings.defaultProxy` | string \| null | HTTP proxy for Git operations |
| `settings.cacheTtlDays` | number | Cache retention period in days |
| `settings.pauseTimeoutHours` | number | Number of hours before a paused sync auto-expires |
| `settings.gitPath` | string \| null | Custom git executable path |
| `settings.theme` | string | `light` or `dark` |
| `settings.language` | string | `en` or `zh` |
| `settings.fontSize` | string | `small` / `medium` / `large` |
| `docks[].id` | string | Dock ID |
| `docks[].name` | string | Dock name |
| `docks[].rootPath` | string | Root path |
| `docks[].namingStrategy` | string | Naming strategy |
| `docks[].defaultProxy` | string \| null | Dock-level proxy |
| `docks[].defaultSyncFrequency` | string \| null | Default sync frequency |
| `repositories[].id` | string | Repository ID |
| `repositories[].url` | string | GitHub URL |
| `repositories[].owner` | string | Repository owner |
| `repositories[].repo` | string | Repository name |
| `syncItems[].repoId` | string | Associated repository ID |
| `syncItems[].dockId` | string | Associated dock ID |
| `syncItems[].itemType` | string | `repo` or `release` |
| `syncItems[].branch` | string | Branch |
| `syncItems[].mirror` | boolean | Mirror mode |
| `syncItems[].proxy` | string \| null | Per-item proxy |
| `syncItems[].excludePatterns` | string[] | Exclude patterns |
| `syncItems[].releaseFilter` | object \| null | Release artifact filter |
| `syncItems[].localPathOverride` | string \| null | Local path override |
| `syncItems[].syncFrequency` | string \| null | Sync frequency |
| `llm.model` | string | LLM model identifier |

## v3 → v4 Migration

v3 configurations are automatically migrated:
- `rootId` / `folderGroup` / `destinationName` are mapped to docks via the root_directories → docks migration mapping
- `llm.apiKey` is always discarded
- Release items are exported cleanly (no `branch` / `source_path`)
