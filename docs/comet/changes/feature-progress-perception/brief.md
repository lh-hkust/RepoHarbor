# Outcome

为 RepoHarbor 中耗时的用户操作增加可感知的进度反馈，解决"缺少进度反馈导致的感知慢"问题。使同步操作、文件操作、存储扫描和系统操作期间，用户能实时看到进度（进度条、阶段指示器、聚合进度、结果摘要等），而非面对转圈或 UI 挂起。

# Scope

## Source coverage

来源文档：`docs/internal/analysis/2026-09-30-progress-perception-systematic-analysis.md`（整份作为需求来源，覆盖边界为全文）

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
| --- | --- | --- | --- | --- | --- | --- |
| S1：§一 核心发现 — 两套 SSE 系统互不相通 | complete | Per-Task SSE 有 phase_change/clone_progress/task_completed 数据但仅渲染 Chip；Global SSE 的 sync_progress 被显式丢弃 | specs/progress-perception/spec.md §SSE 架构整合 | — | background | S1 的需求由 A1/A10 覆盖 |
| S2：§一 TaskEvent 字段利用率 | complete | phase/current/total 已渲染为文字但无进度条；percent 仅 DockCenterView；duration_secs/files_*/item_id/category 未渲染 | specs/progress-perception/spec.md §字段利用 | — | background | S2 的需求由 A1/A8 覆盖 |
| S3：§一 关键架构缺口（7 项） | complete | sync_progress 前端丢弃且后端未创建、DockCenterView 重复 SSE、进度不持久、task_completed 字段丢弃、clone_progress 未创建（TaskEvent 无此变体）、dock_status_changed 死代码（广播但无订阅）、release_found/release_updated 非死代码（已在 releases.rs 中调用） | specs/progress-perception/spec.md §架构缺口修复 | — | background | S3 的需求由 A9/A10/A14/A15/A16/A17/A18 覆盖 |
| S4：§二 操作全景表（22 项操作） | complete | 22 项耗时操作的代码位置、类型、典型耗时、当前反馈和优先级 | specs/progress-perception/spec.md §操作清单 | — | background | 操作清单参考 |
| S5：§二 操作分类（A/B/C/D 四类） | complete | 已有 SSE 未渲染(P1)、有阶段无阶段内进度(P2)、同步 HTTP 需改 202+SSE(P2)、短时操作需感知优化(P3) | specs/progress-perception/spec.md §反馈模式分类 | — | background | 分类参考 |
| S6：§三 页面与操作映射 | complete | 8 个页面涉及的长耗时操作和当前反馈缺口矩阵 | specs/progress-perception/spec.md §页面操作映射 | — | background | 页面映射参考 |
| S7：§四 反馈模式设计（F1-F7） | complete | 7 种反馈模式：确定进度条、阶段指示器、流式日志、聚合进度、不确定进度、倒计时、结果摘要 | specs/progress-perception/spec.md §反馈模式 | — | background | 设计参考 |
| S8：§四 操作-模式映射 | complete | 10 项操作与推荐反馈模式的映射及实现复杂度 | specs/progress-perception/spec.md §操作模式映射 | — | background | 设计参考 |
| S9：§四 动画设计原则 | complete | 进度条平滑增长、阶段切换 Slide、完成 CheckCircle、失败 shake、批量项 CrossFade、结果数字 CountUp、流式日志淡入 | specs/progress-perception/spec.md §动画原则 | — | background | 设计参考 |
| S10：§五 分组方案 Group A（前端渲染基础设施） | complete | A1-A7 共 7 项前端任务：SyncProgressBar/SyncResultBadge 组件、行内进度、clone_progress 修复、批量聚合、退避 ETA | specs/progress-perception/spec.md §Group A | — | background | S10 的需求由 A1/A2/A7/A8 覆盖 |
| S11：§五 分组方案 Group B（后端进度事件增强） | complete | B1-B9 共 9 项后端任务：compare/apply 逐文件进度、Release 下载/校验进度、快照进度、dock_id 修复、dock_status_changed 死代码清理（非订阅）、release_found/release_updated 确认非死代码 | specs/progress-perception/spec.md §Group B | — | background | S11 的需求由 A11/A12/A13/A14/A16/A17/A18 覆盖 |
| S12：§五 分组方案 Group C（同步 HTTP 改 202+SSE） | complete | C1-C8 共 8 项任务：WorkerKind 扩展、submit_file_operation、渡口迁移/移动/删除改 202+SSE、前端适配、进度 UI | specs/progress-perception/spec.md §Group C | — | background | S12 的需求由 A3/A4 覆盖 |
| S13：§五 分组方案 Group D（存储统计与系统操作） | complete | D1-D8 共 8 项任务：存储快照 SSE、统计扫描异步、存储统计页进度、工厂重置分步、服务器重启轮询、配置导入进度、数据目录迁移 | specs/progress-perception/spec.md §Group D | — | background | S13 的需求由 A5/A6 覆盖 |
| S14：§五 分组方案 Group E（架构清理与优化） | complete | E1-E4 共 4 项任务：DockCenterView 去重、sync_progress 后端创建+前端不丢弃、进度状态持久化、合并 copy_dir_recursive | specs/progress-perception/spec.md §Group E | — | background | S14 的需求由 A9/A10/A15/A17/A18 覆盖 |
| S15：§五 依赖关系与并行计划 | complete | Week1: A/B/E 并行；Week2: C(依赖B7)/D(依赖B5/B6) | specs/progress-perception/spec.md §依赖与并行 | — | background | 实现计划参考 |
| S16：§六 优先级排序 P1 | complete | P1 最高 ROI：A1-A3 SyncProgressBar 替换 Chip、A5 clone_progress 修复、A6 批量聚合、A7 退避 ETA、B7 dock_id 修复、E2 sync_progress 后端创建+前端不丢弃 | specs/progress-perception/spec.md §优先级 P1 | — | background | 优先级参考 |
| S17：§六 优先级排序 P2 | complete | P2 高影响：C3 渡口迁移 202+SSE、C4-C5 移动/删除、B1-B2 compare/apply 进度、B3 Release 下载进度、D1-D3 存储快照、D4-D5 工厂重置 | specs/progress-perception/spec.md §优先级 P2 | — | background | 实现优先级参考 |
| S18：§六 优先级排序 P3 | complete | P3 锦上添花：D6 服务器重启轮询、D7-D8 配置导入/迁移、E1 DockCenterView 去重、E3 进度持久化、E4 合并 copy_dir、B8 死代码清理 | specs/progress-perception/spec.md §优先级 P3 | — | background | 实现优先级参考 |
| S19：§七 验证策略 | complete | 单元测试、SSE 集成测试、前端组件测试、E2E 测试、202+SSE 改造测试 | specs/progress-perception/spec.md §验证策略 | — | background | 验证方法参考 |
| S20：§七 验收标准（10 项） | complete | 同步进度条、阶段标签+百分比、批量聚合、渡口迁移不挂起、移动/删除不挂起、存储快照进度、工厂重置分步、退避 ETA、同步结果摘要、页面切换不丢失 | specs/progress-perception/spec.md §验收标准 | — | background | 验收标准摘要，详细验收以 brief Acceptance examples 为准 |
| S21：§八 现有可复用组件 | complete | BatchProgressDialog、StatusDot、ConnectionBanner、LinearProgress、CircularProgress、Chip、Skeleton | specs/progress-perception/spec.md §可复用组件 | — | background | 实现参考 |

