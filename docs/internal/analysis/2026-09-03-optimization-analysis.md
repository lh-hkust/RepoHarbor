# 优化需求分析与 Change 拆分（v2 — 交叉分析后修订）

> 来源：`D:\Onebox\知识管理\ai-coding\RepoHarbor\RepoHarbor-优化.md`
> 日期：2026-09-03
> 评分体系：安全风险消除(30%) + 用户体验(25%) + 核心价值(20%) + 性价比(15%) + 技术债务(10%)
> 修订：v2 纳入三个子代理交叉分析结论

---

## 一、需求逐条分析

### A. 安装向导优化

| 编号 | 需求 | 现状 | 分析 |
|------|------|------|------|
| A1 | 安装模式选择（覆盖/卸载后安装） | `scripts/installer/repoharbor.iss` 已有 Inno Setup 脚本，但 `UsePreviousAppDir=no`（主动放弃路径记忆） | 应改为自动检测旧版本 + 智能覆盖，而非让用户手动选择（增加认知负担） |
| A2 | 完成安装后选项（打开说明/运行/桌面快捷方式） | 当前有桌面快捷方式（可选），无自动运行和说明文档 | "立即运行"需处理端口冲突（`start.bat` 硬编码 8080） |

**判定**：合并为一个 change，P2 优先级。纯 ISS 脚本修改，性价比极高。

### B. 文件安全性

| 编号 | 需求 | 现状 | 分析 |
|------|------|------|------|
| B1 | 渡口根路径/命名策略修改的文件影响提示 | **已完全实现**：`POST /api/docks/:id/edit-preview` + `DockEditPreviewModal` | Drop |
| B2 | 同步项配置变更的文件影响提示 | **缺失**：`PATCH /api/sync-items/:id` 直接修改，无预览 | 真实缺口。但交叉分析发现：不止 `release_filter`，`branch`/`local_path_override`/`mirror`/`exclude_patterns` 变更都会制造孤儿 |

**判定**：B1 drop。B2 独立为 P0 change，扩展覆盖所有危险字段。

### C. 用户感知

| 编号 | 需求 | 现状 | 分析 |
|------|------|------|------|
| C1 | 文件数/空间统计 | **部分实现**：`count_files_and_size()` 有 10K 截断（截断时 size=0），仅用于渡口编辑预览 | 交叉分析：应从 `sync_tasks` 表 DB 聚合（已有 `files_added/modified/deleted`），O(1) vs O(N) |
| C2 | 仓库自动分类与标签 | **部分实现**：Release 资产级分类已有。仓库级标签缺失 | 交叉分析：仓库类型分类无数据来源（需 LLM，依赖 Phase 4）；API 配额冲突；schema 变更复杂度被低估 |
| C3 | 按托管平台过滤 | **不适用**：当前仅支持 GitHub | Drop（需架构变更） |
| C4 | 自动日报/周报 | **缺失** | Drop（依赖 Phase 4 + 通知系统） |

**判定**：C1 独立为 P1 change（技术路线改为 DB 聚合）。C2 延后（P2，去掉仓库类型分类，评分降至 2.05）。

### D. 不足与改进

| 编号 | 需求 | 现状 | 分析 |
|------|------|------|------|
| D1 | 安全审计 | **部分实现**：SQL 注入由参数化查询防护；路径注入由 `is_path_descendant()` 防护；**filesystem 路由零校验**（最大漏洞）；无磁盘保护 | 交叉分析：应拆分为 3 个独立 change（filesystem 路径守卫 / 磁盘保护 / 安全加固） |
| D2 | 插件机制 | **缺失** | Drop（过早，无明确用例） |
| D3 | GitHub API 速率限制 | **部分实现**：仅检测，无重试/退避 | 交叉分析：应优先"配额感知调度"而非"触发后重试"；大仓库识别应改用 sync_tasks 历史数据 |
| D4 | 智能自适应同步频率 | **缺失** | 交叉分析：SyncTask 已有变更数据无需改模型；需 EMA + 振荡控制；用户可能更需要"同步通知" |

