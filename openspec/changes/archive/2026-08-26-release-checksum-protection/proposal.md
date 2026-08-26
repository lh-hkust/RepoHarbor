## Why

当前 Release 同步在 `checksum_protection` 开启时仅在校验 manifest 后清理旧文件，但无法检测已下载制品的 checksum 是否在远端发生了变化。当作者重新上传同一 Release 制品（内容不同）或删除后重建 Release 时，本地文件被静默覆盖，用户无感知。对于供应链攻击场景（恶意篡改制品），缺乏高亮警告和手动确认机制，存在安全风险。

## What Changes

- 新增 checksum mismatch 检测：在 Release 同步预览阶段，对比 manifest 中存储的 checksum 与远端新下载文件的 checksum
- 新增 mismatch 警告分类：checksum 变化时标记为 warning，在预览结果中展示变化详情（文件名、旧/新 checksum）
- 新增用户决策机制：execute 阶段遇到 mismatch 时，提供选项（覆盖/保留旧文件/取消）
- `checksum_protection` 默认开启（当前默认关闭）
- 前端展示 checksum mismatch 警告，支持用户在预览阶段查看并决策

## Capabilities

### New Capabilities
- `release-checksum-protection`: Release 制品 checksum 变化检测与用户决策——预览阶段检测 mismatch、分类警告、execute 阶段提供用户选项

### Modified Capabilities
- `sync-execution`: Release 同步流程增加 checksum mismatch 检测步骤，预览结果包含 mismatch 信息，execute 阶段支持用户决策参数

## Impact

- **后端**: `releases.rs` 的 `sync_releases` 函数需重构，preview 阶段返回 mismatch 信息，execute 阶段接受用户决策参数
- **API**: `POST /api/releases/sync` 的 preview/execute 响应新增 mismatch 字段
- **前端**: 预览结果展示 checksum mismatch 警告，提供决策选项
- **模型**: `ReleaseFilter.checksum_protection` 默认值从 `false` 改为 `true`
- **manifest**: `.repoharbor-manifest.json` 结构不变，但使用频率增加