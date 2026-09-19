---
comet_change: sse-reconnect
role: technical-design
canonical_spec: openspec
status: final
---

# 技术设计文档：SSE 自动重连

## 1. 背景与问题

RepoHarbor 前端 SSE 连接（`NotificationContext.tsx`、`RepositoryView.tsx`、`DockCenterView.tsx`）在连接断开后直接关闭，无重连逻辑。当服务暂停/恢复、端口变更或重启后，前端无法自动恢复实时通知。浏览器内置的 `EventSource` 重试只重试相同 URL，无法发现新端口。

### 1.1 SSE 使用场景分析

基于代码库实际调研：

| 维度 | 实际情况 |
|------|----------|
| 事件频率 | 极低 — 每个任务生命周期仅 3-7 个事件（阶段边界触发） |
| 心跳间隔 | 30 秒 |
| 并发连接数 | 最大约 5 个（1 个全局 + 最多 4 个任务级） |
| 现有重连逻辑 | 无 — 前端在 `onerror` 时显式调用 `es.close()` |

### 1.2 已有 Bug

后端全局 SSE 端点（`events.rs`）发送命名事件（`.event(&event.event_type)`），SSE 规范要求用 `addEventListener` 接收，而当前 `NotificationContext` 用 `onmessage`，导致无法接收 `service_pausing` 等命名事件。

`TaskManager::get_task_status()` 仅检查内存中的 `running` HashMap，任务完成后返回 `None`。REST 轮询端点需要同时查询 DB 才能获取已完成任务的状态。

## 2. 架构：分层设计

采用三层分离架构，每层单一职责，核心类框架无关：

```
┌─────────────────────────────────────────────────────┐
│  Layer 3: ConnectionBanner (UI)                     │
│  - position:fixed, z-index:1300                      │
│  - 状态: connected(隐藏) / reconnecting(琥珀) / lost(红)│
│  - lost 状态: 60s 自动重试 + 手动重试按钮              │
│  - 消费 NotificationContext 的 connectionState        │
└────────────────────┬────────────────────────────────┘
                     │ consumes Context
┌────────────────────┴────────────────────────────────┐
│  Layer 2: useSseReconnect Hook (React 集成)          │
│  - 包装 ReconnectingEventSource                      │
│  - 'lost' 事件 → 端口扫描 (8427-8526)                 │
│  - 健康检查: GET /api/health, 验证 {"status":"ok"}    │
│  - REST 轮询回退: GET /api/tasks/:id/status           │
│  - visibilitychange: 切前台立即重连 + 递增计数器       │
│  - sessionStorage: 重定向前持久化任务 ID              │
│  - service_pausing: 固定 10s 间隔, 5s 冷却           │
│  - 在 NotificationContext 暴露 connectionState        │
└────────────────────┬────────────────────────────────┘
                     │ wraps
┌────────────────────┴────────────────────────────────┐
│  Layer 1: ReconnectingEventSource (框架无关)          │
│  - EventEmitter: on/off/emit                         │
│  - 事件: message | open | error | reconnecting | lost│
│  | service_pausing                                    │
│  - 内部 addEventListener 接收命名事件                  │
│  - 指数退避 + ±20% jitter, 5s 稳定→重置计数器         │
│  - EventSource 的直接替代品                           │
└─────────────────────────────────────────────────────┘
```

## 3. 设计决策

### 3.1 ReconnectingEventSource 类 + useSseReconnect Hook

框架无关的 `ReconnectingEventSource` 类采用 EventEmitter 模式：

```typescript
// reconnectingEventSource.ts
const BACKOFF_INTERVALS = [1000, 2000, 4000, 8000, 16000, 30000];
const MAX_ATTEMPTS = 60;
const JITTER_RATIO = 0.2; // ±20% jitter

type EventType = 'message' | 'open' | 'error' | 'reconnecting' | 'lost' | 'service_pausing';

class ReconnectingEventSource {
  on(event: EventType, handler: (data?: any) => void): void { ... }
  off(event: EventType, handler: (data?: any) => void): void { ... }
  emit(event: EventType, data?: any): void { ... }
  cleanup(): void { ... }
}
```

