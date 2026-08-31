# Task 4 Review Package: Data Path Migration

## Task
- **Plan Task:** Task 4: 数据路径迁移 — 位置追踪文件
- **Commit range:** d3b9dde..e33e762
- **Diff stats:** 2 files changed, 178 insertions(+), 6 deletions(-)

## Changed Files
1. `crates/core/src/paths.rs` (+130 lines)
2. `crates/server/src/state.rs` (+54/-6 lines)

## Risk Signals
- Data migration: YES
- Cross-module: YES (core + server)
- Concurrency/shared state: YES (Arc<dyn DatabaseRepository> dropped and recreated)
- Public API change: YES (5 new public functions + LocationFile struct)
- Diff size: NO (184 lines, under 200 threshold)

## Spec Requirements to Verify

From the design doc (`docs/superpowers/specs/2026-08-29-runtime-settings-design.md`):
1. Location tracking file at `default_data_dir()/repoharbor-location.json`
2. `LocationFile` struct with `db_path: Option<String>`
3. `read_location_file_from(dir)`, `write_location_file_to(dir, db_path)`, `read_location_file()`, `write_location_file(db_path)`, `migrate_data(current_dir, target_dir)`
4. Migration: copy all files except `repoharbor-location.json`, use `copy_dir_recursive` for directories
5. Write permission test before migration
6. Migration failure: rollback to old path, log warning
7. `AppState::new()`: read location file → open DB at location path → read settings → compare settings.db_path with location.db_path → migrate if different → update location file → reopen DB

## TDD Evidence
- RED: 9 compile errors (functions not found)
- GREEN: 6 tests pass
- Full suite: 182 core tests pass, 0 regressions
- `cargo build -p repoharbor-server`: compiles

## Full Diff
See commit e33e762 or run: `git diff d3b9dde..e33e762`
