# Comet Design Handoff

- Change: disk-space-protection
- Phase: design
- Mode: compact
- Context hash: 57dc53408e06d058cdb9f34291ac8b5e77c723ed96461b5cfd959c6011e10343

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/disk-space-protection/proposal.md

- Source: openspec/changes/disk-space-protection/proposal.md
- Lines: 1-33
- SHA256: 215d9602f8fb3cc34c0985e85038bbe7239e57e5c7306332bb38c92bd872399d

```md
## Why

当前同步引擎在写入文件前**不检查磁盘剩余空间**。同步任务（尤其是 release 同步）可能下载大量资产文件，如果目标磁盘空间不足：

1. 同步中途失败，留下不完整的文件和目录
2. 磁盘空间耗尽可能导致系统其他程序异常
3. 错误信息不直观——用户看到的是 IO 错误而非"磁盘空间不足"

同步是异步流程，磁盘空间检查时机需确保在实际写入时仍然有效，而非仅在请求提交时。

## What Changes

- 同步引擎在文件写入前必须检查磁盘剩余空间是否足以容纳待写入内容；不足时拒绝同步并返回友好的错误信息（包含所需空间与剩余空间）
- 提供按 dock 查询所在磁盘使用情况（总量/已用/剩余）的能力
- 前端在 dock 详情页和同步前展示磁盘空间信息，空间不足时给出明确提示

## Capabilities

### New Capabilities

- `disk-space-guard`: 同步前磁盘空间检查——检查剩余空间，不足时拒绝同步并返回友好错误
- `disk-usage-query`: 磁盘使用查询——按 dock 查询所在磁盘的总量/已用/剩余空间

### Modified Capabilities

- `sync-engine`: 同步流程在文件写入前增加磁盘空间检查步骤

## Impact

- **代码**：涉及同步引擎、错误处理、API 层、前端
- **依赖**：可能需要引入跨平台磁盘空间查询能力
- **数据库**：无 schema 变更
- **API**：新增磁盘使用查询端点
- **测试**：需覆盖空间不足拒绝同步、空间充足正常通过、磁盘使用查询等场景
```

## openspec/changes/disk-space-protection/design.md

- Source: openspec/changes/disk-space-protection/design.md
- Lines: 1-85
- SHA256: 9ea51dd3609db62eb41b47f892573fd978238d3d4354661977ff37d31033a19c

[TRUNCATED]

```md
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

**选择**: 在 dock 详情页和同步预览中展示磁盘使用信息，新增 `DiskUsageBar` 组件（进度条样式）

**理由**: 进度条直观展示已用/剩余比例，与现有 UI 风格一致。空间不足时变红警告。

## Risks / Trade-offs

- [空间预估不精确] → 首版使用源目录大小 + 安全阈值，可能高估或低估；安全阈值可配置以调整
- [fs2 crate 依赖] → 新增 1 个 crate 依赖；fs2 维护活跃，无安全风险
- [检查与写入之间的时间窗口] → 检查后到实际写入有短暂延迟，其他进程可能消耗空间；安全阈值覆盖此风险

```

Full source: openspec/changes/disk-space-protection/design.md

## openspec/changes/disk-space-protection/tasks.md

- Source: openspec/changes/disk-space-protection/tasks.md
- Lines: 1-38
- SHA256: e28c60ad1f219a7b8e7c14edd3b409d6676de82323c30a1fbb5f19fc1ba18b01

