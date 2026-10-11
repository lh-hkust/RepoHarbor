# UX Polish v0.11.0 — Complete Behavior Specification

## Overview

This specification describes the complete target behavior of RepoHarbor's user experience after the v0.11.0 polish milestone. It covers 51 P2/P3 audit items across 6 modules (M1-M6) that refine existing behaviors without introducing new features.

## M1: Sync Items & Task History

The SyncItemListView empty state must include an "Add Sync Item" button that opens the add modal. When no docks are available, the button should be disabled with a tooltip explaining why. The search box should always be visible regardless of item count, except in the empty state (0 items) where only the EmptyState and add button are shown.

The keepVersions input field must prevent NaN and Infinity values. Non-positive-integer inputs should be treated as 0, and clearing the input should keep 0 rather than NaN. The ConfigSnapshotCell must internationalize item_type via t(), with fallback to the raw string for unknown values.

Batch confirmation dialogs (in both SyncItemListView and SyncItemManagementView) must display the selected item count. Sync item table rows should include platform identifiers or icons next to the repository short name, show the suffix when truncated, and display repo_id without platform icon when the repo object is unavailable.

StatusPopover with 100+ items must support search filtering (not virtual lists) with the search box at the top and an empty-results message. ReleaseSyncPreviewModal file list tables must include TableHead column titles, even when the list is empty. ErrorCell must show "Click for details" in the Tooltip for long text (≥500 chars) and the full message for short text.

## M2: Docks & Drag-and-Drop

DockBar must show a pulse animation guide on first drag (using framer-motion), recorded via localStorage, auto-dismissing after 2 seconds. RepoRow drag handles must have hover effects, Tooltip hints, and a 48px touch target. DockListView search must support root_path and group_name matching, with null-safe handling.

DockFormModal must validate name uniqueness before submit (case-insensitive, trimmed, excluding self in edit mode), disabling the submit button and showing FormHelperText on conflict. DockListView sort handle Tooltip must show sort-related text. The drag activation distance must be globally unified to 8px.

DockCenterView must log a warn-level message (with dockId) when storage stats fetch fails, display '—' in the stats area, and not show user-facing error toasts. DockList group sorting must support drag (using dnd-kit useSortable) with hover-visible drag handles, while keeping the up/down buttons as auxiliary.

DockCenterView's dock-not-found empty state must use the EmptyState component with an icon, title, description, and "Back to Docks" action button. DockBar Tooltip must use a multi-line layout (one property per line: name, storage size, schedule status), with color-coded schedule status (success/error) and enterDelay=200.

## M3: Repositories

Batch delete/edit operations must show per-item progress (LinearProgress + per-row status Chip), support mid-operation cancel, and display failed items when partial failures occur. Repository search must include a status filter UI control (ToggleButtonGroup) that syncs to URL parameters, with wrapping layout on small screens. RepositoryModal success message must say "Repository added" instead of "Sync completed".

## M4: Layout & Theme

Sidebar collapsed state must have ≥8px gap between function buttons. The medium-screen expand/collapse state must persist across page refreshes via localStorage. On small screens, the main content area must have paddingLeft to avoid the hamburger button, and the hamburger button's z-index must not conflict with Dialog/Popover.

Sidebar navigation items must have active task/sync status Badges. Badge value 0 is hidden, large values show "99+", and collapsed-state Badges appear at the icon's top-right corner. ColorModeContext must have a documentation comment explaining it is a compatibility alias for ConfigContext, recommending useConfig for new code.

Route-level error boundaries must have icons and empty-state visuals (centered large icon + title + description + button), with proper dark mode rendering. Error boundary retry must show count feedback (e.g., "Retry 1/3"), disable the retry button and show "Max retries reached" after MAX_RETRIES, and reset retryCount on route change.

EmptyState must support vertical centering via a fullHeight prop, not forcing it in all scenarios. PageHeader titles must use the h1 semantic tag. Breadcrumbs must be unified across all pages (DashboardView excluded, FolderPickerModal path navigation excluded). Settings page Tabs must use variant="scrollable" + scrollButtons="auto", with the outer Box's overflowX removed.

## M5: Installer & Desktop

The "Open Desktop Version" tray menu item and related code must be removed. The uninstaller must clean up obsolete version files from the installation directory. Setup wizard error messages must not display technical details; instead, show friendly messages categorized by error type (network/permission/disk/unknown), with technical details accessible via an expandable "View Details" section.

Git detection must show its status (available/unavailable + version) next to the git_path setting in the Settings page Sync tab. Linux autostart must create a .desktop file in ~/.config/autostart/, with macOS continuing to use Stub and headless Linux logging a warning and degrading gracefully. The portable README must use current UI terminology (Dock/Repository). The tray message loop must use recv_timeout instead of 10ms polling, with menu click response latency not exceeding 50ms. The desktop crate must have a basic description or be removed.

## M6: Settings, Cache & Notifications

Settings save behavior must be categorized: appearance settings (theme/language/font/default landing page) save instantly, configuration settings (port/path/LLM/log/sync parameters) save manually, with the save method clearly labeled in the UI. Settings search results must map precisely to unique elementIds for each setting item, with search-click highlighting the target item.

The log cleanup area and log retention settings must be merged into a "Log Management" area, moved out of the "Danger Zone", which should only retain "Factory Reset". The emailDigest frontend UI option must be removed (backend field kept but deprecated). Notification settings must take effect at both the SSE event handler and historical notification loading entry points, preventing disabled notification types from being added to the list.

FolderPickerModal must have folder search functionality, showing all entries when search is empty and an empty-state message when search yields no results. Config import preview must display as a table (setting name | old value | new value), grouped by Tab, with sensitive info masked and scrollable for large changes. SizePopover must show a Skeleton placeholder during loading, with layout matching actual data rows (3 rows). SortableHeader's TableCell must have aria-sort attribute (ascending/descending/none), consistent with TableSortLabel state. Toast queue must cap at 5 visible items, discarding oldest first (FIFO), with error-type toasts prioritized for retention.
