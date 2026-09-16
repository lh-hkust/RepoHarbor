# 高级同步选项

配置排除规则、本地路径覆盖和逐项代理，精细控制同步行为。

## Glob 排除规则

排除匹配模式的文件，避免同步不需要的文件：

```
PATCH /api/sync-items/:id
Body: { "exclude_patterns": ["*.tmp", ".git/*", "node_modules"] }
```

支持的 Glob 模式：

| 模式 | 匹配 |
|------|------|
| `*.tmp` | 所有 `.tmp` 后缀文件 |
| `.git/*` | `.git` 目录下的一级文件 |
| `node_modules` | 名为 `node_modules` 的文件或目录 |
| `**/test/**` | 任意层级的 `test` 目录内容 |

> 排除规则在文件比较阶段生效，被排除的文件不会触发删除或新增。

## 本地路径覆盖

为同步项指定自定义目标路径，绕过渡口的命名策略：

```
PATCH /api/sync-items/:id
Body: { "local_path_override": "D:/custom/path" }
```

- 设置后，该同步项的文件同步到 `local_path_override` 指定的路径
- 清空 `local_path_override`（设为 `null`）恢复使用渡口命名策略
- 路径覆盖不影响其他同步项

## 逐项 HTTP 代理

为单个同步项配置代理，不影响其他项：

```
PATCH /api/sync-items/:id
Body: { "proxy": "http://127.0.0.1:7890" }
```

- 未设置时使用渡口的 `default_proxy`
- 渡口也未设置时使用全局 `default_proxy`
- 清空 `proxy`（设为 `null`）回退到渡口/全局代理

## 代理优先级

同步时代理按以下优先级生效：

1. 同步项 `proxy`（最高）
2. 渡口 `default_proxy`
3. 全局 `default_proxy`（最低）

## 相关文档

- [API 参考](../reference/api.zh-CN.md) — 同步项更新接口
- [配置 Schema](../reference/config-schema.zh-CN.md) — `excludePatterns`、`localPathOverride` 字段说明
- [故障排查](troubleshooting.zh-CN.md) — 代理和网络错误排查
