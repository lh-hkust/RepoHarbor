# DockCenterView Visual Design Review Summary

## Overview

This document consolidates all visual design recommendations for the DockCenterView management upgrade (WS-3). Each section maps to a spec scenario and includes assessment, styling recommendations, and MUI component suggestions.

**Theme context:** The project uses a custom MUI theme with:
- Primary: `#5e6ad2` (not default `#1976d2`)
- Font: `Inter` (not Roboto)
- Background: `#ffffff` (light), `#08090a` (dark)
- Paper: `#fafafa` (light), `#0f0f10` (dark)
- Border: `#e4e4e7` (light), `#232327` (dark)
- Border radius: `6px`
- Custom palette tokens: `surface1/2/3`, `accentSubtle`, `successSubtle`, `dangerSubtle`, `warningSubtle`, `infoSubtle`

---

## 1. A1 — Loading State: Skeleton vs Spinner

**Assessment:** Skeleton is strongly preferred for DockCenterView's table-heavy layout.

**Recommendations:**
- Use MUI `Skeleton` with `animation="wave"` for initial page load
- **3 skeleton table rows** for the Repositories section (matching `RepoTable` structure)
- **2 skeleton cards** for Sync Items section (matching `SyncItemRow` card layout)
- Use `variant="rectangular"` for table cells, `variant="text"` for text lines, `variant="rounded"` for chips
- Skeleton dimensions should mirror actual content: chip-width (50px), branch text (120px), status dot (8px)
- Spinner (`CircularProgress`) is acceptable only for quick refreshes (< 500ms)
- Empty state: Use the existing `EmptyState` component with icon, title, description, and action button

**MUI Components:** `Skeleton`, `CircularProgress`, `Box`, `Table`, `TableCell`

**Mockup:** `mockup-loading-skeleton.html`

---

## 2. A12 — Breadcrumb Format

**Assessment:** Chevron (`>`) separator is clearer than slash (`/`). Current page as plain text (not link).

**Recommendations:**
- Use MUI `Breadcrumbs` with `separator="›"` (chevron-right `NavigateNextIcon`)
- Parent crumbs ("渡口", "[分组]") are `Link` components pointing to `/docks` and `/docks?group=xxx`
- Current page ("[渡口名]") is `Typography` with `color="text.primary"` — NOT a link
- Place breadcrumb ABOVE the `PageHeader`, inside the same `Box sx={{ p: 2, pb: 0 }}` container
- This creates a natural top-to-bottom hierarchy: Breadcrumb → Title/Subtitle → Info Bar → Content
- Crumb hover: `bgcolor: 'action.hover'` (matches existing hover pattern)
- Font size: `0.8125rem` (body2) for crumbs, `0.75rem` for separator

**MUI Components:** `Breadcrumbs`, `Link`, `Typography`, `NavigateNextIcon`

**Mockup:** `mockup-breadcrumb.html`

---

## 3. A13 — Compact Info Bar

**Assessment:** 4-5 Chips in a horizontal row with `flexWrap="wrap"` is the right approach.

**Recommendations:**
- Use MUI `Stack` with `direction="row"`, `spacing={1}`, `flexWrap="wrap"`, `alignItems="center"`
- Each info item is a `Chip` with `size="small"` and `variant="outlined"`
- **5 Chips total:**
  1. Naming strategy: `AccountTree` icon + label "策略" + value "mirror"
  2. Folder size: `Folder` icon + label "文件夹" + value "2.5 GB" (border-left: primary)
  3. Sync content size: `CloudSync` icon + label "同步内容" + value "8.3 GB" (border-left: success)
  4. Sync item count: `Inventory2` icon + label "同步项" + value "15"
  5. Scheduler status: dot indicator + label "调度器" + value "运行中"/"已停止"
- Scheduler color: `success` (green `#4cb782`) when running, `default` (gray) when stopped
- Add 6px dot indicator inside scheduler chip for visual emphasis
- Place info bar below breadcrumb, above content area
- Include "Last refreshed: N min ago" text + refresh `IconButton` at the right end of the info bar

**MUI Components:** `Stack`, `Chip`, `Typography`, `IconButton`, `RefreshIcon`

**Mockup:** `mockup-info-bar.html`

---

## 4. A14 — Storage Stats Labeling

**Assessment:** Two metrics should be in the info bar (not separate section) with colored left-border accent.

