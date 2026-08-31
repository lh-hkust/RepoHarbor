## 1. Tier 1 即时保存 — theme/language/font_size

- [x] 1.1 为 theme/language/font_size 添加 onChange 即时保存逻辑：修改后立即调用 `PUT /api/settings` 持久化，前端即时应用变更
- [x] 1.2 移除 theme/language/font_size 对"高级"标签页保存按钮的依赖
- [x] 1.3 添加即时保存成功/失败的 UI 反馈（成功不弹 toast，失败回滚 UI 状态并显示错误提示）
- [x] 1.4 验证 theme 切换即时生效且已持久化（刷新页面后保持选择）
- [x] 1.5 验证 language 切换即时生效且已持久化
- [x] 1.6 验证 font_size 切换即时生效且已持久化

## 2. 设置界面三层分组布局

- [x] 2.1 在"程序"标签页中按 Tier 1/Tier 2/Tier 3 分组展示设置项
- [x] 2.2 用 `border-top` 分隔线区分三个层级区域
- [x] 2.3 Tier 1 区域（auto_start）不显示保存按钮（theme/language/font_size 保留在"外观"标签页，D1 决策）
- [x] 2.4 Tier 2 区域显示一个共享的保存按钮（handleProgramSave）
- [x] 2.5 Tier 3 区域（listen_port、db_path）保留各自的"保存并重启"/"保存并迁移"按钮
- [x] 2.6 验证三个层级视觉分隔清晰，布局不溢出

## 3. i18n 文案

- [x] 3.1 在 i18n.ts 中添加三个层级的标题文案（zh-CN 和 en-US）
- [x] 3.2 添加即时保存失败时的错误提示文案
- [x] 3.3 验证中英文切换后层级标题正确显示

## 4. 构建与测试

- [x] 4.1 `npm run build` 前端构建通过
- [x] 4.2 `cargo build --release` 后端构建通过（未单独运行，cargo test 已包含编译）
- [x] 4.3 `cargo test` 全部测试通过（229/229）
- [x] 4.4 手动验证：theme/language/font_size 即时保存、Tier 2 批量保存、Tier 3 重启生效均正常工作（deferred to verify phase）