---
comet_change: release-checksum-protection
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-26-release-checksum-protection
status: final
---

# Release Checksum Protection — 技术设计文档

## 1. 概述

在 Release 同步流程中检测 checksum mismatch，防止恶意攻击或作者单方面清空仓库导致已同步文件丢失。采用方案 A：在 `sync_releases` 函数内部检测 mismatch，改动最小且与现有架构一致。

## 2. 数据模型变更

### 2.1 新增类型

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecksumMismatch {
    pub path: String,
    pub old_checksum: String,
    pub new_checksum: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChecksumAction {
    #[default]
    Overwrite,
    KeepExisting,
    SkipMismatched,
}
```

### 2.2 修改现有类型

```rust
// SyncResult 新增字段
pub struct SyncResult {
    pub files_added: u32,
    pub files_modified: u32,
    pub files_deleted: u32,
    pub checksum_mismatches: Vec<ChecksumMismatch>,  // 新增
}

// ReleaseFilter 默认值变更
impl Default for ReleaseFilter {
    fn default() -> Self {
        Self {
            checksum_protection: true,  // 从 false 改为 true
            ..原字段不变
        }
    }
}
```

### 2.3 全局设置

在 settings 表中新增 `scheduled_checksum_action` 键，默认值为 `skip_mismatched`。

## 3. 后端实现

### 3.1 Preview 阶段 mismatch 检测

修改 `sync_releases` 函数，在下载 asset 后增加 checksum 对比逻辑：

```
sync_releases(owner, repo, filter, dest_dir, proxy, action) -> Result<SyncResult>
  manifest = if checksum_protection { load_manifest } else { default }
  mismatches = Vec::new()
  
  for (release, assets) in filtered:
    for asset in assets:
      download asset → asset_path
      if checksum_protection AND manifest has entry for this path:
        new_hash = compute_sha256(asset_path)
        if new_hash != manifest[path].sha256:
          mismatches.push(ChecksumMismatch { path, old: manifest[path], new: new_hash })
      update_manifest_entry(...)
  
  result.checksum_mismatches = mismatches
  save_manifest if checksum_protection
  return result
```

### 3.2 Execute 阶段 checksum_action 处理

在 execute 步骤中，根据 `ChecksumAction` 处理 mismatch 文件：

| Action | 文件处理 | Manifest 更新 | Keep 集合 |
|--------|----------|---------------|-----------|
| `Overwrite` | 覆盖本地文件 | 更新为新 checksum | 正常 |
| `KeepExisting` | 保留旧文件，不覆盖 | 仅更新非 mismatch 条目 | 正常 |
| `SkipMismatched` | 跳过下载，保留旧文件 | 保留旧条目不变 | mismatch 路径加入 keep |

### 3.3 定时调度集成

- 调度器通过 TaskManager 提交 release sync 时，从 settings 读取 `scheduled_checksum_action`
- 默认 `SkipMismatched`：保留本地文件，记录 warn 日志
- 每个被跳过的 mismatch 文件路径加入 `keep` 集合，防止 `clean_old_releases` 误删

### 3.4 API 变更

**`POST /api/sync/execute`**：
- 新增查询参数 `checksum_action`（overwrite | keep_existing | skip_mismatched）
- 当 preview 检测到 mismatch 且未提供 `checksum_action` 时，返回 `400 Bad Request`
- 无 mismatch 时，`checksum_action` 可选（忽略）

**SSE `task_completed` 事件**：
- 新增 `checksum_mismatches` 字段（数组）
- 每个条目包含 `path`、`old_checksum`、`new_checksum`

## 4. 前端实现

### 4.1 类型定义

```typescript
interface ChecksumMismatch {
  path: string;
  old_checksum: string;
  new_checksum: string;
}

type ChecksumAction = 'overwrite' | 'keep_existing' | 'skip_mismatched';
```

### 4.2 API 适配

- `api.ts`：execute 请求新增 `checksumAction` 参数
- SSE 事件处理：解析 `checksum_mismatches` 字段

### 4.3 UI 组件

- 预览结果中展示 mismatch 警告列表（文件名 + 旧/新 checksum）
- Mismatch 存在时弹出决策模态框，三个选项：
  - 覆盖（红色警告）：用新文件替换本地文件
  - 保留（绿色安全）：保留本地文件，仅同步其他文件
  - 跳过（黄色中性）：跳过 mismatch 文件，保留旧版本
- 必须选择一个操作才能继续执行

### 4.4 i18n

新增键：`checksumMismatch`、`checksumMismatchWarning`、`overwriteFiles`、`keepExisting`、`skipMismatched`、`oldChecksum`、`newChecksum`

## 5. 测试策略

### 5.1 单元测试

- `test_checksum_mismatch_detection`：模拟 manifest 有旧条目，下载后 checksum 不同 → 检测到 mismatch
- `test_no_mismatch_when_checksum_matches`：checksum 相同 → 无 mismatch
- `test_overwrite_action`：覆盖文件，manifest 更新为新 checksum
- `test_keep_existing_action`：保留旧文件，manifest 仅更新非 mismatch 条目
- `test_skip_mismatched_action`：跳过下载，保留旧 manifest，路径加入 keep 集合
- `test_skip_mismatched_protected_from_cleanup`：跳过的文件不被 clean_old_releases 删除

### 5.2 集成测试

- 手动同步：mismatch 检测 → 警告展示 → 用户选择 → 执行
- 定时调度：mismatch 检测 → 默认 skip → 日志记录
- API 400：mismatch 存在但未提供 checksum_action

## 6. 风险与缓解

| 风险 | 缓解 |
|------|------|
| Preview 耗时增加（sha256 计算） | 使用 spawn_blocking，仅 checksum_protection 开启时计算 |
| 跳过文件被保留策略清理 | mismatch 路径加入 keep 集合 |
| 默认开启影响现有用户 | 升级后首次同步仅多计算 checksum，不改变文件内容 |
| 全局决策不够精细 | 对镜像工具场景足够；如需逐文件决策可后续迭代 |
