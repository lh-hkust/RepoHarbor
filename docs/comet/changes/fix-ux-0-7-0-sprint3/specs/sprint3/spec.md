# Sprint 3 — P2 UX Consistency & Power-User Specification

## Coordination Note

Changes 10, 11, and 12 share several files. Subagent assignment and serialization:

- **Subagent A (Change 10 — Visual consistency)**: Runs first. Touches PageHeader, PageContainer, StatusDot, DashboardView, SettingsView, DockList, DockCenterView, RepoTable (empty state only), TaskHistoryView (empty state + PageHeader), SyncItemManagementView (empty state + PageHeader), NotificationDrawer (empty state), StorageStatsView (StatusDot replacement). Also updates i18n.ts with any new keys for all 3 changes (to avoid merge conflicts). Does NOT touch Sidebar.tsx scheduler dot (handled by Change 12).
- **Subagent B (Change 11 — Table interaction)**: Runs after A commits. Touches SyncItemManagementView (sort headers), SyncItemTableRow (overflow menu), RepoTable (column widths + header drag cell), RepoRow (drag handle, hover), DockCenterView (RepositoryModal integration). Does NOT touch i18n.ts (keys already added by A).
- **Subagent C (Change 12 — Navigation & IA)**: Runs after A commits, can run in parallel with B. Touches Sidebar, DockList (kebab menu), TaskHistoryView (cross-entity links, breadcrumbs), NotificationDrawer (Clear All confirm), App.tsx (routes), DashboardView (scheduler status). Does NOT touch i18n.ts (keys already added by A).

**i18n.ts serialization**: Subagent A adds ALL new i18n keys for all 3 changes. Subagents B and C do NOT touch i18n.ts. This avoids merge conflicts.

**i18n key preservation**: Do NOT remove old keys (`navSyncItems`, `navTasks`). Add new keys (`navSyncConfigurations`, `navTaskHistory`) alongside. Subagent C updates Sidebar.tsx to use new keys. SettingsView.tsx (line 1240) continues using `navTasks` — this is safe since the old key is preserved.

---

## §10 — Visual consistency pass (Change 10)

### Findings: VIS-001, VIS-002, VIS-006, VIS-007, VIS-012, VIS-014

### Files
- `frontend/src/components/shared/PageHeader.tsx`
- `frontend/src/components/shared/PageContainer.tsx`
- `frontend/src/components/shared/StatusDot.tsx`
- `frontend/src/components/DashboardView.tsx`
- `frontend/src/components/SettingsView.tsx`
- `frontend/src/components/DockList.tsx`
- `frontend/src/components/DockCenterView.tsx`
- `frontend/src/components/RepoTable.tsx`
- `frontend/src/components/TaskHistoryView.tsx`
- `frontend/src/components/SyncItemManagementView.tsx`
- `frontend/src/components/NotificationDrawer.tsx`
- `frontend/src/components/StorageStatsView.tsx`
- `frontend/src/components/RepoRow.tsx` (StatusDot replacement only)
- `frontend/src/i18n.ts` (all new keys for Changes 10+11+12)

### Implementation

#### 10.1 PageHeader title variant (VIS-001)
- In `PageHeader.tsx` line 17, change `variant="h5"` to `variant="h2"`
- Theme defines h2 as `fontSize: '1.25rem', fontWeight: 700` (20px) — good visual weight for page titles
- Import PageHeader in DashboardView, TaskHistoryView, SyncItemManagementView
- Replace raw `<Typography variant="h1">` / `<Typography variant="h5">` page titles with `<PageHeader title={...} />`
- DashboardView currently uses h1 (1.5rem/24px) — h2 (1.25rem/20px) is a reasonable adjustment

#### 10.2 PageContainer wrapping (VIS-002)
- In SyncItemManagementView, wrap the main content in `<PageContainer>`
- In TaskHistoryView, wrap the main content in `<PageContainer>`
- Verify DashboardView, SettingsView already use PageContainer

#### 10.3 Empty state icon standardization (VIS-006)
- Standardize all empty state icons to 64px:
  - DashboardView.tsx: `fontSize: 48` → `fontSize: 64`
  - DockList.tsx: `fontSize: 32` → `fontSize: 64`
  - NotificationDrawer.tsx: `fontSize: 48` → `fontSize: 64`
  - (RepoTable, DockCenterView, TaskHistoryView, SyncItemManagementView already at 64)

