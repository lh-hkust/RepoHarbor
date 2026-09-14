# Design: 存储仪表盘性能优化与布局修复

## 修复方案

### 1. 后端 API 缓存（stats.rs）

在 `get_storage_stats` 和 `get_storage_overview` 中添加 30 秒 TTL 缓存：

```rust
// 缓存检查（30s TTL）
const CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(30);

// get_storage_stats 开头
{
    let cache = state.storage_stats_cache.lock().unwrap();
    if let Some((instant, data)) = cache.as_ref() {
        if instant.elapsed() < CACHE_TTL {
            return Ok(Json(data.clone()));
        }
    }
}
// ... 原有逻辑 ...
// 返回前写入缓存
{
    let mut cache = state.storage_stats_cache.lock().unwrap();
    *cache = Some((std::time::Instant::now(), response.clone()));
}
```

同理对 `get_storage_overview` 使用 `storage_overview_cache`。

### 2. 后端并行处理（stats.rs）

将 `get_storage_stats` 中的渡口顺序循环改为并行 `JoinSet`：

```rust
let mut tasks = tokio::task::JoinSet::new();
for dock in &docks {
    let dock = dock.clone();
    let sync_item_repo = state.sync_item_repo.clone();
    let dock_repo = state.dock_repo.clone();
    tasks.spawn(async move {
        // 每个渡口的处理逻辑
        (dock, files_count, size, sync_items_count, breakdown, last_synced_at, data_source)
    });
}
let mut results = Vec::new();
while let Some(res) = tasks.join_next().await {
    results.push(res.unwrap());
}
```

### 3. 前端：启用"按仓库" scope 选择器

```tsx
// 修改前
{ label: 'storageTrendByRepo', value: 'repo', disabled: true },
// 修改后
{ label: 'storageTrendByRepo', value: 'repo' },
```

同时添加 scope === 'repo' 时的仓库选择器 UI（类似 dock 选择器）。

### 4. 前端：补全每日明细表列

按 Mockup v4 添加 7 列：
1. 日期（已有）
2. 路径占用（已有）
3. 增长绝对值（已有）
4. **增长率**（新增）— `row.growth_rate`
5. 文件数（已有）
6. 文件增长（已有）
7. **状态**（新增）— 异常标记

### 5. 前端：scope 选择器宽度稳定

给 `.ss-scope-selector` 添加 `min-width` 和 `flex-shrink: 0`，避免切换时宽度变化。

## 涉及文件

| 文件 | 改动 |
|------|------|
| `crates/server/src/routes/stats.rs` | 添加缓存逻辑、并行处理 |
| `frontend/src/components/StorageStatsView.tsx` | 启用 repo scope、补全表格列 |
| `frontend/src/styles/theme.css` | scope 选择器宽度修复 |

## 风险评估

- **缓存一致性**：30s TTL 在可接受范围内，用户可手动刷新
- **并行处理**：`JoinSet` 保证无数据竞争，每个渡口独立处理
- **scope 选择器**：启用 repo 需要后端支持 `dock_id` 参数，已支持