```md
## 1. 后端 — 依赖与基础设施

- [ ] 1.1 在 `crates/core/Cargo.toml` 添加 `fs2` crate 依赖；验证 `cargo build` 通过
- [ ] 1.2 在 `crates/core/src/` 新增 `disk_space.rs` 模块，实现 `get_disk_usage(path: &Path) -> (u64, u64, u64)`（total, used, available）函数；验证编译通过
- [ ] 1.3 在 `crates/core/src/lib.rs` 注册 `pub mod disk_space;`；验证 `cargo build` 通过

## 2. 后端 — 错误类型扩展

- [ ] 2.1 在 `crates/core/src/error.rs` 的 `SyncError` 枚举新增 `DiskSpace { required_space: u64, available_space: u64 }` 变体；在 `category()` 返回 `"disk_space"`；验证编译通过
- [ ] 2.2 添加单元测试：验证 `DiskSpace` 错误的 `category()` 返回 `"disk_space"`；验证 `cargo test` 通过

## 3. 后端 — 同步引擎磁盘空间检查

- [ ] 3.1 在 `crates/core/src/disk_space.rs` 新增 `check_disk_space(path: &Path, required: u64, threshold: u64) -> Result<(), SyncError>` 函数；空间不足时返回 `SyncError::DiskSpace`；验证编译通过
- [ ] 3.2 在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` Phase 1 clone 前添加 cache_dir 磁盘空间检查（使用 `count_files_and_size_unbounded` 获取源目录大小 + 安全阈值）；验证编译通过
- [ ] 3.3 在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` Phase 3 apply 前添加目标目录磁盘空间检查（使用 compare 后的 changes 总大小 + 安全阈值）；验证 `cargo build` 通过
- [ ] 3.4 添加集成测试：磁盘空间充足时正常同步；磁盘空间不足时返回 `disk_space` 错误；验证 `cargo test` 通过

## 4. 后端 — 磁盘使用查询 API

- [ ] 4.1 在 `crates/server/src/routes/` 新增 `disk_usage.rs` 模块，定义 `DiskUsageResponse` 和 `DockDiskUsage` 响应结构体；验证编译通过
- [ ] 4.2 实现 `GET /api/disk-usage` 全局查询 handler：遍历所有 dock，查询各自磁盘使用情况；验证 `cargo build` 通过
- [ ] 4.3 实现 `GET /api/disk-usage?dock_id=<id>` 单 dock 查询 handler：dock 不存在返回 404；验证 `cargo build` 通过
- [ ] 4.4 在 `crates/server/src/routes/mod.rs` 注册 disk_usage 路由；验证 API 可访问
- [ ] 4.5 添加 API 集成测试：全局查询（空数据/有数据）、单 dock 查询（存在/不存在）；验证 `cargo test` 通过

## 5. 前端 — 磁盘使用展示

- [ ] 5.1 在 `frontend/src/domain.ts` 添加 `DiskUsage` 和 `DockDiskUsage` 接口；验证 TypeScript 编译通过
- [ ] 5.2 在 `frontend/src/api.ts` 添加 `getDiskUsage(dockId?)` API 调用函数；验证 TypeScript 编译通过
- [ ] 5.3 新增 `frontend/src/components/DiskUsageBar.tsx` 组件：进度条样式展示已用/剩余比例，空间不足时变红警告；验证组件渲染无报错
- [ ] 5.4 在 dock 详情区域和同步预览中展示 `DiskUsageBar`；空间不足时给出明确提示；验证界面交互正常
- [ ] 5.5 添加国际化文本：在 `frontend/src/i18n.ts` 添加磁盘使用相关翻译键值（en + zh）；验证中英文切换正常

## 6. 文档与集成验证

- [ ] 6.1 更新 `README.md` 和 `README.zh-CN.md`，在功能列表中添加磁盘空间保护说明；验证文档内容正确
- [ ] 6.2 集成验证：`cargo build` + `cargo test` + 前端 `npm run build`（如可执行）全部通过

```

## openspec/changes/disk-space-protection/specs/disk-space-guard/spec.md

- Source: openspec/changes/disk-space-protection/specs/disk-space-guard/spec.md
- Lines: 1-68
- SHA256: 80d30c75d2a55eabcb387a8725993bcdb41a70e3244f56324db8f55edb4ee0fd

```md
## Purpose

在同步引擎执行文件写入前检查目标磁盘剩余空间，空间不足时拒绝同步并返回包含所需空间与剩余空间的友好错误信息。

## ADDED Requirements

### Requirement: 同步前磁盘空间检查

系统 SHALL 在同步引擎执行文件写入前检查目标磁盘剩余空间是否足以容纳待写入内容。检查 SHALL 在实际写入时执行（而非仅在请求提交时），以确保检查结果在写入时仍然有效。

#### Scenario: 磁盘空间充足

- **WHEN** 同步引擎准备执行文件写入（clone 和 apply 阶段）
- **AND** 目标磁盘剩余空间大于待写入内容预估大小与安全阈值之和
- **THEN** 系统正常执行同步流程

#### Scenario: 磁盘空间不足

- **WHEN** 同步引擎准备执行文件写入
- **AND** 目标磁盘剩余空间小于待写入内容预估大小与安全阈值之和
- **THEN** 系统拒绝同步并返回 `disk_space` 类别错误
- **AND** 错误信息包含所需空间（字节）和当前剩余空间（字节）

#### Scenario: 安全阈值可配置

- **WHEN** 管理员在设置中配置了磁盘空间安全阈值
- **THEN** 系统在检查时使用该阈值作为额外缓冲量
- **AND** 默认安全阈值为 1GB

### Requirement: 磁盘空间检查覆盖 clone 和 apply 阶段

系统 SHALL 在 clone 阶段（写入 cache 目录）和 apply 阶段（写入 dock root_path 目标目录）前分别检查对应磁盘的剩余空间。

#### Scenario: clone 阶段检查 cache 目录磁盘空间

- **WHEN** 同步引擎进入 clone 阶段，准备将源仓库克隆到 cache 目录
- **THEN** 系统检查 cache 目录所在磁盘的剩余空间

#### Scenario: apply 阶段检查目标目录磁盘空间

- **WHEN** 同步引擎进入 apply 阶段，准备将文件写入 dock root_path 下的目标目录
- **THEN** 系统检查目标目录所在磁盘的剩余空间

#### Scenario: cache 和目标目录在不同磁盘

- **WHEN** cache 目录和 dock root_path 目标目录位于不同磁盘分区
- **THEN** 系统分别检查各自磁盘的剩余空间

#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub（无法通过 API 获取仓库大小）
- **THEN** 系统跳过 clone 阶段的磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查

### Requirement: 磁盘空间不足错误分类

系统 SHALL 在磁盘空间不足时返回 `SyncError::DiskSpace` 错误，错误信息 SHALL 包含 `required_space`（所需空间字节数）和 `available_space`（当前剩余空间字节数）。

#### Scenario: 错误信息包含空间详情

- **WHEN** 磁盘空间不足导致同步被拒绝
- **THEN** 返回的错误信息包含 `required_space` 和 `available_space` 字段
- **AND** 错误类别为 `disk_space`

#### Scenario: 前端展示友好错误

- **WHEN** 前端收到 `disk_space` 类别错误
- **THEN** 展示格式化的错误信息，包含所需空间和剩余空间的人类可读格式（如 GB、MB）

```

