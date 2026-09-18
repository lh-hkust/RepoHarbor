# Completed Optimization Items

| Priority | ID | Item | Score | Notes |
|----------|----|------|-------|-------|
| **P1** | C1 | Dock editing and file migration | 3.65 | Preview-then-confirm dock editing; path overlap detection; "move files"/"don't move" options; migration lock; `dock_snapshot` |
| **P2** | C3 | Dock-level scheduler toggle | 2.85 | Dock-level `scheduler_enabled` boolean flag; LEFT JOIN filter; task cancellation |
| **P0** | B3 | Release cleanup confirmation | 3.80 | Two-phase Release sync; file-level diff; secondary confirmation; manifest exclusion |
| **P0** | B2 | Sync item modify/delete guidance | 3.55 | `move_files` parameter for file migration; cross-filesystem fallback; delete confirmation modal |
| **P1** | A3 | Naming strategy validation | 2.85 | Path separator normalization; length limits; unknown variable warning + live preview |
| **P1** | #5 | Settings page `scheduled_checksum_action` | 2.90 | Settings > Program tab dropdown selector |
| **P2** | C2a | Release asset naming pattern matching — rule engine | 2.55 | Rule engine (extension + keyword + architecture alias table); `POST /api/releases/classify` |
| **P1** | repo-list-ux | Repository list UX redesign | — | Five-column aggregated table (platform badge, name, owner, sync item count, dock name, aggregated status, size); hover action buttons (sync/stop, pause/resume, delete); click hot zones (repository name → drawer, status → popup, size → popup); delete confirmation dialog with cascade impact preview; `GET /api/repositories/:id/delete-preview`; `DELETE /api/repositories/:id` cascade delete (sync_items, sync_tasks, dock_repository, local files with `?delete_files=true`); `GET /api/repositories` aggregated fields (`sync_item_count`, `dock_names`, `aggregated_status`, `has_dirty_items`); SyncItem `paused` field and scheduler skip logic |
| **P1** | sync-item-mgmt-experience | Sync item management experience | — | Branch dropdown with Autocomplete freeSolo (`GET /api/repositories/:id/branches`); collapsible filter toolbar with a11y attributes; relative time display (formatRelativeTime + Tooltip); responsive drawer (breakpoint-based width); removed auto-select first repo; `last_commit_date`/`latest_release_date` fields on SyncItem; `list_branches` with error logging; 9 new i18n keys (EN + ZH) |
