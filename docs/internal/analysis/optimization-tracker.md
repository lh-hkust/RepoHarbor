# 优化项进展跟踪

> 最后更新：2026-08-26
> 价值评估体系：见 [2026-08-26-value-assessment.md](2026-08-26-value-assessment.md)
> 原始分析：见 [2026-08-25-dock-release-syncitem-ux-optimization.md](2026-08-25-dock-release-syncitem-ux-optimization.md)

## 进展总览

| 优先级 | ID | 项目 | 评分 | 状态 | 完成日期 |
|--------|----|----|------|------|----------|
| — | A1 | Release OS/架构多选 UI | — | ✅ 已完成 | 2026-08-25 |
| — | A2 | 路径选择器增强 | — | ✅ 已完成 | 2026-08-25 |
| — | A4 | 非空目录防呆 | — | ✅ 已完成 | 2026-08-25 |
| — | B1 | 渡口删除级联策略 | — | ✅ 已完成 | 2026-08-25 |
| — | DONE | Checksum 变化处理 | — | ✅ 已完成 | 2026-08-26 |
| — | A3 | 命名策略校验（补全） | 2.85 | ✅ 已完成 | 2026-08-26 |
| — | #5 | scheduled_checksum_action UI | 2.90 | ✅ 已完成 | 2026-08-26 |
| — | B2 | 同步项修改/删除引导（补全） | 3.55 | ✅ 已完成 | 2026-08-26 |
| — | B3 | Release 清理确认步骤 | 3.80 | ✅ 已完成 | 2026-08-26 |
| **P1** | C1 | 渡口编辑与文件迁移 | 3.65 | ⏳ 未开始 | — |
| **P2** | C3 | 渡口级调度开关 | 2.85 | ⏳ 未开始 | — |
| **P2** | C2 | Release 制品命名模式匹配 | 2.55 | ⏳ 未开始 | — |

## 已完成项详情

### A1: Release OS/架构多选 UI — ✅ 已完成
- **实现位置：** `frontend/src/components/AddSyncItemModal.tsx:177-199`
- **实现内容：** OS 复选框（Windows/Linux/macOS）+ 架构复选框（x64/ARM64/x86）+ `ARCH_PATTERNS` 映射自动生成 `include_patterns`

### A2: 路径选择器增强 — ✅ 已完成
- **实现位置：** `frontend/src/components/SettingsView.tsx:23-60`
- **实现内容：** debounced 路径校验 + 5 种状态（idle/validating/valid/invalid/drive_not_exist/non_empty）+ `FolderPickerModal` 系统目录对话框

### A4: 非空目录防呆 — ✅ 已完成
- **实现位置：** `frontend/src/components/SettingsView.tsx:53-54,307`
- **实现内容：** `api.browse()` 扫描目录 + `non_empty` 警告提示

### B1: 渡口删除级联策略 — ✅ 已完成
- **实现位置：** `crates/server/src/routes/docks.rs:51-122` + `frontend/src/components/ConfirmDeleteModal.tsx`
- **实现内容：** 运行中任务检查（409）+ 级联删除（sync_tasks → sync_items → dock_repositories → dock）+ `?delete_files=true` 本地文件清理 + `GET /api/docks/:id/deletion-preview` 端点

### DONE: Checksum 变化处理 — ✅ 已完成
- **实现位置：** `crates/core/src/releases.rs` + `crates/core/src/task_manager.rs` + `frontend/src/components/RepositoryView.tsx`
- **实现内容：** SHA256 校验和检测 + 用户决策 Modal（覆盖/保留/跳过）+ `scheduled_checksum_action` 设置 + 临时文件下载
- **分支：** `feature/release-checksum-protection`（已归档，待合入 main）

## 已完成项详情（本轮修复）

