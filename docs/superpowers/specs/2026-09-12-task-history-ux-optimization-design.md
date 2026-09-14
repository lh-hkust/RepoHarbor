---
archived-with: 2026-09-14-task-history-ux-optimization
status: final
---
# 任务历史 UX 优化 — 技术设计文档

> **变更**: task-history-ux-optimization
> **阶段**: design
> **日期**: 2026-09-12
> **语言**: zh-CN

## 1. 架构概览

### 数据流

```
[任务创建]
  task_manager.rs::submit()
    → 事务开始
    → fetch SyncItem (item_type, branch, source_path, mirror, proxy, exclude_patterns, ...)
    → fetch Dock (root_path, naming_strategy, default_proxy, default_sync_frequency)
    → fetch GitRepository (owner, repo → 拼成 "owner/repo")
    → 构建 RuntimeConfigSnapshot JSON + repo_name 字符串
    → INSERT sync_tasks (runtime_config_snapshot, repo_name, source, ...)
    → 事务提交

[任务查询]
  GET /api/sync-tasks
    → list_filtered() → SQL ORDER BY repo_name (无需应用层 JOIN)
    → 返回 SyncTask 含 source, repo_name, runtime_config_snapshot

[错误分类]
  SyncError::from_git_stderr(stderr, exit_code)
    → 规则表遍历（含排除模式）→ 兜底 exit_code 判断

[分层清理]
  scheduler_tick()
    → cleanup_runtime_config_snapshots(retention_days)  ← 先执行
      WHERE finished_at IS NOT NULL AND finished_at < cutoff
      AND runtime_config_snapshot IS NOT NULL
    → cleanup_old_tasks(retention_days, retention_count) ← 后执行
      excess 优先删除 runtime_config_snapshot IS NULL 的行
```

### 前端组件结构

```
TaskHistoryView (数据获取, 筛选器, 分页)
├── useTaskHistory() Hook (state + loadTasks + useEffect)
├── TaskTable
│   ├── SortableHeader (内联 SVG 箭头, aria-sort, 键盘支持)
│   ├── StatusCell (内联 SVG 图标 + 文本标签, aria-hidden)
│   ├── FileChangesCell (+5 ~3 -1, 颜色区分, 零值省略)
│   ├── ErrorCell (Radix Tooltip + Radix Dialog, 复制按钮)
│   └── ConfigSnapshotCell (相对路径, JSON 解析)
└── Pagination (上一页/下一页 + 页码)
```

### 关键实现决策

| 决策 | 选择 | 理由 |
|------|------|------|
| repo_name | 快照列存入 sync_tasks | O(1) 读取, 消除应用层排序 JOIN |
| 错误分类 | 规则表 + 匹配器（含排除模式） | 可测试, 可扩展, 支持 403 歧义 |
| 前端组件 | 提取子组件 | 每个单元格独立管理 SVG 和逻辑 |
| UI 库 | Radix UI（Tooltip + Dialog） | headless 无样式, ~6KB gzip, 适配现有 CSS |
| 字段重命名 | serde alias 过渡 | 向后兼容, 不破坏现有 API |
| 分层清理 | finished_at 判断 + 事务保护 | 排除 running 任务, 保证原子性 |

---

## 2. 后端变更

### 2.1 数据模型

#### RuntimeConfigSnapshot（扩展 DockSnapshot）

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeConfigSnapshot {
    // Dock 级别字段
    pub root_path: String,
    pub naming_strategy: String,
    #[serde(default)]
    pub default_proxy: Option<String>,
    #[serde(default)]
    pub default_sync_frequency: Option<String>,
    // SyncItem 级别字段
    #[serde(default)]
    pub item_type: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub source_path: Option<String>,
    #[serde(default)]
    pub mirror: Option<bool>,
    #[serde(default)]
    pub proxy: Option<String>,
    #[serde(default)]
    pub exclude_patterns: Option<Vec<String>>,
    #[serde(default)]
    pub local_path_override: Option<String>,
    #[serde(default)]
    pub sync_frequency: Option<String>,
}
```

所有新增字段使用 `#[serde(default)]`，确保旧 JSON（仅含 root_path 和 naming_strategy）可反序列化。新字段使用 `Option<T>` 类型，缺失时默认为 `None`。