## openspec/changes/disk-space-protection/specs/disk-usage-query/spec.md

- Source: openspec/changes/disk-space-protection/specs/disk-usage-query/spec.md
- Lines: 1-54
- SHA256: 58ec78f714624692ee6135cbb9aa002e4169cd3c25c2f86f6b3cc91f8fac6ba3

```md
## Purpose

提供按 dock 查询所在磁盘使用情况（总量/已用/剩余）的能力，供前端展示和同步前空间评估使用。

## ADDED Requirements

### Requirement: 磁盘使用查询 API

系统 SHALL 提供 `GET /api/disk-usage` 端点，返回全局磁盘使用统计汇总。系统 SHALL 提供 `GET /api/disk-usage?dock_id=<id>` 端点，返回指定 dock 所在磁盘的使用情况。

#### Scenario: 查询全局磁盘使用

- **WHEN** 客户端请求 `GET /api/disk-usage`
- **THEN** 系统返回 JSON 包含 `total_bytes`（磁盘总量）、`used_bytes`（已用空间）、`available_bytes`（剩余空间）、`docks`（各 dock 所在磁盘的使用情况列表）

#### Scenario: 查询单 dock 磁盘使用

- **WHEN** 客户端请求 `GET /api/disk-usage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 所在磁盘的 `total_bytes`、`used_bytes`、`available_bytes`、`dock_name`、`root_path`

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/disk-usage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

### Requirement: 磁盘使用查询包含 cache 目录信息

系统 SHALL 在全局磁盘使用查询结果中包含 cache 目录所在磁盘的使用情况。

#### Scenario: cache 目录与 dock 在同一磁盘

- **WHEN** cache 目录与所有 dock 的 root_path 位于同一磁盘分区
- **THEN** 全局查询结果中 cache 目录信息合并到该磁盘统计中

#### Scenario: cache 目录与 dock 在不同磁盘

- **WHEN** cache 目录与某些 dock 的 root_path 位于不同磁盘分区
- **THEN** 全局查询结果中分别列出各磁盘的使用情况

### Requirement: 前端磁盘使用展示

前端 SHALL 在 dock 详情页展示该 dock 所在磁盘的使用情况（总量、已用、剩余），并在同步前预览中展示空间信息。空间不足时 SHALL 给出明确提示。

#### Scenario: dock 详情页展示磁盘使用

- **WHEN** 用户查看 dock 详情
- **THEN** 页面展示该 dock 所在磁盘的总量、已用空间和剩余空间
- **AND** 剩余空间不足时以醒目颜色提示

#### Scenario: 同步预览展示空间信息

- **WHEN** 用户发起同步预览
- **THEN** 预览结果包含目标磁盘剩余空间信息
- **AND** 空间不足时给出明确警告

```

## openspec/changes/disk-space-protection/specs/sync-engine/spec.md

- Source: openspec/changes/disk-space-protection/specs/sync-engine/spec.md
- Lines: 1-29
- SHA256: c24401e9422c6f6987ebd2a9abd9ac1d4568bea463436a445945e4f4988f6d38

```md
## ADDED Requirements

### Requirement: 同步前磁盘空间检查

系统 SHALL 在同步引擎的 clone 阶段（写入 cache 目录前）和 apply 阶段（写入目标目录前）分别检查对应磁盘的剩余空间。空间不足时 SHALL 中止同步并返回 `disk_space` 类别错误，错误信息包含所需空间和剩余空间。

#### Scenario: clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，准备将源仓库克隆到 cache 目录
- **THEN** 系统检查 cache 目录所在磁盘的剩余空间
- **AND** 剩余空间不足时中止同步并返回 `disk_space` 错误

#### Scenario: apply 阶段磁盘空间检查

- **WHEN** 同步引擎进入 apply 阶段，准备将文件写入目标目录
- **THEN** 系统检查目标目录所在磁盘的剩余空间
- **AND** 剩余空间不足时中止同步并返回 `disk_space` 错误

#### Scenario: 磁盘空间充足正常同步

- **WHEN** 同步引擎在 clone 和 apply 阶段检查磁盘空间
- **AND** 剩余空间充足
- **THEN** 系统正常执行同步流程，不产生额外错误

#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub
- **THEN** 系统跳过 clone 阶段磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查

```
