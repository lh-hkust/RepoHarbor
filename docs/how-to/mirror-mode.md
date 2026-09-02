# 镜像模式

镜像模式使目标目录成为源的精确副本——源中不存在的文件会被删除。

## 启用镜像模式

通过 API 更新同步项：

```bash
curl -X PATCH http://localhost:8080/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"mirror": true}'
```

## 安全机制

- 每次同步前逐文件预览，确认后才写入
- `.git`、`.DS_Store`、`node_modules` 永远不被同步修改
- 删除渡口只移除配置，可选删除托管文件
- RepoHarbor 永不删除无关的本地文件

## 关闭镜像模式

设置 `mirror: false` 即可。关闭后本地额外文件会被保留。

## 注意事项

> ⚠️ 镜像模式会删除目标中来源不存在的文件。首次启用时请仔细检查预览中的删除列表。
