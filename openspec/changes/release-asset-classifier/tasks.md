## 1. 规则引擎核心

- [x] 1.1 定义 `Os` 和 `Arch` 枚举类型（`crates/core/src/releases.rs` 或独立模块）
- [x] 1.2 定义 `AssetClassification` 结构体（`os: Option<Os>`, `arch: Option<Arch>`）
- [x] 1.3 实现扩展名映射表 `EXTENSION_MAP`（.exe/.msi→Windows, .deb/.rpm/.AppImage→Linux, .dmg→macOS）
- [x] 1.4 实现 OS 关键词表 `OS_KEYWORDS`（windows/win/win64→Windows, linux/gnu-linux→Linux, macos/mac/darwin/apple→macOS）
- [x] 1.5 实现架构别名表 `ARCH_ALIASES`（x64/amd64/x86_64→x64, arm64/aarch64→arm64, x86/i386/i686/386→x86）
- [x] 1.6 实现 `classify_asset(name: &str) -> AssetClassification` 函数，按扩展名 > OS 关键词 > 架构别名优先级匹配
- [x] 1.7 编写单元测试覆盖所有 spec 场景（rust-analyzer-x86_64-pc-windows-msi.exe, node-v20-linux-arm64.tar.gz, Source code.zip, myapp.dmg 等）

## 2. 后端 matches_platform 增强

- [x] 2.1 修改 `matches_platform` 调用规则引擎 `classify_asset` 替换原有硬编码关键词匹配
- [x] 2.2 确保空 platforms 时对所有制品返回 true（保持原有行为）
- [x] 2.3 确保 OS 可识别但架构不可识别时仅按 OS 匹配（不要求架构同时命中）
- [x] 2.4 验证向后兼容：旧逻辑匹配的制品新规则也能匹配

## 3. API 端点

- [x] 3.1 定义 `POST /api/releases/classify` 请求/响应结构体（`ClassifyRequest { owner, repo, proxy? }`, `ClassifyResponse { assets: Vec<ClassifiedAsset> }`）
- [x] 3.2 实现 classify handler：调用 `fetch_releases` 获取制品列表 → 逐个 `classify_asset` → 返回分类结果
- [x] 3.3 注册路由 `POST /api/releases/classify` 到 `crates/server/src/routes/mod.rs`
- [x] 3.4 处理错误场景：仓库不存在返回 404 not_found，无 Release 返回空列表

## 4. 前端自动识别

- [x] 4.1 在 `AddSyncItemModal.tsx` Release 过滤面板新增"自动识别"按钮
- [x] 4.2 实现 classify API 调用函数（`frontend/src/api.ts` 或 domain 层）
- [x] 4.3 实现识别结果展示面板：列出每个制品的文件名、OS、架构，unknown 标注"未识别"
- [x] 4.4 根据识别结果自动勾选 OS/架构复选框和填充格式输入框
- [x] 4.5 移除前端 `ARCH_PATTERNS` 硬编码（后端规则引擎接管架构匹配）
- [x] 4.6 用户手动修改勾选项后以用户修改为准保存

## 5. 集成测试

- [ ] 5.1 API 集成测试：`POST /api/releases/classify` 正常分类、空 Release、仓库不存在
- [ ] 5.2 后端匹配测试：`matches_platform` 使用规则引擎后的行为验证
- [ ] 5.3 前端交互测试：自动识别按钮点击 → 结果展示 → 自动填充 → 手动覆盖

## 6. 文档更新

- [ ] 6.1 更新 README.md API 参考表：新增 `POST /api/releases/classify` 端点说明
- [ ] 6.2 更新 README.md Roadmap：将 C2a 从"Not started"改为"Completed"
- [ ] 6.3 更新价值评估文档：标记 C2a 为已完成
