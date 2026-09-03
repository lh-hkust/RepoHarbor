use repoharbor_core::sql_dialect::{PgDialect, SqlDialect, SqliteDialect};

#[test]
fn test_sqlite_dialect_placeholder() {
    let dialect = SqliteDialect;
    assert_eq!(dialect.placeholder(0), "?");
    assert_eq!(dialect.placeholder(1), "?");
}

#[test]
fn test_sqlite_dialect_now_expr() {
    let dialect = SqliteDialect;
    assert_eq!(dialect.now_expr(), "datetime('now')");
}

#[test]
fn test_pg_dialect_placeholder() {
    let dialect = PgDialect;
    assert_eq!(dialect.placeholder(1), "$1");
    assert_eq!(dialect.placeholder(2), "$2");
}

#[test]
fn test_pg_dialect_now_expr() {
    let dialect = PgDialect;
    assert_eq!(dialect.now_expr(), "NOW()");
}
