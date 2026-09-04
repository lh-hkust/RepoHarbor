# Brainstorm Summary

- Change: sync-config-safety
- Date: 2026-09-04

## 确认的技术方案

- 预览端点采用纯路径计算对比（方案 A），不扫描磁盘文件列表
- dirty 持久化到 DB（sync_items 表新增 dirty 列）
- mirror=true 时自动清理旧路径；mirror=false 时不自动删除（避免误删用户文件）
- 前端编辑流程变更为"预览→确认→提交"，仅危险字段触发预览

## 关键取舍与风险

- 纯路径计算对比 vs 磁盘扫描：选择速度，牺牲文件级细节
- mirror=false 不自动删除：保守策略，避免误删，但 dirty 标记会持续存在直到用户手动处理
- 预览和同步共用 `resolve_dest_path()`：确保路径计算一致性

## 测试策略

- 单元测试覆盖：预览路径计算、dirty 生命周期、危险字段判定、mirror 清理逻辑
- 集成测试覆盖：完整预览→确认→dirty→同步→清理流程
- 回归测试：完整测试套件

## Spec Patch

无（delta spec 已完整覆盖验收场景）