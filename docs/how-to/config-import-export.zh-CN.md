# 配置导入导出

## 导出配置

```bash
curl http://localhost:8427/api/config/export -o config.json
```

或在设置页点击 **导出配置**。

> 🔒 `llm_api_key` 始终被排除在导出之外，确保安全。

> 🔒 平台账号同样不随配置导出或导入：账号及其令牌、为它们同步的 star 列表与 watch 列表都不在配置之内。恢复出厂设置会删除全部账号、令牌及列表；恢复前写出的备份文件（数据目录下的 `factory-reset-backup-<时间戳>.json`）也不包含它们，之后需要重新添加账号。

## 导入配置

```bash
curl -X POST http://localhost:8427/api/config/import \
  -H "Content-Type: application/json" \
  -d '{"json": "..."}'
```

或在设置页点击 **导入配置**，粘贴 JSON。

## v3 → v4 迁移

v3 配置会自动迁移到 v4+：
- `rootId` / `folderGroup` / `destinationName` 通过 root_directories → docks 迁移映射到渡口
- `llm.apiKey` 始终被丢弃
- Release 项导出干净（无 `branch` / `source_path`）

## 配置格式

详见 [配置 Schema 参考](../reference/config-schema.zh-CN.md)。
