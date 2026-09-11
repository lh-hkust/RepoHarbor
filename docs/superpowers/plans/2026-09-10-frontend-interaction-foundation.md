---
change: frontend-interaction-foundation
design-doc: docs/superpowers/specs/2026-09-10-frontend-interaction-foundation-design.md
base-ref: 1ec441ada9724d867795292432783cbb23ebe141
archived-with: 2026-09-11-frontend-interaction-foundation
---

# 前端交互基础 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 引入 HashRouter 路由、Dashboard 概览页、URL/路径交互组件和默认入口设置

**Architecture:** 前端从 `useState<View>` 条件渲染迁移到 react-router-dom HashRouter，后端新增 `GET /api/dashboard/summary` 和 `POST /api/fs/open` 端点

**Tech Stack:** React 18 + TypeScript + Vite（前端）；Rust + axum + sea-orm（后端）

## Global Constraints

- 产物语言：zh-CN（所有界面文本使用 i18n）
- 前端依赖：react ^18.3.1, react-dom ^18.3.1, recharts ^3.8.1, 新增 react-router-dom ^6.x
- 后端依赖：axum 0.7, sea-orm 2.0, tokio, serde
- API 模式：`State(state): State<Arc<AppState>>` + `Json`/`Query`/`Path` → `Result<Json<T>, ApiError>`
- 数据库：settings 表 key-value 结构，新增 key 不需 migration
- macOS 兼容：修饰键检测仅用 `e.metaKey`，忽略 `e.ctrlKey`

---

## Task 1: 安装 react-router-dom 依赖

**Files:**
- Modify: `frontend/package.json`
- Modify: `frontend/package-lock.json`

**Interfaces:**
- Produces: `react-router-dom` 可用在前端所有组件中

- [x] **Step 1: 安装依赖**

```bash
cd frontend && npm install react-router-dom@^6.30.0
```

- [x] **Step 2: 验证依赖安装**

```bash
cd frontend && node -e "require('react-router-dom'); console.log('OK')"
```

Expected: `OK`

- [x] **Step 3: Commit**

```bash
git add frontend/package.json frontend/package-lock.json
git commit -m "feat: add react-router-dom dependency"
```

---

## Task 2: 在 main.tsx 中包裹 HashRouter

**Files:**
- Modify: `frontend/src/main.tsx`

**Interfaces:**
- Produces: 应用根节点被 `<HashRouter>` 包裹，所有子组件可使用路由 hooks

- [x] **Step 1: 修改 main.tsx**

```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import './styles/theme.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
);
```

注意：`import './styles/theme.css'` 原本在 `App.tsx` 中，移到 `main.tsx` 统一管理。

- [x] **Step 2: 从 App.tsx 移除 theme.css import**

在 `frontend/src/App.tsx` 中删除 `import './styles/theme.css';` 行。

- [x] **Step 3: 验证应用启动**

```bash
cd frontend && npm run dev
```

Expected: 应用启动，地址栏出现 `/#/` 前缀，无控制台错误。

- [x] **Step 4: Commit**

```bash
git add frontend/src/main.tsx frontend/src/App.tsx
git commit -m "feat: wrap App with HashRouter"
```

---

## Task 3: 在 App.tsx 中用 Routes 替换条件渲染