# Non-goals

- 不重写 SSE 基础设施传输层（保留现有 EventSource + SSE 端点架构）
- 不修改同步算法的核心逻辑（仅在关键位置插入进度回调）
- 不实现 P3 中"关闭清理"（操作 #22）的进度反馈
- 不实现 Webhook 分发（操作 #21）的进度反馈
- 不修改后端 API 的认证/授权机制

# Acceptance examples

- Scenario: 同步操作期间显示进度条
  - 仓库页/同步项页/渡口中心进行 Git 同步时，显示 LinearProgress 进度条（非转圈）
  - 进度条显示阶段标签 + 百分比 + 当前/总数
  - clone_progress 事件由后端创建并通过 SSE 发送，前端正确处理并渲染为克隆进度
- Scenario: 批量同步显示聚合进度
  - 渡口中心批量同步多项时，显示聚合进度"已完成 N/M"
  - 每项状态图标从 CircularProgress 变为 CheckCircle
- Scenario: 渡口迁移期间 UI 不挂起
  - 渡口页编辑渡口（迁移）时，返回 202 + task_id
  - UI 不挂起，显示迁移进度对话框含逐项进度
- Scenario: 移动/删除操作期间 UI 不挂起
  - 同步项页移动同步项、仓库页删除仓库、渡口页删除渡口时，返回 202 + task_id
  - UI 不挂起，显示进度指示器
- Scenario: 存储快照显示逐渡口扫描进度
  - 存储统计页触发快照后，显示逐渡口扫描进度条
- Scenario: 工厂重置显示分步进度
  - 设置页工厂重置时，显示分步进度对话框（清除缓存→重置配置→重启）
  - 每步有独立进度指示
- Scenario: 退避等待显示 ETA 倒计时
  - 同步任务退避等待时，显示 ETA 倒计时（数字递减 + CircularProgress）
- Scenario: 同步完成显示结果摘要
  - 同步完成后，显示结果摘要浮层（+N 文件，~M 文件，-K 文件，耗时 Xs）
  - 数字递增动画后淡出
- Scenario: 页面切换不丢失进度状态
  - 同步进行中切换页面再返回，进度状态保持，不丢失
- Scenario: sync_progress 全局事件不再被丢弃
  - 后端创建并广播 sync_progress 事件，包含 phase/current/total/dock_id 字段
  - 前端 NotificationContext 不再丢弃 sync_progress，存储到全局 progress Map 供消费
