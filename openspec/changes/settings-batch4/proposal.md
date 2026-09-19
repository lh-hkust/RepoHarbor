## Why

设置页面视觉一致性不足（间距/层级/响应式问题）、效率功能缺失（无键盘快捷键、无帮助文本、无骨架屏）、配置架构深层问题（非事务化保存、无 schema 版本机制、wizard_completed 存储位置不当、偏好导出选项不足）。这些问题在前三批修复基础上才能安全开展。

## What Changes

### 视觉一致性打磨（C11）

- 间距统一（遵循 8px 网格）
- 层级关系明确（标题/正文/辅助文本）
- 响应式布局优化
- 暗色主题视觉修复

### 效率增强（C12 剩余）

- 键盘快捷键（Tab 导航 + Enter 保存 + Esc 取消）— 注意不与浏览器快捷键冲突（如 Ctrl+S 需拦截，Tab 用于无障碍导航）
- 帮助文本（各设置项说明 tooltip）
- 骨架屏（加载占位符）— 依赖 Batch1 的加载状态基础设施

### 配置架构深层修复（C13）

- 设置保存事务化（batch_set）— 在 `crates/core/src/db/repository/settings.rs` 新增 `batch_set()` 方法，使用 `self.db.transaction()` 包裹批量写入，替代当前 `routes/settings.rs:127-319` 的逐字段 `set()` 调用（~30字段 = ~60次 DB 操作）
- INSERT OR REPLACE 替代当前逐键写入
- schema 版本机制 — 简单版本字段 + 启动检查（`settings_schema_version: u32`，初始化为1，未来新增字段时递增并通过 `from_map()` 的 `unwrap_or()` 处理缺失键）。非完整迁移框架。
- wizard_completed 迁移到 app_state 表 — 需 DB 迁移：新建 `app_state` 表（`id: i32 PK, key: TEXT UNIQUE, value: TEXT, updated_at: TEXT`），从 `setting` 表复制 `wizard_completed` 值，`from_map()` 保留旧位置 fallback 实现向后兼容

### 偏好导出选项（F15）

- 导出时可选择包含/排除特定设置组
- 支持导出为 TOML 格式 — 需在 `Cargo.toml` 添加 `toml = "0.8"` 依赖。注意 TOML 不支持 null，`Option<T>` 字段序列化为缺省键。

## Capabilities

### Modified Capabilities

- `runtime-settings`: 新增视觉打磨、效率增强、配置架构深层修复、偏好导出选项

## Impact

- **前端**：`SettingsView.tsx`（视觉打磨 + 键盘快捷键 + 帮助文本 + 骨架屏）、`ConfigContext.tsx`（键盘快捷键可能需要 context 级全局事件处理）、全局样式文件
  > SettingsView.tsx 在全部4个批次中均被修改。本批次负责：视觉打磨 + 键盘快捷键 + 帮助文本 + 骨架屏。
- **后端**：`crates/server/src/routes/settings.rs`（事务化 + batch_set 调用）、`crates/server/src/routes/config.rs`（TOML 导出 + 选择性导出）、`crates/core/src/config.rs`（TOML 序列化 + 设置组过滤）、`crates/core/src/models.rs`（schema 版本字段 + wizard_completed 读取路径变更）、`crates/core/src/db/repository/settings.rs`（batch_set 方法实现）、`crates/core/src/repository.rs`（SettingsRepository trait 新增 batch_set）、`crates/server/src/routes/mod.rs`（新路由注册，如 `PUT /api/settings/batch`）
- **DB 迁移**：新建 `app_state` 表，从 `setting` 表迁移 `wizard_completed` 值，保留旧位置 fallback
- **依赖**：`Cargo.toml` 添加 `toml = "0.8"`
- **测试**：事务化测试（原子性、部分失败回滚）、schema 版本迁移测试、键盘快捷键测试、骨架屏显示/过渡测试、TOML 导出格式有效性测试、选择性导出排除验证

## Dependencies

- **依赖第一批**：合并组8（加载状态基础设施，骨架屏前置）
- **依赖第二批**：合并组2（导入安全化后偏好导出选项）、合并组3（未保存保护，键盘快捷键交互前置）
  > C13（配置架构）也依赖合并组2 — 事务化导入模式为 batch_set 设计提供参考。
- **依赖第三批**：C10（标签页重构完成后视觉打磨）

## Rework Risks

- **工厂重置（Batch2）可能需更新**：Batch4 的 schema 版本机制和 wizard_completed 迁移后，Batch2 的工厂重置逻辑需增加 `app_state` 表清除和 schema 版本重置。建议 Batch2 实现时预留 placeholder。
- **导出功能跨批次分散**：Batch2 实现导出安全化（排除凭据），Batch4 实现选择性导出 + TOML。建议 Batch2 实现时采用可扩展的导出接口（配置对象控制包含/排除），Batch4 仅添加选项。
- **C13 置于最后可能导致前序批次返工**：batch_set 是基础架构变更，Batch2 的导入事务和工厂重置建立在逐键写入模式上。考虑将 batch_set 提前到 Batch1 或 Batch2。

## Estimated Effort

~7.5 人天（可2-3人并行，约3天完成）
