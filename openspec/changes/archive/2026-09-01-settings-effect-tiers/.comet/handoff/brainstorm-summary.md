# Brainstorm Summary

- Change: settings-effect-tiers
- Date: 2026-08-31

## Confirmed Technical Approach

标签页结构不变（程序/渡口/外观/高级），按生效层级重组设置项：

1. **"外观"标签页**：theme/language/font_size 改为 onChange 即时保存，移除保存按钮和 `handleAppearanceSave`。新增 `handleInstantSave(key, value)` 通用函数。
2. **"程序"标签页**：重新排列为三层 — Tier 1 (auto_start, 已有即时保存) → Tier 2 (proxy/cache/pause_timeout/git_path/scheduler/checksum/log_retention + 保存按钮) → Tier 3 (listen_port/db_path, 已有各自保存并重启按钮)。
3. **"高级"标签页**：LLM 设置保留 Tier 2 保存按钮。拆分 `handleSave` 为 `handleProgramSave`（仅程序页 Tier 2 字段）和 `handleAdvancedSave`（仅 LLM 字段），从两者中移除 theme/language/font_size。
4. 视觉分层用 `border-top` 分隔线（与 runtime-settings 一致）。

## Key Trade-offs and Risks

- **onChange 频繁调用 API**：本地调用延迟极低，首次实现不加 debounce
- **即时保存失败 UI 不一致**：回滚 UI state 到旧值，toast 提示错误
- **重组布局影响用户习惯**：保留 Tier 2 保存按钮行为不变，仅新增 Tier 1 即时保存

## Testing Strategy

- `cargo test`：后端无变更，确保不回归
- `npm run build`：前端编译通过
- 手动验证：theme/language/font_size 即时保存、Tier 2 批量保存、Tier 3 重启

## Spec Patches

None — delta spec 已包含所有需要的场景。