#### SyncTask 模型变更

```rust
pub struct SyncTask {
    // ... 现有字段 ...
    pub source: String,  // 已有，无需变更
    #[serde(alias = "dock_snapshot", rename = "runtime_config_snapshot")]
    pub runtime_config_snapshot: Option<String>,  // 重命名 + alias 过渡
    pub repo_name: Option<String>,  // 新增快照列
}
```

使用 `#[serde(alias = "dock_snapshot", rename = "runtime_config_snapshot")]` 实现向后兼容：反序列化时同时接受旧字段名 `dock_snapshot` 和新字段名 `runtime_config_snapshot`，序列化时输出新字段名。

#### Settings 变更

```rust
pub struct Settings {
    // ... 现有字段 ...
    #[serde(default = "default_runtime_config_retention_days")]
    pub runtime_config_retention_days: u32,
}

fn default_runtime_config_retention_days() -> u32 {
    14
}
```

> **注意**: `Settings` 已有 `impl Default`（`models.rs`），需同步更新 Default impl，添加 `runtime_config_retention_days: 14`。

### 2.2 迁移策略

拆分为两个独立 migration，避免单 migration 部分失败：

**Migration 1: m20260912_rename_dock_snapshot**

```sql
ALTER TABLE sync_tasks RENAME COLUMN dock_snapshot TO runtime_config_snapshot;
```

- `down`: `ALTER TABLE sync_tasks RENAME COLUMN runtime_config_snapshot TO dock_snapshot;`
- 前置条件: SQLite >= 3.25.0（项目使用 `sqlx` bundled feature，自带 SQLite >= 3.40）

**Migration 2: m20260913_add_repo_name**

```sql
ALTER TABLE sync_tasks ADD COLUMN repo_name TEXT;
CREATE INDEX idx_sync_tasks_repo_name ON sync_tasks(repo_name);
-- 回填旧任务的 repo_name
UPDATE sync_tasks SET repo_name = (
    SELECT gr.owner || '/' || gr.repo
    FROM sync_items si
    JOIN git_repositories gr ON si.repo_id = gr.id
    WHERE si.id = sync_tasks.sync_item_id
) WHERE repo_name IS NULL;
```

- `down`: `DROP INDEX idx_sync_tasks_repo_name; ALTER TABLE sync_tasks DROP COLUMN repo_name;`
- 回填查询在迁移时执行一次，无法回填的旧任务（sync_item 或 git_repository 已删除）保留 NULL

#### 伴随变更

除 migration 文件本身，以下文件需同步修改：

1. **`crates/core/src/db/migration/mod.rs`** — 在 `Migrator` 的 `vec![]` 中注册两个新 migration：
   ```rust
   Box::new(m20260912_rename_dock_snapshot::Migration),
   Box::new(m20260913_add_repo_name::Migration),
   ```

2. **`crates/core/src/db/entity/sync_task.rs`** — 实体模型新增 `repo_name` 列，并将 `dock_snapshot` 重命名为 `runtime_config_snapshot`：
   ```rust
   #[sea_orm(column_name = "runtime_config_snapshot")]
   pub runtime_config_snapshot: Option<String>,
   #[sea_orm(column_name = "repo_name")]
   pub repo_name: Option<String>,
   ```

3. **`crates/core/src/db/repository/sync_task.rs`** — `entity_to_sync_task` 函数更新字段映射：
   ```rust
   runtime_config_snapshot: model.runtime_config_snapshot,
   repo_name: model.repo_name,
   ```
   移除旧 `dock_snapshot` 字段引用。

4. **测试文件** — 所有引用 `dock_snapshot` 的测试用例需更新为 `runtime_config_snapshot`，新增 `repo_name` 字段的测试覆盖。

### 2.3 错误分类重构

#### 规则表结构