关键实现要点：
- 每次 `onerror` 前调用 `es.close()` 禁用浏览器内置重试
- 退避间隔加 ±20% jitter 防止惊群
- 连接稳定 5 秒后重置尝试计数器
- 组件卸载时清理所有 `setTimeout` 和 `AbortController`
- **命名事件支持**：内部 `EventSource` 使用 `addEventListener('service_pausing', handler)` 接收命名事件（非 `onmessage`），转发为 EventEmitter 的 `service_pausing` 事件

`useSseReconnect` Hook 包装该类，通过 `useRef` 存储 `onMessage` 回调避免闭包过期，返回 `connectionState` 三态。

### 3.2 端口扫描策略

重连失败 3 次后（约 7 秒）触发端口扫描：

1. 先尝试当前 origin
2. 失败后并行扫描候选端口的 `/api/health`（`Promise.all` + `AbortController` + 1s 超时）
3. **候选端口**：当前 origin 端口 + 默认 `8427..=8526`（100 个端口，与后端 `bind_available_port` 一致），去重
4. **验证响应体**：JSON 体包含 `{"status":"ok"}`，防止误重定向到其他应用
5. **暂停服务器处理**：扫描到 503 + `"paused"` 时，重定向到该端口并显示暂停状态
6. **CORS 预检避免**：简单 GET 请求（无自定义头），避免触发 OPTIONS 预检
7. 找到可用端口后持久化活跃任务 ID 到 `sessionStorage`，然后重定向

### 3.3 后端 health 端点暂停检测

`/api/health` 检查 `is_paused` 状态，暂停时返回 503。CORS 已由全局 `CorsLayer`（`main.rs:320-335`）处理，无需额外添加。

```rust
async fn check_health(State(state): State<AppState>) -> Response {
    if state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::SERVICE_UNAVAILABLE, "paused").into_response();
    }
    // ... existing health check ...
}
```

### 3.4 GET /api/tasks/:id/status 端点

端点先查内存 `get_task_status`（运行中任务），再查 DB `SyncTaskRepository.get_by_id`（已完成任务），两者均无则返回 404：

```rust
async fn get_task_status(
    Path(task_id): Path<String>,
    State(state): State<AppState>,
) -> Result<Json<TaskStatusResponse>, ApiError> {
    if let Some(info) = state.task_manager.get_task_status(&task_id).await {
        return Ok(Json(TaskStatusResponse::from_running(info)));
    }
    if let Some(task) = state.sync_task_repo.get_by_id(&task_id).await? {
        return Ok(Json(TaskStatusResponse::from_db(task)));
    }
    Err(ApiError::not_found("Task not found"))
}
```

需新增 `SyncTaskRepository` trait 方法：`async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError>`。

### 3.5 任务 SSE 流 REST 轮询回退

任务 SSE 流不重连，SSE 错误时切换到 REST 轮询。轮询仅检测终态，不更新 `taskProgress`：

- 最大 100 次轮询（5 分钟）上限
- 所有终态停止：`success`、`failed`、`cancelled`、`interrupted`（注意：用 `"success"` 而非 `"completed"`）
- **不更新 `taskProgress`**（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）
- 最大并发轮询 4 个（与后端最大并发任务数一致）
- 端口迁移期间轮询打旧服务器是预期行为，非致命
- interval ID 存储在 `useRef`，组件卸载时 `clearInterval`

### 3.6 连接状态横幅

`ConnectionBanner` 渲染在 App 根级别，消费 `NotificationContext` 的 `connectionState`：

- **初始状态**：页面加载时为 `reconnecting`，首次消息后转 `connected`
- `reconnecting`：黄色横幅"正在重新连接..."，5 秒后自动折叠为图标
- `lost`：红色横幅"服务不可用，请检查服务是否运行"，含"立即重试"按钮
- `lost` 状态每 60 秒自动后台重试一次

### 3.7 service_pausing 事件处理

通过 `addEventListener('service_pausing', handler)` 接收命名 SSE 事件：
- 收到事件后主动关闭 `EventSource`，进入 `reconnecting` 状态
- **不递增失败计数器**
- **使用固定 10s 间隔重连**（非标准退避），防止敲打暂停中的服务器
- **快速 pause→resume 有 5s 冷却**，防止 retry storm
- `service_pausing` 不加入 `NotificationType`（它是控制事件，非用户通知）