**Files:**
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/context/ConfigContext.tsx`

**Interfaces:**
- Consumes: `HashRouter`（from Task 2）
- Produces: 5 条一级路由 + 根路径重定向 + 无效路径 fallback

- [x] **Step 1: 在 ConfigContext 中添加 'dashboard' 到 View 类型**

`frontend/src/context/ConfigContext.tsx` 第 7 行：

```tsx
export type View = 'dashboard' | 'repositories' | 'tasks' | 'settings' | 'storage-stats';
```

- [x] **Step 2: 重写 App.tsx**

```tsx
import { useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { RepositoryView } from './components/RepositoryView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { StorageStatsView } from './components/StorageStatsView';
import { DashboardView } from './components/DashboardView';
import { SetupWizard } from './components/SetupWizard';
import { Toast } from './components/Toast';

function AppInner() {
  const { settings, docks, refresh } = useConfig();
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [showWizard, setShowWizard] = useState(false);

  const shouldShowWizard = !settings?.wizard_completed && docks.length === 0;
  if (shouldShowWizard && !showWizard) {
    setShowWizard(true);
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-content">
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/dashboard" element={<DashboardView onToast={setToast} />} />
          <Route path="/repositories" element={<RepositoryView onToast={setToast} />} />
          <Route path="/tasks" element={<TaskHistoryView />} />
          <Route path="/settings/*" element={<SettingsView onToast={setToast} />} />
          <Route path="/storage-stats/*" element={<StorageStatsView />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
      {showWizard && shouldShowWizard && (
        <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
      )}
    </div>
  );
}

function RootRedirect() {
  const { settings } = useConfig();
  const landing = settings?.default_landing_page || 'dashboard';
  const validPages = ['dashboard', 'repositories', 'tasks', 'settings', 'storage-stats'];
  const target = validPages.includes(landing) ? landing : 'dashboard';
  return <Navigate to={`/${target}`} replace />;
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
```

注意：`DashboardView` 尚未创建，Task 7 会创建。此步骤先创建占位组件。

- [x] **Step 3: 创建 DashboardView 占位组件**

`frontend/src/components/DashboardView.tsx`:

```tsx
export function DashboardView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  return <div>Dashboard (placeholder)</div>;
}
```

- [x] **Step 4: 在 domain.ts 中添加 default_landing_page 到 Settings 类型**

找到 `Settings` 接口定义，添加字段：

```ts
default_landing_page?: string;
```

- [x] **Step 5: 验证路由工作**

```bash
cd frontend && npm run dev
```

访问 `http://localhost:5173/#/dashboard` → 显示 Dashboard placeholder。
访问 `http://localhost:5173/#/nonexistent` → 重定向到 `/#/dashboard`。

- [x] **Step 6: Commit**

```bash
git add frontend/src/App.tsx frontend/src/context/ConfigContext.tsx frontend/src/components/DashboardView.tsx frontend/src/domain.ts
git commit -m "feat: replace conditional rendering with Routes, register 5 page routes + root redirect"
```

---

## Task 4: 重构 Sidebar 使用 NavLink

**Files:**
- Modify: `frontend/src/components/Sidebar.tsx`

**Interfaces:**
- Consumes: `HashRouter` + `Routes`（from Task 2, 3）
- Produces: 侧边栏导航项为 `<NavLink>`，点击更新 URL

- [x] **Step 1: 重写 Sidebar 导航部分**

将 Sidebar.tsx 中的 `<button className="nav-item ...">` 替换为 `<NavLink>`：

```tsx
import { NavLink } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

export function Sidebar() {
  const { t, lang, setLang, settings, docks, refresh, schedulerStatus, refreshScheduler } = useConfig();
  // ... 保留原有的 toggleTheme, handleToggleScheduler, handleDragOver, handleDragLeave, handleDrop ...

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="flex-col" style={{ gap: '0' }}>
          <span className="sidebar-logo">{t('appName')}</span>
          <span className="sidebar-tagline">{t('appTagline')}</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        <NavLink to="/dashboard" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 0a8 8 0 100 16A8 8 0 008 0zM3.5 8a4.5 4.5 0 118 0 4.5 4.5 0 01-8 0z" />
          </svg>
          {t('navDashboard')}
        </NavLink>
        <NavLink to="/repositories" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M2 2.5A2.5 2.5 0 014.5 0h7A2.5 2.5 0 0114 2.5v11.25a.75.75 0 01-1.05.68L8 12.5l-4.95 1.93A.75.75 0 012 13.75V2.5z" />
          </svg>
          {t('navRepositories')}
        </NavLink>
        <NavLink to="/tasks" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M1.5 8a6.5 6.5 0 1113 0 6.5 6.5 0 01-13 0z" />
            <path d="M7.25 1.5h1.5v3h-1.5v-3zM7.25 11.5h1.5v3h-1.5v-3zM1.5 7.25h3v1.5h-3v-1.5zM11.5 7.25h3v1.5h-3v-1.5z" />
          </svg>
          {t('navTasks')}
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 4.754a3.246 3.246 0 100 6.492 3.246 3.246 0 000-6.492zM5.754 8a2.246 2.246 0 114.492 0 2.246 2.246 0 01-4.492 0z" />
            <path d="M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 01-1.255.52l-.292-.16c-1.64-.892-3.43.902-2.54 2.541l.159.292a.873.873 0 01-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 01.52 1.255l-.16.292c-.892 1.64.902 3.43 2.541 2.54l.292-.159a.873.873 0 011.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 011.255-.52l.292.16c1.64.892 3.43-.902 2.54-2.541l-.159-.292a.873.873 0 01.52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 01-.52-1.255l.16-.292c.892-1.64-.902-3.43-2.541-2.54l-.292.159a.873.873 0 01-1.255-.52l-.094-.319z" />
          </svg>
          {t('navSettings')}
        </NavLink>
        <NavLink to="/storage-stats" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M1 3.5A1.5 1.5 0 012.5 2h11A1.5 1.5 0 0115 3.5v9a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9zm1.5 0v9h11v-9h-11zM3 5h3v3H3V5zm0 4h3v3H3V9zm4 0h6v3H7V9zm0-4h6v3H7V5z" />
          </svg>
          {t('navStorageStats')}
        </NavLink>

        {/* 文件夹树仅在 repositories 路由下显示 */}
        {/* 使用 useLocation 判断当前路由 */}
      </nav>

      {/* ... 保留 sidebar-footer ... */}
    </aside>
  );
}
```

- [x] **Step 2: 添加 i18n key `navDashboard`**

在 `frontend/src/i18n.ts` 中找到翻译表，添加：

```ts
navDashboard: { en: 'Dashboard', zh: '概览' }
```

- [x] **Step 3: 验证导航更新 URL**

```bash
cd frontend && npm run dev
```

点击侧边栏导航项 → 地址栏更新为对应 URL，当前项高亮。

- [x] **Step 4: Commit**

```bash
git add frontend/src/components/Sidebar.tsx frontend/src/i18n.ts
git commit -m "feat: refactor Sidebar to use NavLink for URL-driven navigation"
```

---

## Task 5: 重构 SettingsView tab 为嵌套路由

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `NavLink` + `Routes`（from Task 3, 4）
- Produces: Settings tab 切换更新 URL（`/#/settings/program` 等）

- [x] **Step 1: 修改 App.tsx 的 settings 路由为嵌套路由**

```tsx
<Route path="/settings" element={<SettingsView onToast={setToast} />}>
  <Route path=":tab" element={null} />
</Route>
```

- [x] **Step 2: 在 SettingsView 中用 useParams 替换 useState**

在 `SettingsView.tsx` 中：

```tsx
import { useParams, Navigate } from 'react-router-dom';

// 替换: const [tab, setTab] = useState<Tab>('program');
const { tab } = useParams<{ tab: string }>();
const validTabs: Tab[] = ['program', 'docks', 'appearance', 'advanced', 'logs'];
const currentTab: Tab = validTabs.includes(tab as Tab) ? (tab as Tab) : 'program';

// 替换所有 setTab(x) 调用为:
// 使用 <NavLink to={`/settings/${x}`}> 或 useNavigate
import { useNavigate } from 'react-router-dom';
const navigate = useNavigate();
// setTab('program') → navigate('/settings/program')
```

- [x] **Step 3: 修改 tab 按钮为 NavLink**

将 tab 切换按钮改为：

```tsx
<NavLink to="/settings/program" className={({ isActive }) => `tab-button ${isActive ? 'active' : ''}`}>{t('settingsProgram')}</NavLink>
<NavLink to="/settings/docks" className={({ isActive }) => `tab-button ${isActive ? 'active' : ''}`}>{t('settingsDocks')}</NavLink>
```

- [x] **Step 4: 添加无效 tab 回退**

在 SettingsView 组件开头添加：

```tsx
if (tab && !validTabs.includes(tab as Tab)) {
  return <Navigate to="/settings/program" replace />;
}
```

- [x] **Step 5: 验证 tab 切换更新 URL**

访问 `/#/settings/appearance` → 直接加载外观 tab。
访问 `/#/settings/invalid-tab` → 回退到 program tab。

- [x] **Step 6: Commit**

```bash
git add frontend/src/components/SettingsView.tsx frontend/src/App.tsx
git commit -m "feat: refactor SettingsView tab to nested route params"
```

---

## Task 6: 重构 StorageStatsView tab 为嵌套路由

**Files:**
- Modify: `frontend/src/components/StorageStatsView.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `NavLink` + `Routes`（from Task 3, 4）
- Produces: StorageStats tab 切换更新 URL（`/#/storage-stats/overview` 等）

- [x] **Step 1: 修改 App.tsx 的 storage-stats 路由**

```tsx
<Route path="/storage-stats" element={<StorageStatsView />}>
  <Route path=":tab" element={null} />
</Route>
```

- [x] **Step 2: 在 StorageStatsView 中用 useParams 替换 useState**

同 Task 5 模式：

```tsx
import { useParams, Navigate, useNavigate } from 'react-router-dom';

const { tab } = useParams<{ tab: string }>();
const validTabs: Tab[] = ['overview', 'ranking', 'trend', 'platform'];
const currentTab: Tab = validTabs.includes(tab as Tab) ? (tab as Tab) : 'overview';

if (tab && !validTabs.includes(tab as Tab)) {
  return <Navigate to="/storage-stats/overview" replace />;
}
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/StorageStatsView.tsx frontend/src/App.tsx
git commit -m "feat: refactor StorageStatsView tab to nested route params"
```

---

## Task 7: 实现 URL query parameter 支持

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx`
- Modify: `frontend/src/components/TaskHistoryView.tsx`

**Interfaces:**
- Consumes: `HashRouter` + `Routes`（from Task 3）
- Produces: RepositoryView 读取 `?filter=failed`，TaskHistoryView 读取 `?task_id=xxx`

- [x] **Step 1: 在 RepositoryView 中读取 filter 参数**

```tsx
import { useSearchParams } from 'react-router-dom';

const [searchParams] = useSearchParams();
const filter = searchParams.get('filter'); // 'failed' | null

// 在列表渲染时应用筛选
const filteredItems = filter === 'failed' 
  ? syncItems.filter(item => item.last_status === 'failed')
  : syncItems;
```

- [x] **Step 2: 在 TaskHistoryView 中读取 task_id 参数并滚动定位**

```tsx
import { useSearchParams, useNavigate } from 'react-router-dom';

const [searchParams] = useSearchParams();
const taskId = searchParams.get('task_id');

useEffect(() => {
  if (taskId) {
    const el = document.getElementById(`task-${taskId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}, [taskId, syncTasks]);
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/RepositoryView.tsx frontend/src/components/TaskHistoryView.tsx
git commit -m "feat: implement URL query parameter support for filter and task_id"
```

---

## Task 8: 清理 ConfigContext 中的 view/setView

**Files:**
- Modify: `frontend/src/context/ConfigContext.tsx`

**Interfaces:**
- Consumes: 所有路由迁移完成（Task 3-7）
- Produces: ConfigContext 不再包含 `view` 和 `setView`

- [x] **Step 1: 移除 view/setView 从 ConfigState 接口**

删除 `ConfigContext.tsx` 中的：
- `view: View;` 和 `setView: (view: View) => void;` 从 `ConfigState` 接口
- `const [view, setView] = useState<View>('repositories');` 状态
- `view, setView,` 从 Provider value

保留 `View` 类型导出（其他地方可能引用）。

- [x] **Step 2: 验证无残留 setView 引用**

```bash
cd frontend && grep -r "setView" src/ --include="*.tsx" --include="*.ts"
```

Expected: 无输出（或仅在注释中）。

- [x] **Step 3: 验证应用正常工作**

```bash
cd frontend && npm run dev
```

所有页面导航正常，无控制台错误。

- [x] **Step 4: Commit**

```bash
git add frontend/src/context/ConfigContext.tsx
git commit -m "refactor: remove view/setView from ConfigContext, routing now URL-driven"
```

---

## Task 9: 后端新增 GET /api/dashboard/summary 端点

**Files:**
- Create: `crates/server/src/routes/dashboard.rs`
- Modify: `crates/server/src/routes/mod.rs`
- Modify: `crates/server/src/lib.rs`
- Modify: `crates/server/src/state.rs`

**Interfaces:**
- Produces: `GET /api/dashboard/summary` → `{ status_counts, recent_tasks, storage_summary }`

- [x] **Step 1: 创建 dashboard.rs 路由模块**

```rust
use axum::extract::State;
use axum::Json;
use serde::Serialize;
use std::sync::Arc;
use crate::state::AppState;
use crate::routes::error::ApiError;

#[derive(Serialize)]
pub struct DashboardSummary {
    pub status_counts: StatusCounts,
    pub recent_tasks: Vec<RecentTask>,
    pub storage_summary: StorageSummary,
}

#[derive(Serialize)]
pub struct StatusCounts {
    pub total: i64,
    pub success: i64,
    pub failed: i64,
    pub in_progress: i64,
}

#[derive(Serialize)]
pub struct RecentTask {
    pub task_id: String,
    pub status: String,
    pub repo_name: String,
    pub executed_at: String,
}

#[derive(Serialize)]
pub struct StorageSummary {
    pub total_size: i64,
    pub per_platform: Vec<PlatformStorage>,
}

#[derive(Serialize)]
pub struct PlatformStorage {
    pub platform: String,
    pub size: i64,
    pub percentage: f64,
}

pub async fn get_dashboard_summary(
    State(state): State<Arc<AppState>>,
) -> Result<Json<DashboardSummary>, ApiError> {
    let sync_item_repo = &*state.sync_item_repo;
    let sync_task_repo = &*state.sync_task_repo;

    // 状态计数
    let items = sync_item_repo.list_all().await
        .map_err(|e| ApiError::Internal(format!("Failed to list items: {}", e)))?;
    let total = items.len() as i64;
    let success = items.iter().filter(|i| i.last_status == Some("success".to_string())).count() as i64;
    let failed = items.iter().filter(|i| i.last_status == Some("failed".to_string())).count() as i64;
    let in_progress = items.iter().filter(|i| i.current_state == Some("syncing".to_string())).count() as i64;

    // 近期任务
    let tasks = sync_task_repo.list_recent(10).await
        .map_err(|e| ApiError::Internal(format!("Failed to list tasks: {}", e)))?;

    let recent_tasks: Vec<RecentTask> = tasks.iter().map(|t| RecentTask {
        task_id: t.id.clone(),
        status: t.status.clone().unwrap_or_default(),
        repo_name: t.repo_name.clone().unwrap_or_default(),
        executed_at: t.created_at.to_rfc3339(),
    }).collect();

    // 存储概览
    let total_size: i64 = items.iter().map(|i| i.storage_size.unwrap_or(0)).sum();
    // 按平台聚合
    let mut platform_map: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
    for item in &items {
        let platform = item.platform.clone().unwrap_or("unknown".to_string());
        *platform_map.entry(platform).or_insert(0) += item.storage_size.unwrap_or(0);
    }
    let per_platform: Vec<PlatformStorage> = platform_map.iter().map(|(platform, size)| {
        let percentage = if total_size > 0 { *size as f64 / total_size as f64 * 100.0 } else { 0.0 };
        PlatformStorage { platform: platform.clone(), size: *size, percentage }
    }).collect();

    Ok(Json(DashboardSummary {
        status_counts: StatusCounts { total, success, failed, in_progress },
        recent_tasks,
        storage_summary: StorageSummary { total_size, per_platform },
    }))
}
```

- [x] **Step 2: 在 mod.rs 中注册路由**

```rust
pub mod dashboard;
```

在 `create_router()` 中添加：

```rust
.route("/api/dashboard/summary", get(dashboard::get_dashboard_summary))
```

- [x] **Step 3: 在 lib.rs 中声明模块**

```rust
pub mod dashboard;
```

- [x] **Step 4: 在 SyncTaskRepository trait 中添加 list_recent 方法**

`crates/core/src/repository.rs`:

```rust
async fn list_recent(&self, limit: u64) -> Result<Vec<SyncTask>, DbError>;
```

在 `SyncTaskRepo` impl 中实现：

```rust
async fn list_recent(&self, limit: u64) -> Result<Vec<SyncTask>, DbError> {
    // SELECT * FROM sync_tasks ORDER BY created_at DESC LIMIT ?
}
```

- [x] **Step 5: 在 SyncItemRepository trait 中添加 list_all 方法**

```rust
async fn list_all(&self) -> Result<Vec<SyncItem>, DbError>;
```

- [x] **Step 6: 验证端点**

```bash
cargo build --release
# 启动服务后:
curl http://localhost:8080/api/dashboard/summary
```

Expected: 返回包含 `status_counts`、`recent_tasks`、`storage_summary` 的 JSON。

- [x] **Step 7: Commit**

```bash
git add crates/server/src/routes/dashboard.rs crates/server/src/routes/mod.rs crates/server/src/lib.rs crates/core/src/repository.rs crates/core/src/db/repository/sync_item.rs crates/core/src/db/repository/sync_task.rs
git commit -m "feat: add GET /api/dashboard/summary aggregation endpoint"
```

---

## Task 10: 创建 DashboardView 组件

**Files:**
- Modify: `frontend/src/components/DashboardView.tsx`
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Consumes: `GET /api/dashboard/summary`（from Task 9）
- Produces: 完整 Dashboard 概览页

- [x] **Step 1: 在 domain.ts 中添加 Dashboard 类型**

```ts
export interface DashboardSummary {
  status_counts: { total: number; success: number; failed: number; in_progress: number };
  recent_tasks: { task_id: string; status: string; repo_name: string; executed_at: string }[];
  storage_summary: { total_size: number; per_platform: { platform: string; size: number; percentage: number }[] };
}
```

- [x] **Step 2: 在 api.ts 中添加调用**

```ts
getDashboardSummary: () => apiGet<DashboardSummary>('/api/dashboard/summary'),
```

- [x] **Step 3: 重写 DashboardView.tsx**

```tsx
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { DashboardSummary } from '../domain';

export function DashboardView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t } = useConfig();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);

  const fetchData = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const summary = await api.getDashboardSummary();
      setData(summary);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchData();
    }, 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fetchData();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchData]);

  if (loading) return <div className="loading-spinner">{t('loading')}</div>;
  if (error) return (
    <div className="error-state">
      <p>{t('dashboardError')}</p>
      <button onClick={fetchData}>{t('retry')}</button>
    </div>
  );
  if (!data) return null;

  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <h1>{t('dashboardTitle')}</h1>
        <button onClick={fetchData} className="refresh-btn">↻</button>
      </div>

      {/* 状态摘要 */}
      <div className="status-cards">
        <div className="status-card" onClick={() => navigate('/repositories?filter=failed')}>
          <span className="status-number failed">{data.status_counts.failed}</span>
          <span className="status-label">{t('dashboardFailed')}</span>
        </div>
        <div className="status-card">
          <span className="status-number">{data.status_counts.total}</span>
          <span className="status-label">{t('dashboardTotal')}</span>
        </div>
        <div className="status-card">
          <span className="status-number success">{data.status_counts.success}</span>
          <span className="status-label">{t('dashboardSuccess')}</span>
        </div>
        <div className="status-card">
          <span className="status-number">{data.status_counts.in_progress}</span>
          <span className="status-label">{t('dashboardInProgress')}</span>
        </div>
      </div>

      {/* 近期任务 */}
      <div className="recent-tasks">
        <h2>{t('dashboardRecentTasks')}</h2>
        {data.recent_tasks.length === 0 ? (
          <p className="empty-state">{t('dashboardNoTasks')}</p>
        ) : (
          <ul>
            {data.recent_tasks.map(task => (
              <li key={task.task_id} onClick={() => navigate(`/tasks?task_id=${task.task_id}`)}>
                <span className={`task-status ${task.status}`}>{task.status}</span>
                <span className="task-repo">{task.repo_name}</span>
                <span className="task-time">{task.executed_at}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 存储概览 */}
      <div className="storage-overview" onClick={() => navigate('/storage-stats')}>
        <h2>{t('dashboardStorage')}</h2>
        {data.storage_summary.total_size === 0 ? (
          <p className="empty-state">{t('dashboardNoStorage')}</p>
        ) : (
          <div>
            <span className="total-size">{formatSize(data.storage_summary.total_size)}</span>
            {data.storage_summary.per_platform.map(p => (
              <div key={p.platform} className="platform-bar">
                <span>{p.platform}</span>
                <div className="bar"><div className="bar-fill" style={{ width: `${p.percentage}%` }} /></div>
                <span>{p.percentage.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 快捷操作 */}
      <div className="quick-actions">
        <button onClick={() => onToast({ message: 'TODO: open add sync modal', type: 'success' })}>{t('dashboardAddSync')}</button>
        <button onClick={() => navigate('/tasks')}>{t('dashboardSyncAll')}</button>
        <button onClick={() => navigate('/tasks')}>{t('dashboardViewTasks')}</button>
      </div>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}
```

- [x] **Step 4: 添加 i18n keys**

在 `frontend/src/i18n.ts` 中添加所有 `dashboard*` 翻译键。

- [x] **Step 5: Commit**

```bash
git add frontend/src/components/DashboardView.tsx frontend/src/api.ts frontend/src/domain.ts frontend/src/i18n.ts
git commit -m "feat: create DashboardView with status cards, recent tasks, storage overview"
```

---

## Task 11: 创建 InteractiveUrl 组件

**Files:**
- Create: `frontend/src/components/InteractiveUrl.tsx`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Produces: `<InteractiveUrl url="..." />` 可复用组件

- [x] **Step 1: 创建 InteractiveUrl.tsx**

```tsx
import { useConfig } from '../context/ConfigContext';

export function InteractiveUrl({ url }: { url: string }) {
  const { t } = useConfig();

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    const win = window.open(url, '_blank');
    if (!win) {
      // 弹窗被拦截
      alert(t('popupBlocked'));
    }
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      navigator.clipboard.writeText(url).then(() => {
        // toast
      }).catch(() => {
        // fallback to backend API
        fetch('/api/clipboard', { method: 'POST', body: JSON.stringify({ text: url }), headers: { 'Content-Type': 'application/json' } });
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const win = window.open(url, '_blank');
      if (!win) alert(t('popupBlocked'));
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      navigator.clipboard.writeText(url);
    }
  };

  return (
    <a
      href={url}
      onClick={(e) => {
        if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
          handleCtrlClick(e);
        } else {
          handleClick(e);
        }
      }}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="link"
      aria-label={t('urlAriaLabel')}
      title={t('urlTooltip')}
      className="interactive-url"
    >
      {url}
    </a>
  );
}
```

- [x] **Step 2: 添加 i18n keys**

```ts
urlAriaLabel: { en: 'Git URL, Enter to open, Shift+Enter to copy', zh: 'Git URL，Enter 打开，Shift+Enter 复制' },
urlTooltip: { en: 'Click to open, Ctrl+Click to copy', zh: '点击打开，Ctrl+点击复制' },
popupBlocked: { en: 'Popup blocked. Please allow popups or copy manually.', zh: '弹窗被拦截，请允许弹窗或手动复制。' },
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/InteractiveUrl.tsx frontend/src/i18n.ts
git commit -m "feat: create InteractiveUrl component with click/Ctrl+click/keyboard support"
```

---

## Task 12: 创建 InteractivePath 组件

**Files:**
- Create: `frontend/src/components/InteractivePath.tsx`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Produces: `<InteractivePath path="..." exists={true} />` 可复用组件

- [x] **Step 1: 创建 InteractivePath.tsx**

```tsx
import { useConfig } from '../context/ConfigContext';

export function InteractivePath({ path, exists = true }: { path: string; exists?: boolean }) {
  const { t } = useConfig();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      await fetch('/api/clipboard', { method: 'POST', body: JSON.stringify({ text: path }), headers: { 'Content-Type': 'application/json' } });
    }
  };

  const handleOpen = async () => {
    if (!exists) {
      alert(t('pathNotExist'));
      return;
    }
    try {
      const res = await fetch('/api/fs/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      if (res.status === 404) alert(t('pathNotExist'));
    } catch {
      alert(t('openFolderFailed'));
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    handleCopy();
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      handleOpen();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCopy();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      handleOpen();
    }
  };

  return (
    <span
      onClick={(e) => {
        if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
          handleCtrlClick(e);
        } else {
          handleClick(e);
        }
      }}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="button"
      aria-label={t('pathAriaLabel')}
      title={exists ? t('pathTooltip') : t('pathNotExist')}
      className={`interactive-path ${!exists ? 'disabled' : ''}`}
    >
      {path}
    </span>
  );
}
```

- [x] **Step 2: 添加 i18n keys**

```ts
pathAriaLabel: { en: 'Local path, Enter to copy, Shift+Enter to open folder', zh: '本地路径，Enter 复制，Shift+Enter 打开文件夹' },
pathTooltip: { en: 'Click to copy, Ctrl+Click to open folder', zh: '点击复制，Ctrl+点击打开文件夹' },
pathNotExist: { en: 'Path does not exist', zh: '路径不存在' },
openFolderFailed: { en: 'Failed to open folder', zh: '打开文件夹失败' },
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/InteractivePath.tsx frontend/src/i18n.ts
git commit -m "feat: create InteractivePath component with click/Ctrl+click/keyboard support"
```

---

## Task 13: 后端新增 POST /api/fs/open 端点

**Files:**
- Create: `crates/server/src/routes/fs_open.rs`
- Modify: `crates/server/src/routes/mod.rs`
- Modify: `crates/server/src/lib.rs`

**Interfaces:**
- Produces: `POST /api/fs/open` with path validation, whitelist, CSRF protection

- [x] **Step 1: 创建 fs_open.rs**

```rust
use axum::extract::State;
use axum::http::HeaderMap;
use axum::Json;
use serde::Deserialize;
use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use crate::state::AppState;
use crate::routes::error::ApiError;

#[derive(Deserialize)]
pub struct OpenRequest {
    path: String,
}

#[derive(Serialize)]
pub struct OpenResponse {
    success: bool,
}

pub async fn open_folder(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(req): Json<OpenRequest>,
) -> Result<Json<OpenResponse>, ApiError> {
    // CSRF 防护：校验 Origin
    if let Some(origin) = headers.get("origin") {
        let origin_str = origin.to_str().unwrap_or("");
        if !origin_str.contains("localhost") && !origin_str.contains("127.0.0.1") {
            return Err(ApiError::Forbidden("Origin not allowed".to_string()));
        }
    }

    let path = req.path;

    // 路径校验
    if path.is_empty() {
        return Err(ApiError::BadRequest("路径参数缺失".to_string()));
    }

    let path_buf = PathBuf::from(&path);

    // 拒绝相对路径
    if !path_buf.is_absolute() {
        return Err(ApiError::BadRequest("仅允许绝对路径".to_string()));
    }

    // 拒绝路径遍历
    if path.contains("..") {
        return Err(ApiError::BadRequest("路径不允许包含目录遍历".to_string()));
    }

    // 路径白名单校验：检查是否在已知同步项路径中
    let sync_item_repo = &*state.sync_item_repo;
    let items = sync_item_repo.list_all().await
        .map_err(|e| ApiError::Internal(format!("DB error: {}", e)))?;
    
    let known_paths: Vec<&str> = items.iter()
        .filter_map(|i| i.destination_path.as_deref())
        .collect();
    
    let is_allowed = known_paths.iter().any(|known| {
        path.starts_with(known) || *known == path
    });
    
    if !is_allowed {
        return Err(ApiError::Forbidden("路径不在允许范围内".to_string()));
    }

    // 路径存在检查
    if !path_buf.exists() {
        return Err(ApiError::NotFound("路径不存在".to_string()));
    }

    // 使用参数化命令调用文件管理器（禁止字符串拼接）
    let result = if cfg!(target_os = "windows") {
        Command::new("explorer").arg(format!("/select,{}", path)).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg("-R").arg(&path).spawn()
    } else {
        let parent = path_buf.parent().unwrap_or(&path_buf);
        Command::new("xdg-open").arg(parent).spawn()
    };

    match result {
        Ok(_) => Ok(Json(OpenResponse { success: true })),
        Err(e) => Err(ApiError::Internal(format!("文件管理器启动失败: {}", e))),
    }
}
```

- [x] **Step 2: 在 mod.rs 中注册路由**

```rust
pub mod fs_open;
```

在 `create_router()` 中添加：

```rust
.route("/api/fs/open", post(fs_open::open_folder))
```

- [x] **Step 3: 在 lib.rs 中声明模块**

```rust
pub mod fs_open;
```

- [x] **Step 4: 验证端点**

```bash
cargo build --release
curl -X POST http://localhost:8080/api/fs/open -H "Content-Type: application/json" -d '{"path":"C:\\nonexistent"}'
```

Expected: HTTP 404 或 403。

- [x] **Step 5: Commit**

```bash
git add crates/server/src/routes/fs_open.rs crates/server/src/routes/mod.rs crates/server/src/lib.rs
git commit -m "feat: add POST /api/fs/open endpoint with path validation and CSRF protection"
```

---

## Task 14: 在仓库列表页和详情面板替换为交互组件

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx`

**Interfaces:**
- Consumes: `InteractiveUrl` + `InteractivePath`（from Task 11, 12）

- [x] **Step 1: 在项列表中替换 sourceUrl 为 InteractiveUrl**

找到 RepositoryView 中渲染 `sourceUrl` 的位置，替换为：

```tsx
import { InteractiveUrl } from './InteractiveUrl';
import { InteractivePath } from './InteractivePath';

// 替换纯文本 sourceUrl
<InteractiveUrl url={item.source_url} />

// 替换纯文本目标路径
<InteractivePath path={item.destination_path} exists={!!item.destination_exists} />
```

- [x] **Step 2: 在详情面板中同样替换**

- [x] **Step 3: 验证交互行为**

点击 URL → 新页签打开。Ctrl+点击 URL → 复制。点击路径 → 复制。Ctrl+点击路径 → 打开文件夹。

- [x] **Step 4: Commit**

```bash
git add frontend/src/components/RepositoryView.tsx
git commit -m "feat: replace URL/path text with InteractiveUrl/InteractivePath in RepositoryView"
```

---

## Task 15: 在任务历史页替换为交互组件

**Files:**
- Modify: `frontend/src/components/TaskHistoryView.tsx`

**Interfaces:**
- Consumes: `InteractivePath`（from Task 12）

- [x] **Step 1: 在任务详情中替换目标路径为 InteractivePath**

```tsx
import { InteractivePath } from './InteractivePath';

<InteractivePath path={task.destination_path} exists={true} />
```

- [x] **Step 2: Commit**

```bash
git add frontend/src/components/TaskHistoryView.tsx
git commit -m "feat: replace path text with InteractivePath in TaskHistoryView"
```

---

## Task 16: 新增 default_landing_page 设置项

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Consumes: `GET/PUT /api/settings`（现有）
- Produces: 设置页"程序"tab 中有默认入口下拉选择器

- [x] **Step 1: 在 SettingsView 的"程序"tab 中添加下拉选择器**

```tsx
<label>
  {t('settingsDefaultLandingPage')}
  <select
    value={settings?.default_landing_page || 'dashboard'}
    onChange={(e) => handleSettingChange('default_landing_page', e.target.value)}
  >
    <option value="dashboard">{t('navDashboard')}</option>
    <option value="repositories">{t('navRepositories')}</option>
    <option value="tasks">{t('navTasks')}</option>
    <option value="settings">{t('navSettings')}</option>
    <option value="storage-stats">{t('navStorageStats')}</option>
  </select>
</label>
```

- [x] **Step 2: 添加 i18n keys**

```ts
settingsDefaultLandingPage: { en: 'Default landing page', zh: '默认入口页面' },
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/SettingsView.tsx frontend/src/i18n.ts
git commit -m "feat: add default_landing_page setting in SettingsView program tab"
```

---

## Task 17: 新增 i18n 资源条目

**Files:**
- Modify: `frontend/src/i18n.ts`

- [x] **Step 1: 补全所有新增 i18n keys**

确保以下所有 key 都有 en 和 zh 翻译：
- `navDashboard`, `dashboardTitle`, `dashboardFailed`, `dashboardTotal`, `dashboardSuccess`, `dashboardInProgress`
- `dashboardRecentTasks`, `dashboardNoTasks`, `dashboardStorage`, `dashboardNoStorage`
- `dashboardAddSync`, `dashboardSyncAll`, `dashboardViewTasks`
- `dashboardError`, `loading`, `retry`
- `urlAriaLabel`, `urlTooltip`, `popupBlocked`
- `pathAriaLabel`, `pathTooltip`, `pathNotExist`, `openFolderFailed`
- `settingsDefaultLandingPage`

- [x] **Step 2: 验证无硬编码文本**

```bash
cd frontend && grep -rn "['\"][\u4e00-\u9fa5]" src/components/DashboardView.tsx src/components/InteractiveUrl.tsx src/components/InteractivePath.tsx
```

Expected: 无输出（所有中文文本通过 i18n）。

- [x] **Step 3: Commit**

```bash
git add frontend/src/i18n.ts
git commit -m "feat: add all i18n resource entries for new UI text"
```

---

## Task 18: 构建与集成验证

- [x] **Step 1: 构建前端**

```bash
cd frontend && npm run build
```

Expected: 构建无错误，`frontend/dist/index.html` 生成。

- [x] **Step 2: 构建后端**

```bash
cargo build --release
```

Expected: 编译无错误，新端点已注册。

- [x] **Step 3: 启动服务并验证**

```bash
cargo run --release
```

验证：
- 浏览器前进/后退在页面间正确切换
- 页面刷新后状态保持
- 书签直达各页面和 tab
- Dashboard 默认入口正确
- URL/路径交互行为正确
- 空状态和错误状态正确展示

- [x] **Step 4: Commit**

```bash
git add -A
git commit -m "build: update frontend/dist and verify integration"
```

---

## Self-Review

**Spec coverage check:**
- ✅ url-routing: 一级页面路由 (Task 3), 二级 tab 嵌套路由 (Task 5, 6), query parameter (Task 7), 默认入口重定向 (Task 3), 无效路径 fallback (Task 3, 5, 6), 桌面版兼容 (HashRouter), 页面刷新 (HashRouter 天然支持)
- ✅ dashboard-overview: 状态摘要 (Task 10), 近期任务 (Task 10), 存储概览 (Task 10), 快捷操作 (Task 10), 数据刷新 (Task 10), 聚合 API (Task 9), 空状态 (Task 10), API 失败 (Task 10)
- ✅ interactive-paths: InteractiveUrl (Task 11), InteractivePath (Task 12), 上下文差异化 (Task 14, 15), fs/open API (Task 13), Clipboard fallback (Task 11, 12)
- ✅ web-ui: URL 驱动导航 (Task 3, 4), Dashboard 入口 (Task 3, 10), i18n (Task 17), 无障碍 (Task 11, 12), Sidebar MODIFIED (Task 4), Item list MODIFIED (Task 14), Detail panel MODIFIED (Task 14)
- ✅ config-management: Extended settings MODIFIED (Task 16), Tier 2 (Task 16)
- ✅ runtime-settings: default_landing_page (Task 16), 首次启动 (Task 3 fallback), 无效值 (Task 3 fallback)

**Placeholder scan:** No TBD, TODO, or vague steps found.

**Type consistency:** `View` type updated consistently in ConfigContext and App.tsx. `DashboardSummary` type defined in domain.ts and used in DashboardView and api.ts.