```rust
struct ClassifyRule {
    matches: &'static [&'static str],    // 任一匹配即候选
    excludes: &'static [&'static str],   // 任一匹配则排除此规则
    category: SyncError,
}

const CLASSIFY_RULES: &[ClassifyRule] = &[
    // 1. network — 网络连接问题（不匹配裸 "timeout" 以避免误匹配 git 锁超时）
    ClassifyRule {
        matches: &[
            "could not resolve host",
            "connection refused",
            "connection timeout",
            "connect tunnel failed",
            "failed to connect",
            "ssl certificate",
        ],
        excludes: &["lock timeout", "acquire timeout"],
        category: SyncError::Network(String::new()),
    },
    // 2. auth — 认证授权失败（排除 rate limit 场景的 403）
    ClassifyRule {
        matches: &[
            "401",
            "403",
            "authentication failed",
            "not authorized",
            "invalid username or token",
        ],
        excludes: &["rate limit", "secondary rate limit", "x-ratelimit"],
        category: SyncError::Auth(String::new()),
    },
    // 3. not_found — 仓库不存在（不匹配裸 "not found" 以避免误匹配分支不存在）
    ClassifyRule {
        matches: &[
            "repository not found",
            "repository unavailable",
            "remote: repository not found",
            "could not find repository",
        ],
        excludes: &["branch", "path", "reference"],
        category: SyncError::NotFound(String::new()),
    },
    // 4. api_rate_limit — 速率限制（在 auth 之后，因为 403+rate limit 已被 auth 排除）
    ClassifyRule {
        matches: &["rate limit", "too many requests", "429"],
        excludes: &[],
        category: SyncError::ApiRateLimit { reset_at: None },
    },
    // 5. disk_space — 磁盘空间不足（DiskSpace 已存在为结构体变体）
    ClassifyRule {
        matches: &[
            "no space left on device",
            "disk full",
            "insufficient disk space",
            "write error: no space",
        ],
        excludes: &[],
        category: SyncError::DiskSpace { required_space: 0, available_space: 0 },
    },
];
```

#### 分类器实现

```rust
impl SyncError {
    pub fn from_git_stderr(stderr: &str, exit_code: i32) -> Self {
        let lower = stderr.to_lowercase();
        
        for rule in CLASSIFY_RULES {
            let matched = rule.matches.iter().any(|p| lower.contains(p));
            if !matched { continue; }
            let excluded = rule.excludes.iter().any(|p| lower.contains(p));
            if excluded { continue; }
            return Self::clone_with_message(&rule.category, stderr);
        }
        
        // 兜底：exit_code != 0 → git_error, 否则 → unknown
        if exit_code != 0 {
            Self::GitError(stderr.to_string())
        } else {
            Self::Other(anyhow::anyhow!("unknown git error: {}", stderr))
        }
    }
}
```

规则表使用 `const` 数组（零分配），按优先级有序遍历，支持排除模式处理 403 歧义。

> **注意**: `SyncError::DiskSpace` 变体已存在于 `error.rs:18-22` 为结构体变体 `{ required_space: u64, available_space: u64 }`，规则表中使用零值作为模板。

#### clone_with_message 实现

`SyncError` 未 derive `Clone`（因 `Other(#[from] anyhow::Error)` 中 `anyhow::Error` 不可 Clone），因此 `clone_with_message` 通过 pattern match 逐变体重建：

```rust
impl SyncError {
    fn clone_with_message(template: &Self, msg: &str) -> Self {
        match template {
            Self::Network(_) => Self::Network(msg.to_string()),
            Self::Auth(_) => Self::Auth(msg.to_string()),
            Self::NotFound(_) => Self::NotFound(msg.to_string()),
            Self::ApiRateLimit { reset_at } => Self::ApiRateLimit { reset_at: *reset_at },
            Self::DiskSpace { required_space, available_space } => Self::DiskSpace {
                required_space: *required_space,
                available_space: *available_space,
            },
            Self::GitError(_) => Self::GitError(msg.to_string()),
            Self::Other(_) => Self::Other(anyhow::anyhow!("{}", msg)),
        }
    }
}
```

`DiskSpace` 和 `ApiRateLimit` 变体保留模板值（不从 stderr 解析数值），因为 stderr 文本格式不稳定，解析逻辑应在前端展示层处理。前端 `ERROR_CATEGORIES` 需新增 `disk_space` 分类及对应 i18n key。

### 2.4 快照采集（事务保护）

