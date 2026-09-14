---
comet_change: storage-dashboard-redesign
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-14-storage-dashboard-redesign
status: final
---

# 存储仪表盘重构 — 技术设计文档

## 1. 上下文

当前存储统计页面由 `storage-stats`、`storage-space-analysis`、`disk-space-protection` 三个 change 逐步构建，存在数据逻辑混乱和看板价值不足两类问题。

**数据逻辑现状**：
- `GET /api/stats/storage` 返回 `total_size`（dock 路径文件遍历总和）和 `cache_size`（Git Cache 目录），两者无关联但 UI 未区分
- dock 大小混用文件系统遍历（`count_files_and_size_unbounded`）和 DB 聚合（`get_storage_breakdown`），响应未区分
- `disk-space-protection` 已实现 `GET /api/disk-usage`（磁盘 total/used/available），可复用
- `AppState` 缺少 `data_dir` 字段（仅有 `cache_dir`），程序数据大小无法计算
- `git_repositories.platform` 字段已存在但硬编码为 `"github"`，未从 URL 提取真实平台

**看板现状**：
- `StorageStatsView.tsx`（324 行）仅展示平铺卡片 + 基础排序
- 无趋势图、无平台聚合、无 Top-N 排行、无增长率/异常标注

**已有基础设施**：
- `sync_items.storage_size` 字段（storage-space-analysis）
- `GET /api/stats/storage-analysis` 端点（支持 `group_by=dock/repository/dock_repository`），可复用于下钻
- `GET /api/disk-usage` 端点（disk-space-protection）
- `count_files_and_size_unbounded()` 函数
- `DonutChart` 手写 SVG 组件（StorageStatsView.tsx）
- `SettingsView.tsx` Tab 模式（`useState<Tab>` + button + 条件渲染）
- 60 秒 tick 调度器循环（`main.rs:96-102` → `scheduler_tick()`）
- `last_log_cleanup: Arc<Mutex<Option<Instant>>>` 定期任务模式

### 关键代码位置

| 组件 | 文件 | 关键函数/位置 |
|------|------|-------------|
| AppState 结构体 | `crates/server/src/state.rs:23-40` | `AppState` struct |
| 调度器循环 | `crates/server/src/main.rs:95-114` | tokio interval + `scheduler_tick()` |
| 调度器 tick | `crates/server/src/scheduler_loop.rs:51-148` | `scheduler_tick()` |
| 频率解析 | `crates/core/src/scheduler.rs:50-63` | `should_sync_now()` |
| 存储统计端点 | `crates/server/src/routes/stats.rs:38-134` | `get_storage_stats()` |
| 存储分析端点 | `crates/server/src/routes/stats.rs:220-300` | `get_storage_analysis()` |
| 路由注册 | `crates/server/src/routes/mod.rs:132` | `/api/stats/storage-analysis` |
| 路径解析 | `crates/core/src/paths.rs:100-129` | `resolve_dest_path()` |
| 文件遍历 | `crates/core/src/paths.rs:240-265` | `count_files_and_size_unbounded()` |
| platform 硬编码 | `crates/server/src/routes/items.rs:431` | `platform: "github"` |
| platform 硬编码 | `crates/core/src/db/repository/sync_item.rs:823` | `platform: "github"` |
| platform 硬编码 | `crates/core/src/db/repository/git_repo.rs:65` | `platform: "github"` |
| git_repository 实体 | `crates/core/src/db/entity/git_repository.rs` | `platform: String` 字段 |
| 前端存储统计 | `frontend/src/components/StorageStatsView.tsx` | 324 行，DonutChart + 卡片 |
| 前端设置 Tab | `frontend/src/components/SettingsView.tsx:9-13` | Tab 模式参考 |
| 前端 API | `frontend/src/api.ts` | API 调用层 |
| 前端类型 | `frontend/src/domain.ts` | 类型定义 |

## 2. 目标 / 非目标

