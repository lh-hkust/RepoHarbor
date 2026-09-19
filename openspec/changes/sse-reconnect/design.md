## Context

前端 SSE 连接当前无重连逻辑。`NotificationContext.tsx` 的 `es.onerror = () => { es.close(); }` 完全禁用了浏览器内置重试。`RepositoryView.tsx` 和 `DockCenterView.tsx` 的任务 SSE 流同样无重连。服务暂停/恢复或端口变更后，前端无法自动恢复。

后端全局 SSE 端点（`events.rs`）发送命名事件（`.event(&event.event_type)`），SSE 规范要求用 `addEventListener` 接收，而当前 `NotificationContext` 用 `onmessage`，导致无法接收 `service_pausing` 等命名事件——这是已有 bug。

`TaskManager::get_task_status()` 仅检查内存中的 `running` HashMap，任务完成后返回 `None`。REST 轮询端点需要同时查询 DB 才能获取已完成任务的状态。`SyncTaskRepository` trait 当前无 `get_by_id` 方法，需新增。

全局 `CorsLayer`（`main.rs:320-335`）已允许 `http://localhost*` 和 `http://127.0.0.1*` 跨源请求，无需在 health 端点单独添加 CORS 头。

## Goals / Non-Goals

**Goals:**
- 通知 SSE 流（`NotificationContext`）实现自动重连
- 端口变更时自动发现新端口并重定向
- 任务 SSE 流切换到 REST 轮询回退（不重连）
- 连接状态可视化反馈
- 后端 health 端点支持暂停状态检测
- 后端新增任务状态查询端点（查内存 + DB）

**Non-Goals:**
- 不实现 WebSocket 替代 SSE
- 不实现消息补漏（重连后不追发错过的消息）
- 不修改后端 SSE 端点逻辑（仅修改 health 端点和新增 task status 端点）
- 不在 REST 轮询中更新 taskProgress（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）

## Decisions

### Decision 1: ReconnectingEventSource 类 + useSseReconnect Hook

提取框架无关的 `ReconnectingEventSource` 类，封装 SSE 重连逻辑。采用 EventEmitter 模式：`on(event, handler)` / `off(event, handler)` / `emit(event, data)`。同时支持 SSE 命名事件监听（内部使用 `addEventListener` 接收命名事件如 `service_pausing`，转发为 EventEmitter 事件）。

```typescript
// reconnectingEventSource.ts
const BACKOFF_INTERVALS = [1000, 2000, 4000, 8000, 16000, 30000];
const MAX_ATTEMPTS = 60;
const JITTER_RATIO = 0.2; // ±20% jitter

type EventType = 'message' | 'open' | 'error' | 'reconnecting' | 'lost' | 'service_pausing';

class ReconnectingEventSource {
  // EventEmitter 模式：on/off/emit
  // 内部 EventSource 使用 addEventListener 接收命名事件
  // 指数退避重连 + jitter + 端口扫描 + window.location.href 重定向
  // 每次 onerror 前关闭上一个 EventSource，禁用浏览器内置重试
  // onMessage 通过 ref 存储，回调变化时不重建 EventSource
  // cleanup(): 关闭 EventSource + 清除 setTimeout + 中止 AbortController
}
```

关键实现要点：
- 每次 `onerror` 前调用 `es.close()` 禁用浏览器内置重试
- 退避间隔加 ±20% jitter 防止惊群
- 连接稳定 5 秒后重置尝试计数器（防止连接抖动反复重置）
- 组件卸载时清理所有 `setTimeout` 和 `AbortController`
- `onMessage` 存储在 `useRef` 中，回调变化不重建连接
- **命名事件支持**：内部 `EventSource` 使用 `addEventListener('service_pausing', handler)` 接收命名事件（非 `onmessage`），转发为 EventEmitter 的 `service_pausing` 事件

### Decision 2: 端口扫描策略

