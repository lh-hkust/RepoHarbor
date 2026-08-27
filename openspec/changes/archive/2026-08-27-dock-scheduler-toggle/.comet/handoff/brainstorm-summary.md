# Brainstorm Summary

- Change: dock-scheduler-toggle
- Date: 2026-08-26

## Confirmed Technical Approach

7-layer architecture: database migration → backend model → SQLite layer → task cancellation → scheduler (no change) → status API → frontend. Key decisions: SQL LEFT JOIN filtering at data layer, immediate task cancellation on toggle-off, reuse existing PATCH endpoint, ensure_column_exists migration strategy.

## Key Trade-offs and Risks

- TOCTOU race: minimal window between scheduler_enabled check and task submission, acceptable
- LEFT JOIN performance: docks table is small, negligible impact
- Task cancellation side effects: TaskManager.cancel() handles cleanup via cancel token + join
- Concurrent toggle: last-write-wins (standard SQLite), no special handling needed

## Testing Strategy

6 unit tests (migration, scheduler filter, task cancellation, dock update, dock create, scheduler status) + 4 integration tests (API toggle, scheduler skip, task cancel, browser toggle).

## Spec Patches

Align design doc's `docks_with_scheduler_disabled: Vec<String>` to delta spec's richer `docks: Vec<DockSchedulerState>` structure with `{ dock_id, dock_name, scheduler_enabled }` for each dock.