### 3.8 visibilitychange 处理

- 标签切回前台时立即触发一次重连（跳过退避）
- 清除待执行的退避定时器
- **递增计数器**（防止快速切标签阻止退避递增）

### 3.9 重定向前状态持久化

- 活跃任务 ID 通过 `NotificationContext` 的共享 Context 收集（组件注册/注销活跃任务）
- `sessionStorage.setItem('activeTaskIds', JSON.stringify([...activeTaskIds]))`
- 页面加载后由 `NotificationContext`（始终挂载）检查 `sessionStorage`，恢复 REST 轮询
- 轮询成功获取到任务终态后清除 `sessionStorage`
- `sessionStorage` 不可用时 try/catch 优雅降级

## 4. 异常与边界处理

| 场景 | 处理 |
|------|------|
| 所有候选端口不可用 | 继续在当前 origin 重试，60 次后显示"服务不可用" |
| REST 轮询达 100 次上限 | 停止轮询，提示"任务状态获取超时" |
| 组件卸载 | clearTimeout + close EventSource + clearInterval |
| 快速 pause→resume | 5s 冷却，防止 retry storm |
| service_pausing 后重连 | 固定 10s 间隔，不敲打暂停中的服务器 |
| 后台标签页 | 暂停重连，visibilitychange 恢复时立即重连 |
| 端口扫描找到暂停服务器 | 重定向到该端口，显示暂停状态 |
| sessionStorage 不可用 | try/catch 优雅降级，不阻断重定向 |
| REST 轮询 404 | 停止轮询，提示"任务被中断" |
| 多任务同时轮询 | 最大并发 4 个 |

## 5. 集成方式

| 现有文件 | 改动 |
|----------|------|
| `api.ts` | `subscribeTaskEvents` 内部 `new EventSource` → `new ReconnectingEventSource`；新增 `getTaskStatus` |
| `NotificationContext.tsx` | 替换 `EventSource` 为 `useSseReconnect`；`addEventListener` 接收命名事件；暴露 `connectionState`；收集活跃任务 ID |
| `RepositoryView.tsx` | SSE 错误时 REST 轮询（仅检测终态）；向 Context 注册活跃任务 |
| `DockCenterView.tsx` | 同上 |
| `App.tsx` | 挂载 `<ConnectionBanner />` |
| `domain.ts` | 新增 `TaskStatusResponse` 类型 |
| `health.rs` | 添加 `is_paused` 检查 |
| `task_events.rs` | 新增 `GET /api/tasks/:id/status` 端点 |
| `mod.rs` | 注册新路由 |
| `repository.rs` | `SyncTaskRepository` trait 新增 `get_by_id` |
| `sync_task.rs` | 实现 `get_by_id` |

## 6. 测试计划

### 6.1 测试基础设施（前置）

- `MockEventSource`：可控的 mock EventSource（支持 `addEventListener`、按需触发错误、`close()` 追踪）
- `window.location.href` mock helper
- `vi.useFakeTimers()` 模式

### 6.2 单元测试

- ReconnectingEventSource 退避逻辑 + jitter
- 命名事件监听（`service_pausing`）
- 端口扫描 + 响应体验证 + 暂停服务器处理
- REST 轮询回退 + 最大次数 + 终态停止（`success` 非 `completed`）
- `visibilitychange` 递增计数器
- `sessionStorage` 持久化 + 恢复 + 不可用降级
- 组件卸载清理
- 最大并发轮询限制
- 连接稳定 5s 重置计数器

### 6.3 后端测试

- health 端点：503 当 `is_paused=true`、200 + `{"status":"ok"}` 当健康
- task status 端点：200 当任务存在、404 当不存在、内存→DB 查询顺序

### 6.4 组件测试

- ConnectionBanner：`connected` 不显示、`reconnecting` 黄色横幅、5s 后折叠、`lost` 红色横幅 + 重试按钮

### 6.5 手动测试

- 暂停→恢复后重连（固定 10s 间隔 + 5s 冷却）
- 端口变更后重定向 + `sessionStorage` 恢复
- 服务停止后 `lost` 横幅 + 重试按钮
- 后台标签切前台立即重连
- `service_pausing` 命名事件接收
- 端口扫描找到暂停服务器→重定向+显示暂停状态
