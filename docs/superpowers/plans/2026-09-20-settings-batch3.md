---
change: settings-batch3
design-doc: openspec/changes/settings-batch3/design.md
base-ref: c88b5719f61bcd5953eb7d0ecc54f28222b3e85d
---

<!-- comet-task-authority: openspec/changes/settings-batch3/tasks.md -->

# Settings Batch 3 Implementation Plan

**Goal:** Implement tab restructuring, runtime log level control, webhook notifications, and notification history persistence for RepoHarbor.

**Architecture:** Four independent feature areas built sequentially on the `comet/settings-batch3` worktree branch. Backend changes in Rust (crates/core + crates/server), frontend changes in React/Typeux. Uses tracing-subscriber reload::Layer for runtime log level, subscriber pattern for webhook dispatch and notification persistence, and sea-orm migrations for the notifications table.

**Tech Stack:** Rust (axum, tracing-subscriber, sea-orm, reqwest, tokio), React/TypeScript (Material UI, i18n.ts), SQLite

## Global Constraints

- Commit messages: English ONLY, `<type>(<scope>): <subject>`, max 72 chars, no trailing period
- Rust formatting: `cargo fmt --check` must pass
- Rust lint: `cargo clippy -- -D warnings` must pass
- Frontend: `cd frontend && npm run build` must pass with no console errors
- i18n: All new labels must exist in both `en` and `zh` in `frontend/src/i18n.ts`
- TDD mode: Each implementation task must record RED (test fails for the right reason) and GREEN (test passes after implementation) commands and results
- No `console.log`, `dbg!`, or `println!` in committed code
- This batch does NOT add `tracing-appender` dependency (that's `file-logging` change's responsibility)
- Settings struct currently has 34 fields (not 35)

---

## File Structure

### Backend — Rust

| File | Responsibility | Status |
|------|---------------|--------|
| `crates/core/src/models.rs` | `Settings` struct + `from_map` — add 6 new fields | Modify |
| `crates/core/src/db/migration/m20260917_notifications.rs` | sea-orm migration for `notifications` table + indexes | Create |
| `crates/core/src/db/migration/mod.rs` | Register new migration in `Migrator::migrations()` | Modify |
| `crates/server/src/main.rs` | tracing init — refactor to reload::Layer | Modify |
| `crates/server/src/state.rs` | `AppState` — add `log_filter_handle` field | Modify |
| `crates/server/src/routes/settings.rs` | `SettingsResponse` + `UpdateSettingsBody` + log_level reload + webhook validation | Modify |
| `crates/server/src/routes/mod.rs` | Register notifications routes | Modify |
| `crates/server/src/routes/notifications.rs` | CRUD API for notifications | Create |
| `crates/server/src/webhook.rs` | `WebhookDispatcher` — async webhook push with retry + SSRF | Create |
| `crates/server/src/notification_persistence.rs` | `NotificationPersistenceService` — subscriber → DB writer | Create |
| `crates/server/src/lib.rs` | Register `pub mod webhook;` + `pub mod notification_persistence;` + `pub mod routes::notifications;` | Modify |
| `Cargo.toml` (workspace) | Enable `reload` feature for `tracing-subscriber` | Modify |

### Frontend — React/TypeScript

| File | Responsibility | Status |
|------|---------------|--------|
| `frontend/src/components/SettingsView.tsx` | Tab regrouping + new setting controls | Modify |
| `frontend/src/i18n.ts` | New i18n keys for all labels (en + zh) | Modify |
| `frontend/src/context/NotificationContext.tsx` | Load from API + SSE dedup | Modify |
| `frontend/src/components/NotificationDrawer.tsx` | Adapt to API data format | Modify |
| `frontend/src/components/SetupWizard.tsx` | Verify consistency with regrouped tabs | Check |

---

## Task Groups

### Group 1: Settings Model Extension & DB Migration

**Dependencies:** None (foundation for all other groups)

**Constraints:** Settings struct currently has 34 fields. New fields are all `Option<T>` for backward compatibility.

