## 1. i18n 翻译键

- [ ] 1.1 在 `frontend/src/i18n.ts` 的 en 对象中新增5个翻译键：`comingSoon`("Coming Soon")、`inDevelopment`("In Development")、`planned`("Planned")、`plannedTooltip`("This feature is on our product roadmap. Development timeline is TBD. Stay tuned for future updates.")、`inDevelopmentTooltip`("This feature is under development. Expected in v0.5. Current settings will not be saved or take effect.") — 验证：`npm run build` 编译通过
- [ ] 1.2 在 `frontend/src/i18n.ts` 的 zh 对象中新增对应5个翻译键：`comingSoon`("即将推出")、`inDevelopment`("开发中")、`planned`("规划中")、`plannedTooltip`("此功能已纳入产品路线图，开发时间待定。敬请期待后续版本更新。")、`inDevelopmentTooltip`("此功能正在开发中，预计在 v0.5 版本中提供。当前设置不会被保存或生效。") — 验证：`npm run build` 编译通过

## 2. 后端 GET 脱敏

- [ ] 2.1 将 `crates/core/src/git.rs:126` 的 `redact_credentials` 函数提取为公共辅助函数（移动到 `crates/core/src/utils.rs`），在 `git.rs` 中改为引用。同时修复正则表达式：当前 `r"https://[^@\s]+@"` 仅匹配 `https://`，改为 `r"(https?://)[^@\s]+@"` 并使用 `"${1}***@"` 替换以同时覆盖 `http://`。在 `crates/core/src/lib.rs` 中注册 `pub mod utils;` — 验证：`cargo build -p repoharbor-server` 编译通过
- [ ] 2.2 在 `crates/server/src/routes/settings.rs` 的 `get_settings` handler 中，对 `default_proxy` 调用 `redact_credentials` 遮盖凭据 — 验证：GET /api/settings 响应中代理 URL 凭据被遮盖为 `***`
- [ ] 2.3 在 `crates/server/src/routes/settings.rs` 的 `get_settings` handler 中，将 `db_path` 改为返回 `s.db_path.clone()`（设置值，目录路径），不再返回 `resolved_db_path`（文件路径） — 验证：GET /api/settings 响应中 db_path 返回用户设置的目录路径

## 3. 后端 PUT 空字段保护

- [ ] 3.1 在 `crates/server/src/routes/settings.rs` 的 `update_settings` handler 中，对 `llm_api_key` 增加空字符串检查：`Some(v)` 且 `v.is_empty()` 时跳过写入 — 验证：PUT /api/settings body 含 `llm_api_key: ""` 时不覆盖已存储值
- [ ] 3.2 在 `crates/server/src/routes/settings.rs` 的 `update_settings` handler 中，对 `default_proxy` 增加空字符串检查和脱敏占位符检测：`Some(v)` 且 (`v.is_empty()` 或 `v.contains("***@")`) 时跳过写入 — 验证：PUT /api/settings body 含 `default_proxy: ""` 或 `default_proxy: "http://***@..."` 时不覆盖已存储值

## 4. 前端 LLM 区块置灰

- [ ] 4.1 在 `frontend/src/components/SettingsView.tsx` 中导入 `Chip` 组件（添加到现有 MUI import 行） — 验证：`npm run build` 编译通过
- [ ] 4.2 在 LLM 配置区块（约 line 1101）添加 `opacity: 0.5` 包装容器，所有 `TextField`/`Select` 添加 `disabled` prop — 验证：LLM 字段灰色不可编辑
- [ ] 4.3 在 LLM 区块标题旁添加 `Chip` 组件：`color="warning"` `label={t('planned')}` `size="small"` `variant="outlined"` — 验证：显示橙色"规划中"徽章
- [ ] 4.4 用 `Tooltip` 包裹 LLM 区块，`title={<>`<strong>{t('comingSoon')}</strong>`<br/>`{t('plannedTooltip')}`</>}` — 验证：鼠标悬停显示"即将推出"标题和规划中提示
- [ ] 4.5 隐藏或禁用 LLM 区块的"保存"按钮 — 验证：保存按钮不可点击

## 5. 前端通知区块置灰

- [ ] 5.1 在通知设置区块（约 line 777），将3个通知开关（notif_sync_events、notif_disk_warnings、notif_auth_events）添加 `disabled` prop — 验证：3个开关灰色不可切换
- [ ] 5.2 为3个通知开关各添加 `Chip` 组件：`color="info"` `label={t('inDevelopment')}` `size="small"` `variant="outlined"` — 验证：显示蓝色"开发中"徽章
- [ ] 5.3 用 `Tooltip` 包裹3个通知开关，`title={<>`<strong>{t('comingSoon')}</strong>`<br/>`{t('inDevelopmentTooltip')}`</>}` — 验证：鼠标悬停显示"即将推出"标题和开发中提示
- [ ] 5.4 将邮件摘要开关（notif_email_digest）添加 `disabled` prop — 验证：开关灰色不可切换
- [ ] 5.5 为邮件摘要开关添加 `Chip` 组件：`color="warning"` `label={t('planned')}` `size="small"` `variant="outlined"` — 验证：显示橙色"规划中"徽章
- [ ] 5.6 用 `Tooltip` 包裹邮件摘要开关，`title={<>`<strong>{t('comingSoon')}</strong>`<br/>`{t('plannedTooltip')}`</>}` — 验证：鼠标悬停显示"即将推出"标题和规划中提示

## 6. 测试

- [ ] 6.1 在后端 settings 测试中新增 GET 脱敏测试：验证 `default_proxy` 含凭据时返回 `***` 遮盖（覆盖 http:// 和 https:// 两种协议）；验证 `db_path` 返回设置值（目录路径）而非文件路径 — 验证：`cargo test` 通过
- [ ] 6.2 在后端 settings 测试中新增 PUT 空字段保护测试：验证空字符串 `llm_api_key` 和 `default_proxy` 不覆盖已存储值；验证脱敏占位符 `http://***@...` 的 `default_proxy` 不覆盖已存储值 — 验证：`cargo test` 通过
- [ ] 6.3 在 `crates/core/src/utils.rs` 中新增 `redact_credentials` 单元测试：验证 http:// 和 https:// 凭据遮盖、无凭据 URL 原样返回、空字符串输入 — 验证：`cargo test -p repoharbor-core` 通过
- [ ] 6.4 在前端 SettingsView 测试中新增置灰状态断言：验证 LLM 字段 disabled、通知开关 disabled、Chip 徽章存在 — 验证：`cd frontend && npm test` 通过
- [ ] 6.5 运行完整编译和测试：`cargo fmt && cargo clippy -- -D warnings && cargo test && cd frontend && npm run build && npm test` — 验证：全部通过