重连失败 3 次后（约 7 秒）触发端口扫描：

1. 先尝试当前 origin
2. 失败后并行扫描候选端口的 `/api/health`（`Promise.all` + `AbortController` + 1s 超时）
3. **候选端口动态推导**：当前 origin 端口 + 默认 `8427..=8526`（100 个端口，与后端 `bind_available_port` 一致），去重
4. **验证响应体**：不仅检查 200 状态码，还验证 JSON 体包含 `{"status":"ok"}`，防止误重定向到其他应用
5. **暂停服务器处理**：扫描到 503 + `"paused"` 响应体时，SHALL 重定向到该端口并显示"服务暂停中"状态（不跳过该端口）
6. **CORS 预检避免**：扫描使用简单 GET 请求（无自定义头、无 `Content-Type`），避免触发 CORS OPTIONS 预检
7. 找到可用端口后持久化活跃任务 ID 到 `sessionStorage`，然后 `window.location.href` 重定向

```typescript
const currentPort = new URL(window.location.href).port || '80';
const DEFAULT_PORTS = Array.from({ length: 100 }, (_, i) => 8427 + i); // 8427..=8526
const candidatePorts = [...new Set([parseInt(currentPort), ...DEFAULT_PORTS])];
```

### Decision 3: 后端 health 端点暂停检测

`/api/health` 端点需修改：
- 检查 `is_paused` 状态，暂停时返回 503
- CORS 已由全局 `CorsLayer`（`main.rs:320-335`）处理，允许 `http://localhost*` 跨源请求，无需额外添加 CORS 头

```rust
// health.rs
async fn check_health(State(state): State<AppState>) -> Response {
    if state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::SERVICE_UNAVAILABLE, "paused").into_response();
    }
    // ... existing health check ...
    // CORS handled by global CorsLayer in main.rs
}
```

### Decision 4: GET /api/tasks/:id/status 端点

新增后端端点用于 REST 轮询回退。端点先查内存 `get_task_status`（运行中任务），再查 DB `SyncTaskRepository.get_by_id`（已完成任务），两者均无则返回 404：

```rust
// task_events.rs
async fn get_task_status(
    Path(task_id): Path<String>,
    State(state): State<AppState>,
) -> Result<Json<TaskStatusResponse>, ApiError> {
    // 1. Check in-memory running tasks
    if let Some(info) = state.task_manager.get_task_status(&task_id).await {
        return Ok(Json(TaskStatusResponse::from_running(info)));
    }
    // 2. Check DB for completed/failed/cancelled tasks
    if let Some(task) = state.sync_task_repo.get_by_id(&task_id).await? {
        return Ok(Json(TaskStatusResponse::from_db(task)));
    }
    // 3. Not found
    Err(ApiError::not_found("Task not found"))
}
```

需新增 `SyncTaskRepository` trait 方法：
```rust
// repository.rs
async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError>;
```

`SyncTask` 模型已有 `status` 字段，值为 `"success"` / `"failed"` / `"cancelled"` / `"interrupted"`。

前端 API 方法：
```typescript
// api.ts
interface TaskStatusResponse {
    state: string;      // "running" | "success" | "failed" | "cancelled" | "interrupted"
    phase: string | null;
    current: number | null;
    total: number | null;
}

async getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
    const res = await fetch(`/api/tasks/${taskId}/status`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}
```

### Decision 5: 任务 SSE 流 REST 轮询回退

任务 SSE 流不重连，SSE 错误时切换到 REST 轮询。轮询仅检测终态，不更新 `taskProgress`（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）：