**判定**：D1 拆为 3 个 change。D3 独立为 P1。D4 延后 P2（评分降至 2.65）。

---

## 二、Drop 项汇总

| 编号 | 需求 | 原因 |
|------|------|------|
| B1 | 渡口编辑文件影响提示 | 已完全实现 |
| C3 | 按托管平台过滤 | 当前仅支持 GitHub |
| C4 | 自动日报/周报 | 依赖 Phase 4 + 通知系统 |
| D2 | 插件机制 | 无明确用例，过早 |

---

## 三、Change 拆分与评分（v2 修订）

### 评分汇总

| 优先级 | Change ID | 名称 | 安全(30%) | UX(25%) | 核心(20%) | 性价比(15%) | 债务(10%) | 综合评分 | v1→v2 变化 |
|--------|-----------|------|-----------|---------|-----------|-------------|-----------|----------|-----------|
| **P0** | `sync-config-safety` | 同步项配置变更安全提示 | 5 | 4 | 3 | 4 | 3 | **4.00** | 不变（范围扩大但评分不变） |
| **P0** | `filesystem-path-guard` | filesystem 路由路径守卫 | 5 | 2 | 3 | 5 | 4 | **3.75** | 新增（从 security-audit 拆出） |
| **P1** | `storage-stats` | 存储统计仪表盘 | 2 | 5 | 4 | 4 | 2 | **3.45** | 不变（技术路线改为 DB 聚合） |
| **P1** | `disk-space-protection` | 同步磁盘空间保护 | 4 | 3 | 3 | 3 | 2 | **3.20** | 新增（从 security-audit 拆出） |
| **P1** | `api-rate-limit` | GitHub API 速率限制处理 | 3 | 3 | 4 | 3 | 2 | **3.10** | 不变（方向改为配额感知调度） |
| **P2** | `installer-wizard` | 安装向导增强 | 2 | 4 | 2 | 5 | 1 | **3.05** | 2.85→3.05（纳入路径记忆等遗漏项） |
| **P2** | `adaptive-sync` | 自适应同步频率 | 2 | 3 | 4 | 3 | 2 | **2.65** | 2.80→2.65（方向偏差+振荡复杂度） |
| **P2** | `security-hardening` | 安全加固（日志/符号链接/并发） | 3 | 1 | 2 | 2 | 4 | **2.20** | 新增（从 security-audit 拆出） |
| **P2** | `repo-classification` | 仓库分类与标签（缩减版） | 1 | 4 | 3 | 2 | 1 | **2.05** | 2.30→2.05（去掉类型分类，Phase 4 依赖） |

### 依赖关系

```
sync-config-safety      ── (独立)
filesystem-path-guard   ── (独立)
storage-stats           ── (独立，技术路线改为 DB 聚合后无依赖)
disk-space-protection   ── (独立)
api-rate-limit          ── (独立)
installer-wizard        ── (独立)
adaptive-sync           ── (弱依赖 api-rate-limit)
security-hardening      ── (弱依赖 filesystem-path-guard)
repo-classification     ── (弱依赖 storage-stats + api-rate-limit)
```

---

## 四、交叉分析关键发现

### `sync-config-safety`

| 类型 | 发现 |
|------|------|
| 遗漏 | `branch`/`local_path_override`/`mirror`/`exclude_patterns` 变更都会制造孤儿，不止 `release_filter` |
| 方向偏差 | 不应复用 Release 异步 preview，应改为同步轻量 preview（只扫描磁盘现有文件） |
| 方向偏差 | 应增加 dirty 标记机制：变更后标记，下次同步自动清理并告知结果 |
| 过度设计 | `release_filter` 收窄后 `clean_old_releases` 已自动清理，preview 多余 |

### `filesystem-path-guard`（从 security-audit 拆出）