```rust
async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError> {
    let txn = self.db.begin().await?;
    
    // 查询 Dock
    let dock = task.dock_id.as_ref()
        .and_then(|id| dock::Entity::find()
            .filter(dock::Column::Id.eq(id))
            .one(&txn).await.ok().flatten());
    
    // 查询 SyncItem
    let item = sync_item::Entity::find()
        .filter(sync_item::Column::Id.eq(&task.sync_item_id))
        .one(&txn).await.ok().flatten();
    
    // 查询 GitRepository（通过 SyncItem.repo_id，类型为 Option<String>）
    let repo = item.as_ref()
        .and_then(|i| i.repo_id.as_ref()
            .and_then(|rid| git_repository::Entity::find()
                .filter(git_repository::Column::Id.eq(rid))
                .one(&txn).await.ok().flatten()));
    
    // 构建 RuntimeConfigSnapshot
    let snapshot = build_runtime_config_snapshot(dock, item);
    let repo_name = repo.map(|r| format!("{}/{}", r.owner, r.repo));
    
    // INSERT
    let active = sync_task::ActiveModel {
        // ... 现有字段 ...
        runtime_config_snapshot: Set(snapshot),
        repo_name: Set(repo_name),
        // ...
    };
    sync_task::Entity::insert(active).exec(&txn).await?;
    
    let row = sync_task::Entity::find()
        .filter(sync_task::Column::Id.eq(&id))
        .one(&txn).await?
        .ok_or_else(|| DbError::NotFound(id))?;
    
    txn.commit().await?;
    Ok(entity_to_sync_task(row))
}
```

快照采集失败时降级：任一子查询失败（`.ok().flatten()`），部分快照仍写入，不阻断任务创建。

### 2.5 分层清理

#### trait 声明

`SyncTaskRepository` trait 需新增 `cleanup_runtime_config_snapshots` 方法声明：

```rust
#[async_trait]
pub trait SyncTaskRepository: Send + Sync {
    // ... 现有方法 ...
    async fn cleanup_runtime_config_snapshots(
        &self,
        retention_days: u32,
    ) -> Result<u64, DbError>;
}
```

#### cleanup_runtime_config_snapshots 实现

```rust
/// 清理过期的运行时配置快照（置 NULL，保留行）
async fn cleanup_runtime_config_snapshots(
    &self,
    retention_days: u32,
) -> Result<u64, DbError> {
    let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
    let cutoff_str = cutoff.to_rfc3339();
    
    let result = sync_task::Entity::update_many()
        .col_expr(
            sync_task::Column::RuntimeConfigSnapshot,
            Expr::value(None::<String>),
        )
        .filter(sync_task::Column::FinishedAt.is_not_null())
        .filter(sync_task::Column::FinishedAt.lt(cutoff_str))
        .filter(sync_task::Column::RuntimeConfigSnapshot.is_not_null())
        .exec(&self.db)
        .await?;
    
    Ok(result.rows_affected)
}
```

使用 `finished_at IS NOT NULL AND finished_at < cutoff` 排除 running 任务。`runtime_config_snapshot IS NOT NULL` 确保幂等性。

#### cleanup_old_tasks 修复