### A3: 命名策略校验（补全）— ✅ 已完成
- **完成日期：** 2026-08-26
- **实现位置：** `frontend/src/components/SettingsView.tsx`
- **实现内容：**
  - 路径分隔符检测（反斜杠 `\` 警告，提示使用正斜杠 `/`）
  - 长度限制警告（>200 字符）
  - 未知变量警告 + 实时预览示例路径（此前已完成）
- **i18n：** `frontend/src/i18n.ts` 添加 `namingStrategySeparator`、`namingStrategyTooLong` 翻译键（en + zh）

### #5: scheduled_checksum_action UI — ✅ 已完成
- **完成日期：** 2026-08-26
- **实现位置：** `frontend/src/components/SettingsView.tsx`（Program 标签页）+ `frontend/src/domain.ts` + `frontend/src/i18n.ts`
- **实现内容：**
  - `domain.ts` Settings 接口添加 `scheduled_checksum_action: string | null` 字段
  - SettingsView Program 标签页添加下拉选择器（skip_mismatched / overwrite / keep_existing）
  - `handleSave` 添加字段持久化
  - i18n 添加 `scheduledChecksumAction`、`scheduledChecksumActionHint`、`skipMismatched` 翻译键（en + zh）
- **后端状态：** 已支持（`settings.rs` 返回字段，默认 `skip_mismatched`）

### B2: 同步项修改/删除引导（补全）— ✅ 已完成
- **完成日期：** 2026-08-26
- **实现位置：** `crates/server/src/routes/items.rs`（`move_item` handler）
- **实现内容：**
  - `move_item` handler 现在实际执行文件移动（当 `move_files: true`）
  - 使用 `paths::resolve_dest_path` 计算源路径和目标路径
  - 使用完全限定语法（`SyncItemRepository::get`、`DockRepository::get`、`GitRepoRepository::get`）消除 trait 方法歧义
  - 跨文件系统 `rename` 失败时 fallback 到 copy + delete
  - 删除同步项引导（此前已完成：`items.rs` delete handler + `ConfirmDeleteModal`）

### B3: Release 清理确认步骤 — ✅ 已完成
- **完成日期：** 2026-08-26
- **实现位置：** `crates/core/src/releases.rs` + `crates/core/src/task_manager.rs` + `crates/server/src/routes/releases.rs` + `frontend/src/components/ReleaseSyncPreviewModal.tsx` + `frontend/src/components/RepositoryView.tsx`
- **实现内容：**
  - 两阶段 Release 同步流程：`POST /api/releases/preview` 预览 → 用户确认 → `POST /api/releases/sync` 执行
  - `plan_release_sync` + `compute_release_diff` 计算文件级 diff（to_download / to_delete / unchanged）
  - 二次确认阈值：删除 >50 文件或 >1GB 需二次确认（仅按 delete 计数，不含 download）
  - checksum_protection 上限估计：删除列表为上限，实际可能更少，前端显示提示
  - `.repoharbor-manifest.json` 排除删除（与 `clean_old_releases` 行为一致）
  - 文件大小比较：本地 `std::fs::metadata().len()` vs `GitHubAsset.size`，不一致标记为 to_download
  - `preview_cache` 复用：`CachedPreview.release_preview: Option<ReleaseSyncPreview>`
  - `TaskEvent::TaskCompleted.preview` 字段复用：序列化为 `serde_json::Value`
  - handleChecksumAction 旁路：校验和不匹配重同步不走预览流程
  - 16 个单元测试 + 14 项 API 集成测试 + 11 项浏览器测试 + 7 个 E2E 手动测试场景
- **分支：** `feature/release-cleanup-confirmation`

## 待开始项详情

### C1: 渡口编辑与文件迁移 — ⏳ 未开始
- **需求：** `root_path`/`naming_strategy` 编辑需文件迁移引导；历史任务需 `dock_snapshot` 字段
- **策略：** Comet 提案 → 实现

### C3: 渡口级调度开关 — ⏳ 未开始
- **需求：** 布尔标志暂停某渡口下所有同步
- **策略：** 小型 Comet 提案或直接实施

### C2: Release 制品命名模式匹配 — ⏳ 未开始
- **需求：** 规则引擎（扩展名+关键词+架构别名表）+ LLM 兜底分类
- **策略：** Comet 提案