#### 10.4 StatusDot large size (VIS-007)
- In `StatusDot.tsx`, add `large: 12` to `sizeMap`
- Update `StatusDotSize` type to include `'large'`
- **EXCLUSION**: Do NOT replace the scheduler dot in Sidebar.tsx lines 239-271 — Change 12 (§12.3) will replace that entire section with a Switch. Replacing it here would be wasted work.
- In StorageStatsView.tsx (~line 867), replace inline 12px Box with `<StatusDot size="large" />`
- In RepoRow.tsx (~line 170), replace inline 8px Box with `<StatusDot size="medium" />`

#### 10.5 Dark mode donut chart color (VIS-012)
- In DashboardView.tsx line 263, change:
  `theme.palette.grey[200] ?? '#eeeeee'`
  to a mode-aware color:
  ```tsx
  theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'
  ```
- **Do NOT use `theme.palette.divider`** — it resolves to `#232327` in dark mode, which is nearly invisible against the `#08090a` background
- The `rgba` approach provides a subtle but visible "available" segment in both modes

#### 10.6 Settings section labels (VIS-014)
- In SettingsView.tsx, change all section label `variant="h5"` to `variant="subtitle2"`
- Affected lines: ~1263, 1367, 1420, 1481, 1498, 1574, 1599, 1624, 1648, 1661, 1677, 1726, 1763
- Keep existing `color: 'text.secondary'` (or `color: 'error.main'` for danger zone)
- Ensure line 1481 gets `color: 'text.secondary'` (currently missing)
- Ensure line 1599 gets `mb: 2` (currently missing)

#### 10.7 i18n keys for all Sprint 3 changes
Add the following keys to both EN and ZH sections in `i18n.ts`:
- `moreActions`: "More Actions" / "更多操作"
- `navSyncConfigurations`: "Sync Configurations" / "同步配置"
- `navTaskHistory`: "Task History" / "任务历史"
- `notificationClearConfirm`: "Clear All Notifications?" / "清除所有通知？"
- `notificationClearConfirmDesc`: "This will permanently remove all notifications. This action cannot be undone." / "这将永久删除所有通知。此操作无法撤销。"
- `breadcrumbDashboard`: "Dashboard" / "仪表盘" (if not already present)
- `breadcrumbHome`: "Home" / "首页"
- `dockColumn`: "Dock" / "Dock" (for TaskHistoryView new column)
- `schedulerStatus`: "Scheduler" / "调度器" (if not already present)
- `schedulerActive`: "Active" / "运行中"
- `schedulerPaused`: "Paused" / "已暂停"

**IMPORTANT**: Do NOT remove old keys (`navSyncItems`, `navTasks`). Add new keys alongside them.

---

## §11 — Table interaction consistency (Change 11)

### Findings: INT-002, INT-003, INT-004, INT-005, INT-008, INT-009, INT-010, INT-018, VIS-009

### Files
- `frontend/src/components/SyncItemManagementView.tsx`
- `frontend/src/components/SyncItemTableRow.tsx`
- `frontend/src/components/RepoTable.tsx`
- `frontend/src/components/RepoRow.tsx`
- `frontend/src/components/DockCenterView.tsx` (RepositoryModal integration for INT-008)

### Implementation

#### 11.1 TableSortLabel for sync item table (INT-004, INT-005)
- In SyncItemManagementView.tsx, replace plain `<TableCell>` headers (lines 326-344) with `<TableCell sortDirection={syncSortBy === col ? syncSortOrder : false}>` wrapping `<TableSortLabel active={syncSortBy === col} direction={syncSortBy === col ? syncSortOrder : 'asc'} onClick={() => handleSortChange(col)}>`
- Implement `handleSortChange(column)`: if same column, toggle order; if different, set sortBy and default to 'asc'
- Remove the sort buttons from the Collapse panel (lines 231-243)
- Keep the Collapse panel for filter controls only (if any), or remove it entirely if no other controls remain

#### 11.2 SyncItemTableRow overflow menu (INT-009, INT-010)
- In SyncItemTableRow.tsx, replace the 5 inline buttons (lines 146-177) with:
  - Primary action: "Sync Now" button (contained, size="small") — always visible. When `isBusy`, label changes to "Syncing" and button is disabled (existing behavior)
  - Cancel button: visible only when `isBusy` (conditional, before overflow icon)
  - Overflow: `<IconButton size="small" onClick={handleMenuOpen}><MoreVert /></IconButton>`
  - `<Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={handleMenuClose}>` with:
    - "Edit" MenuItem
    - "Move to Dock" MenuItem
    - "Delete" MenuItem (with `color="error"`)