```rust
async fn cleanup_old_tasks(&self, retention_days: u32, retention_count: u32) -> Result<u64, DbError> {
    let txn = self.db.begin().await?;  // 事务保护，防止 TOCTOU
    
    // 按天数删除（排除 running 任务，避免删除正在执行的长任务）
    let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
    let result = sync_task::Entity::delete_many()
        .filter(sync_task::Column::StartedAt.lt(cutoff.to_rfc3339()))
        .filter(sync_task::Column::Status.ne("running"))
        .exec(&txn).await?;
    let mut deleted = result.rows_affected;
    
    // 按数量删除（优先删除快照已清理的旧行，排除 running 任务）
    let remaining = sync_task::Entity::find()
        .filter(sync_task::Column::Status.ne("running"))
        .count(&txn).await? as i64;
    if remaining > retention_count as i64 {
        let excess = remaining - retention_count as i64;
        
        // 第一轮：优先删除快照已清理的旧行（排除 running）
        let snapshot_null_ids: Vec<String> = sync_task::Entity::find()
            .order_by_asc(sync_task::Column::StartedAt)
            .filter(sync_task::Column::RuntimeConfigSnapshot.is_null())
            .filter(sync_task::Column::Status.ne("running"))
            .limit(excess as u64)
            .all(&txn).await?
            .into_iter().map(|m| m.id)
            .collect();
        
        let mut ids_to_delete = snapshot_null_ids;
        
        // 第二轮：如果快照已清理的行不够，补充删除其他最旧的行（排除 running）
        if ids_to_delete.len() < excess as usize {
            let still_needed = excess as usize - ids_to_delete.len();
            let already_in: Vec<String> = ids_to_delete.clone();
            let fallback_ids: Vec<String> = sync_task::Entity::find()
                .order_by_asc(sync_task::Column::StartedAt)
                .filter(sync_task::Column::Status.ne("running"))
                .filter(sync_task::Column::Id.is_not_in(already_in))
                .limit(still_needed as u64)
                .all(&txn).await?
                .into_iter().map(|m| m.id)
                .collect();
            ids_to_delete.extend(fallback_ids);
        }
        
        let excess_result = sync_task::Entity::delete_many()
            .filter(sync_task::Column::Id.is_in(ids_to_delete))
            .exec(&txn).await?;
        deleted += excess_result.rows_affected;
    }
    
    txn.commit().await?;
    Ok(deleted)
}
```

#### scheduler_tick 调用顺序

```rust
if should_cleanup {
    let (rt_days, log_days, log_count) = {
        let settings = state.settings.read().unwrap();
        (settings.runtime_config_retention_days,
         settings.log_retention_days,
         settings.log_retention_count)
    };
    let db = &*state.sync_task_repo;
    
    // 1. 先清理配置快照（仅当 rt_days < log_days 时）
    if rt_days < log_days {
        if let Err(e) = db.cleanup_runtime_config_snapshots(rt_days).await {
            tracing::error!("runtime config cleanup: {}", e);
        }
    }
    
    // 2. 再清理任务记录
    match db.cleanup_old_tasks(log_days, log_count).await {
        Ok(deleted) => { /* ... */ }
        Err(e) => { /* ... */ }
    }
}
```

### 2.6 API 变更

`GET /api/sync-tasks` 响应的 `SyncTask` 已包含 `source` 字段（后端已有，前端未消费）。新增：
- `repo_name: Option<String>` — 仓库名快照
- `runtime_config_snapshot: Option<String>` — 重命名自 `dock_snapshot`（serde alias 过渡）

`list_filtered` 中 `repo_name` 和 `source` 排序改为 SQL `ORDER BY`：
```rust
"repo_name" => sync_task::Column::RepoName,  // 直接 SQL 排序
"source" => sync_task::Column::Source,        // 直接 SQL 排序
```
移除 `need_app_layer_sort` 分支（约 100 行代码）。

---

## 3. 前端变更

### 3.1 依赖引入

```json
{
  "dependencies": {
    "@radix-ui/react-tooltip": "^1.1.0",
    "@radix-ui/react-dialog": "^1.1.0"
  }
}
```

Radix UI 是 headless 无样式组件库，不引入 CSS-in-JS 引擎，不破坏现有 CSS 设计系统。

#### 组件导入

```tsx
// ErrorCell.tsx
import * as Tooltip from '@radix-ui/react-tooltip';
import * as Dialog from '@radix-ui/react-dialog';
```

#### TooltipProvider 包裹

Radix Tooltip 需要 `TooltipProvider` 包裹在应用根部。在 `App.tsx` 中添加：

```tsx
import { TooltipProvider } from '@radix-ui/react-tooltip';

// 在 App 组件的 JSX 树最外层包裹
<TooltipProvider delayDuration={300}>
    {/* 现有路由和页面 */}
</TooltipProvider>
```

### 3.2 子组件定义

