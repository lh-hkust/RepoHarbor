# SIT Test Cases: SSE Reconnection

**Change**: sse-reconnect  
**Branch**: `comet/sse-reconnect`  
**Server**: http://127.0.0.1:8427  
**Date**: 2026-09-19  

## Test Environment

| Component | Version | Notes |
|-----------|---------|-------|
| RepoHarbor Server | latest | Port 8427 (default) |
| Frontend | latest | Vite dev server or built dist |
| Browser | Chrome/Firefox | With DevTools for Network tab |

---

## Round 1: SSE Reconnection Scenarios

### S1: Pause → Resume Reconnection (Fixed 10s Interval + 5s Cooldown)

**Precondition**: Server running on port 8427, frontend loaded, SSE connected (green status).

#### S1.1: Service Pausing Event Triggers 10s Reconnect
- **Steps**:
  1. Open DevTools → Network tab → filter EventStream
  2. Trigger service pause (via tray menu "Pause" or `POST /api/pause`)
  3. Observe SSE connection closes
  4. Wait 10 seconds
- **Expected**:
  - Yellow "正在重新连接..." banner appears at top
  - SSE reconnects after exactly 10 seconds (not exponential backoff)
  - Banner disappears when connection restores
  - DevTools shows new EventSource connection after 10s

#### S1.2: Rapid Pause → Resume Within 5s Cooldown
- **Steps**:
  1. Trigger service pause
  2. Within 5 seconds, trigger resume then immediately pause again
  3. Observe reconnection timing
- **Expected**:
  - Second pause does not trigger immediate reconnect
  - 5s cooldown prevents reconnect storm
  - Reconnect happens 10s after the second pause

#### S1.3: Pause → Resume → Normal Error Within Cooldown
- **Steps**:
  1. Trigger service pause
  2. Wait for 10s reconnect
  3. Immediately kill server (Ctrl+C)
  4. Observe reconnection behavior
- **Expected**:
  - Normal exponential backoff applies after service_pausing period ends
  - No 5s cooldown interference (cooldown only applies to service_pausing events)

---

### S2: Port Change Redirect + sessionStorage Recovery

**Precondition**: Server running on port 8427, frontend loaded, at least one active sync task.

#### S2.1: Port Scan Finds Healthy Server on Different Port
- **Steps**:
  1. Start a sync task (to have an active SSE connection)
  2. Stop server on port 8427
  3. Start server on port 8428 (`repoharbor-server --port 8428`)
  4. Wait for 3 SSE failures (≈30s with exponential backoff)
  5. Observe port scanning behavior
- **Expected**:
  - After 3 failures, port scan triggers
  - Browser redirects to `http://localhost:8428/...`
  - SSE connection re-establishes on new port
  - Active tasks continue without interruption

#### S2.2: sessionStorage Persists Active Tasks Across Reload
- **Steps**:
  1. Start a sync task (sync item with large repo)
  2. While task is running, refresh the page (F5)
  3. Observe task recovery behavior
- **Expected**:
  - Page reloads
  - Active task IDs restored from sessionStorage
  - REST polling starts for each active task (3s interval)
  - When task reaches terminal state, polling stops and UI updates
  - sessionStorage entry cleared when task completes

#### S2.3: Port Scan Skips Paused Ports
- **Steps**:
  1. Start server on port 8427
  2. Pause the server (tray → Pause)
  3. Start another server on port 8428
  4. Stop the server on port 8427
  5. Wait for 3 SSE failures
- **Expected**:
  - Port scan finds port 8428 (healthy)
  - Port scan skips port 8427 if it returns 503 + "paused"
  - Redirect to port 8428

---

### S3: Server Stop → Lost Banner + Retry Button

**Precondition**: Server running on port 8427, frontend loaded, SSE connected.

#### S3.1: Lost Banner After 60 Failed Reconnection Attempts
- **Steps**:
  1. Kill the server (Ctrl+C or `taskkill`)
  2. Wait for 60 reconnection attempts (≈30 minutes with exponential backoff)
  3. Observe UI state
- **Expected**:
  - Yellow "正在重新连接..." banner shows during reconnection attempts
  - Banner auto-collapses after 5 seconds but connection continues retrying
  - After 60 attempts, red "服务不可用" banner with "立即重试" button appears
  - "立即重试" button is clickable

#### S3.2: Retry Button Reloads Page
- **Steps**:
  1. Reach "lost" state (S3.1)
  2. Start the server again
  3. Click "立即重试" button
- **Expected**:
  - Page reloads
  - SSE connection re-establishes
  - Red banner disappears
  - Normal operation resumes

#### S3.3: Lost State During Active Task
- **Steps**:
  1. Start a sync task
  2. Kill the server
  3. Wait for SSE error → REST polling fallback
  4. Observe task status tracking
- **Expected**:
  - Per-task SSE error triggers REST polling (3s interval)
  - REST polling calls `GET /api/tasks/:id/status`
  - If task reached terminal state before server died, polling detects it
  - If server is down, polling gets network error → shows "任务被中断" toast after 404
  - After 100 polls (5 minutes), shows "任务状态获取超时" toast

---

### S4: Background Tab → Foreground Immediate Reconnect

**Precondition**: Server running, frontend loaded in a browser tab.

