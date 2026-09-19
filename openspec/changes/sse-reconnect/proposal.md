## Why

RepoHarbor 前端 SSE 连接（`NotificationContext.tsx`、`RepositoryView.tsx`、`DockCenterView.tsx`）在连接断开后直接关闭，无重连逻辑。当服务暂停/恢复、端口变更或重启后，前端无法自动恢复实时通知。浏览器内置的 `EventSource` 重试只重试相同 URL，无法发现新端口。

## What Changes

- 新增 `ReconnectingEventSource` 类（框架无关的 TypeScript 类），封装指数退避重连（1s, 2s, 4s, 8s, 16s, 30s 上限 + ±20% jitter）、端口扫描、`window.location.href` 重定向。类支持 EventEmitter 模式：`on(event, handler)` / `off(event, handler)` / `emit(event, data)`，事件包括 `message` | `open` | `error` | `reconnecting` | `lost`。同时支持 SSE 命名事件监听（`addEventListener`），用于接收 `service_pausing` 等命名事件
- 新增 `useSseReconnect` 自定义 Hook，包装 `ReconnectingEventSource`，通过 `useRef` 存储 `onMessage` 回调避免闭包过期。在 `NotificationContext` 的 Context value 中暴露 `connectionState` 供 `ConnectionBanner` 消费
- 端口扫描逻辑：动态推导候选端口（当前 origin 端口 + 默认 8427-8526 全部 100 个端口，去重），验证 `/api/health` 响应体（`{"status":"ok"}`）而非仅 200 状态码。端口扫描使用简单 GET 请求（无自定义头）避免 CORS 预检。扫描到可达但暂停中的服务器（503 + `"paused"`）时 SHALL 重定向到该端口并显示暂停状态
- 端口变更时持久化活跃任务 ID 到 `sessionStorage`，然后通过 `window.location.href` 重定向到新端口。活跃任务 ID 通过 `NotificationContext` 的共享 Context 收集（组件注册/注销活跃任务）
- `NotificationContext.tsx` 替换裸 `EventSource` 为 `useSseReconnect`，通过 `addEventListener('service_pausing', handler)` 接收命名事件（非 `onmessage`），收到后主动断连进入重连状态。`service_pausing` 不加入 `NotificationType`（它是控制事件，非用户通知）。重连使用固定 10s 间隔（非标准退避），防止敲打暂停中的服务器。快速 pause→resume 有 5s 冷却
- 任务 SSE 流（`RepositoryView.tsx`、`DockCenterView.tsx`）在 SSE 错误时切换到 REST 轮询回退（3s 间隔，最大 100 次/5 分钟，所有终态停止）。轮询仅检测终态，不更新 `taskProgress`（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）。最大并发轮询 4 个（与后端最大并发任务数一致）
- 连接状态横幅：`connected`/`reconnecting`/`lost` 三态显示，`lost` 状态含"立即重试"按钮。页面加载初始状态为 `reconnecting`，首次消息后转 `connected`。`ConnectionBanner` 挂载在 App 根组件
- `MAX_ATTEMPTS = 60`（约 15 分钟）后显示"服务不可用"横幅
- 监听 `visibilitychange` 事件，后台标签切回前台时立即触发重连并递增计数器（防止快速切标签阻止退避递增）
- 后端：`/api/health` 检查 `is_paused` 状态（CORS 已由全局 `CorsLayer` 处理，无需额外添加）；新增 `SyncTaskRepository.get_by_id()` 查询 DB 中已完成任务状态；新增 `GET /api/tasks/:id/status` 端点（先查内存 `get_task_status`，再查 DB `get_by_id`）

## Capabilities

### New Capabilities
<!-- 无新增 capability -->

### Modified Capabilities
- `background-daemon`: 新增前端 SSE 重连行为——从无重连改为指数退避 + 端口扫描 + REST 轮询回退；后端 health 端点增加暂停状态检测，新增任务状态查询端点

## Impact

- **frontend/src/utils/reconnectingEventSource.ts**: 新文件，框架无关的 SSE 重连类（EventEmitter 模式 + 命名事件监听）
- **frontend/src/hooks/useSseReconnect.ts**: 新文件，包装 `ReconnectingEventSource` 的 React Hook
- **frontend/src/context/NotificationContext.tsx**: 替换 `EventSource` 为 `useSseReconnect`，通过 `addEventListener` 接收命名事件，在 Context value 中暴露 `connectionState`，收集活跃任务 ID
- **frontend/src/components/RepositoryView.tsx**: 任务 SSE 错误时切换 REST 轮询（仅检测终态），向 Context 注册活跃任务
- **frontend/src/components/DockCenterView.tsx**: 同上
- **frontend/src/components/ConnectionBanner.tsx**: 新文件，连接状态横幅组件（`position: fixed`，高 z-index，`lost` 含重试按钮）
- **frontend/src/App.tsx**: 挂载 `ConnectionBanner` 组件
- **frontend/src/domain.ts**: 新增 `TaskStatusResponse` 类型定义
- **frontend/src/api.ts**: 新增 `getTaskStatus(taskId)` 方法
- **frontend/src/__mocks__/MockEventSource.ts**: 新文件，测试用 MockEventSource 工具
- **crates/server/src/routes/health.rs**: 添加 `is_paused` 检查（CORS 已由全局 CorsLayer 处理）
- **crates/server/src/routes/task_events.rs**: 新增 `GET /api/tasks/:id/status` 端点（先查内存再查 DB）
- **crates/server/src/routes/mod.rs**: 注册新路由
- **crates/core/src/repository.rs**: `SyncTaskRepository` trait 新增 `get_by_id(task_id)` 方法
- **crates/core/src/db/repository/sync_task.rs**: 实现 `get_by_id`