**目标：**
- 修正数据逻辑：API 响应明确区分 `dock_path_size`（文件系统遍历）vs `sync_items_size`（DB 聚合）
- AppState 新增 `data_dir` + `snapshot_in_progress` 字段
- 新增存储概览 API（仓库数、程序数据大小、磁盘使用量）
- 新增存储趋势：每日快照采集（非阻塞 `snapshot_in_progress` 标志）+ 趋势查询 API（含增长率/异常标注/陈旧检测）
- 修复 `git_repositories.platform` 字段填充逻辑，新增按 Git 平台聚合 API
- 新增 Top-N 仓库排行 API（含搜索/筛选/排序）
- 重构前端仪表盘：Tab 分区布局（概览/排行/趋势/平台），渐进式加载 + 预取
- 全部图表统一使用 recharts（环形图迁移为 PieChart innerRadius，平台用 BarChart，趋势用 AreaChart）
- Okabe-Ito 色盲安全色板 + 暗色/亮色主题适配

**非目标：**
- 不修改同步引擎的 storage_size 计算逻辑
- 不修改 disk-usage 端点
- 不实现实时监控（趋势数据为每日快照）
- 不新增 `git_repositories.host` 字段（复用已有 `platform` 字段）
- 不新增增量大小跟踪（未来优化方向）

## 3. 架构决策

### 决策 1：API 响应结构 — 嵌套对象区分双数据源

重构 `GET /api/stats/storage` 响应，将 `total_size` 拆分为 `dock_path_size` 和 `sync_items_size` 两个嵌套对象。

**理由**：当前扁平结构 `total_size` + `source_size` + `release_size` 无法表达"total_size 包含非同步文件"的语义。嵌套对象让消费者一目了然。

**BREAKING 影响**：前端 `StorageStatsView.tsx` 和 `domain.ts` 需同步修改。前后端同一仓库，可同步发布。不保留旧字段 alias。

**备选**：保留扁平结构但重命名字段（如 `fs_total_size` + `db_total_size`）。否决，嵌套对象更利于前端按区块渲染。

### 决策 2：快照采集 — 独立 tokio 任务 + 午夜对齐 + 非阻塞标志

新建独立 tokio 任务在 `main.rs` 中，与现有 60 秒调度器循环并行。

**定时机制**：午夜对齐 — 计算下一个午夜时间戳，`tokio::time::sleep_until(next_midnight)` 首次触发，然后 `tokio::time::interval(Duration::from_secs(86400))` 后续触发。防止数周后间隔漂移。

**非阻塞标志（替代 scheduler 暂停/恢复）**：
- 新增 `snapshot_in_progress: Arc<AtomicBool>` 到 `AppState`
- 快照任务设置 `snapshot_in_progress = true`（采集前），`false`（采集后）
- `scheduler_tick()` 在处理同步项前检查 `!snapshot_in_progress`（与 `scheduler_enabled` 并列）
- **不修改 `scheduler_enabled`**，消除 TOCTOU 竞态条件

**理由**：子代理审查发现暂停/恢复 `scheduler_enabled` 存在竞态：用户在快照采集期间切换调度器，恢复时会覆盖用户的操作。使用独立标志完全避免此问题。

**备选 A**：在 `scheduler_tick` 内添加 `last_snapshot_at` 检查。否决，耦合调度器与快照逻辑。
**备选 B**：暂停/恢复 `scheduler_enabled`。否决，TOCTOU 竞态风险。

### 决策 3：任务等待 + 超时 + 关机安全

快照采集前等待运行中的同步任务完成，但设 5 分钟超时。

**流程**：
1. 设置 `snapshot_in_progress = true`
2. 轮询 `task_manager.running_count()`，最多等 5 分钟（`tokio::time::timeout`）
3. 超时后记录警告，继续采集（快照是时间点近似值）
4. 文件系统遍历期间定期检查 `shutdown_flag`
5. DB 写入使用事务（遍历完成 + 聚合后原子写入）
6. 设置 `snapshot_in_progress = false`（无论成功/失败/异常）

**关机安全**：使用 `tokio::select!` 等待关机信号，优雅退出。

**理由**：子代理审查发现无限等待死锁风险 — 卡住的同步任务会永久阻塞快照采集和调度器恢复。

### 决策 4：启动行为 — 首次启动如 DB 为空则立即采集

启动时查询 `storage_snapshots` 表，如无任何记录，30 秒延迟后立即采集一次（让服务器绑定端口）。然后开始午夜对齐的 24 小时循环。如已有快照，等待下一个午夜 tick。

