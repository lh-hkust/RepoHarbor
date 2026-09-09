## 1. AppState 修改 + Platform 修复

- [ ] 1.1 在 `AppState` 结构体新增 `data_dir: PathBuf`、`snapshot_in_progress: Arc<AtomicBool>`、`last_snapshot_at: Arc<Mutex<Option<Instant>>>` 三个字段（`crates/server/src/state.rs`）。更新 `AppState::new()` 的两个初始化路径（环境变量分支和默认路径分支）填充 `data_dir`（与 `cache_dir` 的父目录一致），`snapshot_in_progress` 初始化为 `false`，`last_snapshot_at` 初始化为 `None`。验证：`cargo build` 编译通过。
- [ ] 1.2 新建 `crates/core/src/platform.rs` 模块，包含 `detect_platform(url: &str) -> String` 函数。从 URL host 部分推导平台标识（`github.com` → `"github"`，`gitee.com` → `"gitee"`，`gitlab.com` → `"gitlab"`，其他 → `"unknown"`）。支持 HTTPS、SSH、带端口、无 `.git` 后缀、带尾斜杠等 URL 格式。在 `crates/core/src/lib.rs` 中注册模块。验证：`cargo test` 新增单元测试覆盖各平台 URL 和异常 URL。
- [ ] 1.3 修复所有仓库创建点使用 `detect_platform` 替代硬编码 `"github"`：`crates/server/src/routes/items.rs:431`、`crates/core/src/db/repository/sync_item.rs:823`、`crates/core/src/db/repository/git_repo.rs:65`。验证：`cargo build` 编译通过。
- [ ] 1.4 在系统启动时批量修正已有 `git_repositories` 记录中 `platform = "github"` 但 URL host 非 github.com 的记录。验证：`cargo test` 新增测试覆盖迁移逻辑。

## 2. DB Migration

- [ ] 2.1 创建 `storage_snapshots` 表的 migration 文件（`m20250909_storage_snapshots.rs`），包含 id（自增主键）、dock_id（TEXT NULL）、snapshot_date（DATE）、dock_path_size（BIGINT）、sync_items_size（BIGINT）、source_size（BIGINT DEFAULT 0）、release_size（BIGINT DEFAULT 0）、files_count（BIGINT）、sync_items_count（INTEGER DEFAULT 0）、created_at（TIMESTAMP）。`UNIQUE(dock_id, snapshot_date)` 约束支持 UPSERT。验证：`cargo build` 编译通过，migration 在启动时自动执行。
- [ ] 2.2 创建 `storage_snapshots` entity 模型（`crates/core/src/db/entity/storage_snapshot.rs`）和 repository trait + 实现（`crates/core/src/db/repository/storage_snapshot.rs`），包含 upsert、query_trend、delete_before_date 方法。验证：`cargo build` 编译通过。

## 3. Backend API — 存储概览

- [ ] 3.1 实现 `GET /api/stats/storage-overview` 端点（`crates/server/src/routes/stats.rs`），从 `AppState.data_dir` 遍历除 cache 外内容计算 `program_data_size`，从 `AppState.cache_dir` 计算 `cache_size`，复用已有 `GET /api/disk-usage` 逻辑获取磁盘使用量。遍历在 `spawn_blocking` 中执行。验证：`cargo test` 新增 API 测试通过。
- [ ] 3.2 注册 `/api/stats/storage-overview` 路由到 `crates/server/src/routes/mod.rs`。验证：`cargo build` 编译通过，端点可访问。

## 4. Backend API — 存储趋势

