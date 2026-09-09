## 1. DB Migration

- [ ] 1.1 创建 `storage_snapshots` 表的 migration 文件（`m20250909_storage_snapshots.rs`），包含 id（自增主键）、dock_id（TEXT NULL）、snapshot_date（DATE）、dock_path_size（BIGINT）、sync_items_size（BIGINT）、source_size（BIGINT DEFAULT 0）、release_size（BIGINT DEFAULT 0）、files_count（BIGINT）、sync_items_count（INTEGER DEFAULT 0）、created_at（TIMESTAMP）。验证：`cargo build` 编译通过，migration 在启动时自动执行。
- [ ] 1.2 创建 `storage_snapshots` entity 模型（`crates/core/src/db/entity/storage_snapshot.rs`）和 repository trait + 实现（`crates/core/src/db/repository/storage_snapshot.rs`），包含 upsert、query_trend 方法。验证：`cargo build` 编译通过。

## 2. Backend API — 存储概览

- [ ] 2.1 实现 `GET /api/stats/storage-overview` 端点（`crates/server/src/routes/stats.rs`），返回 total_repos、program_data_size（遍历 data_dir 除 cache 外）、cache_size、disk_total_bytes/used_bytes/available_bytes。复用已有 `GET /api/disk-usage` 逻辑。验证：`cargo test` 新增 API 测试通过。
- [ ] 2.2 注册 `/api/stats/storage-overview` 路由到 `crates/server/src/routes/mod.rs`。验证：`cargo build` 编译通过，端点可访问。

## 3. Backend API — 存储趋势

- [ ] 3.1 实现每日定时快照采集任务（在 scheduler 或启动时注册），遍历所有 dock 的 root_path + DB 聚合，写入 `storage_snapshots` 表。验证：手动触发 `POST /api/stats/storage-snapshot` 后表中有记录。
- [ ] 3.2 实现 `POST /api/stats/storage-snapshot` 端点（手动触发采集）。验证：`cargo test` 新增 API 测试通过。
- [ ] 3.3 实现 `GET /api/stats/storage-trend` 端点，支持 `days` 和 `dock_id` 参数，从 `storage_snapshots` 表查询趋势数据。验证：`cargo test` 新增 API 测试覆盖全局趋势、单 dock 趋势、空数据场景。
- [ ] 3.4 注册 `/api/stats/storage-snapshot` 和 `/api/stats/storage-trend` 路由。验证：`cargo build` 编译通过。

## 4. Backend API — 按 Git 平台聚合

- [ ] 4.1 实现 `GET /api/stats/storage-by-platform` 端点，使用 raw SQL 从 `sync_items` JOIN `git_repositories` 提取 URL host 聚合 storage_size。验证：`cargo test` 新增 API 测试覆盖全局聚合、单 dock 聚合、空数据场景。
- [ ] 4.2 注册 `/api/stats/storage-by-platform` 路由。验证：`cargo build` 编译通过。

## 5. Backend API — 重构 GET /api/stats/storage（BREAKING）

- [ ] 5.1 重构 `StorageStatsResponse` 和 `DockStorageStats` 结构体，将 `total_size` 拆分为 `dock_path_size`（嵌套对象：files_count + total_size）和 `sync_items_size`（嵌套对象：total + source_size + release_size + source_count + release_count）。新增 `total_repos` 字段。验证：`cargo build` 编译通过。
- [ ] 5.2 更新 `get_storage_stats` handler 逻辑，按新结构填充数据。验证：`cargo test` 更新现有 stats 测试以匹配新响应结构。
- [ ] 5.3 更新 `crates/server/tests/stats_test.rs` 中所有现有测试以匹配新 API 响应结构。验证：`cargo test` 全部通过。

## 6. Frontend — 类型与 API 层

- [ ] 6.1 更新 `frontend/src/domain.ts` 中的 `StorageStats` 和 `DockStorageStats` 接口，匹配新后端响应结构（嵌套 dock_path_size 和 sync_items_size）。新增 `StorageOverview`、`StorageTrend`、`StorageByPlatform` 接口。验证：TypeScript 类型检查通过。
- [ ] 6.2 更新 `frontend/src/api.ts`，新增 `getStorageOverview`、`getStorageTrend`、`getStorageByPlatform`、`triggerStorageSnapshot` 方法。验证：TypeScript 类型检查通过。
- [ ] 6.3 安装 recharts 依赖（`npm install recharts`）。验证：`package.json` 中包含 recharts。

## 7. Frontend — 仪表盘重构

- [ ] 7.1 重构 `StorageStatsView.tsx` 概览区：展示 dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图（recharts PieChart）。磁盘使用率 >80% 显示警告色。验证：页面渲染正确，环形图显示。
- [ ] 7.2 实现 dock 占用比例饼图（recharts PieChart），数据从 `stats.docks` 的 `sync_items_size.total` 取值。点击饼图某 dock 触发下钻。验证：饼图渲染正确，点击交互正常。
- [ ] 7.3 实现 Git 平台占比饼图，数据从 `getStorageByPlatform` API 获取。点击某平台展示该平台下仓库列表。验证：饼图渲染正确，点击交互正常。
- [ ] 7.4 实现 source/release 占比可视化（饼图或条形图），数据从 `stats.sync_items_size` 取值。验证：图表渲染正确。
- [ ] 7.5 实现各 dock 按天趋势折线图（recharts LineChart），数据从 `getStorageTrend` API 获取。支持选择时间范围（7天/30天/90天）。验证：折线图渲染正确，时间范围切换正常。
- [ ] 7.6 实现分层交互下钻：点击 dock 饼图 → 展示该 dock 下各仓库占用列表；点击仓库 → 展示该仓库文件数和同步项大小。验证：下钻交互流程正常。
- [ ] 7.7 更新 dock 卡片展示双重大小：`dock_path_size`（标注"路径实际占用"）和 `sync_items_size`（标注"同步项累计大小"），差异时 tooltip 解释。验证：卡片正确展示双重大小。
- [ ] 7.8 实现刷新按钮，手动更新所有数据和图表。验证：刷新按钮 loading 状态正常，数据更新。
- [ ] 7.9 更新 `frontend/src/i18n.ts`，新增所有新 UI 文案的 i18n 键（en + zh）。验证：中英文切换正常。

## 8. 集成测试

- [ ] 8.1 更新 `crates/server/tests/list_endpoints_test.rs` 中涉及 `/api/stats/storage` 的测试以匹配新响应结构。验证：`cargo test` 全部通过。
- [ ] 8.2 新增集成测试覆盖所有新端点：`/api/stats/storage-overview`、`/api/stats/storage-trend`、`/api/stats/storage-by-platform`、`/api/stats/storage-snapshot`。验证：`cargo test` 全部通过。
- [ ] 8.3 运行全量测试套件 `cargo test`，确认 0 个测试失败。验证：全部测试通过。
