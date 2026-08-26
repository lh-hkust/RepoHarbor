# Brainstorm Summary

- Change: release-checksum-protection
- Date: 2026-08-25

## Confirmed Technical Approach

方案 A：在 `sync_releases` 函数内部检测 mismatch，改动最小且与现有架构一致。

- Preview 阶段：下载后计算 checksum 与 manifest 对比，收集 ChecksumMismatch
- Execute 阶段：手动同步必须提供 checksum_action（否则 400），定时调度默认 SkipMismatched
- SkipMismatched 时 mismatch 路径加入 keep 集合，防止被保留策略清理
- 前端展示 mismatch 警告，必须选择操作才能继续

## Key Trade-offs and Risks

- 全局决策 vs 逐文件决策：选择全局决策（对镜像工具足够）
- 默认 checksum_protection=true：升级后首次同步仅多计算 checksum
- 定时调度默认 SkipMismatched：保护本地文件但可能错过合法更新

## Testing Strategy

- 单元测试：mismatch 检测、三种 action 处理、keep 集合保护
- 集成测试：手动同步决策流程、定时调度默认行为、API 400 场景

## Spec Patches

None