**理由**：首次用户需要从第一天就有趋势数据，不应等 24 小时。

### 决策 5：平台检测 — 新建 platform.rs 模块

新建 `crates/core/src/platform.rs` 模块，包含 `detect_platform(url: &str) -> String` 函数。

**URL 格式处理**：
- HTTPS: `https://github.com/user/repo.git` → `github`
- SSH: `git@github.com:user/repo.git` → `github`
- SSH 带端口: `ssh://git@github.com:22/user/repo.git` → `github`
- HTTPS 带端口: `https://github.com:443/user/repo.git` → `github`
- 无 `.git` 后缀: `https://github.com/user/repo` → `github`
- 带尾斜杠: `https://github.com/user/repo/` → `github`
- 已知 host: `github.com` → `github`, `gitee.com` → `gitee`, `gitlab.com` → `gitlab`
- 未知 host → `unknown`

**实现**：使用 URL 解析提取 host，去除端口，与已知 host 映射比对。单元测试覆盖所有边界情况。

**备选**：在 `paths.rs` 中添加函数。否决，`paths.rs` 已有职责（路径解析），平台检测是独立关注点。
**备选**：在调用点内联。否决，违反 DRY，难以测试。

### 决策 6：增长率计算 — 陈旧检测 + f64 转换

- 无前一日快照 → `growth_rate: null`, `anomaly: false`, `anomaly_type: null`
- 前一快照 >36 小时（陈旧） → `growth_rate: null`, `anomaly: false`, `anomaly_type: null`
- 前一快照 `total_size == 0` → `growth_rate: null`（避免除零）
- 正常情况: `growth_rate = ((today as f64 - yesterday as f64) / yesterday as f64) * 100.0`
- 异常: `|growth_rate| > 10%` → `anomaly: true`, `anomaly_type: "growth"` 或 `"shrink"`
- 前端对 null 显示 '—'

**理由**：子代理审查发现如果昨日采集失败（服务器宕机），前一快照实际是 2+ 天前，增长率是多日增量但标注为日增量，具有误导性。36 小时阈值允许最多半天的延迟。

**备选**：向前搜索最近 7 天的快照。否决，增长率语义模糊（日 vs 多日）。

### 决策 7：Tab 布局 — 重排序 + 渐进式加载

**Tab 顺序**：概览 → 排行 → 趋势 → 平台
- 概览 = 当前状态（用户首先看）
- 排行 = 可操作洞察（哪些仓库占空间最多 — 用户要做的事）
- 趋势 = 时间上下文（如何变化）
- 平台 = 分布概览（补充信息）

**Tab 实现**：沿用 SettingsView 模式（`useState<Tab>` + button + 条件渲染），Tab 标签带图标。

**渐进式加载（非懒加载）**：
- 概览数据立即获取（阻塞渲染）
- 排行/趋势/平台数据在概览渲染后后台预取
- 切换 Tab 时如有缓存数据立即显示，无则显示骨架屏

**概览 Tab 视觉分区**：
- 顶部区域（首屏可见）：磁盘使用环形图 + 3 个关键统计卡片（总大小、dock 数、文件数）
- 底部区域（滚动）：dock 卡片网格 + 缓存信息

**理由**：子代理审查发现原 5 卡片 + 环形图 + dock 网格 + 缓存同屏信息过载，无视觉焦点。懒加载导致每次 Tab 切换都显示加载状态，感知性能差。

**备选**：保持 Overview/Trend/Platform/Ranking 顺序。否决，排行是最具操作性的信息，应靠前。
**备选**：懒加载。否决，每次 Tab 切换显示加载动画 = 感知性能差。

### 决策 8：图表组件 — 全部使用 recharts + Okabe-Ito 色板

| 图表 | recharts 类型 | 用途 | 迁移/新增 |
|------|-------------|------|----------|
| 磁盘使用率 | PieChart (innerRadius) | 概览 Tab | 从手写 SVG 迁移 |
| 平台分布 | BarChart (horizontal) | 平台 Tab | 新增 |
| 存储趋势 | AreaChart | 趋势 Tab | 新增 |

**移除手写 DonutChart**：迁移为 recharts `PieChart` + `innerRadius`。消除双维护负担，确保一致的主题/tooltip/响应式行为。