```typescript
// StatusCell.tsx
interface StatusCellProps {
    status: string;
}

// FileChangesCell.tsx
interface FileChangesCellProps {
    added: number;
    modified: number;
    deleted: number;
}

// ErrorCell.tsx
interface ErrorCellProps {
    message: string | null;
    category: string | null;
}

// SortableHeader.tsx
interface SortableHeaderProps {
    label: string;
    field: string;
    currentSort: string;
    sortDir: string;
    onSort: (field: string) => void;
}

// ConfigSnapshotCell.tsx
interface ConfigSnapshotCellProps {
    snapshot: string | null;
}
```

每个子组件通过 `useConfig()` 自行获取 i18n 函数 `t`，不通过 props 传递。

### 3.3 StatusCell — 内联 SVG 图标 + 文本

```tsx
function StatusCell({ status }: StatusCellProps) {
    const { t } = useConfig();
    const config = {
        success: { icon: CheckCircleSvg, color: 'var(--success)', label: t('statusSuccess') },
        failed: { icon: XCircleSvg, color: 'var(--danger)', label: t('statusFailed') },
        running: { icon: LoaderSvg, color: 'var(--warning)', label: t('statusRunning'), spin: true },
        pending: { icon: ClockSvg, color: 'var(--text-tertiary)', label: t('statusPending') },
        cancelled: { icon: MinusCircleSvg, color: 'var(--text-tertiary)', label: t('statusCancelled') },
        interrupted: { icon: MinusCircleSvg, color: 'var(--text-tertiary)', label: t('statusInterrupted') },
    };
    const cfg = config[status] || config.cancelled;
    const Icon = cfg.icon;
    return (
        <span className="flex-row gap-1" role="img" aria-label={cfg.label}>
            <Icon style={{ color: cfg.color, ...(cfg.spin && { animation: 'spin 1s linear infinite' }) }} />
            <span>{cfg.label}</span>
        </span>
    );
}
```

所有 SVG 添加 `aria-hidden="true" focusable="false"`，文本标签作为可见的 accessible label。

### 3.4 ErrorCell — Radix Tooltip + Dialog

```tsx
function ErrorCell({ message, category }: ErrorCellProps) {
    const { t } = useConfig();
    const [open, setOpen] = useState(false);
    
    if (!message) {
        return category ? <span className="badge badge-warning">{category}</span> : <span>—</span>;
    }
    
    const isLong = message.length > 500;
    
    return (
        <>
            <Tooltip>
                <TooltipTrigger asChild>
                    <span className="error-cell" onClick={() => isLong && setOpen(true)}>
                        <InfoIcon aria-hidden="true" focusable="false" />
                        <span className="text-xs text-tertiary" style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {message}
                        </span>
                    </span>
                </TooltipTrigger>
                <TooltipContent className="tooltip-content" style={{ maxWidth: '400px' }}>
                    {message}
                </TooltipContent>
            </Tooltip>
            {isLong && (
                <Dialog open={open} onOpenChange={setOpen}>
                    <DialogContent className="modal" style={{ maxWidth: '600px' }}>
                        <DialogHeader>
                            <DialogTitle>{t('errorDetails')}</DialogTitle>
                        </DialogHeader>
                        <pre className="error-detail-pre">{message}</pre>
                        <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(message)}>
                            {t('copy')}
                        </button>
                        <DialogClose asChild>
                            <button className="btn btn-sm">{t('close')}</button>
                        </DialogClose>
                    </DialogContent>
                </Dialog>
            )}
        </>
    );
}
```

Radix Tooltip 和 Dialog 的样式使用现有 CSS 变量（如 `var(--text-primary)`, `var(--border)`, `var(--space-2)` 等），复用现有 `.modal` class。

### 3.5 FileChangesCell — 合并列

```tsx
function FileChangesCell({ added, modified, deleted }: FileChangesCellProps) {
    if (added === 0 && modified === 0 && deleted === 0) {
        return <span className="text-tertiary">—</span>;
    }
    return (
        <span className="flex-row gap-1" aria-label={`新增 ${added}，修改 ${modified}，删除 ${deleted}`}>
            {added > 0 && <span className="task-stat-add">+{added}</span>}
            {modified > 0 && <span className="task-stat-mod">~{modified}</span>}
            {deleted > 0 && <span className="task-stat-del">-{deleted}</span>}
        </span>
    );
}
```

