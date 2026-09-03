# Task 20 Brief: 消除 SQL 重复 + 批量 UPDATE

## Plan Reference
- Plan: `docs/superpowers/plans/2026-09-02-repository-orm-refactoring.md`, Task 20
- Steps: Step 1 (batch import_config upsert), Step 2 (batch mark_interrupted), Step 3 (test), Step 4 (commit)

## Current State Analysis

### Step 2: mark_interrupted — ALREADY DONE
`crates/core/src/db/repository/sync_task.rs:512-524` already uses batch `update_many()` with `is_in()`:
```rust
async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError> {
    if ids.is_empty() { return Ok(()); }
    let now = chrono::Utc::now().to_rfc3339();
    sync_task::Entity::update_many()
        .col_expr(sync_task::Column::Status, Expr::value("interrupted"))
        .col_expr(sync_task::Column::FinishedAt, Expr::value(now))
        .filter(sync_task::Column::Id.is_in(ids.to_vec()))
        .exec(&self.db).await?;
    Ok(())
}
```
**No changes needed for Step 2.**

### Step 1: import_config — NEEDS REFACTORING
`crates/core/src/db/repository/config.rs:263-332` has **18 individual `upsert_setting()` calls**.
Each `upsert_setting()` (lines 26-49) does: 1 SELECT + 1 INSERT or UPDATE = **36 queries total**.

## Required Changes

### File: `crates/core/src/db/repository/config.rs`

**Refactor `import_config` method (lines 263-332):**

Replace the 18 individual `upsert_setting()` calls with a batch approach:

1. **Collect all (key, value) pairs** into a `Vec<(String, String)>` before the upsert section
2. **Delete existing settings** in one query: `setting::Entity::delete_many().filter(Column::Key.is_in(keys)).exec()`
3. **Batch insert** all new settings: `setting::Entity::insert_many(active_models).exec()`
4. **Total: 2 queries instead of 36**

### Implementation Details

The settings to upsert come from `config.settings` and `config.llm`:

**Unconditional (always upsert):**
- `cache_ttl_days` → `config.settings.cache_ttl_days.to_string()`
- `pause_timeout_hours` → `config.settings.pause_timeout_hours.to_string()`
- `log_retention_days` → `config.settings.log_retention_days.to_string()`
- `log_retention_count` → `config.settings.log_retention_count.to_string()`
- `log_auto_cleanup_interval` → `config.settings.log_auto_cleanup_interval.to_string()`

**Conditional (if Some):**
- `theme` → `config.settings.theme`
- `default_proxy` → `config.settings.default_proxy`
- `db_path` → `config.settings.db_path`
- `git_path` → `config.settings.git_path`
- `language` → `config.settings.language`
- `font_size` → `config.settings.font_size`
- `wizard_completed` → `config.settings.wizard_completed`
- `listen_port` → `config.settings.listen_port.map(|p| p.to_string())`
- `auto_start` → `config.settings.auto_start.map(|a| a.to_string())`
- `llm_api_key` → `config.llm.api_key`
- `llm_model` → `config.llm.model`
- `llm_endpoint` → `config.llm.endpoint`
- `llm_api_format` → `config.llm.api_format`

### Code Pattern

```rust
// Collect all settings to upsert
let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
let mut settings_to_upsert: Vec<(String, String)> = Vec::new();

// Unconditional settings
settings_to_upsert.push(("cache_ttl_days".to_string(), config.settings.cache_ttl_days.to_string()));
settings_to_upsert.push(("pause_timeout_hours".to_string(), config.settings.pause_timeout_hours.to_string()));
settings_to_upsert.push(("log_retention_days".to_string(), config.settings.log_retention_days.to_string()));
settings_to_upsert.push(("log_retention_count".to_string(), config.settings.log_retention_count.to_string()));
settings_to_upsert.push(("log_auto_cleanup_interval".to_string(), config.settings.log_auto_cleanup_interval.to_string()));

// Conditional settings
if let Some(ref v) = config.settings.theme { settings_to_upsert.push(("theme".to_string(), v.clone())); }
if let Some(ref v) = config.settings.default_proxy { settings_to_upsert.push(("default_proxy".to_string(), v.clone())); }
// ... etc for all conditional settings

// Batch upsert: delete + batch insert
let keys: Vec<String> = settings_to_upsert.iter().map(|(k, _)| k.clone()).collect();
setting::Entity::delete_many()
    .filter(setting::Column::Key.is_in(keys))
    .exec(&self.db).await?;

let active_models: Vec<setting::ActiveModel> = settings_to_upsert
    .into_iter()
    .map(|(k, v)| setting::ActiveModel {
        key: Set(k),
        value: Set(v),
        updated_at: Set(now.clone()),
    })
    .collect();
setting::Entity::insert_many(active_models).exec(&self.db).await?;
```

### Cleanup
- The `upsert_setting` helper function (lines 26-49) can be **removed** after the refactor since it will no longer be called.

## Verification

1. `cargo build --workspace` — zero errors
2. `cargo test --workspace` — all 245+ tests pass
3. Verify `upsert_setting` function is removed (no longer called)
4. Verify no other code references `upsert_setting`

## Commit Message
```
perf: batch settings upsert in import_config, eliminate SQL duplication
```
