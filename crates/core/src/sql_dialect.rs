pub trait SqlDialect: Send + Sync {
    fn placeholder(&self, index: usize) -> String;
    fn now_expr(&self) -> &'static str;
    fn upsert_clause(&self) -> &'static str;
}

pub struct SqliteDialect;

impl SqlDialect for SqliteDialect {
    fn placeholder(&self, _index: usize) -> String {
        "?".to_string()
    }
    fn now_expr(&self) -> &'static str {
        "datetime('now')"
    }
    fn upsert_clause(&self) -> &'static str {
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
    }
}

pub struct PgDialect;

impl SqlDialect for PgDialect {
    fn placeholder(&self, index: usize) -> String {
        format!("${}", index)
    }
    fn now_expr(&self) -> &'static str {
        "NOW()"
    }
    fn upsert_clause(&self) -> &'static str {
        "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()"
    }
}