### 3.6 SortableHeader — SVG 箭头 + 键盘支持

```tsx
function SortableHeader({ label, field, currentSort, sortDir, onSort }: SortableHeaderProps) {
    const isActive = currentSort === field;
    const ariaSort = isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
    
    return (
        <th
            role="button"
            tabIndex={0}
            aria-sort={ariaSort}
            onClick={() => onSort(field)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSort(field); }}
        >
            {label}
            {isActive ? (
                sortDir === 'asc' ? <ArrowUpSvg aria-hidden="true" /> : <ArrowDownSvg aria-hidden="true" />
            ) : (
                <ArrowNeutralSvg aria-hidden="true" />
            )}
        </th>
    );
}
```

### 3.7 分页控件

```tsx
const totalPages = Math.ceil(total / limit);
const currentPage = Math.floor(offset / limit) + 1;

<div className="flex-row" style={{ gap: 'var(--space-2)' }}>
    <button className="btn btn-sm" disabled={offset === 0} onClick={() => loadTasks(offset - limit)}>
        {t('prevPage')}
    </button>
    <span className="text-xs text-secondary">
        {t('pageInfo').replace('{current}', String(currentPage)).replace('{total}', String(totalPages))}
    </span>
    <button className="btn btn-sm" disabled={offset + limit >= total} onClick={() => loadTasks(offset + limit)}>
        {t('nextPage')}
    </button>
</div>
```

### 3.8 前端 SyncTask 接口更新

```typescript
export interface SyncTask {
    id: string; sync_item_id: string; dock_id: string | null;
    status: string; commit: string | null;
    files_added: number; files_modified: number; files_deleted: number;
    error_message: string | null; error_category: string | null;
    started_at: string; finished_at: string | null; created_at: string;
    source: string;                          // 新增（后端已有）
    repo_name: string | null;                // 新增
    runtime_config_snapshot: string | null;  // 重命名自 dock_snapshot
}

export interface RuntimeConfigSnapshot {
    root_path: string;
    naming_strategy: string;
    default_proxy?: string;
    default_sync_frequency?: string;
    item_type?: string;
    branch?: string;
    source_path?: string;
    mirror?: boolean;
    proxy?: string;
    exclude_patterns?: string[];
    local_path_override?: string;
    sync_frequency?: string;
}
```

### 3.9 错误状态处理

```typescript
const [error, setError] = useState<string | null>(null);

const loadTasks = async (newOffset = 0) => {
    setLoading(true);
    setError(null);
    try {
        // ...
    } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setTasks([]);
        setTotal(0);
    }
    setLoading(false);
};

// 渲染：loading → 骨架屏, error → 错误提示 + 重试, empty → 空状态
```

### 3.10 边界条件处理

| 场景 | 处理 |
|------|------|
| `repo_name` 为 NULL | 显示 `—`，排序时排在末尾 |
| `runtime_config_snapshot` 为 NULL（被清理后） | 显示 `t('snapshotExpired')` |
| `error_category` 有值但 `error_message` 为空 | 显示分类标签 + `(no detail)` |
| `error_category` 为 `disk_space` | 显示 `disk_space` 标签 + 磁盘空间提示 |
| `status` 为 `pending` | 显示等待图标 + `t('statusPending')` |
| cancelled/interrupted 状态 | 文件变更列显示 `—`（值为 0） |
| `source` 为空 | 默认显示 `手动触发`（后端已处理） |

### 3.11 CSS 新增定义

在 `frontend/src/styles/theme.css` 末尾追加以下 CSS：

```css
/* StatusCell 旋转动画 */
@keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
}

/* Radix Tooltip 内容 */
.tooltip-content {
    background: var(--surface-3);
    color: var(--text-primary);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
    font-size: var(--font-size-sm);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    z-index: 1000;
}

/* ErrorCell 详情 pre */
.error-detail-pre {
    background: var(--surface-2);
    color: var(--text-primary);
    padding: var(--space-3);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: var(--font-size-sm);
    overflow-x: auto;
    max-height: 400px;
    overflow-y: auto;
}
```

### 3.12 i18n 新增 keys

以下 i18n key 需添加到 `frontend/src/i18n.ts` 的翻译表中（中英文）：

