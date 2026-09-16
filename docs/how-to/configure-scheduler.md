# 配置定时调度

后台调度器自动按设定的频率同步仓库。

## 全局开关

通过 API 或设置页控制：

```bash
# 查看调度器状态
curl http://localhost:8427/api/scheduler/status

# 开启/关闭
curl -X POST http://localhost:8427/api/scheduler/toggle \
  -H "Content-Type: application/json" \
  -d '{"enabled": true}'
```

## 逐项频率

为每个同步项设置同步频率：
- 支持格式：`1d`、`12h`、`30m`、`1h30m`
- 最小间隔 1 分钟
- 轮询周期 60 秒

```bash
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"sync_frequency": "1h30m"}'
```

## 渡口级开关

每个渡口可独立暂停所有定时同步：

```bash
curl -X PATCH http://localhost:8427/api/docks/:id \
  -H "Content-Type: application/json" \
  -d '{"scheduler_enabled": false}'
```

关闭渡口调度器会取消该渡口下正在运行的同步任务。

## 设置项

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| `scheduler_enabled` | `true` | 全局调度器开关 |
| 渡口 `scheduler_enabled` | `true` | 渡口级开关 |
| 同步项 `sync_frequency` | `null` | 逐项频率（null 表示不自动同步） |
