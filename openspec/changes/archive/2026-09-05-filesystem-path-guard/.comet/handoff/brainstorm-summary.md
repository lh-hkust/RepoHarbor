# Brainstorm Summary — filesystem-path-guard

## Context

OpenSpec open 阶段已完成 8 个技术决策（含 subagent 审视后的修复），6 个 spec 文件，27 个任务。Design 阶段基于 handoff 上下文产出深度技术设计。

## Design Doc

- **路径**: `docs/superpowers/specs/2026-09-04-filesystem-path-guard-design.md`
- **状态**: final（用户已确认）

## 关键设计决策

1. **4 个系统级端点** — 分离 dock 上下文与系统级访问，解决"鸡生蛋"问题
2. **`validate_path` 函数** — 在 server crate 中，返回 canonical PathBuf 缓解 TOCTOU
3. **`strip_verbatim_prefix`** — 修复 Windows `\\?\` 前缀导致 `is_path_descendant` 比对失败
4. **`normalize_for_comparison`** — Windows 大小写不敏感处理
5. **`spawn_blocking`** — 合并 `is_path_descendant` + `canonicalize` 为一次调用，避免阻塞 async 运行时
6. **`ApiError::Forbidden`** — 新增 403 变体，`category: "forbidden"`
7. **前端适配** — FolderPickerModal/SettingsView 改用系统级端点，dock 上下文端点追加 dockId

## 自审修复

- `validate_path` 末尾阻塞 `std::fs::canonicalize` 合并到 `spawn_blocking` 内

## 无未决问题

所有 8 个决策已在 open 阶段经 3 个 subagent 审视确认，design 阶段深化为实现级伪代码。
