## Why

设置页面视觉一致性不足（间距/层级/响应式问题）、效率功能缺失（无键盘快捷键、无帮助文本、无骨架屏）、配置架构深层问题（非事务化保存、无 schema 版本机制、wizard_completed 存储位置不当、偏好导出选项不足）。这些问题在前三批修复基础上才能安全开展。

## What Changes

### 视觉一致性打磨（C11）

- 间距统一（遵循 8px 网格）
- 层级关系明确（标题/正文/辅助文本）
- 响应式布局优化
- 暗色主题视觉修复

### 效率增强（C12 剩余）

- 键盘快捷键（Tab 导航 + Enter 保存 + Esc 取消）
- 帮助文本（各设置项说明 tooltip）
- 骨架屏（加载占位符）

### 配置架构深层修复（C13）

- 设置保存事务化（batch_set）
- INSERT OR REPLACE 替代当前逐键写入
- schema 版本机制（配置文件 + DB）
- wizard_completed 迁移到 app_state 表

### 偏好导出选项（F15）

- 导出时可选择包含/排除特定设置组
- 支持导出为 TOML 格式

## Capabilities

### Modified Capabilities

- `runtime-settings`: 新增视觉打磨、效率增强、配置架构深层修复、偏好导出选项

## Impact

- **前端**：`SettingsView.tsx`（视觉打磨 + 键盘快捷键 + 帮助文本 + 骨架屏）、全局样式调整
- **后端**：`settings.rs`（事务化 + INSERT OR REPLACE）、`models.rs`（schema 版本 + wizard_completed 迁移）、新增 batch_set 方法
- **测试**：事务化测试、schema 版本迁移测试、键盘快捷键测试

## Dependencies

- **依赖第一批**：合并组7 + C3（接线完成后效率增强）
- **依赖第二批**：合并组2（导入安全化后偏好导出选项）
- **依赖第三批**：C10（标签页重构完成后视觉打磨）

## Estimated Effort

~7.5 人天（可2-3人并行，约3天完成）