- Add state: `const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null)`
- When `isBusy`: Cancel + Syncing(disabled) + MoreVert = 3 elements — acceptable
- When not busy: Sync Now + MoreVert = 2 elements — clean

#### 11.3 RepoTable column widths (VIS-009)
- In RepoTable.tsx, update the `columns` array (lines 29-34):
  - name: 28% → 28%
  - dock: 18% → 16%
  - status: 16% → 14%
  - size: 12% → 14%
- Actions column (line 80): change `width: '26%'` to `width: '20%'`
- Total data columns: 28 + 16 + 14 + 14 + 20 = 92% — leaves ~8% for checkbox (~48px) and drag handle (~40px) columns
- Add drag handle header cell: `<TableCell padding="none" sx={{ width: 40 }} />` at the start of the header row (before checkbox)

#### 11.4 RepoRow drag handle (INT-002, INT-018)
- In RepoRow.tsx, add a `<TableCell padding="none" sx={{ width: 40 }}>` at the start of the row containing:
  - `{draggable && <DragIndicator sx={{ cursor: 'grab' }} fontSize="small" />}`
- Move `{...(draggable ? listeners : {})}` and `{...(draggable ? attributes : {})}` from the `<TableRow>` to a `<Box sx={{ display: 'flex', alignItems: 'center' }} {...(draggable ? listeners : {})} {...(draggable ? attributes : {})}>` wrapping the DragIndicator
- Keep `onClick={handleRowClick}` on the `<TableRow>` for drawer opening
- Import `DragIndicator` from `@mui/icons-material/DragIndicator`
- **CRITICAL**: Update expanded row `colSpan` from 6 to 7 at RepoRow.tsx line ~284 to account for the new drag handle cell

#### 11.5 Status/size cell hover affordance (INT-003)
- In RepoRow.tsx, update the status cell (line ~162) and size cell (line ~187) sx:
  - Add `'&:hover': { bgcolor: 'action.hover' }` to the existing `sx` prop
  - Keep existing `cursor: 'pointer'`

#### 11.6 RepoTable empty state inline modal (INT-008)
- In RepoTable.tsx:
  - Add optional prop `onAddRepo?: () => void` to RepoTableProps interface
  - If `onAddRepo` is provided, the empty state "Add Repository" button calls `onAddRepo()` instead of navigating to `/repositories`
  - If `onAddRepo` is not provided, fall back to existing navigation behavior
- In DockCenterView.tsx:
  - Import `RepositoryModal`
  - Add state: `const [showRepoModal, setShowRepoModal] = useState(false)`
  - Render `<RepositoryModal open={showRepoModal} onClose={() => setShowRepoModal(false)} onToast={onToast} />`
  - Pass `onAddRepo={() => setShowRepoModal(true)}` to `<RepoTable>`

---

## §12 — Navigation and IA improvements (Change 12)

### Findings: IAM-002, IAM-008, IAM-011, IAM-012, IAM-014, IAM-015, INT-006, INT-019, INT-020

### Files
- `frontend/src/components/Sidebar.tsx`
- `frontend/src/components/DockList.tsx` (kebab menu on dock items)
- `frontend/src/components/TaskHistoryView.tsx`
- `frontend/src/components/NotificationDrawer.tsx`
- `frontend/src/components/NotificationPage.tsx` (new file)
- `frontend/src/App.tsx`
- `frontend/src/components/DashboardView.tsx` (scheduler status display only)

### Implementation

#### 12.1 Sidebar nav reorder (IAM-002)
- In Sidebar.tsx, reorder `navItems` array (lines 180-188):
  - Dashboard → Docks → Repositories → Sync Items → Sync Tasks → Storage → Settings
- Move `StorageOutlined` item from index 2 to index 5

#### 12.2 Nav label rename (IAM-011)
- In Sidebar.tsx, change:
  - `t('navSyncItems')` → `t('navSyncConfigurations')`
  - `t('navTasks')` → `t('navTaskHistory')`
- i18n keys already added by Subagent A in §10.7
- **Do NOT remove old keys** (`navSyncItems`, `navTasks`) from i18n.ts — SettingsView.tsx line 1240 still uses `navTasks`

#### 12.3 Scheduler Switch (IAM-012, INT-019)
- In Sidebar.tsx (lines 239-271), replace the custom `Box` with colored dot:
  ```tsx
  <Switch size="small" checked={schedulerEnabled}
    onChange={(e) => schedulerStatus && handleToggleScheduler(..., e.target.checked)}
    disabled={!schedulerStatus}
  />
  ```