<!-- comet-task-ref:e00c52f5-bc62-461b-891b-078bd3e2983c -->
#### Task 1.1 — Settings struct new fields
- **Scope:** Add `log_level: Option<String>`, `log_file_path: Option<String>`, `log_rotation_size_mb: Option<u32>`, `log_rotation_count: Option<u32>`, `webhook_url: Option<String>`, `webhook_payload_template: Option<String>` to `Settings` struct in `crates/core/src/models.rs`. Add parsing logic in `from_map`.
- **Dependencies:** None
- **Verification:** `cargo build -p repoharbor-core` compiles
- **TDD:** Write unit test in `models.rs` that `from_map` correctly parses the 6 new keys from a HashMap. RED: test fails (fields don't exist). GREEN: test passes after adding fields + parsing.

<!-- comet-task-ref:603981c6-0265-493b-8ddc-e7915d58d917 -->
#### Task 1.2 — SettingsResponse & UpdateSettingsBody
- **Scope:** Add `log_level`, `log_file_path`, `log_rotation_size_mb`, `log_rotation_count`, `webhook_configured: bool`, `webhook_payload_template` to `SettingsResponse` and corresponding optional fields to `UpdateSettingsBody` in `crates/server/src/routes/settings.rs`.
- **Dependencies:** Task 1.1
- **Verification:** `cargo build -p repoharbor-server` compiles
- **TDD:** Write unit test that serializing `SettingsResponse` from a `Settings` with new fields produces correct JSON (including `webhook_configured` derived from `webhook_url.is_some()`).

<!-- comet-task-ref:929acfaf-0c14-4ee3-b588-313cde9bd9d6 -->
#### Task 1.3 — DB default values
- **Scope:** Add default value insertion for the 6 new settings in DB initialization logic. Defaults: `info`, `NULL`, `10`, `5`, `NULL`, `NULL`.
- **Dependencies:** Task 1.1
- **Verification:** Service starts without migration errors; `GET /api/settings` returns the new fields with default values.
- **TDD:** Write integration test that initializes a fresh DB and verifies the 6 new settings have correct default values.

---

### Group 2: Tab Restructuring (C10 / D1)

**Dependencies:** Group 1 (for i18n keys referencing new settings)

**Constraints:** Maintain 4 tabs. Move notification toggles out of `general`. Keep `docks` unchanged.

<!-- comet-task-ref:4581fd10-6f82-461f-af66-f17d401be8d6 -->
#### Task 2.1 — Regroup tab content
- **Scope:** In `SettingsView.tsx`, regroup: `general` (theme, language, font, default entry, autostart), `sync` (schedule interval, concurrency, timeout, retry, cache TTL, pause timeout, Git path, proxy, disk threshold), `docks` (unchanged), `advanced` (port, data path, log config, webhook config, LLM greyed-out, config import/export, log preview, factory reset).
- **Dependencies:** None (frontend-only)
- **Verification:** `cd frontend && npm run build` passes, no console errors
- **TDD:** Write component test that renders `<SettingsView />` and verifies 4 tabs exist with correct labels. RED: test fails (labels don't match new grouping). GREEN: test passes after regrouping.

<!-- comet-task-ref:034e0753-8f8d-495a-9682-ba538cd77db0 -->
#### Task 2.2 — Remove notification toggles from general
- **Scope:** Remove the 4 notification setting toggles from the `general` tab. Confirm they remain only in `NotificationDrawer`'s settings panel.
- **Dependencies:** Task 2.1
- **Verification:** General tab DOM does not contain notification toggle elements
- **TDD:** Write component test that queries the `general` tab panel for notification toggle elements and expects 0 matches.

<!-- comet-task-ref:6b3a3e19-2f02-4892-92a6-790f9745ddbc -->
#### Task 2.3 — Update tab i18n keys
- **Scope:** Update tab title i18n keys in `frontend/src/i18n.ts` to reflect new grouping.
- **Dependencies:** Task 2.1
- **Verification:** Both `en` and `zh` render correct tab titles
- **TDD:** Write test that verifies i18n keys exist in both `en` and `zh` objects.

<!-- comet-task-ref:4911c210-cb7f-45e1-a41f-58a90fb1ef5b -->
#### Task 2.4 — SetupWizard consistency
- **Scope:** Check `SetupWizard.tsx` for references to settings components. Confirm grouping is consistent with the new SettingsView layout.
- **Dependencies:** Task 2.1
- **Verification:** `cd frontend && npm run build` passes, no broken references
- **TDD:** If SetupWizard references tab structure, write test verifying consistency. If not, verify build passes.

<!-- comet-task-ref:56ed99f2-2b53-4eed-8838-c2a019889385 -->
#### Task 2.5 — New field i18n labels
- **Scope:** Add i18n keys in `frontend/src/i18n.ts` for: `logLevel`, `logFilePath`, `logRotationSize`, `logRotationCount`, `webhookUrl`, `webhookConfigured`, `webhookPayloadTemplate`. Both `en` and `zh`.
- **Dependencies:** None
- **Verification:** Both `en` and `zh` contain all new keys
- **TDD:** Write test that iterates the 7 new keys and asserts they exist in both `en` and `zh`.

---

### Group 3: Runtime Log Level (D2)

**Dependencies:** Group 1 (Settings model), Task 3.1 is CRITICAL — without `reload` feature, compilation fails

**Constraints:** Must preserve existing per-crate directives (`repoharbor_server=debug`, `tower_http=debug`). reload failure must return HTTP 500 and keep original level.

**Critical interface — reload::Layer initialization (D2):

```rust
// main.rs — refactored tracing init
use tracing_subscriber::{reload, EnvFilter, fmt};

let filter = EnvFilter::new(format!(
    "repoharbor_server=debug,tower_http=debug,{}",
    user_log_level  // from Settings, default "info"
));
let (filter_layer, reload_handle) = reload::Layer::new(filter);

tracing_subscriber::registry()
    .with(filter_layer)
    .with(fmt::layer())
    .init();

// Store reload_handle in AppState
```

<!-- comet-task-ref:d1f1fe20-ff73-4175-a3dc-e7b85a8707a2 -->
#### Task 3.1 — Enable reload feature (CRITICAL)
- **Scope:** In workspace `Cargo.toml`, change `tracing-subscriber` features from `["env-filter"]` to `["env-filter", "reload"]`.
- **Dependencies:** None
- **Verification:** `cargo build -p repoharbor-server` compiles
- **TDD:** This is a config change — verify build passes. No separate test needed.

<!-- comet-task-ref:0c8e370b-2d11-41ef-b98b-1d72bf7f861e -->
#### Task 3.2 — Refactor tracing init to reload::Layer
- **Scope:** In `crates/server/src/main.rs`, replace `tracing_subscriber::fmt().with_env_filter(...).init()` with `reload::Layer::new(EnvFilter)` pattern. Preserve per-crate directives. Read initial `log_level` from Settings.
- **Dependencies:** Task 3.1, Task 1.1
- **Verification:** `cargo build -p repoharbor-server` compiles
- **TDD:** Write test that verifies the reload handle is initialized and can reload a new filter. RED: no handle exists. GREEN: handle works.

<!-- comet-task-ref:d1bb16d4-e3cc-42f1-b14f-ec64a76b37dc -->
#### Task 3.3 — AppState log_filter_handle field
- **Scope:** Add `pub log_filter_handle: Option<tracing_subscriber::reload::Handle<EnvFilter, fmt::Layer<...>>>` to `AppState` in `crates/server/src/state.rs`. Initialize from main.rs.
- **Dependencies:** Task 3.2
- **Verification:** `cargo build -p repoharbor-server` compiles; handle accessible in `update_settings`
- **TDD:** Write test that AppState can be constructed with the handle. RED: field doesn't exist. GREEN: field present and accessible.

<!-- comet-task-ref:87239776-2114-488d-95b6-e829043af8cd -->
#### Task 3.4 — Log level dynamic switch
- **Scope:** In `settings.rs` `update_settings`, when `log_level` changes: build new `EnvFilter` (per-crate directives + new level), call `state.log_filter_handle.reload(new_filter)`. On failure return HTTP 500, keep original level.
- **Dependencies:** Task 3.3
- **Verification:** Integration test: PUT /api/settings with `log_level=debug`, then trigger a debug log message, verify it appears in stderr
- **TDD:** Write integration test: PUT /api/settings `{"log_level":"debug"}` → 200; verify debug output appears. RED: no reload logic. GREEN: reload works.

<!-- comet-task-ref:ed2b2afa-c196-4cda-9a1a-77d3ac7abcda -->
#### Task 3.5 — Frontend log level selector
- **Scope:** Add a `<Select>` dropdown in `SettingsView.tsx` `advanced` tab with 4 options (debug/info/warn/error). Default shows current value. On change calls PUT /api/settings.
- **Dependencies:** Task 2.1, Task 2.5
- **Verification:** Dropdown renders 4 options, shows current value, save succeeds
- **TDD:** Write component test: render SettingsView, find the log level select, verify 4 options, simulate change, verify PUT called.

<!-- comet-task-ref:4b23b8f9-048d-4070-a0c5-faf49cb2503d -->
#### Task 3.6 — Invalid log level fallback
- **Scope:** When `log_level` value is invalid (not debug/info/warn/error), fall back to `info` and log a warning.
- **Dependencies:** Task 3.4
- **Verification:** `cargo test -p repoharbor-server test_log_level_fallback` passes
- **TDD:** Write unit test: parse invalid level → expect fallback to `info` + warning logged. RED: no fallback logic. GREEN: fallback works.

<!-- comet-task-ref:9efc7d11-a1c3-4b76-9980-740c86af1adf -->
#### Task 3.7 — SSE settings_changed broadcast
- **Scope:** After successful `log_level` change in `update_settings`, broadcast `settings_changed` SSE event via `EventBroadcaster` with payload `{ "field": "log_level", "new_value": "<level>" }`.
- **Dependencies:** Task 3.4
- **Verification:** Frontend EventSource receives `settings_changed` event
- **TDD:** Write integration test: PUT /api/settings with log_level change → verify SSE stream emits `settings_changed`. RED: no broadcast. GREEN: broadcast received.

---

### Group 4: Log File Path & Rotation Config (D3)

**Dependencies:** Group 1 (Settings model), Group 2 (frontend tabs)

**Constraints:** This batch ONLY provides UI + API. No `tracing-appender` dependency. No file writing implementation (that's `file-logging` change).

<!-- comet-task-ref:97578bb1-855d-4feb-87cb-4c5e56dd8273 -->
#### Task 4.1 — Frontend log file path controls
- **Scope:** Add `log_file_path` text input, `log_rotation_size_mb` number input, `log_rotation_count` number input in `SettingsView.tsx` `advanced` tab.
- **Dependencies:** Task 2.1, Task 2.5
- **Verification:** 3 inputs render correctly, values persist after save
- **TDD:** Component test: render, find 3 inputs, verify they display current settings, simulate save, verify PUT called.

<!-- comet-task-ref:8a5b01c9-cc7b-4da9-80f0-c67e9f18c7db -->
#### Task 4.2 — Backend persistence for log file settings
- **Scope:** Implement persistence for `log_file_path`, `log_rotation_size_mb`, `log_rotation_count` in `settings.rs` — save to DB and return in GET.
- **Dependencies:** Task 1.2
- **Verification:** PUT saves, GET returns correct values
- **TDD:** Integration test: PUT with log_file_path, GET returns saved value. RED: field not persisted. GREEN: field round-trips.

<!-- comet-task-ref:e17c0d58-9a2f-434e-a0b7-04e3293fabbe -->
#### Task 4.3 — Verify no tracing-appender dependency
- **Scope:** Confirm this batch does not add `tracing-appender` to Cargo.toml.
- **Dependencies:** None
- **Verification:** `Cargo.toml` does not contain `tracing-appender`
- **TDD:** No test needed — verification is a grep/check.

---

### Group 5: Webhook Push Module (F6 / D4)

**Dependencies:** Group 1 (Settings model), Group 3 (AppState)

**Constraints:** Must use subscriber pattern (not modify broadcast_* methods). SSRF protection required. URL stored in keyring. Best-effort semantics.

**Critical interface — WebhookDispatcher (D4):

```rust
// crates/server/src/webhook.rs
pub struct WebhookDispatcher {
    client: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
}

impl WebhookDispatcher {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self { ... }
    pub fn start(&self, broadcaster: &EventBroadcaster) { 
        let mut rx = broadcaster.subscribe();
        tokio::spawn(async move {
            while let Ok(event) = rx.recv().await {
                self.dispatch(event).await;
            }
        });
    }
    async fn dispatch(&self, event: BroadcastEvent) { ... }
}
```

<!-- comet-task-ref:74db7b29-9e55-493d-9524-c7fdbe5078e1 -->
#### Task 5.1 — WebhookDispatcher module
- **Scope:** Create `crates/server/src/webhook.rs`. Define `WebhookDispatcher` struct with `reqwest::Client` and `Arc<RwLock<Settings>>`. Register `pub mod webhook;` in `lib.rs`.
- **Dependencies:** Task 1.1
- **Verification:** `cargo build -p repoharbor-server` compiles
- **TDD:** Write test that `WebhookDispatcher::new()` returns a valid instance. RED: module doesn't exist. GREEN: compiles and constructs.

<!-- comet-task-ref:82a0ee87-ff91-4c55-8844-b63935dc747f -->
#### Task 5.2 — Dispatch method with payload
- **Scope:** Implement `dispatch`: async HTTP POST (Content-Type: application/json). Default payload: `{ "event_type": "...", "timestamp": "...", "data": {...} }`. If `webhook_payload_template` configured, use template string replacement.
- **Dependencies:** Task 5.1
- **Verification:** `cargo test -p repoharbor-server webhook::tests::test_payload_serialization` passes
- **TDD:** Write test: construct event, serialize payload, verify JSON structure. RED: no dispatch method. GREEN: payload correct.

<!-- comet-task-ref:b5aeea03-f23a-4b70-9f5c-b40bf6644f85 -->
#### Task 5.3 — Retry strategy
- **Scope:** Max 3 retries with exponential backoff (1s, 2s, 4s). Single request timeout 10s. On all retries exhausted, log failure with URL query string redacted.
- **Dependencies:** Task 5.2
- **Verification:** `webhook::tests::test_retry_exponential_backoff` and `webhook::tests::test_request_timeout` pass
- **TDD:** Write tests: (1) mock server returns 500, verify 3 retry attempts with correct delays. (2) mock server delays >10s, verify timeout. RED: no retry logic. GREEN: retry works.

<!-- comet-task-ref:ace39c29-7064-4840-b4d8-5371949822f9 -->
#### Task 5.4 — EventBroadcaster subscriber
- **Scope:** Implement `start`: call `EventBroadcaster::subscribe()` to get Receiver, spawn tokio task to loop receive + dispatch. Must not block sender.
- **Dependencies:** Task 5.3
- **Verification:** Test: spawn 100 broadcast calls, each `send()` < 1ms
- **TDD:** Write test: spawn dispatcher, broadcast 100 events rapidly, verify all sends complete < 1ms each. RED: no start method. GREEN: non-blocking.

<!-- comet-task-ref:616b31fe-7030-4438-a026-93bcfc11d697 -->
#### Task 5.5 — Secure storage for webhook_url
- **Scope:** Use Batch1's keyring mechanism to store webhook_url. GET /api/settings returns only `webhook_configured: bool`, not full URL.
- **Dependencies:** Task 1.2, Task 5.1
- **Verification:** GET /api/settings response does not contain full webhook_url
- **TDD:** Write test: set webhook_url, GET settings, verify response has `webhook_configured: true` but no `webhook_url` field value. RED: returns full URL. GREEN: returns bool only.

<!-- comet-task-ref:10e8dedf-57d6-46c3-832a-e2c9d14d22b7 -->
#### Task 5.6 — SSRF protection
- **Scope:** Validate webhook URL: only `http://` or `https://`. Reject private IP ranges (10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x) and `localhost`.
- **Dependencies:** Task 5.5
- **Verification:** `webhook::tests::test_ssrf_rejection` passes
- **TDD:** Write test: attempt to save URLs with private IPs, verify all rejected with HTTP 400. RED: no validation. GREEN: all private IPs rejected.

<!-- comet-task-ref:67fe2775-b6a4-4f90-9b1c-5748d7392838 -->
#### Task 5.7 — Frontend webhook UI
- **Scope:** Add Webhook URL input and payload template textarea in `SettingsView.tsx` `advanced` tab.
- **Dependencies:** Task 2.1, Task 2.5, Task 5.5
- **Verification:** URL input renders, save returns `webhook_configured: true`, template textarea editable
- **TDD:** Component test: render, find URL input, simulate save, verify `webhook_configured: true` in response.

---

### Group 6: Notification History Persistence (U03 / D5)

**Dependencies:** Group 1 (Settings model), Group 5 (subscriber pattern precedent)

**Constraints:** Use subscriber pattern (NOT modify broadcast_* methods). Use sea-orm migration API (NOT raw SQL). INSERT OR IGNORE for dedup. 10000-entry retention cap.

**Critical interface — NotificationPersistenceService (D5):

```rust
// crates/server/src/notification_persistence.rs
pub struct NotificationPersistenceService {
    db: DatabaseConnection,
}

impl NotificationPersistenceService {
    pub fn new(db: DatabaseConnection) -> Self { ... }
    pub fn start(&self, broadcaster: &EventBroadcaster) {
        let mut rx = broadcaster.subscribe();
        tokio::spawn(async move {
            while let Ok(event) = rx.recv().await {
                // INSERT OR IGNORE into notifications
                // Check count > 10000, delete oldest
            }
        });
    }
}
```

<!-- comet-task-ref:d5da6b23-6a8c-45cb-8c22-1345f3966928 -->
#### Task 6.1 — sea-orm migration for notifications table
- **Scope:** Create `crates/core/src/db/migration/m20260917_notifications.rs`. Define `notifications` table (id TEXT PK, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT) + indexes (idx_notifications_timestamp, idx_notifications_read). Register in `mod.rs` Migrator.
- **Dependencies:** None
- **Verification:** Service starts, `sqlite3 <db> '.schema notifications'` shows expected structure
- **TDD:** Write test: run migration, verify table + indexes exist. RED: table doesn't exist. GREEN: table + indexes created.

<!-- comet-task-ref:10fc3e86-04cc-42a7-ad2f-c21e47c04206 -->
#### Task 6.2 — GET /api/notifications endpoint
- **Scope:** Implement GET with pagination: `limit` (default 50, max 200), `offset` (default 0), `unread` (optional bool filter). Return JSON array sorted by timestamp DESC.
- **Dependencies:** Task 6.1
- **Verification:** curl returns JSON array, sorted by timestamp DESC
- **TDD:** Write integration test: insert 5 notifications, GET with limit=3, verify 3 returned sorted. RED: endpoint doesn't exist. GREEN: correct pagination + sort.

<!-- comet-task-ref:d9bd2a71-2044-4cc4-81bc-a767a1826244 -->
#### Task 6.3 — POST /api/notifications/:id/read
- **Scope:** Mark single notification as read. 404 for non-existent ID.
- **Dependencies:** Task 6.2
- **Verification:** After POST, GET returns `read: 1`. Non-existent ID → 404.
- **TDD:** Write test: insert notification, POST read, GET verify read=1. POST with bad ID → 404. RED: no endpoint. GREEN: works.

<!-- comet-task-ref:247701dc-3526-4c87-9512-931db64b6bb1 -->
#### Task 6.4 — POST /api/notifications/read-all
- **Scope:** Mark all notifications as read.
- **Dependencies:** Task 6.3
- **Verification:** After POST, all notifications have `read: 1`
- **TDD:** Write test: insert 3 unread, POST read-all, GET verify all read=1. RED: no endpoint. GREEN: all marked.

<!-- comet-task-ref:ab57bb1a-ae19-4eab-b896-9042489c0586 -->
#### Task 6.5 — DELETE endpoints
- **Scope:** DELETE `/api/notifications` (clear all) + DELETE `/api/notifications/:id` (delete single). 404 for non-existent ID.
- **Dependencies:** Task 6.2
- **Verification:** After DELETE all, GET returns empty array. After DELETE single, that ID gone.
- **TDD:** Write tests: insert 3, DELETE one, verify 2 remain. DELETE all, verify 0. DELETE bad ID → 404. RED: no endpoints. GREEN: works.

<!-- comet-task-ref:8c1fdd2a-90ca-4ebe-ac8b-a6f0b2d23e76 -->
#### Task 6.6 — Register notifications routes
- **Scope:** Register all notification routes in `crates/server/src/routes/mod.rs`.
- **Dependencies:** Tasks 6.2-6.5
- **Verification:** `cargo build -p repoharbor-server` compiles
- **TDD:** Verify build passes. Routes already tested in 6.2-6.5.

<!-- comet-task-ref:dbf69623-7b95-4b84-98e7-365fa08365b2 -->
#### Task 6.7 — NotificationPersistenceService
- **Scope:** Create `NotificationPersistenceService` in `crates/server/src/notification_persistence.rs`. Subscribe to EventBroadcaster, spawn tokio task to write events to `notifications` table with INSERT OR IGNORE (UUID dedup). Register in `lib.rs`.
- **Dependencies:** Task 6.1, Task 6.6
- **Verification:** Trigger `broadcast_sync_completed`, verify DB has record, verify broadcast `send()` < 1ms
- **TDD:** Write test: start service, broadcast event, verify DB row exists. Verify send() not blocked. RED: no service. GREEN: persists + non-blocking.

<!-- comet-task-ref:3219b2f6-6acf-44be-ade7-d0cadc1c34b5 -->
#### Task 6.8 — Retention policy
- **Scope:** After each insert, check total count. If > 10000, async delete oldest entries.
- **Dependencies:** Task 6.7
- **Verification:** Insert 10001 entries, verify oldest deleted, 10000 remain
- **TDD:** Write test: insert 10001 notifications, verify count=10000, verify oldest is gone. RED: no cleanup. GREEN: capped at 10000.

<!-- comet-task-ref:6bb99de8-837e-4434-9c5b-dcce0ba72cc0 -->
#### Task 6.9 — Frontend load from API
- **Scope:** In `NotificationContext.tsx`, on init call GET `/api/notifications` to load history. SSE events only update memory (no POST to backend). Page refresh restores from server.
- **Dependencies:** Task 6.2
- **Verification:** Page refresh shows notifications from server
- **TDD:** Write component test: mock GET returns 3 notifications, verify context loads them. RED: no API call. GREEN: loads from API.

<!-- comet-task-ref:76e9cca3-716e-4695-b3af-e60788b61729 -->
#### Task 6.10 — SSE event dedup
- **Scope:** In `NotificationContext.tsx`, use event `id` as unique key. If SSE event with existing ID arrives, don't add duplicate.
- **Dependencies:** Task 6.9
- **Verification:** No duplicate notifications appear
- **TDD:** Write test: add notification with id X via API, then SSE event with same id X, verify only 1 entry. RED: no dedup. GREEN: no duplicates.

<!-- comet-task-ref:d6a1e2b9-ae20-4620-9ef8-5d1cc46ba5c6 -->
#### Task 6.11 — NotificationDrawer adaptation
- **Scope:** Adapt `NotificationDrawer.tsx` to API data format. Wire up: click → POST /:id/read, read-all → POST /read-all, clear → DELETE /, empty state display.
- **Dependencies:** Tasks 6.9, 6.10
- **Verification:** Drawer shows list, unread badge matches DB, click/read-all/clear work, empty state shows
- **TDD:** Write component test: render drawer with mock data, verify list, badge count, click calls POST, clear calls DELETE, empty state renders. RED: not adapted. GREEN: all interactions work.

---

### Group 7: Integration Tests & Verification

**Dependencies:** All previous groups

**Constraints:** All tests must pass. `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, `npm run build`, `npm test` all clean.

<!-- comet-task-ref:3cdaadbc-565d-4fa6-ab5f-ef4d9e88114a -->
#### Task 7.1 — Frontend build & test
- **Scope:** Run `cd frontend && npm run build` and `cd frontend && npm test`. All pass.
- **Dependencies:** All frontend tasks
- **Verification:** Both commands exit 0
- **TDD:** This IS the verification — no additional test needed.

<!-- comet-task-ref:4e4f068e-b376-434e-a2bb-d1a8906f362f -->
#### Task 7.2 — Log level switch verification
- **Scope:** Verify: change `log_level` to `debug` → debug logs appear. Change to `error` → debug/info logs suppressed. No restart needed.
- **Dependencies:** Task 3.4
- **Verification:** Manual/integration test confirms runtime level switch
- **TDD:** This IS the verification.

<!-- comet-task-ref:2f9b3449-53b7-4df7-aa70-ad98dbade28e -->
#### Task 7.3 — Webhook end-to-end
- **Scope:** Configure webhook_url, trigger sync event, verify target URL receives POST with correct payload. Configure invalid URL and private IP URL, verify rejection.
- **Dependencies:** Tasks 5.1-5.6
- **Verification:** End-to-end test confirms push + rejection
- **TDD:** This IS the verification.

<!-- comet-task-ref:24452901-78c9-4376-bee7-ea9133f52772 -->
#### Task 7.4 — Notification history end-to-end
- **Scope:** Trigger event → notification appears in drawer. Restart service → history restored from DB. Mark read, read-all, delete single, clear all — all work. Empty state correct.
- **Dependencies:** Tasks 6.1-6.11
- **Verification:** End-to-end test confirms full notification lifecycle
- **TDD:** This IS the verification.

<!-- comet-task-ref:d6d6d0e7-350a-4d48-abb5-8b62a427495d -->
#### Task 7.5 — Full lint & test suite
- **Scope:** Run `cargo fmt --check && cargo clippy -- -D warnings && cargo test`. All pass, no warnings.
- **Dependencies:** All backend tasks
- **Verification:** All 3 commands exit 0
- **TDD:** This IS the verification.

---

## Self-Review

### 1. Spec Coverage

| Spec Requirement | Tasks |
|-----------------|-------|
| Tab restructuring (4 tabs, regroup) | 2.1, 2.2, 2.3, 2.4, 2.5 |
| Log level runtime configurable (no restart) | 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7 |
| Log level persistence | 1.1, 1.2, 1.3, 3.2 |
| Log level SSE notification | 3.7 |
| Log level invalid fallback | 3.6 |
| Log level reload failure rollback | 3.4 |
| Log file path config (UI + API only) | 4.1, 4.2, 4.3 |
| Webhook URL config + push | 5.1-5.7 |
| Webhook SSRF protection | 5.6 |
| Webhook retry (3x exponential) | 5.3 |
| Webhook secure storage | 5.5 |
| Webhook payload template | 5.2, 5.7 |
| Notification persistence (DB table) | 6.1, 6.7 |
| Notification API (GET/POST/DELETE) | 6.2-6.6 |
| Notification frontend (load + dedup + drawer) | 6.9, 6.10, 6.11 |
| Notification retention (10000 cap) | 6.8 |
| Notification DB write failure handling | 6.7 (best-effort, log error) |
| Notification empty state | 6.11 |

All spec requirements covered. No gaps found.

### 2. Placeholder Scan

No "TBD", "TODO", "implement later" found. All tasks have concrete scope, dependencies, and verification commands. Interface snippets provided only for high-risk areas (D2 reload::Layer, D4 WebhookDispatcher, D5 NotificationPersistenceService).

### 3. Type Consistency

- `log_level: Option<String>` — consistent across models.rs, SettingsResponse, UpdateSettingsBody
- `webhook_configured: bool` — consistent (derived from `webhook_url.is_some()`)
- `log_filter_handle: Option<reload::Handle<...>>` — consistent in state.rs and settings.rs usage
- `WebhookDispatcher` struct fields consistent: `client: reqwest::Client`, `settings: Arc<RwLock<Settings>>`
- `NotificationPersistenceService` uses `DatabaseConnection` — consistent with existing sea-orm usage
- Task IDs match between tasks.md and plan (verified via comet-task-ref tags)
