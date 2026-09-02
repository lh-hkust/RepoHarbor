ebfa64e feat: add sea-orm dependencies and module structure
 .superpowers/sdd/progress.md                       |   77 +-
 .superpowers/sdd/task-1-brief.md                   |  122 +-
 .superpowers/sdd/task-1-report.md                  |  152 +-
 .superpowers/sdd/task-1-review-package.md          | 1469 +++++++++++++++++---
 .superpowers/sdd/task-2-brief.md                   |  156 +--
 .superpowers/sdd/task-2-report.md                  |   22 -
 Cargo.lock                                         | 1287 ++++++++++++++++-
 Cargo.toml                                         |    2 +
 crates/core/Cargo.toml                             |    2 +
 crates/core/src/db/entity/mod.rs                   |    2 +
 crates/core/src/db/migration/mod.rs                |    2 +
 crates/core/src/db/mod.rs                          |    3 +
 crates/core/src/db/repository/mod.rs               |    2 +
 ...2026-09-02-repository-orm-refactoring-design.md |  261 ++++
 .../changes/repository-orm-refactoring/.comet.yaml |   30 +
 .../.comet/artifacts.json                          |    8 +
 .../.comet/checkpoint.json                         |    8 +
 .../repository-orm-refactoring/.comet/context.md   |  323 +++++
 .../.comet/handoff/brainstorm-summary.md           |   70 +
 .../.comet/handoff/design-context.json             |   14 +
 .../.comet/handoff/design-context.md               |  323 +++++
 .../.comet/run-state.json                          |   17 +
 .../package.json                                   |  320 +++++
 .../sha256                                         |    1 +
 .../.comet/state-events.jsonl                      |    2 +
 .../.comet/subagent-progress.md                    |   21 +
 .../.comet/trajectory.jsonl                        |    6 +
 .../repository-orm-refactoring/.openspec.yaml      |    2 +
 .../changes/repository-orm-refactoring/design.md   |  124 ++
 .../changes/repository-orm-refactoring/proposal.md |   43 +
 .../specs/orm-data-layer/spec.md                   |  119 ++
 31 files changed, 4536 insertions(+), 454 deletions(-)
diff --git a/Cargo.toml b/Cargo.toml
index 5146765..55f05ce 100644
--- a/Cargo.toml
+++ b/Cargo.toml
@@ -20,16 +20,18 @@ dirs = "5"
 rust-embed = "8"
 async-trait = "0.1"
 mime_guess = "2"
 tracing = "0.1"
 tracing-subscriber = { version = "0.3", features = ["env-filter"] }
 glob = "0.3"
 reqwest = { version = "0.12", features = ["json", "stream"] }
 cron = "0.12"
 regex = "1"
 sha2 = "0.10"
+sea-orm = { version = "2.0", features = ["runtime-tokio", "sqlx-sqlite", "macros"] }
+sea-orm-migration = { version = "2.0" }
 
 [profile.release]
 strip = true
 lto = true
 opt-level = "z"
 codegen-units = 1
diff --git a/crates/core/Cargo.toml b/crates/core/Cargo.toml
index 305f6b6..6c0033d 100644
--- a/crates/core/Cargo.toml
+++ b/crates/core/Cargo.toml
@@ -16,10 +16,12 @@ walkdir = { workspace = true }
 tempfile = { workspace = true }
 dirs = { workspace = true }
 async-trait = { workspace = true }
 glob = { workspace = true }
 reqwest = { workspace = true }
 tracing = { workspace = true }
 regex = { workspace = true }
 sha2 = { workspace = true }
 tokio-util = { version = "0.7", features = ["rt"] }
 futures-util = "0.3"
+sea-orm = { workspace = true }
+sea-orm-migration = { workspace = true }
diff --git a/crates/core/src/db/entity/mod.rs b/crates/core/src/db/entity/mod.rs
new file mode 100644
index 0000000..d931a3f
--- /dev/null
+++ b/crates/core/src/db/entity/mod.rs
@@ -0,0 +1,2 @@
+//! Sea-ORM 瀹炰綋瀹氫箟妯″潡
+//! 鍚庣画浠诲姟灏嗗湪姝ゅ畾涔夋暟鎹簱琛ㄥ搴旂殑瀹炰綋缁撴瀯
diff --git a/crates/core/src/db/migration/mod.rs b/crates/core/src/db/migration/mod.rs
new file mode 100644
index 0000000..4ce43e9
--- /dev/null
+++ b/crates/core/src/db/migration/mod.rs
@@ -0,0 +1,2 @@
+//! Sea-ORM 杩佺Щ妯″潡
+//! 鍚庣画浠诲姟灏嗗湪姝ゅ畾涔夋暟鎹簱杩佺Щ鑴氭湰
diff --git a/crates/core/src/db/mod.rs b/crates/core/src/db/mod.rs
index 97ad813..ed7de33 100644
--- a/crates/core/src/db/mod.rs
+++ b/crates/core/src/db/mod.rs
@@ -1,2 +1,5 @@
+pub mod entity;
+pub mod migration;
+pub mod repository;
 pub mod sqlite;
 pub use sqlite::SqliteRepository;
diff --git a/crates/core/src/db/repository/mod.rs b/crates/core/src/db/repository/mod.rs
new file mode 100644
index 0000000..f9d4753
--- /dev/null
+++ b/crates/core/src/db/repository/mod.rs
@@ -0,0 +1,2 @@
+//! Sea-ORM 浠撳簱灞傛ā鍧?+//! 鍚庣画浠诲姟灏嗗湪姝ゅ疄鐜板熀浜?sea-orm 鐨勬暟鎹闂€昏緫
