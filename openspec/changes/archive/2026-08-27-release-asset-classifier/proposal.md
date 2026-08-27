## Why

当前 Release 制品过滤依赖用户手动勾选 OS 和架构，每次创建/编辑 Release 同步项都需重复操作。后端 `matches_platform` 关键词匹配简陋（仅 win/linux/macos/darwin + 5 个扩展名），架构匹配靠前端硬编码 3 条 regex 注入 `include_patterns`，覆盖面窄、不可扩展，且无法自动分类未知命名模式的制品。

构建规则引擎可以自动识别制品的目标平台和架构，减少手动操作，为未来 LLM 兜底（C2b）奠定基础。

## What Changes

- 新增规则引擎核心：扩展名映射表 + 关键词匹配规则 + 架构别名表
- 新增 API 端点 `POST /api/releases/classify`：输入制品文件名列表，返回每个制品的 `{ os, arch }` 或 `unknown`
- 后端 `matches_platform` 增强为规则引擎驱动，替换原有硬编码关键词匹配
- 前端新增"自动识别"按钮：点击后调用 classify API，根据识别结果自动填充 OS/架构/格式勾选项
- 识别结果展示：列出每个制品的分类结果，unknown 制品标注供用户手动归类
- 保留 `include_patterns`/`exclude_patterns` regex 过滤（职责不同：分类 vs 自定义过滤）
- OS 可识别但架构不可识别时，仅按 OS 匹配（不要求架构同时命中）

## Capabilities

### New Capabilities

- `release-asset-classifier`: Release 制品规则引擎，基于扩展名映射表、关键词匹配规则和架构别名表，自动识别 GitHub Release 制品的目标平台（OS）和架构

### Modified Capabilities

- `rest-api`: 新增 `POST /api/releases/classify` 端点，接收制品文件名列表返回分类结果
- `web-ui`: Release 过滤面板新增"自动识别"按钮和识别结果展示，识别结果自动填充 OS/架构/格式勾选项
- `sync-engine`: `matches_platform` 增强为规则引擎驱动，替换原有硬编码关键词匹配逻辑

## Impact

- **后端核心**: `crates/core/src/releases.rs` — 新增规则引擎模块，增强 `matches_platform`
- **后端模型**: `crates/core/src/models.rs` — 可能新增分类结果结构体
- **后端路由**: `crates/server/src/routes/releases.rs` — 新增 classify 端点
- **前端**: `frontend/src/components/AddSyncItemModal.tsx` — 新增自动识别按钮和结果展示
- **前端域类型**: `frontend/src/domain.ts` — 可能新增分类结果接口
- **依赖**: 无新增外部依赖，规则引擎纯 Rust 实现