#### S4.1: Visibility Change Triggers Immediate Reconnect
- **Steps**:
  1. Load frontend, verify SSE connected
  2. Switch to another browser tab (or minimize browser)
  3. Kill the server
  4. Wait 30 seconds
  5. Switch back to the frontend tab
- **Expected**:
  - On visibility change to "visible", `useSseReconnect` detects reconnecting state
  - Immediately creates new `ReconnectingEventSource` (no waiting for backoff timer)
  - If server is still down, normal backoff resumes
  - If server is back up, connection restores immediately

#### S4.2: Background Tab Does Not Reconnect Unnecessarily
- **Steps**:
  1. Load frontend, verify SSE connected
  2. Switch to another tab
  3. Do NOT kill the server
  4. Wait 30 seconds
  5. Switch back
- **Expected**:
  - No new SSE connection created (connection was never lost)
  - No "reconnecting" banner
  - Normal operation continues

---

### S5: service_pausing Named Event Reception

**Precondition**: Server running, frontend loaded, SSE connected.

#### S5.1: Named Event Received and Handled
- **Steps**:
  1. Open DevTools → Network tab → EventStream
  2. Trigger service pause
  3. Observe SSE event stream
- **Expected**:
  - Server sends `event: service_pausing` with JSON data
  - Frontend `ReconnectingEventSource` receives the named event via `addEventListener('service_pausing', ...)`
  - `handleServicePausing()` is called
  - Reconnecting state emitted
  - 10s fixed reconnect timer starts (not exponential backoff)

#### S5.2: service_pausing During Active Task
- **Steps**:
  1. Start a sync task
  2. While task is running, trigger service pause
  3. Observe task progress tracking
- **Expected**:
  - Global SSE (notifications) enters service_pausing reconnect mode
  - Per-task SSE (task progress) errors out
  - Per-task error triggers REST polling fallback
  - REST polling continues during pause
  - When server resumes (10s later), SSE reconnects and REST polling may stop if SSE recovers

---

### S6: Port Scan Finds Paused Server → Redirect + Paused Status

**Precondition**: Two server instances or ability to change ports.

#### S6.1: Port Scan Detects Paused Server and Skips
- **Steps**:
  1. Start server on port 8427, pause it
  2. Start server on port 8428 (running)
  3. Stop server on port 8427
  4. Wait for 3 SSE failures on port 8427
  5. Observe port scan behavior
- **Expected**:
  - Port scan checks ports 8428-8526
  - Port 8427 returns 503 + "paused" → skipped
  - Port 8428 returns 200 + `{status: "ok"}` → redirect target
  - Browser redirects to `http://localhost:8428/...`
  - SSE connection establishes on port 8428

#### S6.2: All Ports Paused → No Redirect
- **Steps**:
  1. Start server on port 8427, pause it
  2. Do NOT start any other server
  3. Stop server on port 8427
  4. Wait for 3 SSE failures
- **Expected**:
  - Port scan checks all 100 ports (8427-8526)
  - No healthy port found
  - No redirect
  - Continue with normal exponential backoff
  - Eventually reach "lost" state after 60 attempts

---

## Round 2: REST Polling Fallback

### R1: RepositoryView REST Polling

#### R1.1: SSE Error During Sync → REST Polling
- **Steps**:
  1. Start a sync task in RepositoryView
  2. Kill the server while task is running
  3. Observe fallback behavior
- **Expected**:
  - Per-task SSE connection errors
  - `startRestPolling` begins polling `GET /api/tasks/:id/status` every 3s
  - If server comes back and task is terminal, polling detects it and updates UI
  - If server stays down, polling times out after 100 attempts (5 min)

#### R1.2: REST Polling Detects 404 (Task Interrupted)
- **Steps**:
  1. Start a sync task
  2. Kill the server
  3. Restart the server (task state lost — DB may or may not persist)
  4. Observe polling behavior
- **Expected**:
  - REST polling calls `GET /api/tasks/:id/status`
  - If 404 returned, shows "任务被中断，服务可能已重启" toast
  - Clears active task state
  - Unregisters task from NotificationContext

#### R1.3: Cancel Task While REST Polling Active
- **Steps**:
  1. Start a sync task
  2. Kill the server, wait for REST polling to start
  3. Restart the server
  4. Click "Stop" button on the sync item
- **Expected**:
  - Polling interval cleared immediately
  - `POST /api/tasks/:id/cancel` called
  - Task cancelled on server
  - UI shows idle state

### R2: DockCenterView REST Polling

#### R2.1: Same as R1.1 but in DockCenterView
- Same steps and expected behavior as R1.1, but from DockCenterView
- **Expected**: Same behavior — REST polling fallback works identically

---

## Test Execution Notes

- **Test data**: Use small repos (e.g., octocat/Hello-World) for quick sync tasks
- **Timing**: Exponential backoff means tests can take 30+ minutes for full "lost" state
- **Shortcuts**: To speed up testing, modify `MAX_ATTEMPTS` to 5 and `BACKOFF_INTERVALS` to [500, 1000, 2000] temporarily
- **DevTools**: Keep Network tab open to observe SSE connections and REST polling requests
- **sessionStorage**: Check `Application → Session Storage → repoharbor:active-task-ids` in DevTools
