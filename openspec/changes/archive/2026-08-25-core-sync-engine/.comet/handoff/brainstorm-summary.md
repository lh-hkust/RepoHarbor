# Brainstorm Summary

- Change: core-sync-engine
- Date: 2026-08-17

## Confirmed Technical Approach

### 1. Two-Phase Sync Flow (preview → execute)
- `POST /api/sync/preview` 执行 clone + compare + 异常检测，返回 previewId + changes + exceptions
- `POST /api/sync/execute` 传入 previewId 复用缓存结果，执行写入
- 正常同步：前端自动 preview → execute（无用户确认）
- 异常同步：preview 检测到异常 → 用户确认 → execute with force=true

### 2. Clone Result Caching (in-memory + disk)
- 内存层：`Arc<Mutex<HashMap<Uuid, CachedPreview>>>` — 即时复用
- 磁盘层：`~/.repomirror/cache/<item_id>/` — 跨重启持久化
- TTL：默认 7 天，可通过 `cache_ttl_days` 设置项配置
- 清理：后台 tokio 任务每小时扫描过期缓存

### 3. Error Type System (thiserror enum)
- `SyncError` 枚举：Network, Auth, NotFound, GitError, ApiRateLimit, Other
- `category()` 方法返回分类字符串
- `SyncException` 结构体：MassDeletion, LicenseTypeChange, SourceUnavailable

### 4. License Type Identification
- 解析许可证文件头部内容识别类型（MIT, Apache2, GPL, BSD, MPL, Proprietary 等）
- 检测许可证文件变更时：读取旧/新内容 → 识别类型 → 类型不同则高严重度异常
- Phase 4 扩展为 LLM 风险分析（被迫开源、商业授权等）

### 5. Repository Trait Pattern
- `core/repository.rs` 定义 trait：RootDirectoryRepository, SyncItemRepository, DestinationRepository, SettingsRepository
- `core/db.rs` 实现 SqliteRepository
- Server handler 依赖 trait，支持 mock 测试

### 6. Configuration Decisions
- SQLite 路径：平台数据目录（Windows: %APPDATA%/repomirror/, macOS: ~/Library/Application Support/repomirror/, Linux: ~/.local/share/repomirror/），可通过 `db_path` 设置项修改
- 异常暂停超时：默认 24 小时，可通过 `pause_timeout_hours` 设置项配置
- 许可证检测：文件名 + 内容类型识别（非仅文件名）

## Key Trade-offs and Risks

- **内存缓存 vs 无状态**：内存缓存提高性能但重启后丢失；磁盘缓存持久但需空间管理 → 两者结合
- **两阶段 vs 单端点**：两阶段增加 API 轮次但提供清晰的预览-执行分离 → 用户选择两阶段
- **许可证类型识别准确性**：基于模式匹配可能误判 → 标记为 Unknown 时降级为文件名检测
- **Repository trait 增加代码量**：但提供可测试性和关注点分离 → 值得

## Testing Strategy

- 单元测试：core 模块独立测试（临时 git 仓库、内存 SQLite）
- 集成测试：server API 端点（axum::test、测试数据库）
- E2E 测试：完整流程（创建→预览→执行→验证文件）
- 许可证识别测试：各许可证文件样本

## Spec Patches

1. `specs/sync-engine/spec.md`：更新许可证检测需求（类型识别替代文件名检测）
2. `specs/config-management/spec.md`：新增 cache_ttl_days、db_path、pause_timeout_hours 设置项
3. `specs/rest-api/spec.md`：更新同步端点为两阶段流程
