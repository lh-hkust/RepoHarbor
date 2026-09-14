## Context

当前任务历史页面（`TaskHistoryView.tsx`）展示 10 列数据，但缺少仓库名和触发类型列，错误信息被截断且无 tooltip，运行时配置快照仅记录 dock 路径和命名策略两个字段。错误分类逻辑（`from_git_stderr()`）将所有 git 命令输出的错误简单归为 `git_error`，包括实际由网络问题引起的错误。分页控件使用"上一步/下一步"文本，排序方向使用文字描述。后端 `source` 字段已存在但未暴露到前端 API 响应中。

## Goals / Non-Goals

**Goals:**
- 提升任务历史表格的信息密度和可读性
- 记录完整的运行时配置快照以支持追溯
- 实现分层清理以平衡追溯需求和存储增长
- 语义化错误分类，帮助用户快速定位问题根因
- 统一 UI 控件语言，消除歧义

**Non-Goals:**
- 不重构任务历史页面的整体布局架构
- 不引入实时刷新或 WebSocket 推送（保持现有轮询方式）
- 不修改任务执行引擎本身的核心同步逻辑
- 不增加新的 API 端点（扩展现有端点响应即可）

## Decisions

### 1. 运行时配置快照扩展方案

**决策**: 将现有 `dock_snapshot` 列重命名为 `runtime_config_snapshot`，扩展 JSON schema 以包含完整运行时配置。使用 `#[serde(default)]` 确保旧 JSON（仅含 `root_path` 和 `naming_strategy`）仍可反序列化。

**快照字段**（基于实际 SyncItem 和 Dock 模型）:
- `root_path` (Dock) — 渡口根路径
- `naming_strategy` (Dock) — 命名策略
- `item_type` (SyncItem) — 同步类型（source/release）
- `branch` (SyncItem) — 源码分支
- `source_path` (SyncItem) — 匹配源码根路径
- `mirror` (SyncItem) — 镜像模式
- `proxy` (SyncItem.proxy 或 Dock.default_proxy) — 生效的代理配置
- `exclude_patterns` (SyncItem) — 排除规则（黑名单）
- `local_path_override` (SyncItem) — 本地路径覆盖
- `sync_frequency` (SyncItem.sync_frequency 或 Dock.default_sync_frequency) — 生效的同步频率

**理由**: 重命名列避免了数据重复和双列维护成本。SQLite 3.25.0+ 支持 `ALTER TABLE ... RENAME COLUMN`。`#[serde(default)]` 确保向后兼容，旧 JSON 中缺失的新字段自动取默认值。

**替代方案**: 新增独立列 `runtime_config_snapshot` 保留旧 `dock_snapshot`。否决原因：数据重复，API 需要回退逻辑，长期维护成本高。

### 2. 分层清理实现方案

**决策**: 将 `dock_snapshot` 列重命名为 `runtime_config_snapshot` 后，清理时仅将该列置空（`UPDATE ... SET runtime_config_snapshot = NULL`），保留任务记录行。新增 `runtime_config_retention_days` 设置项（默认 14 天），独立于 `log_retention_days`（默认 30 天）。配置快照清理在任务记录清理之前执行。

**理由**: 分层清理在保留任务记录的同时清除配置快照。14 天默认值平衡了追溯需求和存储控制——大部分问题排查在两周内完成。配置快照清理先于任务记录清理执行，避免对即将删除的行做无用置空。

**替代方案**: 保持完整 30 天不做分层清理。否决原因：用户明确要求分层清理机制，且配置快照可能包含敏感信息（代理地址等），较短保留周期更安全。

### 3. 错误分类重设计方案

**决策**: 重构 `from_git_stderr()` 方法，按根因进行语义化分类。错误分类分两层：

**第一层 — 系统级预检**（在调用 `from_git_stderr()` 之前由应用直接判断）:
- `disk_space` — 磁盘空间不足（已有，保留）
- `api_rate_limit` — API 速率限制（已有，保留）

**第二层 — git stderr 关键词匹配**（`from_git_stderr()` 内部，按优先级从高到低）:
1. `network` — 网络连接问题。匹配关键词：`"could not resolve host"`, `"connection refused"`, `"connection timeout"`, `"CONNECT tunnel failed"`, `"Failed to connect"`, `"SSL certificate"`。不匹配裸 `"timeout"` 以避免误匹配 git 锁超时
2. `auth` — 认证授权失败。匹配关键词：`"401"`, `"403"`（但排除 rate limit 场景）, `"authentication failed"`, `"not authorized"`, `"Invalid username or token"`
3. `not_found` — 仓库不存在。匹配关键词：`"repository not found"`, `"remote repository.*404"`, `"repository unavailable"`。不匹配裸 `"not found"` 以避免误匹配分支不存在
4. `git_error` — 真正的 Git 操作错误（合并冲突、引用不存在等）
5. `unknown` — 未匹配以上任何模式的错误

