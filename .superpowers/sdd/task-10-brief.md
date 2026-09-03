# Task 10: 实现 GitRepoRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/dock.rs` (Task 9, DockRepo)
- **GitRepoRepository trait**: `crates/core/src/repository.rs` lines 17-27
- **git_repository 实体**: `crates/core/src/db/entity/git_repository.rs`
- **dock_repository 实体**: `crates/core/src/db/entity/dock_repository.rs`
- **领域模型**: `crates/core/src/models.rs` — GitRepository
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 559-603

## GitRepoRepository trait 方法 (8 个)
```rust
async fn create(&self, url: &str) -> Result<GitRepository, DbError>;
async fn delete(&self, id: &str) -> Result<(), DbError>;
async fn list(&self) -> Result<Vec<GitRepository>, DbError>;
async fn get(&self, id: &str) -> Result<Option<GitRepository>, DbError>;
async fn find_by_url(&self, url: &str) -> Result<Option<GitRepository>, DbError>;
async fn list_by_dock(&self, dock_id: &str) -> Result<Vec<GitRepository>, DbError>;
async fn add_to_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError>;
async fn remove_from_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError>;
```

## 领域模型
```rust
pub struct GitRepository {
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<DateTime<Utc>>,
    pub repo_updated_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}
```

## 实现要点

### 结构体
```rust
pub struct GitRepoRepo {
    db: DatabaseConnection,
}
```

### create 方法
- 生成 UUID
- 解析 GitHub URL 获取 owner 和 repo（参考旧实现中的 `parse_github_url_parts`）
- 默认 protocol="https", platform="github"
- 插入后用 get 返回

### list_by_dock 方法
- 使用 sea-orm join 查询或先查 dock_repositories 获取 repo_ids，再查 git_repositories
- 简单方案：先 `dock_repository::Entity::find().filter(Column::DockId.eq(dock_id)).all()` 获取 repo_ids
- 再 `git_repository::Entity::find().filter(Column::Id.is_in(repo_ids)).all()` 获取 repos

### add_to_dock 方法
- 插入 dock_repository 记录（dock_id, repo_id）
- 使用 `dock_repository::ActiveModel { dock_id: Set(...), repo_id: Set(...), added_at: Set(...) }`
- 注意：原 SQL 用 `INSERT OR IGNORE`，sea-orm 可以用 `insert` 并忽略唯一约束错误，或先检查是否存在

### remove_from_dock 方法
- `dock_repository::Entity::delete_many().filter(Column::DockId.eq(dock_id)).filter(Column::RepoId.eq(repo_id))`

### 实体→领域模型转换
- created_at: String → DateTime<Utc>（用 parse_created_at 辅助函数，参考 dock.rs）
- repo_created_at / repo_updated_at: Option<String> → Option<DateTime<Utc>>

### parse_github_url_parts
- 从旧实现 sqlite.rs 中复制此函数（或在内联实现）
- 解析 `https://github.com/owner/repo` 格式 URL

## 修改 repository/mod.rs
```rust
pub mod dock;
pub mod git_repo;
pub use dock::DockRepo;
pub use git_repo::GitRepoRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