- Keep the existing `handleToggleScheduler` confirmation logic (checks running tasks, shows confirm dialog)
- If `!isCollapsed`, show `<Typography variant="caption">{t('scheduler')}</Typography>` next to the Switch
- In DashboardView.tsx, add scheduler status text in the health card area:
  - Show "Scheduler: Active" (with success color) or "Scheduler: Paused" (with warning color)
  - Use `schedulerEnabled` state from `useConfig()` or existing scheduler status

#### 12.4 Task History cross-entity links (IAM-008)
- In TaskHistoryView.tsx:
  - **Add `docks` to the `useConfig()` destructuring** (currently not destructured)
  - **Add a new "Dock" column** to both `<TableHead>` and `<TableBody>`:
    - Header: `<TableCell>{t('dockColumn')}</TableCell>`
    - Body: resolve dock name: `const dockName = task.dock_id ? docks.find(d => d.id === task.dock_id)?.name : null`
    - Render: `{dockName ? <RouterLink to={`/docks/${task.dock_id}`} underline="hover">{dockName}</RouterLink> : '—'}`
  - For `repo_name` cell: ensure it's a `<RouterLink to={`/repositories?search=${task.repo_name}`} underline="hover">{task.repo_name}</RouterLink>` (verify existing implementation)
  - **Null safety**: `task.dock_id` is `string | null` — guard against null with conditional rendering

#### 12.5 Breadcrumbs (IAM-014)
- Add `<Breadcrumbs>` to TaskHistoryView, SyncItemManagementView, RepositoryView:
  - TaskHistoryView: `<Breadcrumbs><Link component={RouterLink} to="/dashboard" underline="hover">Dashboard</Link><Typography color="text.primary">Task History</Typography></Breadcrumbs>`
  - SyncItemManagementView: `<Breadcrumbs><Link component={RouterLink} to="/dashboard" underline="hover">Dashboard</Link><Typography color="text.primary">Sync Configurations</Typography></Breadcrumbs>`
  - RepositoryView: `<Breadcrumbs><Link component={RouterLink} to="/dashboard" underline="hover">Dashboard</Link><Typography color="text.primary">Repositories</Typography></Breadcrumbs>`
- Use MUI `<Breadcrumbs>` with `<Link component={RouterLink}>` and `underline="hover"`
- Place breadcrumbs as the first child inside PageContainer, before PageHeader

#### 12.6 /notifications route (IAM-015)
- In App.tsx, add route: `<Route path="/notifications" element={<ErrorBoundary routeLevel><NotificationPage /></ErrorBoundary>} />`
- Create `frontend/src/components/NotificationPage.tsx`:
  - Simple page component wrapped in `<PageContainer>` + `<PageHeader title={t('notifications')} />`
  - Uses `useNotifications()` hook — this works because `NotificationProvider` wraps all routes in App.tsx
  - Reuse the notification list rendering logic from NotificationDrawer (extract into a shared `<NotificationList>` component if practical, or duplicate the list JSX)
  - Keep the drawer for quick access; the page is for bookmarkable URL

#### 12.7 Clear All confirmation (INT-006)
- In NotificationDrawer.tsx, add confirmation dialog for "Clear All":
  - Add state: `const [showClearConfirm, setShowClearConfirm] = useState(false)`
  - Change "Clear All" button `onClick` to `setShowClearConfirm(true)`
  - Add `<Dialog open={showClearConfirm} onClose={() => setShowClearConfirm(false)}>` with:
    - Title: `t('notificationClearConfirm')`
    - Body: `t('notificationClearConfirmDesc')`
    - Buttons: "Cancel" (default) and "Clear All" (color="error")
  - "Clear All" in dialog calls `clearAll()` then closes dialog

#### 12.8 Dock kebab menu (INT-020)
- In **DockList.tsx** (not Sidebar.tsx — dock items are rendered here):
  - Change the existing `MoreHorizOutlined` button (line 116-122) to `MoreVert` from `@mui/icons-material/MoreVert`
  - Change the `onClick` from `onContextMenu` to open an element-anchored menu:
    - `onClick={(e) => { e.stopPropagation(); onKebabClick(e, dock.id); }}`
  - The `<Menu>` component and its items remain in Sidebar.tsx (state is already there)
  - DockList.tsx needs new props: `onKebabClick: (e: React.MouseEvent, dockId: string) => void`
  - Sidebar.tsx passes the handler to DockList
- Keep the existing `onContextMenu` for right-click (backward compatibility)
- **Collapsed sidebar**: When `isCollapsed=true`, DockListDropItem renders only an icon button — no kebab. Right-click context menu remains as fallback. This is acceptable.
