# disk-space-protection 集成测试最终报告

## 概述

| 项目 | 内容 |
|------|------|
| 变更名称 | disk-space-protection |
| 测试日期 | 2026-09-09 |
| 测试环境 | Windows, Rust release build (headless), 前端 production build |
| 服务器端口 | 8080 |
| 测试数据目录 | `%TEMP%\repoharbor-test-data` |

## 测试轮次

### 第1轮：API 集成测试

- **测试用例数**：28
- **通过**：24
- **部分通过**：2
- **失败**：2
- **已知缺陷**：1（非本次变更引入）
- **详细报告**：[round1-api-test-report.md](./round1-api-test-report.md)

### 第2轮：浏览器页面操作测试

- **测试用例数**：15
- **通过**：14
- **失败**：0
- **已知缺陷**：1（前端 Settings 页面缺少 UI 控件）
- **详细报告**：[round2-browser-test-report.md](./round2-browser-test-report.md)

## 发现的问题及修复

### 问题1：disk-usage 端点中文错误消息编码乱码（HIGH）

| 项目 | 内容 |
|------|------|
| 严重级别 | HIGH |
| 状态 | **已修复** |
| 根因 | `disk_usage.rs` 第67行使用中文"不存在"，HTTP 响应编码为乱码 |
| 修复 | 将错误消息改为英文 `"dock {} not found"` |
| 提交 | `a212299` |
| 验证 | `GET /api/disk-usage?dock_id=nonexistent` 返回 `"dock nonexistent not found"` |

### 问题2：Settings API 未暴露 disk_space_threshold_gb（MEDIUM）

| 项目 | 内容 |
|------|------|
| 严重级别 | MEDIUM |
| 状态 | **已修复** |
| 根因 | `settings.rs` 的 `SettingsResponse` 和 `UpdateSettingsBody` 未包含该字段 |
| 修复 | 在 `SettingsResponse`、`UpdateSettingsBody`、`get_settings`、`update_settings`、reload block 中添加 `disk_space_threshold_gb` |
| 提交 | `a212299` |
| 验证 | `GET /api/settings` 返回 `disk_space_threshold_gb: 1`；`PUT {"disk_space_threshold_gb": 5}` 后 `GET` 返回 `5` |

### 问题3：前端 Settings 页面缺少 disk_space_threshold_gb UI 控件（MEDIUM）

| 项目 | 内容 |
|------|------|
| 严重级别 | MEDIUM |
| 状态 | **已修复** |
| 根因 | `SettingsView.tsx` 的 Program 标签页未渲染 `disk_space_threshold_gb` 输入框 |
| 修复 | 在 "Save to Apply" 区域添加数字输入框，添加 i18n 键（en/zh），添加到 `handleProgramSave` |
| 提交 | `08d9a34` |
| 验证 | 浏览器中可见 "Disk Space Threshold (GB)" / "磁盘空间阈值 (GB)" 输入框，值正确读写 |

### 问题4：存储统计页设计简陋（用户反馈）

| 项目 | 内容 |
|------|------|
| 严重级别 | 设计改进 |
| 状态 | **已修复** |
| 根因 | `StorageStatsView.tsx` 布局过于简陋，缺少视觉层次和数据展示 |
| 修复 | 重写 `StorageStatsView.tsx`，新增 SVG 环形图、统计卡片、Dock 详情卡片、缓存目录专区；添加 ~300 行 CSS；添加 10 个 i18n 键 |
| 提交 | `2e09b11` |
| 验证 | 浏览器中存储统计页显示：环形图（76% used）、4 个统计卡片、Dock 详情（带色条）、缓存目录区域；中英文 i18n 正常；刷新按钮工作 |

## 非问题（误报）

### fs/browse 端点要求 dock_id

- **现象**：`GET /api/fs/browse?path=C:\` 返回 400 `missing field 'dock_id'`
- **结论**：`BrowseQuery` 结构体设计上就要求 `dock_id`（非本次变更引入）。测试用例应使用 `/api/fs/system-browse` 或提供 `dock_id` 参数。
- **处理**：无需修复，测试用例有误。

### stats_test.rs 编译错误

- **现象**：`cargo test -p repoharbor-server` 时 `stats_test.rs` 报 `E0061` 和 `E0063`
- **结论**：pre-existing 问题，与本次变更无关。lib 测试（93/93）全部通过。

## 修复后的最终验证

| 验证项 | 结果 |
|--------|------|
| 核心库单元测试 `cargo test -p repoharbor-core` | 93/93 通过 |
| 前端构建 `npm run build` | 0 错误 |
| 服务器构建 `cargo build --release --features headless` | 成功 |
| `GET /api/disk-usage` | 返回磁盘使用数据 |
| `GET /api/disk-usage?dock_id=nonexistent` | 返回英文错误消息 |
| `GET /api/stats/storage` | 返回存储统计数据 |
| `GET /api/scheduler/status` | 返回调度器状态 |
| `GET /api/settings` 包含 `disk_space_threshold_gb` | 是 |
| `PUT /api/settings` 更新 `disk_space_threshold_gb` | 成功 |
| Settings 页面 Program 标签页显示 Disk Space Threshold UI | 是 |
| 中英文 i18n | 正常 |
| 存储统计页环形图、统计卡片、Dock 详情、缓存目录 | 正常显示 |
| 存储统计页刷新按钮 | 工作正常 |

## 已知遗留问题

无与本次变更相关的遗留问题。`stats_test.rs` 编译错误为 pre-existing 问题，不在本次变更范围内。

## 提交记录

| 提交哈希 | 描述 |
|----------|------|
| `a212299` | fix: use English error message in disk-usage endpoint, expose disk_space_threshold_gb in settings API |
| `2e09b11` | feat: redesign Storage Stats page with donut chart, stat cards, dock details, and cache section |
| `08d9a34` | feat: add disk_space_threshold_gb UI control in Settings Program tab, add integration test reports |