- Scenario: compare_trees 发送逐文件进度事件
  - 比较目录树时，通过进度回调发送 phase_change 事件
  - 包含 current/total 字段，前端可渲染为进度条
- Scenario: apply_sync 发送逐文件进度事件
  - 应用同步（拷贝/删除）时，通过进度回调发送 phase_change 事件
  - 包含 current/total 字段
- Scenario: Release 下载发送逐资产进度事件
  - Release 资产下载时，每资产下载前/后发送 phase_change 事件（download, i, total）
  - 前端可渲染为聚合进度
- Scenario: dock_id 在全局事件中正确填充
  - 全局 SSE 事件中的 dock_id 从 task status 正确解析，不再为空
  - 前端可按渡口过滤事件
- Scenario: DockCenterView 使用统一 SSE hook
  - DockCenterView 不再包含重复 SSE 逻辑，改用 useSyncItemOperations hook
  - 行为不变
- Scenario: 死代码事件清理
  - dock_status_changed 事件从 EventBroadcaster 中删除（广播但无任何订阅者消费）
  - 不再作为死代码存在
- Scenario: 后端创建 clone_progress 事件
  - TaskEvent 枚举新增 clone_progress 变体
  - clone 操作时通过 Per-Task SSE 发送 clone_progress 事件，包含 current/total 字段
- Scenario: 后端创建 sync_progress 事件
  - EventBroadcaster 新增 sync_progress 事件类型
  - 同步操作（compare/apply/clone）时通过 Global SSE 广播 sync_progress 事件

# Constraints and invariants

- 公共分支 `feature/progress-perception` 基于 main，所有开发合入该分支
- 不允许直接在 main 分支提交和推送
- 所有合并使用 Squash 合并
- 提交和推送前需 fetch 远程更新，将 main 合入 change 绑定分支
- 后端 Rust 代码需通过 `cargo fmt --check && cargo clippy -- -D warnings`
- 前端代码需通过 `npm run build` 和 `npm test`
- 日志遵循结构化字段标准（tracing::warn! 等）
- 前端使用 logger 工具而非 console.*
- 提交消息遵循 conventional format，英文 ONLY
- 现有 SSE 端点 `/api/tasks/:taskId/events` 和 `/api/events/stream` 保持兼容
- WorkerKind 枚举扩展不破坏现有 Worker 变体
- Group E 的 DockCenterView 去重（E1）与 Group A 前端渲染修改同一文件，需协调合并
- 前端进度组件必须使用 MUI 主题色（theme.palette），禁止硬编码颜色值
- 前端进度组件必须使用 theme.spacing() 和 rem 单位，禁止硬编码 px 值
- 前端进度组件必须有 ARIA 属性（role="progressbar"、aria-valuenow/min/max、aria-live）
- 前端进度 UI 必须响应式（MUI breakpoints，flex-wrap，无固定宽度）

# Decisions

- D1: 采用 Supervisor Change 模式，按 Group A-E 拆分为子任务，支持多会话并行开发
- D2: 公共分支名 `feature/progress-perception`，所有子任务基于该分支最新进展开始
- D3: 开发顺序遵循依赖关系：Week1 并行 A/B/E，Week2 并行 C/D
- D4: 前端优先使用 MUI 内置组件（LinearProgress/CircularProgress/Stepper），不引入新 UI 库
- D5: 后端进度回调使用 `Option<ProgressCallback>` 参数模式，部分函数签名需扩展（向后兼容：None 时无进度回调）
- D6: 同步 HTTP 改 202+SSE 需扩展 TaskManager 以支持非 SyncItem 任务（当前与 SyncItem 耦合），新增 WorkerKind 变体
- D7: 时长自适应反馈规则 — 预估 <3s 的操作使用 CircularProgress + 文字（非进度条），≥3s 的操作使用 LinearProgress 进度条；未知总量的操作使用 indeterminate 变体
- D8: 进度状态持久化（E3）提升为 P1 优先级 — 页面切换/刷新后进度丢失是高影响问题，需将 taskProgress 提升到 Context 级别
- D9: SSE 断连容错 — 临时连接断开不应立即标记"sync failed"，需实现重连逻辑（指数退避 + 最多 3 次重试），重连期间显示"重连中..."状态

# Open questions

无未解决问题。所有影响用户可见结果的决定已确认：采用 Supervisor Change 模式拆分为 5 个子任务，多会话并行开发，公共分支 feature/progress-perception，Squash 合并，不直接提交 main。

# Verification expectations

- `cargo fmt --check && cargo clippy -- -D warnings` 通过
- `cargo test` 通过
- `cd frontend && npm ci && npm run build` 通过
- `cd frontend && npm test` 通过
- SSE 事件格式验证（curl + EventSource）
- 前端组件测试（React Testing Library）
- E2E 验证：大仓库同步时进度条实时更新
- 202+SSE 改造验证：渡口迁移/移动/删除时 UI 不挂起