**理由**: 现有分类将所有 git stderr 输出归为 `git_error`，但大部分实际是网络或认证问题。按根因分类能帮助用户快速定位和解决问题。不新增 `git_config_error` 类别——实际中 Git 配置问题罕见，且难以定义明确的匹配模式，保留在 `git_error` 中即可。

**替代方案**: 新增 `git_config_error` 类别。否决原因：无法定义明确的匹配关键词，实际中几乎不会被匹配到，成为死代码。

### 4. 状态列显示方案

**决策**: 使用彩色 SVG 图标加简短文本标签的方式显示任务状态。所有图标 SHALL 使用内联 SVG（沿用项目现有 Feather/Lucide 风格：`stroke="currentColor"`、`strokeWidth="2"`、`strokeLinecap="round"`、`strokeLinejoin="round"`），SHALL NOT 使用 emoji 或 Unicode 符号字符。图标选择：success → 绿色 check-circle SVG，failed → 红色 x-circle SVG，running → 琥珀色 loader/refresh-cw SVG（带 CSS 旋转动画），cancelled/interrupted → 灰色 minus-circle SVG。同时显示简短文本标签（如"成功"、"失败"、"运行中"、"已取消"），并添加 `aria-label` 保证可访问性。

**理由**: 图标 + 简短文本的组合兼顾了自解释性和简洁性。纯图标方案缺乏自解释性（cancelled 的灰色横线与"无数据"混淆），纯文本方案不够直观。图标 + 简短文本是 GitHub Actions、GitLab CI 等主流工具的通行做法。

**替代方案**: 纯图标 + `aria-label`。否决原因：仅 `aria-label` 对视力正常用户不可见，cancelled 的灰色横线与表格中其他"无数据"的 `—` 符号混淆。

### 5. 文件变更列方案

**决策**: 合并三列为一列"文件变更"，使用紧凑格式展示（如 `+5 ~3 -1`），零值项省略。三种变更数量使用颜色区分：绿色 `+N`、琥珀色 `~N`、红色 `-N`。

**理由**: 三列占宽过多，合并后释放空间给错误信息列。紧凑格式在行业内有较高认知度（如 git diff --stat）。颜色区分沿用现有 CSS class（`task-stat-add`/`task-stat-mod`/`task-stat-del`）。

**替代方案**: 保留三列但改用文字表头。否决原因：仍然占用三列宽度。

### 6. 排序与分页控件方案

**决策**: 排序列头使用内联 SVG 箭头图标（▲/▼ 风格，用 SVG path 绘制而非 Unicode 字符），点击切换。未排序列显示中性图标（双向箭头 SVG）。分页改为"上一页 | 下一页"文本 + 页码显示（如 `第 2 页 / 共 5 页`）。所有图标 SHALL 使用内联 SVG，沿用项目现有 SVG 风格。

**理由**: 图标比文字更直观且节省空间。页码导航比纯 prev/next 更有助于定位。

### 7. 错误信息展示方案

**决策**: 采用两级展示方案。第一级：鼠标悬浮 tooltip 显示完整错误信息（适用于短错误）。第二级：点击错误单元格展开行内详情或弹出模态框（适用于超长错误，如完整 git stderr），支持复制到剪贴板。错误单元格添加微妙的视觉提示（内联 SVG info 图标，沿用项目现有 SVG 风格）表明可交互。

**理由**: 纯 tooltip 在移动端不可用，且超长错误在 tooltip 中难以阅读。两级方案兼顾快速预览和深度查看。视觉提示帮助用户发现交互能力。

**替代方案**: 仅用 tooltip。否决原因：移动端不可用，超长错误体验差，无可发现性提示。

### 8. 表格列顺序

**决策**: 最终列顺序：`状态 | 仓库 | 触发类型 | 开始时间 | 完成时间 | 时长 | 文件变更 | 错误类别 | 错误信息 | 渡口配置`。

**理由**: 仓库和触发类型作为首要识别字段放在状态之后，便于用户快速定位。文件变更合并后从 3 列减为 1 列，新增 2 列，总列数保持 10 列不变。

## Risks / Trade-offs

- **[运行时配置快照存储增长]** → 配置快照 JSON 约 200-500 字节/任务，通过分层清理（14 天短周期）控制存储增长；即使 1000 任务 × 500 字节 = 500KB，存储影响可控
- **[错误分类关键词覆盖不全]** → 使用 `unknown` 类别处理未匹配情况，保留完整错误信息供用户查看；关键词匹配规则可通过后续迭代扩展
- **[列重命名迁移风险]** → SQLite `ALTER TABLE ... RENAME COLUMN` 是原子操作，但需确保 migration 在低峰期执行；旧 JSON 通过 `#[serde(default)]` 兼容
- **[前端接口变更]** → API 响应增加 `source`、`repo_name`、`runtime_config_snapshot` 字段，前端需要同步更新类型定义
- **[403 状态码歧义]** → GitHub 403 既可能是认证失败也可能是速率限制；通过先检查 `"rate limit"` 关键词再检查 `"403"` 来区分
