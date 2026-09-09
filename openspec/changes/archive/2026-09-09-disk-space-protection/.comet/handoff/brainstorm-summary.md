# Brainstorm Summary

- Change: disk-space-protection
- Date: 2026-09-08

## 确认的技术方案

### 实现方式：逻辑分离（方案 A）
- `get_disk_usage(path: &Path) -> DiskUsage`：使用 fs2 查询真实磁盘
- `check_disk_space(available: u64, required: u64, threshold: u64) -> Result<(), SyncError>`：纯逻辑函数
- `fetch_repo_size(owner, repo, proxy, quota_tracker) -> Result<u64, SyncError>`：GitHub API 调用，放在 releases.rs
- `calculate_changes_size(source: &Path, changes: &[PreviewChange]) -> u64`：从 changes 计算待写入大小
- 不使用 trait 抽象，与现有代码库模式一致

### 平台支持范围
- 仅支持 GitHub API 获取仓库大小
- 非 GitHub 仓库跳过 clone 前检查，仅做 apply 前检查
- 后续在 storage-analytics change 中扩展多平台支持

### 模块结构
- `crates/core/src/disk_space.rs`：磁盘空间查询和检查逻辑
- `crates/core/src/releases.rs` 新增 `fetch_repo_size` 函数
- `crates/server/src/routes/disk_usage.rs`：磁盘使用查询 API 路由
- `frontend/src/components/DiskUsageBar.tsx`：前端磁盘使用展示组件

### 关键设计点
- fs2 crate：跨平台磁盘空间查询
- SyncError::DiskSpace { required_space: u64, available_space: u64 }
- Settings 新增 disk_space_threshold_gb: u32（默认 1）
- execute_sync_phases 中 clone 前（GitHub 仓库）和 apply 前插入检查
- 全局 DiskUsage API 响应包含 cache 目录信息
- GitHub API 限速时降级为跳过 clone 检查

## 关键取舍与风险

- [空间预估不精确] GitHub API size 字段为 KB 精度；安全阈值覆盖
- [fs2 crate 依赖] 新增 1 个 crate 依赖；fs2 成熟稳定
- [检查与写入时间窗口] 安全阈值（默认 1GB）覆盖
- [非 GitHub 仓库无 clone 前检查] git clone 可能因空间不足失败，IO 错误可捕获

## 测试策略

- 纯逻辑函数（check_disk_space）：单元测试，覆盖充足/不足/边界值
- 磁盘查询函数（get_disk_usage）：tempdir + 真实文件系统
- GitHub API 函数（fetch_repo_size）：集成测试（需网络）
- API 路由：axum 测试框架，覆盖全局/单 dock/不存在
- execute_sync_phases：集成测试，磁盘空间充足时正常同步

## Spec Patch

- 在 `disk-space-guard/spec.md` 补充"非 GitHub 仓库跳过 clone 检查"场景
- 在 `sync-engine/spec.md` 补充"非 GitHub 仓库跳过 clone 检查"场景
