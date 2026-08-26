## 1. 数据模型与类型

- [x] 1.1 在 `releases.rs` 中定义 `ChecksumMismatch` 结构体（path, old_checksum, new_checksum）
- [x] 1.2 在 `releases.rs` 中定义 `ChecksumAction` 枚举（Overwrite, KeepExisting, SkipMismatched）
- [x] 1.3 修改 `ReleaseFilter::default()` 中 `checksum_protection` 默认值为 `true`
- [x] 1.4 修改 `SyncResult` 结构体，新增 `checksum_mismatches: Vec<ChecksumMismatch>` 字段

## 2. 后端 mismatch 检测

- [x] 2.1 在 `sync_releases` 的 preview 阶段，下载后计算 checksum 并与 manifest 对比
- [x] 2.2 检测到 mismatch 时，将 `ChecksumMismatch` 添加到 `SyncResult.checksum_mismatches`
- [x] 2.3 在 `sync_releases` 的 execute 阶段，根据 `ChecksumAction` 参数处理 mismatch 文件
- [x] 2.4 实现 `overwrite` 逻辑：覆盖本地文件，更新 manifest
- [x] 2.5 实现 `keep_existing` 逻辑：保留本地文件，仅更新非 mismatch 的 manifest 条目
- [x] 2.6 实现 `skip_mismatched` 逻辑：跳过 mismatch 文件下载，保留旧 manifest 条目
- [x] 2.7 定时调度场景：默认使用 `skip_mismatched`，记录 mismatch 日志（warn 级别）
- [x] 2.8 支持全局设置 `scheduled_checksum_action`（默认 skip_mismatched，可选 overwrite）
- [x] 2.9 跳过的 mismatch 文件加入 `keep` 集合，防止被保留策略清理

## 3. API 适配

- [x] 3.1 修改 `POST /api/sync/execute` 接口接受 `checksum_action` 参数；mismatch 存在时必填，未提供返回 400
- [x] 3.2 修改 SSE `task_completed` 事件，包含 `checksum_mismatches` 数组
- [x] 3.3 修改 preview 响应，包含 `checksum_mismatches` 信息

## 4. 前端适配

- [x] 4.1 在 `api.ts` 中添加 `checksumAction` 参数到 execute 请求
- [x] 4.2 在 `domain.ts` 中添加 `ChecksumMismatch` 类型定义
- [x] 4.3 在预览结果中展示 checksum mismatch 警告（文件名、旧/新 checksum）
- [x] 4.4 添加 mismatch 决策 UI：检测到 mismatch 时必须选择操作才能继续（覆盖/保留/跳过）
- [x] 4.5 在 `i18n.ts` 中添加相关翻译键

## 5. 构建与测试

- [x] 5.1 验证 `cargo build --release` 通过
- [x] 5.2 验证 `cargo test` 通过
- [x] 5.3 验证 `npm run build` 通过
- [x] 5.4 集成测试：mismatch 检测 → 警告展示 → 用户决策 → 执行