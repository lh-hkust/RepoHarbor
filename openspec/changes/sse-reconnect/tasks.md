## 0. 测试基础设施

- [x] 0.1 创建 `frontend/src/__mocks__/MockEventSource.ts`：可控的 mock EventSource 类（支持 `onopen`/`onmessage`/`onerror` 回调、命名事件 `addEventListener`、按需触发错误、`close()` 调用追踪），在 `frontend/src/__mocks__/api.ts` 中新增 `getTaskStatus` mock，创建 `window.location.href` mock helper
- [x] 0.2 建立 `vi.useFakeTimers()` 测试模式（退避间隔、5s 稳定重置、5s 横幅折叠、60s 自动重试、3s 轮询间隔均需 fake timers）

## 1. ReconnectingEventSource 类 + useSseReconnect Hook

- [x] 1.1 创建 `frontend/src/utils/reconnectingEventSource.ts`，实现框架无关的 SSE 重连类：EventEmitter 模式（`on`/`off`/`emit`）、指数退避（1s, 2s, 4s, 8s, 16s, 30s + ±20% jitter）、MAX_ATTEMPTS=60、每次 onerror 前关闭上一个 EventSource、内部使用 `addEventListener` 接收命名事件（如 `service_pausing`）、连接稳定 5 秒后重置计数器、cleanup 清理 setTimeout 和 AbortController
- [x] 1.2 创建 `frontend/src/hooks/useSseReconnect.ts`，包装 `ReconnectingEventSource`，通过 `useRef` 存储 `onMessage` 回调避免闭包过期，返回 `connectionState` 三态，监听 `visibilitychange` 在标签切回前台时立即触发重连并递增计数器
- [x] 1.3 编写 `ReconnectingEventSource` 和 `useSseReconnect` 单元测试（使用 0.1 的 MockEventSource）：验证退避逻辑 + jitter、命名事件监听、端口扫描、重定向、MAX_ATTEMPTS 后状态变为 `lost`、连接稳定 5s 重置计数器、组件卸载清理定时器、`visibilitychange` 递增计数器

## 2. 后端端点修改

- [x] 2.0 在 `crates/core/src/repository.rs` 的 `SyncTaskRepository` trait 中新增 `get_by_id(task_id: &str) -> Result<Option<SyncTask>, DbError>` 方法，在 `crates/core/src/db/repository/sync_task.rs` 中实现该方法（查询 DB 中已完成/失败/取消的任务状态）
- [x] 2.1 在 `crates/server/src/routes/health.rs` 中添加 `is_paused` 检查（暂停时返回 503 + `"paused"`），CORS 已由全局 `CorsLayer` 处理无需额外添加
- [x] 2.2 新增 `GET /api/tasks/:id/status` 后端端点（`crates/server/src/routes/task_events.rs`）：先查内存 `get_task_status`（运行中任务），再查 DB `get_by_id`（已完成任务），两者均无返回 404。在 `routes/mod.rs` 注册路由。返回 `TaskStatusResponse` JSON（`state`/`phase`/`current`/`total`）
- [x] 2.3 在 `frontend/src/api.ts` 中新增 `getTaskStatus(taskId)` 方法，在 `frontend/src/domain.ts` 中新增 `TaskStatusResponse` 类型定义
- [x] 2.4 编写后端 health 端点测试：验证 503 当 `is_paused=true`、200 + `{"status":"ok"}` 当健康
- [x] 2.5 编写后端 task status 端点测试：200 + JSON 当任务存在、404 当任务不存在、验证内存→DB 查询顺序

## 3. 端口扫描与重定向

- [x] 3.1 在 `ReconnectingEventSource` 中实现端口扫描：动态推导候选端口（当前 origin 端口 + 默认 8427-8526 共 100 个端口，去重）、验证 `/api/health` 响应体 `{"status":"ok"}`、`Promise.all` + `AbortController` + 1s 超时、简单 GET 请求避免 CORS 预检、扫描到 503+`"paused"` 时重定向并显示暂停状态
- [x] 3.2 实现重定向前状态持久化：活跃任务 ID 通过 `NotificationContext` 共享 Context 收集（组件注册/注销），持久化到 `sessionStorage`，页面加载后由 `NotificationContext` 检查并恢复 REST 轮询，`sessionStorage` 不可用时 try/catch 优雅降级

## 4. NotificationContext 集成 + ConnectionBanner

- [x] 4.1 在 `frontend/src/context/NotificationContext.tsx` 中替换裸 `EventSource` 为 `useSseReconnect`，通过 `addEventListener('service_pausing', handler)` 接收命名事件（非 `onmessage`），收到事件后主动关闭 EventSource 并进入 `reconnecting` 状态（不递增失败计数器，使用固定 10s 间隔重连，5s 冷却防 pause→resume retry storm），在 Context value 中暴露 `connectionState` 供 `ConnectionBanner` 消费，收集活跃任务 ID
- [x] 4.2 创建 `frontend/src/components/ConnectionBanner.tsx`，`position: fixed` 高 z-index（低于 modal），消费 `NotificationContext` 的 `connectionState`：页面加载初始为 `reconnecting`（首次消息后转 `connected`），`reconnecting` 黄色横幅 5 秒后折叠，`lost` 红色横幅含"立即重试"按钮和 60 秒自动后台重试
- [x] 4.3 在 `frontend/src/App.tsx` 中挂载 `ConnectionBanner` 组件
- [x] 4.4 编写 `ConnectionBanner` 组件测试：`connected` 不显示横幅、`reconnecting` 黄色横幅 + 文本、`reconnecting` 5s 后折叠、`lost` 红色横幅 + 重试按钮、点击重试触发回调

## 5. 任务 SSE 流 REST 轮询回退

- [x] 5.1 在 `frontend/src/components/RepositoryView.tsx` 中实现 SSE 错误时切换到 3s REST 轮询：最大 100 次（5 分钟）上限、try/catch 错误处理（404 停止）、所有终态停止（`success`/`failed`/`cancelled`/`interrupted`）、不更新 `taskProgress`（仅检测终态）、最大并发轮询 4 个、interval ID 存储在 `useRef` 组件卸载时清理、向 `NotificationContext` 注册/注销活跃任务
- [x] 5.2 在 `frontend/src/components/DockCenterView.tsx` 中同步实现 REST 轮询回退，验证回退逻辑

## 6. 测试

- [x] 6.1 编写前端单元测试覆盖：`ReconnectingEventSource` 退避逻辑 + jitter、命名事件监听（`service_pausing`）、端口扫描 + 响应体验证 + 暂停服务器处理、REST 轮询回退 + 最大次数 + 错误处理 + 终态停止（`success` 非 `completed`）、`visibilitychange` 递增计数器、`sessionStorage` 持久化 + 恢复 + 不可用降级、组件卸载清理 `setInterval`、最大并发轮询限制
- [x] 6.2 编写手动测试用例：暂停→恢复后重连（固定 10s 间隔 + 5s 冷却）、端口变更后重定向 + `sessionStorage` 恢复、服务停止后 `lost` 横幅 + 重试按钮、后台标签切前台立即重连、`service_pausing` 命名事件接收（非 `onmessage`）、端口扫描找到暂停服务器→重定向+显示暂停状态
