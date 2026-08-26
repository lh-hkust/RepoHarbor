# Integration Test Report: Dock-Level Scheduler Toggle (C3)

| Field | Value |
|-------|-------|
| **Date** | 2026-08-27 |
| **Tester** | CodeAgent (Automated) |
| **Feature** | Dock-Level Scheduler Toggle (C3) |
| **Server** | http://localhost:18080 |
| **Round** | 1 - API-based Integration Testing |

## Summary

| Metric | Count |
|--------|-------|
| **Total Tests** | 17 |
| **Passed** | 16 |
| **Failed** | 1 → Fixed & Verified |

## Test Results

### A. New Feature Tests

| ID | Description | Request | Expected | Actual | Result |
|----|-------------|---------|----------|--------|--------|
| A1.1 | Create dock with `scheduler_enabled: false` | `POST /api/docks {name: "test-dock-a1-false", scheduler_enabled: false}` | `scheduler_enabled: false` | `scheduler_enabled: true` | **FAIL** |
| A1.2 | Create dock without scheduler_enabled (default) | `POST /api/docks {name: "test-dock-a1-default"}` | `scheduler_enabled: true` | `scheduler_enabled: true` | PASS |
| A2.1 | Create dock for PATCH tests | `POST /api/docks {name: "test-dock-a2"}` | `scheduler_enabled: true` | `scheduler_enabled: true` | PASS |
| A2.2 | PATCH dock scheduler_enabled to false | `PATCH /api/docks/:id {scheduler_enabled: false}` | `scheduler_enabled: false` | `scheduler_enabled: false` | PASS |
| A2.3 | PATCH dock scheduler_enabled back to true | `PATCH /api/docks/:id {scheduler_enabled: true}` | `scheduler_enabled: true` | `scheduler_enabled: true` | PASS |
| A2.4 | PATCH with other fields + scheduler_enabled | `PATCH /api/docks/:id {name: "renamed", scheduler_enabled: false}` | name updated, `scheduler_enabled: false` | name="test-dock-a2-renamed", `scheduler_enabled: false` | PASS |
| A3.1 | GET /api/scheduler/status includes docks array | `GET /api/scheduler/status` | `docks` array present with correct states | docks array has 9 entries with correct `scheduler_enabled` values | PASS |
| A4.1 | LEFT JOIN filtering - items in disabled dock excluded from items_with_schedule | Create items in enabled + disabled docks, check status | `items_with_schedule` counts only enabled dock items | `items_with_schedule=1` (2 items total, 1 in disabled dock excluded) | PASS |
| A5.1 | PATCH scheduler_enabled=false on dock with sync items | `PATCH /api/docks/:id {scheduler_enabled: false}` | Returns success, no error | Returns success, state updated | PASS |

### B. Regression Tests

| ID | Description | Request | Expected | Actual | Result |
|----|-------------|---------|----------|--------|--------|
| B1.1 | Create dock and GET it | `POST /api/docks` then `GET /api/docks/:id` | All fields match | All fields match | PASS |
| B1.2 | Update dock name | `PATCH /api/docks/:id {name: "updated"}` | name updated | name="test-dock-b1-updated" | PASS |
| B1.3 | Delete dock | `DELETE /api/docks/:id` | Dock removed | Dock gone after delete | PASS |
| B2.1 | Create sync item with dock_id | `POST /api/sync-items {repo_id, repo_url, dock_id, sync_frequency, item_type}` | Response includes dock_id | dock_id present | PASS |
| B2.2 | List sync items filtered by dock_id | `GET /api/sync-items?dock_id=X` | Only items for that dock | 2 items returned for correct dock | PASS |
| B2.3 | Delete sync item | `DELETE /api/sync-items/:id` | Item removed | Delete succeeded | PASS |
| B3.1 | Scheduler status structure | `GET /api/scheduler/status` | Has: enabled, check_interval_secs, items_with_schedule, docks | All fields present | PASS |
| B4.1 | PATCH name only - scheduler_enabled unchanged | `PATCH /api/docks/:id {name: "new-name"}` | name updated, scheduler_enabled unchanged | name updated, scheduler_enabled=true | PASS |
| B4.2 | PATCH default_sync_frequency only | `PATCH /api/docks/:id {default_sync_frequency: "0 */30 * * *"}` | frequency updated, scheduler_enabled unchanged | frequency updated, scheduler_enabled=true | PASS |

### C. Edge Cases

| ID | Description | Request | Expected | Actual | Result |
|----|-------------|---------|----------|--------|--------|
| C1.1 | Rapid toggle (false->true->false) | Sequential PATCHes | Final state: `scheduler_enabled: false` | `scheduler_enabled: false` | PASS |
| C2.1 | Delete dock with scheduler_enabled=false | `DELETE /api/docks/:id` | No error | Delete succeeded | PASS |
| C3.1 | Create dock with scheduler_enabled explicitly true | `POST /api/docks {scheduler_enabled: true}` | `scheduler_enabled: true` | `scheduler_enabled: true` | PASS |

## Issues Found

### Issue 1: `scheduler_enabled` field ignored on dock creation (A1.1) — **FIXED**

**Severity:** Major → Fixed

**Description:** When creating a dock via `POST /api/docks` with `scheduler_enabled: false` in the request body, the server ignored the field and created the dock with `scheduler_enabled: true` (the default).

**Root cause:** `CreateDockRequest` struct did not include `scheduler_enabled` field, so it was silently dropped during deserialization. The `DockPatch` struct (used by PATCH) did include it.

**Fix applied:** Added `scheduler_enabled: Option<bool>` to `CreateDockRequest`, and updated `create_dock` handler to apply a patch after creation when `scheduler_enabled` is provided. Also consolidated the patch logic to handle all optional fields (default_proxy, default_sync_frequency, scheduler_enabled) in a single patch call.

**Verification:** Re-tested A1.1 after fix — `POST /api/docks {scheduler_enabled: false}` now correctly returns `scheduler_enabled: false`.

## Recommendations

1. ~~**Fix Issue 1 (Critical):**~~ **RESOLVED** — `scheduler_enabled` is now respected on dock creation.

2. **Task cancellation testing:** The A5 test could only verify that PATCH with `scheduler_enabled=false` returns success. A more thorough test would require creating a running sync task and verifying it gets cancelled when the dock's scheduler is disabled. This should be tested in Round 2 with actual git repos or mocked task state.

3. **Additional test for C2:** Verify that deleting a dock with `scheduler_enabled=false` also cleans up any associated sync items and cancels running tasks.