**色板**：使用 Okabe-Ito 色盲安全色板（非原提议的 blue/green/orange/purple）：
- 亮色: `#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`
- 暗色: 更亮变体
- 映射到 CSS 变量 `--chart-color-1` 到 `--chart-color-8`
- `useChartTheme()` hook 读取 CSS 变量返回色板数组

**ResponsiveContainer**：始终包裹在显式高度的容器中（如 `<div style={{ height: 300 }}>`），防止 0px 渲染 bug。

**无障碍**：图表容器添加 `role="img"` 和 `aria-label`。Tooltip 使用 `formatBytes()` 格式化存储值。

**理由**：子代理审查指出 (1) 饼图不适合 4+ 类别比较（角度感知差），水平条形图更好；(2) 手写 SVG + recharts 混用导致动画/色板/tooltip 不一致；(3) 面积图比折线图更适合表达存储容量（累积量）；(4) 原色板非色盲安全。

**备选 A**：保留手写 DonutChart。否决，视觉不一致 + 双维护。
**备选 B**：用 chart.js。否决，Canvas 渲染不如 SVG 清晰，React 集成不如 recharts 原生。
**备选 C**：用 visx。否决，低层级 API，需要更多构建工作。

### 决策 9：排行 Tab 增强

排行 Tab 不止 dock 筛选，还包含：
- 按仓库名搜索（文本输入）
- 按平台筛选（下拉）
- 排序方式：存储大小（默认）、增长率、文件数
- Top 10/20/50 选择器
- 紧凑工具栏行（非复杂筛选面板）

**理由**：子代理审查指出用户排行仓库大小时，通常知道要找哪个仓库，需要搜索；跨平台对比需要平台筛选。

### 决策 10：趋势 Tab 时间范围选择器

趋势 AreaChart 提供时间范围选项：7 天 / 30 天 / 90 天 / 全部。默认 30 天。异常点在图上高亮标注。

### 决策 11：下钻复用已有端点

- `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` → 仓库级下钻
- `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>` → dock+仓库详情
- 无需新建下钻 API

## 4. 数据模型

### 4.1 AppState 变更

```rust
pub struct AppState {
    // ... 现有字段 ...
    pub cache_dir: std::path::PathBuf,
    pub data_dir: std::path::PathBuf,                    // 新增
    pub snapshot_in_progress: Arc<AtomicBool>,            // 新增
    pub last_snapshot_at: Arc<Mutex<Option<Instant>>>,   // 新增（用于启动检查）
    // ...
}
```

`data_dir` 初始化路径：
- 环境变量分支: `std::env::var("REPOHARBOR_DATA_DIR")` → `PathBuf`
- 默认路径: 与 `cache_dir` 的父目录一致（`cache_dir` = `data_dir.join("cache")`）

`snapshot_in_progress` 初始化为 `false`。

### 4.2 storage_snapshots 表

```sql
CREATE TABLE storage_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dock_id TEXT NULL,              -- NULL = 全局汇总
    snapshot_date DATE NOT NULL,
    dock_path_size BIGINT NOT NULL,
    sync_items_size BIGINT NOT NULL,
    source_size BIGINT DEFAULT 0,
    release_size BIGINT DEFAULT 0,
    files_count BIGINT NOT NULL,
    sync_items_count INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(dock_id, snapshot_date)  -- UPSERT 约束
);
```

### 4.3 API 响应结构

#### GET /api/stats/storage（BREAKING 重构）

```json
{
  "total_docks": 3,
  "total_repos": 15,
  "total_sync_items": 42,
  "dock_path_size": {
    "total_files": 125000,
    "total_size": 5368709120
  },
  "sync_items_size": {
    "total": 4294967296,
    "source_size": 3221225472,
    "release_size": 1073741824,
    "source_count": 35,
    "release_count": 7
  },
  "cache_size": 1073741824,
  "scanned_at": "2026-09-09T12:00:00Z"
}
```

#### GET /api/stats/storage-overview

```json
{
  "total_repos": 15,
  "program_data_size": 104857600,
  "cache_size": 1073741824,
  "disk_total_bytes": 536870912000,
  "disk_used_bytes": 322122547200,
  "disk_available_bytes": 214748364800
}
```