```typescript
es.onerror = () => {
  es.close();
  let pollCount = 0;
  const MAX_POLLS = 100; // 5 分钟上限
  const MAX_CONCURRENT_POLLS = 4; // 与后端最大并发任务数一致
  const pollInterval = setInterval(async () => {
    pollCount++;
    if (pollCount >= MAX_POLLS) {
      clearInterval(pollInterval);
      showToast('任务状态获取超时，服务可能已停止');
      return;
    }
    try {
      const status = await api.getTaskStatus(taskId);
      if (['success', 'failed', 'cancelled', 'interrupted'].includes(status.state)) {
        clearInterval(pollInterval);
        // 更新 UI 显示终态，但不更新 taskProgress
      }
    } catch (e) {
      if (e.message.includes('404')) {
        clearInterval(pollInterval);
        showToast('任务被中断，服务可能已重启');
      }
      // 其他错误继续轮询（端口迁移期间的预期失败）
    }
  }, 3000);
  // 存储 interval ID 到 ref，组件卸载时清理
};
```

关键改进：
- 最大 100 次轮询（5 分钟）上限
- try/catch 错误处理，404 时停止
- 所有终态停止：`success`、`failed`、`cancelled`、`interrupted`（注意：用 `"success"` 而非 `"completed"`）
- **不更新 `taskProgress`**（`RunningTaskInfo.current/total` 硬编码为 0，无有效进度数据）
- 最大并发轮询 4 个（与后端最大并发任务数一致）
- 端口迁移期间轮询打旧服务器是预期行为，非致命
- interval ID 存储在 `useRef`，组件卸载时 `clearInterval`

### Decision 6: 连接状态横幅

`ConnectionBanner` 渲染在 App 根级别，`position: fixed`，高 z-index（高于内容、低于 modal）：

- **初始状态**：页面加载时为 `reconnecting`，首次消息后转 `connected`（避免短暂闪烁 `connected`）
- `reconnecting`：黄色横幅"正在重新连接..."，5 秒后自动折叠为图标
- `lost`：红色横幅"服务不可用，请检查服务是否运行"，含"立即重试"按钮
- `lost` 状态每 60 秒自动后台重试一次

`connectionState` 通过 `NotificationContext` 的 Context value 暴露，`ConnectionBanner` 消费该 Context：

```tsx
// NotificationContext.tsx
interface NotificationContextValue {
  // ... existing fields ...
  connectionState: 'connected' | 'reconnecting' | 'lost';
}

// ConnectionBanner.tsx — position: fixed, top: 0, zIndex: 1300 (below dialogs)
// Consumes NotificationContext for connectionState
```

### Decision 7: service_pausing 事件处理

`useSseReconnect` 通过 `addEventListener('service_pausing', handler)` 接收命名 SSE 事件（非 `onmessage`）：
- 收到事件后主动关闭 `EventSource`，进入 `reconnecting` 状态
- **不递增失败计数器**（服务端发起的暂停不算连接失败）
- **使用固定 10s 间隔重连**（非标准退避），防止敲打暂停中的服务器
- **快速 pause→resume 有 5s 冷却**，防止 retry storm
- `service_pausing` 不加入 `NotificationType` 联合类型（它是控制事件，非用户通知）

### Decision 8: visibilitychange 处理

后台标签的 `setTimeout` 被浏览器节流。监听 `visibilitychange`：
- 标签切回前台时，如果处于 `reconnecting` 状态，立即触发一次重连（跳过退避）
- 清除待执行的退避定时器
- **递增计数器**（防止快速切标签阻止退避递增）

### Decision 9: 重定向前状态持久化

`window.location.href` 重定向前，将活跃任务 ID 持久化到 `sessionStorage`：
- 活跃任务 ID 通过 `NotificationContext` 的共享 Context 收集（组件注册/注销活跃任务）
- `sessionStorage.setItem('activeTaskIds', JSON.stringify([...activeTaskIds]))`
- 页面加载后由 `NotificationContext`（始终挂载）检查 `sessionStorage`，恢复这些任务的 REST 轮询
- 轮询成功获取到任务终态后清除 `sessionStorage`
- `sessionStorage` 不可用时（隐私模式）try/catch 优雅降级，不阻断重定向
