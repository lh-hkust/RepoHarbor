# Brainstorm Summary

- Change: release-asset-classifier
- Date: 2026-08-27

## Confirmed Technical Approach

规则引擎放置在 `crates/core/src/releases/classifier.rs` 子模块。三层规则表（扩展名映射、OS 关键词、架构别名）使用 `Vec<(&str, T)>` 线性搜索。OS 关键词和架构别名使用词边界匹配（分隔符 `-_.+` 或字符串边界），避免子串误判。`classify_asset` 按扩展名 > OS 关键词 > 架构别名优先级匹配，返回 `AssetClassification { os: Option<Os>, arch: Option<Arch> }`。

classify API 全量获取 Release（1 次 HTTP 调用）+ 智能去重，返回 per-asset 分类结果和 (os, arch) 汇总。前端"自动识别"按钮 + 折叠面板展示结果，根据汇总自动勾选 OS/架构，用户可手动覆盖。

## Key Trade-offs and Risks

- 词边界匹配可能遗漏 `+` 或空格分隔的命名 → 缓解：词边界检查包含 `+` 分隔符
- `matches_platform` 行为变化 → 缓解：新规则是旧逻辑超集
- GitHub API 限流 → 缓解：classify 仅在用户主动点击时调用，1 次 HTTP 请求

## Testing Strategy

- 单元测试：`classify_asset` 覆盖所有 spec 场景 + 词边界误判用例（twin-viewer.zip, windmill-linux.deb 等）
- API 集成测试：classify 端点正常分类、空 Release、仓库不存在
- 前端测试：自动识别按钮交互流程

## Spec Patches

None — delta spec 已在 open 阶段完整定义，无需补充。
