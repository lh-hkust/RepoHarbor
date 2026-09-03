# Task 19: 修复 N+1 查询

## Goal
Eliminate N+1 query patterns in route handlers and the SyncTaskRepo `list_filtered` repo_name sort. The export_config N+1 was already fixed in Task 14 (batch queries).

## N+1 Issues Identified

### 1. docks.rs `update_dock` — Per-item GitRepoRepository::get (2 loops)
**Lines 148-176 and 215-236**: For each sync_item in the dock, calls `GitRepoRepository::get(git_repo, &item.repo_id)` — N queries for N items.

**Fix**: Before the loops, call `GitRepoRepository::list(git_repo)` once, build a `HashMap<String, GitRepository>` keyed by `id`, and use the HashMap for lookups in the loops.

### 2. docks.rs `dock_edit_preview` — Per-item GitRepoRepository::get
**Lines 384-430**: Same pattern — for each item, calls `GitRepoRepository::get(git_repo, &item.repo_id)`.

**Fix**: Same approach — batch query all repos, build HashMap, use in loop.

### 3. docks.rs `update_dock` — Per-item update_current_state
**Lines 295-297**: For each migration_item_id, calls `SyncItemRepository::update_current_state(item_repo, item_id, "idle")` — N UPDATEs for N items.

**Fix**: This is less critical (typically <100 items). Keep as-is for now, or add a batch update method if trivial.

### 4. sync_task.rs `list_filtered` — repo_name sort uses repo_id instead of actual name
**Lines 254-293**: When sorting by `repo_name`, the code:
1. Batch queries sync_items to get repo_ids ✓
2. Uses repo_id (a UUID-like string) as the sort key ✗ — should use the actual repo name

**Fix**: After getting repo_ids from sync_items, also batch query `git_repository::Entity::find().filter(Column::Id.is_in(repo_ids)).all(&db)` to get the actual repos. Build a HashMap<item_id, repo_url> and sort by the repo URL (or owner/repo name).

## Files to Modify

1. `crates/server/src/routes/docks.rs` — Fix N+1 in `update_dock` and `dock_edit_preview`
2. `crates/core/src/db/repository/sync_task.rs` — Fix repo_name sort in `list_filtered`

## Detailed Fix for docks.rs

### Pattern to apply in `update_dock` (before the first loop at line 148):

```rust
// Before the loops, batch query all repos
let all_repos = GitRepoRepository::list(git_repo).await?;
let repo_map: std::collections::HashMap<String, GitRepository> = all_repos
    .into_iter()
    .map(|r| (r.id.clone(), r))
    .collect();
```

Then in the loops, replace:
```rust
let repo = GitRepoRepository::get(git_repo, &item.repo_id).await?.ok_or_else(|| ...)?;
```
With:
```rust
let repo = repo_map.get(&item.repo_id).ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;
```

Note: `repo_map.get()` returns `&GitRepository`, but the original code moves `repo`. Check if `repo` needs to be owned or if a reference works. If `paths::resolve_dest_path` takes `&GitRepository`, a reference is fine.

### Same pattern for `dock_edit_preview` (before the loop at line 384).

## Detailed Fix for sync_task.rs `list_filtered`

Current code (lines 264-276):
```rust
let mut repo_name_map: HashMap<String, String> = HashMap::new();
if !repo_ids.is_empty() {
    let items = sync_item::Entity::find()
        .filter(sync_item::Column::Id.is_in(repo_ids))
        .all(&self.db)
        .await?;
    for item in items {
        let repo_id = item.repo_id.unwrap_or_default();
        if !repo_id.is_empty() {
            repo_name_map.insert(item.id, repo_id);  // BUG: stores repo_id, not repo name
        }
    }
}
```

Fix: After getting repo_ids from sync_items, also query git_repositories:
```rust
use crate::db::entity::git_repository;

// ... existing sync_item query ...

// Collect unique repo_ids
let unique_repo_ids: Vec<String> = repo_name_map.values().cloned().filter(|s| !s.is_empty()).collect();

// Batch query git_repositories
let mut repo_url_map: HashMap<String, String> = HashMap::new();
if !unique_repo_ids.is_empty() {
    let repos = git_repository::Entity::find()
        .filter(git_repository::Column::Id.is_in(unique_repo_ids))
        .all(&self.db)
        .await?;
    for repo in repos {
        // Use URL as sort key (or owner/repo if those fields exist)
        repo_url_map.insert(repo.id, repo.url);
    }
}

// Update repo_name_map to use actual repo URL instead of repo_id
for (item_id, repo_id) in &repo_name_map {
    if let Some(url) = repo_url_map.get(repo_id) {
        repo_name_map.insert(item_id.clone(), url.clone());
    }
}
```

Then the sort at lines 279-293 uses the actual repo URL as the sort key.

## Verification
```bash
cargo build --workspace              # compile check
cargo test --workspace               # all tests pass
```

## Constraints
- Do NOT add comments to code.
- Do NOT browse cargo registry source code.
- Follow existing code style.
- Use `Condition::all/any` for dynamic queries, not `format!()` SQL.
- After changes, run `cargo fmt --all`.
- Commit with message: `perf: eliminate N+1 queries in route handlers and list_filtered`
