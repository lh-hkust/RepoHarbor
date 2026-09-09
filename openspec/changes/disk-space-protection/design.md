## Context

当前同步引擎（`crates/core/src/task_manager.rs:823` `execute_sync_phases`）在 4 个阶段执行同步：Phase 0 dirty cleanup → Phase 1 clone（写入 cache_dir）→ Phase 2 compare → Phase 3 apply（写入 dock root_path 目标目录）。整个流程不检查磁盘剩余空间，空间不足时同步中途失败，留下不完整文件和目录。`SyncError` 枚举（`crates/core/src/error.rs:5`）现有 6 个变体（Network、Auth、NotFound、GitError、ApiRateLimit、Other），无磁盘空间相关错误。`AppState`（`crates/server/src/state.rs:23`）已有 `cache_dir: PathBuf` 和 `dock_repo` 可获取 dock root_path。参见 proposal.md - Why。

## Goals / Non-Goals

**Goals:**

- 在 clone 和 apply 阶段前检查磁盘剩余空间
- 空间不足时返回包含所需空间和剩余空间的友好错误
- 提供按 dock 查询磁盘使用情况的 API
- 前端展示磁盘使用信息

**Non-Goals:**

- 不实现磁盘空间预测或趋势分析
- 不实现磁盘空间自动清理
- 不修改数据库 schema
- 不实现按同步项粒度的空间预估（首版按 dock 粒度）

## Decisions

### D1: 磁盘空间查询方式 — fs2 crate

**选择**: 引入 `fs2` crate 提供跨平台磁盘空间查询

**理由**: `fs2` 是成熟的跨平台 crate，提供 `available_space()` 和 `total_space()` 方法，支持 Windows、macOS 和 Linux。无需自行处理平台差异。

**替代方案**: (1) 使用 `std::fs::statvfs`（仅 Unix）—不支持 Windows；(2) 手动调用系统命令（`df`/`wmic`）—不可靠且需处理输出解析

### D2: 检查时机 — clone 和 apply 阶段前

**选择**: 在 Phase 1 clone 前检查 cache_dir 所在磁盘，在 Phase 3 apply 前检查目标目录所在磁盘

**理由**: clone 阶段写入 cache_dir（可能较大），apply 阶段写入 dock root_path（目标目录）。两阶段可能位于不同磁盘分区，需分别检查。compare 阶段只读不写，无需检查。

**替代方案**: 仅在 apply 前检查一次 — clone 阶段也可能因空间不足失败，且 cache 和目标可能在不同磁盘

### D3: 空间预估方式 — GitHub API 元数据 + compare 结果 + 安全阈值

**选择**: 
- clone 阶段前：从 GitHub API 获取仓库 `size` 字段（KB）作为预估大小；release 同步从 API 获取 assets `size` 总和
- apply 阶段前：使用 compare 阶段计算出的变更文件总大小
- 两者均加上可配置的安全阈值（默认 1GB）

**理由**: GitHub API 的 repository 对象提供 `size` 字段（KB），release assets 提供 `size` 字段。在 clone 前即可获取预估大小，无需先 clone。compare 阶段已计算变更列表，可精确获取待写入文件总大小。安全阈值覆盖元数据、临时文件等开销。

**替代方案**: (1) 使用 `count_files_and_size_unbounded` 获取已 clone 的源目录大小 — clone 后才能获取，检查时机太晚；(2) 固定阈值（如 10GB）—不适应不同规模仓库；(3) 精确计算含文件系统开销 —过于复杂，YAGNI

**注意**: 非 GitHub 仓库（直接 URL）无 API 元数据，回退到 clone 后检查或使用固定阈值

### D4: 错误类型 — 新增 SyncError::DiskSpace

**选择**: 在 `SyncError` 枚举新增 `DiskSpace { required_space: u64, available_space: u64 }` 变体，`category()` 返回 `"disk_space"`

**理由**: 与现有错误分类模式一致（Network→"network"、Auth→"auth" 等），前端可根据 category 展示不同 UI

**替代方案**: 使用 `SyncError::Other` —丢失结构化信息，前端无法区分

### D5: API 路由设计

**选择**: `GET /api/disk-usage`（全局）和 `GET /api/disk-usage?dock_id=<id>`（单 dock）

**响应结构体**:
- 全局: `DiskUsageResponse { total_bytes, used_bytes, available_bytes, docks: Vec<DockDiskUsage> }`
- 单 dock: `DockDiskUsage { dock_id, dock_name, root_path, total_bytes, used_bytes, available_bytes }`

**理由**: 与现有 API 路由模式一致（`/api/stats/storage`、`/api/docks` 等）

### D6: 前端组件结构

**选择**: 在 dock 详情页和同步预览中展示磁盘使用信息，新增 `DiskUsageBar` 组件（进度条样式）；新增 `StorageStatsView` 页面（环形图 + 统计卡片 + Dock 详情 + 缓存目录）

**理由**: 进度条直观展示已用/剩余比例，与现有 UI 风格一致。空间不足时变红警告。存储统计页提供全局视图，环形图 + 卡片布局提供更丰富的数据展示。

### D7: disk_space_threshold_gb 设置项

**选择**: 在 Settings API (`SettingsResponse` / `UpdateSettingsBody`) 中暴露 `disk_space_threshold_gb` 字段，前端 Settings 页面 Program 标签页提供数字输入框

**理由**: 用户需要可配置的磁盘空间阈值，默认 1GB。通过 Settings API 读写，与现有设置项（cache_ttl_days、pause_timeout_hours 等）模式一致。

**替代方案**: 使用配置文件 — 不如 API 灵活，无法运行时修改

## Risks / Trade-offs

- [空间预估不精确] → 首版使用源目录大小 + 安全阈值，可能高估或低估；安全阈值可配置以调整
- [fs2 crate 依赖] → 新增 1 个 crate 依赖；fs2 维护活跃，无安全风险
- [检查与写入之间的时间窗口] → 检查后到实际写入有短暂延迟，其他进程可能消耗空间；安全阈值覆盖此风险
- [网络文件系统] → fs2 对 NFS/SMB 的空间查询可能不准确；首版接受此限制

## Open Questions

- 后续 change `storage-analytics` 将扩展为按 repo/type 多维查询和列表按大小排序/筛选，当前 change 不包含这些功能