| 类型 | 发现 |
|------|------|
| 遗漏（严重） | `browse`/`mkdir`/`validate` 零路径校验，可浏览和创建任意路径 |
| 遗漏 | `Settings.llm_api_key` 可能通过 `GET /api/settings` 返回（需确认） |
| 建议 | 限制 browse/validate 只能操作 dock root_path 子路径；mkdir 必须验证是 dock root_path 子路径 |

### `storage-stats`

| 类型 | 发现 |
|------|------|
| 方向偏差 | `count_files_and_size()` 有 10K 截断且截断时 size=0，不适合统计场景 |
| 建议 | 改为从 `sync_tasks` 表 DB 聚合（`files_added/modified/deleted`），O(1) vs O(N) |
| 遗漏 | git cache 目录占用未纳入统计 |

### `disk-space-protection`（从 security-audit 拆出）

| 类型 | 发现 |
|------|------|
| 方向偏差 | 应放在同步引擎层（`execute_sync_phases` Phase 2 后），不是 API 层 |
| 建议 | 计算待写入文件总大小，检查目标磁盘剩余空间，低于阈值时返回错误 |

### `api-rate-limit`

| 类型 | 发现 |
|------|------|
| 方向偏差 | 应优先"配额感知调度"（调度前检查剩余配额）而非"触发后重试" |
| 悖论 | "超大仓库识别"需调 API 探测，本身消耗配额——应改用 sync_tasks 历史数据 |
| 遗漏 | 退避在 Semaphore(4) 中原地等待会阻塞 permit |
| 遗漏 | 未区分 REST API 限流（5000/h）和 git 操作限流 |

### `installer-wizard`

| 类型 | 发现 |
|------|------|
| 遗漏 | `UsePreviousAppDir=no`（主动放弃路径记忆），应改 `yes` |
| 遗漏 | "立即运行"会端口冲突（`start.bat` 硬编码 8080） |
| 遗漏 | Linux `.desktop` 文件路径是占位符 |
| 方向偏差 | 手动安装模式选择增加认知负担，应改为自动检测 |

### `adaptive-sync`

| 类型 | 发现 |
|------|------|
| 遗漏 | `SyncTask` 已有 `files_added/modified/deleted`，无需改模型 |
| 遗漏 | 需 EMA + 滞后阈值防振荡；需定义 N=5 最小样本量 |
| 方向偏差 | 用户可能更需要"同步变更通知"而非"自动调频" |
| 方向偏差 | "默认关闭"不合理，应改为"默认开启建议模式" |

### `repo-classification`

| 类型 | 发现 |
|------|------|
| 致命遗漏 | 仓库类型分类无数据来源，需 LLM（Phase 4 依赖） |
| 低估 | Schema 变更需新建 2 张表 + migration + entity + repository + API + 前端 |
| 方向偏差 | 用户可能更需要"搜索/排序"而非"自动标签" |

---

## 五、交付建议

| 批次 | Change | 评分 | 推荐工作流 | 理由 |
|------|--------|------|-----------|------|
| 第 1 批 | `sync-config-safety` | 4.00 | Comet Classic | P0，防数据丢失 |
| 第 1 批 | `filesystem-path-guard` | 3.75 | Comet Classic | P0，最大安全漏洞 |
| 第 2 批 | `storage-stats` | 3.45 | Comet Classic | P1，互相独立 |
| 第 2 批 | `disk-space-protection` | 3.20 | Comet Classic | P1，可并行 |
| 第 3 批 | `api-rate-limit` | 3.10 | Comet Classic | P1，调度器核心 |
| 第 4 批 | `installer-wizard` | 3.05 | Comet Native | P2，纯 ISS 脚本 |
| 延后 | `adaptive-sync` | 2.65 | — | 受益于 api-rate-limit |
| 延后 | `security-hardening` | 2.20 | — | 受益于 filesystem-path-guard |
| 延后 | `repo-classification` | 2.05 | — | 依赖 Phase 4 |