#### GET /api/stats/storage-trend?days=30

```json
[
  {
    "date": "2026-09-01",
    "total_dock_path_size": 5368709120,
    "total_sync_items_size": 4294967296,
    "total_source_size": 3221225472,
    "total_release_size": 1073741824,
    "total_files_count": 125000,
    "total_sync_items_count": 42,
    "growth_rate": null,
    "anomaly": false,
    "anomaly_type": null
  },
  {
    "date": "2026-09-02",
    "total_dock_path_size": 5476083308,
    "total_sync_items_size": 4362078208,
    "total_source_size": 3288579584,
    "total_release_size": 1073498624,
    "total_files_count": 127500,
    "total_sync_items_count": 42,
    "growth_rate": 1.56,
    "anomaly": false,
    "anomaly_type": null
  }
]
```

#### GET /api/stats/storage-by-platform

```json
[
  {
    "platform": "github",
    "total_size": 3221225472,
    "source_size": 2415919104,
    "release_size": 805306368,
    "source_count": 28,
    "release_count": 5,
    "repo_count": 12
  },
  {
    "platform": "gitee",
    "total_size": 1073741824,
    "source_size": 805306368,
    "release_size": 268435456,
    "source_count": 7,
    "release_count": 2,
    "repo_count": 3
  }
]
```

#### GET /api/stats/storage-top-repos?limit=10

```json
[
  {
    "repo_name": "large-repo",
    "repo_owner": "user",
    "dock_id": "dock-1",
    "dock_name": "Main Dock",
    "platform": "github",
    "storage_size": 1073741824,
    "sync_items_count": 3,
    "source_count": 2,
    "release_count": 1
  }
]
```

## 5. 快照采集流程

```
启动
  │
  ├─ 查询 storage_snapshots 是否有记录
  │   ├─ 无记录 → 30s 延迟后立即采集
  │   └─ 有记录 → 等待下一个午夜
  │
  ├─ 计算下一个午夜时间戳
  │
  └─ tokio::spawn(async {
       tokio::select! {
         _ = sleep_until(next_midnight) => { collect_snapshot().await; }
         _ = shutdown_signal => { return; }
       }
       let mut interval = interval(Duration::from_secs(86400));
       loop {
         tokio::select! {
           _ = interval.tick() => { collect_snapshot().await; }
           _ = shutdown_signal => { break; }
         }
       }
     })

collect_snapshot(state):
  1. snapshot_in_progress = true
  2. 等待 running_count() == 0，5 分钟超时
  3. 遍历所有 dock root_path（spawn_blocking）
     ├─ 定期检查 shutdown_flag
     └─ 单 dock 失败 → dock_path_size = 0, files_count = 0
  4. DB 聚合 source_size, release_size
  5. 事务写入 storage_snapshots（UPSERT by dock_id + date）
  6. 写入全局汇总行（dock_id = NULL）
  7. 清理 90 天前记录
  8. snapshot_in_progress = false（无论成功/失败）
```

## 6. 前端架构

### 6.1 Tab 布局

```tsx
type Tab = 'overview' | 'ranking' | 'trend' | 'platform';
const [tab, setTab] = useState<Tab>('overview');

// Tab 标签（带图标）
<div className="ss-tabs">
  <button className={`ss-tab ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>
    <Icon name="grid" /> <span>{t('storageTabOverview')}</span>
  </button>
  <button className={`ss-tab ${tab === 'ranking' ? 'active' : ''}`} onClick={() => setTab('ranking')}>
    <Icon name="trophy" /> <span>{t('storageTabRanking')}</span>
  </button>
  {/* ... */}
</div>

// 渐进式加载
useEffect(() => {
  fetchOverviewData();          // 立即获取
  fetchRankingData();           // 后台预取
  fetchTrendData();
  fetchPlatformData();
}, []);
```

### 6.2 图表组件

```tsx
// 磁盘使用环形图（迁移自手写 SVG）
<div style={{ height: 200, width: 200 }}>
  <ResponsiveContainer>
    <PieChart>
      <Pie data={diskData} dataKey="value" innerRadius={60} outerRadius={90}>
        {diskData.map((_, i) => <Cell fill={colors[i]} />)}
      </Pie>
      <Tooltip formatter={(v) => formatBytes(v)} />
    </PieChart>
  </ResponsiveContainer>