| Key | 中文 | English |
|-----|------|---------|
| `statusPending` | 等待中 | Pending |
| `prevPage` | 上一页 | Previous |
| `nextPage` | 下一页 | Next |
| `pageInfo` | 第 {current}/{total} 页 | Page {current}/{total} |
| `errorDetails` | 错误详情 | Error Details |
| `snapshotExpired` | 配置已过期 | Config Expired |
| `copy` | 复制 | Copy |
| `close` | 关闭 | Close |

> **注意**: `statusSuccess`、`statusFailed`、`statusRunning`、`statusCancelled`、`statusInterrupted` 已在现有 i18n 中定义，无需新增。

---

## 4. 测试策略

### 4.1 错误分类单元测试（~18-22 个参数化测试）

| 测试用例 | 输入 | 预期类别 |
|---------|------|---------|
| 网络-DNS | "fatal: could not resolve host github.com" | network |
| 网络-连接拒绝 | "Connection refused" | network |
| 网络-SSL | "SSL certificate problem" | network |
| 网络-排除锁超时 | "the lock timeout" | git_error（非 network） |
| 认证-401 | "401 Unauthorized" | auth |
| 认证-403 | "403 Forbidden" | auth |
| 403-速率限制 | "403 rate limit exceeded" | api_rate_limit |
| 403-二级限制 | "403 secondary rate limit" | api_rate_limit |
| 仓库不存在 | "repository not found" | not_found |
| 排除分支不存在 | "branch 'foo' not found" | git_error（非 not_found） |
| 速率限制-429 | "429 Too Many Requests" | api_rate_limit |
| 磁盘空间-无空间 | "fatal: no space left on device" | disk_space |
| 磁盘空间-磁盘满 | "write error: disk full" | disk_space |
| Git错误-非零退出码 | "merge conflict", exit_code=1 | git_error |
| 未知-零退出码 | "unknown output", exit_code=0 | unknown |
| 大小写混合 | "COULD NOT RESOLVE HOST" | network |
| 多关键词冲突 | "could not resolve host and 404" | network（优先级） |
| 空stderr+非零退出码 | "", exit_code=1 | git_error |
| 空stderr+零退出码 | "", exit_code=0 | unknown |

### 4.2 分层清理集成测试

1. 创建 4 个任务（success/failed/running/interrupted），`started_at` 和 `finished_at` 跨越 cutoff
2. 执行 `cleanup_runtime_config_snapshots`，验证：
   - 终态任务（success/failed/interrupted）的 snapshot 被置 NULL
   - running 任务的 snapshot 保留
   - 行仍然存在
3. 执行 `cleanup_old_tasks`，验证 excess 优先删除 snapshot IS NULL 的行

### 4.3 前端测试

- 使用 `vitest` + `@testing-library/react`
- 测试 StatusCell 各状态渲染
- 测试 ErrorCell Tooltip hover + Dialog 打开/关闭
- 测试 NULL 值渲染（repo_name=null, runtime_config_snapshot=null）
- 测试 FileChangesCell 零值省略

---

## 5. 风险与权衡

| 风险 | 缓解措施 |
|------|---------|
| 迁移后旧任务 repo_name 为 NULL | 迁移脚本回填 + 前端显示 `—` |
| 旧 dock_snapshot JSON 兼容 | `#[serde(default)]` + `#[serde(alias)]` |
| Radix UI 新依赖 | 仅 ~6KB gzip, headless 无样式, 不引入 CSS-in-JS |
| 规则表关键词覆盖不全 | `unknown` 兜底 + 后续迭代扩展规则 |
| 分层清理增加复杂度 | `finished_at` 判断 + 事务保护 + 幂等性 |
| 快照采集 3 个查询 | 事务保护 + 降级策略（查询失败不阻断） |
| 多实例部署竞争 | 文档声明不支持多实例 + 事务保护 |

---

## 6. 非目标

- 不重构任务历史页面的整体布局架构
- 不引入实时刷新或 WebSocket 推送
- 不修改任务执行引擎本身的核心同步逻辑
- 不增加新的 API 端点
- 不做全局 MUI 迁移（另行创建 change）
