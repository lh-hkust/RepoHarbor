# Task 11: 实现 DestinationRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/dock.rs` (Task 9)
- **DestinationRepository trait**: `crates/core/src/repository.rs` lines 85-92
- **destination 实体**: `crates/core/src/db/entity/destination.rs`
- **领域模型**: `crates/core/src/models.rs` — Destination, NewDestination, DestinationPatch
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 459-499

## DestinationRepository trait 方法 (6 个)
```rust
async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
async fn get(&self, dest_id: &str) -> Result<Option<Destination>, DbError>;
async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
async fn count_direct(&self, item_id: &str) -> Result<i64, DbError>;
```

## 领域模型
```rust
pub struct Destination {
    pub id: String, pub item_id: String, pub root_id: String,
    pub folder_group: String, pub destination_name: String, pub mode: String,
}
pub struct NewDestination {
    pub root_id: String, pub folder_group: String,
    pub destination_name: String, pub mode: String,
}
pub struct DestinationPatch {
    pub destination_name: Option<String>, pub mode: Option<String>,
}
```

## 实现要点

### 结构体
```rust
pub struct DestinationRepo {
    db: DatabaseConnection,
}
```

### 实体→领域模型转换
简单映射，所有字段都是 String，不需要 DateTime 转换。
```rust
fn entity_to_destination(m: destination::Model) -> Destination {
    Destination {
        id: m.id,
        item_id: m.item_id,
        root_id: m.root_id,
        folder_group: m.folder_group,
        destination_name: m.destination_name,
        mode: m.mode,
    }
}
```

### create 方法
- 生成 UUID
- 插入 destination 实体（id, item_id, root_id, folder_group, destination_name, mode, created_at=now）
- 返回 Destination（从 NewDestination 构造，不需要再查数据库）

### update 方法
- 先 find 现有记录
- 用 DestinationPatch 的值覆盖（unwrap_or 现有值）
- 用 ActiveModel update
- 返回更新后的 Destination

### count_direct 方法
- `destination::Entity::find().filter(Column::ItemId.eq(item_id)).filter(Column::Mode.eq("direct")).count(&self.db)`
- 返回 i64

## 修改 repository/mod.rs
```rust
pub mod destination;
pub use destination::DestinationRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