**Recommendations:**
- Keep both metrics as Chips within the info bar (A13)
- Use `borderLeft: '3px solid'` to visually distinguish:
  - Folder size: `borderLeftColor: 'primary.main'` (`#5e6ad2`)
  - Sync content size: `borderLeftColor: 'success.main'` (`#4cb782`)
- Label text: `Typography variant="caption"` for label, `variant="fontMono"` for value
- The colored border is subtle enough for the existing design language (6px border-radius, minimal decoration)
- Do NOT use `variant="filled"` (too heavy); use `variant="outlined"` with custom border
- If more detail is needed later, consider a separate "Storage" card section, but for now the info bar is sufficient

**MUI Components:** `Chip`, `Typography`, custom `sx` with `borderLeft`

**Mockup:** `mockup-storage-stats.html`

---

## 5. A4 — Progress Chip States

**Assessment:** 4 states with semantic colors, icons for done/failed, spinner for syncing.

**Recommendations:**
- Use MUI `Chip` with `size="small"` and custom `sx` (not `color` prop, to get subtle backgrounds)
- **State mapping:**

| State | Label | Background | Text Color | Icon |
|-------|-------|-----------|------------|------|
| Preview | 预览中 | `infoSubtle` (`rgba(94,106,210,0.08)`) | `primary` | Dashed circle (no spinner) |
| Syncing | 同步中 N/M | `infoSubtle` | `primary` | Inline spinner (10px) + progress count |
| Done | 完成 | `successSubtle` (`rgba(76,183,130,0.08)`) | `#2d7a5a` | `CheckCircle` icon |
| Failed | 失败 | `dangerSubtle` (`rgba(229,72,77,0.08)`) | `#b03840` | `ErrorOutline` icon |

- Use the theme's existing `custom.infoSubtle`, `custom.successSubtle`, `custom.dangerSubtle` palette tokens
- Do NOT use `variant="filled"` (too heavy); use custom `sx` with subtle background + colored border
- For failed state, optionally show error text inline next to the chip (e.g., "路径冲突 — 目标路径 /repoA 已被占用")
- The chip should show progress count during syncing: "同步中 3/5"

**MUI Components:** `Chip`, `CircularProgress` (inline 10px), `CheckCircleIcon`, `ErrorOutlineIcon`

**Mockup:** `mockup-progress-chips.html`

---

## 6. A22 — SyncItemRow Responsive Buttons

**Assessment:** Two-tier approach with `flexWrap` as first defense and overflow menu as fallback.

**Recommendations:**
- **5 buttons total:** Sync (primary), Cancel/Stop (conditional), Edit, Move, Delete
- **Primary actions** (Sync, Cancel): Always visible, never fold into overflow
- **Secondary actions** (Edit, Move, Delete): Visible on wide screens, fold into `MoreVert` menu on narrow screens (< 600px)
- Use `useMediaQuery('(min-width:600px)')` to determine layout
- Button container: `Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}`
- On very narrow screens (< 400px): Show only Sync button + `MoreVert` icon button
- Overflow menu: MUI `Menu` with `MenuItem` entries for Cancel, Edit, Move, Delete
- Delete in overflow menu: `color="error"` text
- No horizontal scrollbars ever

**MUI Components:** `Box`, `Button`, `IconButton`, `Menu`, `MenuItem`, `MoreVertIcon`, `useMediaQuery`

**Mockup:** `mockup-syncitemrow-responsive.html`

---

## 7. A16/A17 — RepoRow Visual: DeleteOutline + Hover

**Assessment:** `DeleteOutline` icon is correct (not `CloseIcon`). Always visible, hover background `rgba(0,0,0,0.04)`.