</div>

// 平台分布水平条形图
<div style={{ height: 300 }}>
  <ResponsiveContainer>
    <BarChart layout="vertical" data={platformData}>
      <XAxis type="number" />
      <YAxis type="category" dataKey="platform" />
      <Bar dataKey="total_size" radius={[0, 4, 4, 0]}>
        {platformData.map((_, i) => <Cell fill={colors[i]} />)}
      </Bar>
      <Tooltip formatter={(v) => formatBytes(v)} />
    </BarChart>
  </ResponsiveContainer>
</div>

// 存储趋势面积图
<div style={{ height: 300 }}>
  <ResponsiveContainer>
    <AreaChart data={trendData}>
      <defs>
        <linearGradient id="storageGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors[0]} stopOpacity={0.3} />
          <stop offset="100%" stopColor={colors[0]} stopOpacity={0} />
        </linearGradient>
      </defs>
      <XAxis dataKey="date" />
      <YAxis tickFormatter={(v) => formatBytes(v)} />
      <Area dataKey="total_dock_path_size" stroke={colors[0]} fill="url(#storageGrad)" />
      <Tooltip formatter={(v) => formatBytes(v)} />
    </AreaChart>
  </ResponsiveContainer>
</div>
```

### 6.3 色板 CSS 变量

```css
:root {
  --chart-color-1: #E69F00;  /* orange */
  --chart-color-2: #56B4E9;  /* sky blue */
  --chart-color-3: #009E73;  /* bluish green */
  --chart-color-4: #F0E442;  /* yellow */
  --chart-color-5: #0072B2;  /* blue */
  --chart-color-6: #D55E00;  /* vermillion */
  --chart-color-7: #CC79A7;  /* reddish purple */
  --chart-color-8: #000000;  /* black */
}

[data-theme="dark"] {
  --chart-color-1: #FFAA33;
  --chart-color-2: #7AC4E9;
  --chart-color-3: #30BE8C;
  --chart-color-4: #FFEE55;
  --chart-color-5: #3092D2;
  --chart-color-6: #F07E22;
  --chart-color-7: #DC8AB7;
  --chart-color-8: #CCCCCC;
}
```

## 7. 迁移计划

1. 新增 `crates/core/src/platform.rs` 模块 + 单元测试
2. 修复所有 `platform: "github"` 硬编码点（3 处）使用 `detect_platform()`
3. 启动时批量修正已有 `git_repositories` 记录的 platform 字段
4. AppState 新增 `data_dir` + `snapshot_in_progress` + `last_snapshot_at` 字段
5. 创建 `storage_snapshots` 表 migration + entity + repository
6. 实现快照采集 tokio 任务（午夜对齐 + 非阻塞标志 + 超时 + 关机安全）
7. 实现 4 个新 API 端点（overview/trend/by-platform/top-repos）
8. 重构 `GET /api/stats/storage`（BREAKING）
9. 前端安装 recharts，移除手写 DonutChart
10. 前端重构为 Tab 布局 + 渐进式加载
11. 前端实现 3 个 recharts 图表 + Okabe-Ito 色板
12. 前端实现排行 Tab 搜索/筛选/排序
13. 前端实现趋势 Tab 时间范围选择器
14. 更新集成测试

## 8. 回滚策略

纯 BREAKING 变更，不保留旧字段 alias。回滚时前后端同步回退到上一个版本（同一仓库，可同步发布）。

## 9. 风险与缓解

| 风险 | 缓解 |
|------|------|
| 大仓库文件系统遍历耗时长 | 5 分钟超时 + 非阻塞标志不暂停调度器 |
| 快照采集期间服务器关机 | shutdown_flag 定期检查 + 事务写入 |
| 增长率多日增量误标为日增量 | 36 小时陈旧检测 |
| recharts ResponsiveContainer 0px | 显式高度容器包裹 |
| 色板非色盲安全 | 使用 Okabe-Ito 色板 |
| Tab 切换感知慢 | 渐进式加载 + 预取 |
| 快照采集 + 启动采集并发 | snapshot_in_progress AtomicBool 互斥 |
| 午夜间隔漂移 | sleep_until(next_midnight) 对齐 |