- [ ] 4.1 实现每日定时快照采集任务（在 `main.rs` 中注册独立 tokio 任务），采集流程：设置 `snapshot_in_progress = true`（非阻塞，不修改 `scheduler_enabled`）→ 轮询 `task_manager.running_count()` 等待正在执行的同步任务完成（5 分钟超时，超时后记录警告继续采集）→ 遍历所有 dock 的 root_path + DB 聚合（定期检查 `shutdown_flag`）→ 事务写入 `storage_snapshots` 表（UPSERT by dock_id + date）→ 写入全局汇总行（dock_id = NULL）→ 清理 90 天前记录 → 设置 `snapshot_in_progress = false`（无论成功/失败/异常）。`scheduler_tick()` 在处理同步项前检查 `!snapshot_in_progress`（与 `scheduler_enabled` 并列）。定时机制：午夜对齐 — 计算下一个午夜时间戳，`tokio::time::sleep_until(next_midnight)` 首次触发，然后 `tokio::time::interval(Duration::from_secs(86400))` 后续触发。使用 `tokio::select!` 等待关机信号，优雅退出。验证：手动触发 `POST /api/stats/storage-snapshot` 后表中有记录，`snapshot_in_progress` 恢复为 false。
- [ ] 4.2 实现 `POST /api/stats/storage-snapshot` 端点（手动触发采集，使用 `snapshot_in_progress` 标志互斥，如已在采集中返回 409 Conflict）。验证：`cargo test` 新增 API 测试通过。
- [ ] 4.3 实现 `GET /api/stats/storage-trend` 端点，支持 `days` 和 `dock_id` 参数，从 `storage_snapshots` 表查询趋势数据。响应包含 `growth_rate`（与前一日增长率百分比，首日为 null，前一快照 >36 小时为 null（陈旧检测），前一快照 total_size == 0 为 null（避免除零）；计算时 cast 到 f64；`|growth_rate| > 10%` 时 `anomaly: true`，`anomaly_type: "growth"` 或 `"shrink"`）和 `anomaly`/`anomaly_type`。验证：`cargo test` 新增 API 测试覆盖全局趋势、单 dock 趋势、空数据、增长率计算、陈旧检测、异常标注场景。
- [ ] 4.4 注册 `/api/stats/storage-snapshot` 和 `/api/stats/storage-trend` 路由。验证：`cargo build` 编译通过。
- [ ] 4.5 实现启动行为：启动时查询 `storage_snapshots` 表，如无任何记录，30 秒延迟后立即采集一次（让服务器绑定端口）。然后开始午夜对齐的 24 小时循环。如已有快照，等待下一个午夜 tick。使用 `snapshot_in_progress` AtomicBool 互斥防止启动采集与定时采集并发。验证：`cargo test` 新增测试覆盖首次启动采集和已有快照场景。

## 5. Backend API — 按 Git 平台聚合

- [ ] 5.1 实现 `GET /api/stats/storage-by-platform` 端点，使用 raw SQL 从 `sync_items` JOIN `git_repositories` 按 `git_repositories.platform` 字段 `GROUP BY` 聚合 storage_size。支持 `dock_id` 可选参数。验证：`cargo test` 新增 API 测试覆盖全局聚合、单 dock 聚合、空数据、unknown 平台分组场景。
- [ ] 5.2 注册 `/api/stats/storage-by-platform` 路由。验证：`cargo build` 编译通过。

## 6. Backend API — Top-N 仓库排行

- [ ] 6.1 实现 `GET /api/stats/storage-top-repos` 端点，从 `sync_items` JOIN `git_repositories` 按 storage_size 降序排列，支持 `dock_id` 和 `limit`（默认 10，可选 10/20/50）参数。每项返回 `repo_name`、`repo_owner`、`dock_id`、`dock_name`、`platform`、`storage_size`、`sync_items_count`、`source_count`、`release_count`。验证：`cargo test` 新增 API 测试覆盖全局排行、单 dock 排行、空数据、limit 参数场景。
- [ ] 6.2 注册 `/api/stats/storage-top-repos` 路由。验证：`cargo build` 编译通过。

## 7. Backend API — 重构 GET /api/stats/storage（BREAKING）

- [ ] 7.1 重构 `StorageStatsResponse` 和 `DockStorageStats` 结构体，将 `total_size` 拆分为 `dock_path_size`（嵌套对象：files_count + total_size）和 `sync_items_size`（嵌套对象：total + source_size + release_size + source_count + release_count）。新增 `total_repos` 字段。不保留旧字段 alias。验证：`cargo build` 编译通过。
- [ ] 7.2 更新 `get_storage_stats` handler 逻辑，按新结构填充数据。验证：`cargo test` 更新现有 stats 测试以匹配新响应结构。
- [ ] 7.3 更新 `crates/server/tests/stats_test.rs` 中所有现有测试以匹配新 API 响应结构。验证：`cargo test` 全部通过。

## 8. Frontend — 类型与 API 层

- [ ] 8.1 更新 `frontend/src/domain.ts` 中的 `StorageStats` 和 `DockStorageStats` 接口，匹配新后端响应结构（嵌套 dock_path_size 和 sync_items_size）。新增 `StorageOverview`、`StorageTrend`、`StorageTrendPoint`（含 growth_rate/anomaly/anomaly_type）、`StorageByPlatform`、`StorageTopRepo` 接口。验证：TypeScript 类型检查通过。
- [ ] 8.2 更新 `frontend/src/api.ts`，新增 `getStorageOverview`、`getStorageTrend`、`getStorageByPlatform`、`getStorageTopRepos`、`triggerStorageSnapshot` 方法。验证：TypeScript 类型检查通过。
- [ ] 8.3 安装 recharts 依赖（`npm install recharts`）。验证：`package.json` 中包含 recharts。

## 9. Frontend — 图表色板与主题