**Recommendations:**
- Replace `CloseIcon` import with `DeleteOutline` from `@mui/icons-material`
- Delete button: `IconButton` with `color="error"`, `size="small"`, always visible
- Place delete button on the right side of the actions cell
- Hover background: `rgba(0,0,0,0.04)` — matches theme's `action.hover` token
- Apply via `TableRow sx={{ '&:hover': { bgcolor: 'action.hover' }, cursor: 'pointer' }}`
- Delete button hover: `bgcolor: 'custom.dangerSubtle'` (theme's `rgba(229,72,77,0.08)`)
- Add tooltip per A15: "删除仓库 (影响 N 个同步项)"
- Consistency: `SyncItemRow` already uses `&:hover: { bgcolor: 'action.hover' }` — RepoRow should match

**MUI Components:** `IconButton`, `DeleteOutlineIcon`, `Tooltip`, `TableRow`

**Mockup:** `mockup-reporow-hover.html`

---

## 8. Overall DockCenterView Layout

**Assessment:** The layout should follow a clear top-to-bottom hierarchy.

**Recommended layout (top to bottom):**

```
┌─────────────────────────────────────────────────┐
│ Breadcrumb:  渡口 › [分组] › [渡口名]           │  ← Breadcrumbs
├─────────────────────────────────────────────────┤
│ PageHeader:  [渡口名]            [返回][停止全部][+添加] │  ← PageHeader + actions
│             /data/docks/main-repo               │
├─────────────────────────────────────────────────┤
│ InfoBar: [策略][文件夹][同步内容][同步项][调度器]  │  ← Stack of Chips
│         最后刷新: 3分钟前 [↻]                    │
├─────────────────────────────────────────────────┤
│ BatchToolbar (when items selected):             │  ← Conditional
│  已选 2 个仓库  [同步][暂停][恢复][移除][删除]    │
├─────────────────────────────────────────────────┤
│ SearchBar: [🔍 搜索仓库...]                      │  ← TextField
├─────────────────────────────────────────────────┤
│ Content Area (scrollable):                      │
│  ┌─────────────────────────────────────────┐    │
│  │ REPOSITORIES (3)                        │    │
│  │ [☑] [Repo] [Dock] [Status] [Size] [⚙]  │    │  ← RepoTable
│  │ [☑] [Repo] [Dock] [Status] [Size] [⚙]  │    │
│  └─────────────────────────────────────────┘    │
│  ┌─────────────────────────────────────────┐    │
│  │ SYNC ITEMS (2)                          │    │
│  │ [Sort] [Order] [Size Range Filter]       │    │  ← Controls
│  │ ┌─────────────────────────────────────┐ │    │
│  │ │ SyncItemRow (card)                  │ │    │  ← SyncItemRow
│  │ │ [type][branch]    [sync][edit][move]│ │    │
│  │ │ [status][size][path][last sync]     │ │    │
│  │ └─────────────────────────────────────┘ │    │
│  │ ┌─────────────────────────────────────┐ │    │
│  │ │ SyncItemRow (card)                  │ │    │
│  │ └─────────────────────────────────────┘ │    │
│  └─────────────────────────────────────────┘    │
└─────────────────────────────────────────────────┘
```

**Key layout decisions:**
- "Stop All" button goes in the `PageHeader` actions area (right side), not in the info bar
- Batch toolbar appears between info bar and search bar, only when items are selected
- Search bar is always visible (not collapsible)
- Content area uses `flex: 1, overflowY: 'auto'` for scrolling
- Section labels use `Typography variant="overline"` with count in parentheses
- Repo table and sync items are in the same scrollable content area

**MUI Components:** `Box`, `Stack`, `Breadcrumbs`, `PageHeader`, `Chip`, `TextField`, `Table`, `Button`, `IconButton`

**Mockup:** `mockup-overall-layout.html`

---

## Mockup Files

All mockups are saved to:
`docs/comet/changes/ws-3-dockcenterview-management-upgrade/mockups/`

| File | Scenario | Description |
|------|----------|-------------|
| `mockup-loading-skeleton.html` | A1 | Skeleton loading state with 3 table rows + 2 sync item cards, spinner comparison, empty state |
| `mockup-breadcrumb.html` | A12 | Breadcrumb with slash vs chevron separator, current page as text, full layout context |
| `mockup-info-bar.html` | A13 | 4-5 Chips in horizontal row, scheduler running/stopped states, narrow screen wrap |
| `mockup-storage-stats.html` | A14 | Two storage metrics as chips with colored left-border, alternative card layout |
| `mockup-progress-chips.html` | A4 | 4 progress states (preview/syncing/done/failed) with icons, spinner, in-row context |
| `mockup-syncitemrow-responsive.html` | A22 | Wide/narrow/very-narrow screen layouts, overflow menu content |
| `mockup-reporow-hover.html` | A16/A17 | CloseIcon vs DeleteOutline comparison, normal/hover states, always-visible placement |
| `mockup-overall-layout.html` | All | Complete DockCenterView with sidebar, breadcrumb, header, info bar, batch toolbar, search, tables |