- [ ] 9.1 在 CSS 中定义 Okabe-Ito 色盲安全色板 CSS 变量（`--chart-color-1` 到 `--chart-color-8`），包含亮色（`#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`）和暗色（更亮变体 `#FFAA33, #7AC4E9, #30BE8C, #FFEE55, #3092D2, #F07E22, #DC8AB7, #CCCCCC`）两套色板。验证：CSS 变量在浏览器中可访问。
- [ ] 9.2 实现 `useChartTheme` hook（`frontend/src/hooks/useChartTheme.ts`），根据当前应用主题返回对应的色板数组和坐标轴颜色。验证：TypeScript 类型检查通过，主题切换时色板更新。

## 10. Frontend — 仪表盘重构（Tab 布局）

- [ ] 10.1 重构 `StorageStatsView.tsx` 为 Tab 分区布局，Tab 顺序：概览 → 排行 → 趋势 → 平台。沿用 SettingsView 模式（`useState<Tab>` + button + 条件渲染），Tab 标签带图标。默认展示概览 Tab。渐进式加载：概览数据立即获取（阻塞渲染），排行/趋势/平台数据在概览渲染后后台预取；切换 Tab 时如有缓存数据立即显示，无则显示骨架屏。验证：Tab 切换正常，骨架屏加载状态正确，预取数据正常。
- [ ] 10.2 概览 Tab（视觉分区）：顶部区域（首屏可见）— 磁盘使用环形图（recharts PieChart innerRadius，移除手写 DonutChart）+ 3 个关键统计卡片（总大小、dock 数、文件数）；底部区域（滚动）— dock 卡片网格 + 缓存信息。磁盘使用率 >80% 显示警告色。环形图容器添加 `role="img"` 和 `aria-label`。Tooltip 使用 `formatBytes()` 格式化。验证：概览 Tab 渲染正确，视觉分区清晰。
- [ ] 10.3 趋势 Tab：实现各 dock 按天趋势面积图（recharts AreaChart，非 LineChart），数据从 `getStorageTrend` API 获取。支持时间范围选择器（7 天 / 30 天 / 90 天 / 全部，默认 30 天）。面积图上标注增长率超过 10% 的异常点。`growth_rate` 为 null 时前端显示 '—'。图表包裹在显式高度的 ResponsiveContainer 中。验证：面积图渲染正确，时间范围切换正常，异常点标注正确，null 增长率显示 '—'。
- [ ] 10.4 平台 Tab：实现 Git 平台占比水平条形图（recharts BarChart layout="vertical"，非 PieChart），数据从 `getStorageByPlatform` API 获取。点击某平台展示该平台下仓库列表。验证：条形图渲染正确，点击交互正常。
- [ ] 10.5 排行 Tab：实现 Top-N 仓库排行列表，数据从 `getStorageTopRepos` API 获取。紧凑工具栏行包含：按仓库名搜索（文本输入）、按平台筛选（下拉）、排序方式（存储大小（默认）/增长率/文件数）、Top 10/20/50 选择器。每项包含仓库名、所属 dock、存储大小、同步项数。验证：排行列表渲染正确，搜索/筛选/排序/limit 切换正常。
- [ ] 10.6 实现分层交互下钻：点击概览 Tab 的 dock 饼图 → 展示该 dock 下各仓库占用列表（数据来自 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>`）；点击仓库 → 展示该仓库文件数和同步项大小（数据来自 `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>`）。验证：下钻交互流程正常。
- [ ] 10.7 更新 dock 卡片展示双重大小：`dock_path_size`（标注"路径实际占用"）和 `sync_items_size`（标注"同步项累计大小"），差异时 tooltip 解释。验证：卡片正确展示双重大小。
- [ ] 10.8 实现刷新按钮，手动更新当前 Tab 的所有数据和图表。验证：刷新按钮 loading 状态正常，数据更新。
- [ ] 10.9 更新 `frontend/src/i18n.ts`，新增所有新 UI 文案的 i18n 键（en + zh），包括 Tab 名称、排行表头、异常标注、趋势范围选择器等。验证：中英文切换正常。

## 11. 集成测试

- [ ] 11.1 更新 `crates/server/tests/list_endpoints_test.rs` 中涉及 `/api/stats/storage` 的测试以匹配新响应结构。验证：`cargo test` 全部通过。
- [ ] 11.2 新增集成测试覆盖所有新端点：`/api/stats/storage-overview`、`/api/stats/storage-trend`、`/api/stats/storage-by-platform`、`/api/stats/storage-top-repos`、`/api/stats/storage-snapshot`。验证：`cargo test` 全部通过。
- [ ] 11.3 运行全量测试套件 `cargo test`，确认 0 个测试失败。验证：全部测试通过。
