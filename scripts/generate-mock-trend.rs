// Note: This is a standalone CLI utility script. eprintln! is used for
// progress output per docs/contributing/logging-standard.md exception for CLI tools.
use chrono::{Duration, Local, NaiveDate};
use clap::Parser;
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use sea_orm::{ConnectionTrait, Database, DatabaseBackend, Statement, Value};

#[derive(Parser, Debug)]
#[command(about = "Generate 30 days of mock storage snapshot data")]
struct Args {
    #[arg(long, default_value_t = 42)]
    seed: u64,
    #[arg(long, default_value = "sqlite:./data.db?mode=rwc")]
    db: String,
}

struct DockBaseline {
    id: String,
    path_size: i64,
    files_count: i64,
}

async fn fetch_docks(
    db: &sea_orm::DatabaseConnection,
) -> Result<Vec<DockBaseline>, Box<dyn std::error::Error>> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "SELECT id, COALESCE(path_size, 0) AS path_size, COALESCE(path_files_count, 0) AS path_files_count FROM docks",
        Vec::<Value>::new(),
    );
    let rows = db.query_all_raw(stmt).await?;

    let docks: Vec<DockBaseline> = rows
        .iter()
        .map(|row| {
            let id: String = row.try_get("", "id").unwrap_or_default();
            let path_size: i64 = row.try_get("", "path_size").unwrap_or(0);
            let files_count: i64 = row.try_get("", "path_files_count").unwrap_or(0);
            DockBaseline {
                id,
                path_size,
                files_count,
            }
        })
        .collect();

    Ok(docks)
}

async fn delete_existing_snapshots(
    db: &sea_orm::DatabaseConnection,
) -> Result<(), Box<dyn std::error::Error>> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "DELETE FROM storage_snapshots",
        Vec::<Value>::new(),
    );
    db.execute_raw(stmt).await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn insert_snapshot(
    db: &sea_orm::DatabaseConnection,
    dock_id: Option<&str>,
    snapshot_date: &str,
    dock_path_size: i64,
    sync_items_size: i64,
    source_size: i64,
    release_size: i64,
    files_count: i64,
    sync_items_count: i32,
) -> Result<(), Box<dyn std::error::Error>> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        r#"INSERT INTO storage_snapshots
           (dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))"#,
        [
            dock_id
                .map(|s| Value::String(Some(s.to_string())))
                .unwrap_or(Value::String(None)),
            Value::String(Some(snapshot_date.to_string())),
            Value::BigInt(Some(dock_path_size)),
            Value::BigInt(Some(sync_items_size)),
            Value::BigInt(Some(source_size)),
            Value::BigInt(Some(release_size)),
            Value::BigInt(Some(files_count)),
            Value::Int(Some(sync_items_count)),
        ],
    );
    db.execute_raw(stmt).await?;
    Ok(())
}

struct DayData {
    date: NaiveDate,
    path_size: i64,
    files_count: i64,
    sync_items_size: i64,
    sync_items_count: i32,
    source_size: i64,
    release_size: i64,
}

fn generate_trend_for_entity(
    base_path_size: i64,
    base_files_count: i64,
    days: usize,
    rng: &mut StdRng,
) -> Vec<DayData> {
    let today = Local::now().date_naive();
    let mut anomaly_days: Vec<usize> = (0..days).collect();
    anomaly_days.shuffle(rng);
    let anomaly_count = rng.gen_range(2..=3);
    let anomalies: std::collections::HashSet<usize> =
        anomaly_days[..anomaly_count].iter().copied().collect();

    let mut result = Vec::with_capacity(days);
    let mut current_path_size = base_path_size as f64;
    let mut current_files_count = base_files_count as f64;

    for i in (0..days).rev() {
        let date = today - Duration::days(i as i64);

        if i > 0 {
            if anomalies.contains(&i) {
                let spike: f64 = rng.gen_range(0.10..=0.25);
                current_path_size *= 1.0 + spike;
                current_files_count *= 1.0 + spike;
            } else {
                let decay: f64 = rng.gen_range(0.005..=0.02);
                current_path_size *= 1.0 - decay;
                current_files_count *= 1.0 - decay;
            }
        }

        let ps = current_path_size.max(0.0) as i64;
        let fc = current_files_count.max(0.0) as i64;
        let sis = (ps as f64 * rng.gen_range(0.3..=0.6)) as i64;
        let sic = (fc as f64 * rng.gen_range(0.2..=0.4)) as i32;
        let src_size = (ps as f64 * rng.gen_range(0.1..=0.3)) as i64;
        let rel_size = (ps as f64 * rng.gen_range(0.05..=0.15)) as i64;

        result.push(DayData {
            date,
            path_size: ps,
            files_count: fc,
            sync_items_size: sis,
            sync_items_count: sic,
            source_size: src_size,
            release_size: rel_size,
        });
    }

    result
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = Args::parse();
    let mut rng = StdRng::seed_from_u64(args.seed);

    eprintln!("Connecting to database: {}", args.db);
    let db = Database::connect(&args.db).await?;

    eprintln!("Fetching docks...");
    let docks = fetch_docks(&db).await?;

    if docks.is_empty() {
        eprintln!("No docks found in database. Nothing to generate.");
        return Ok(());
    }

    eprintln!("Found {} dock(s).", docks.len());

    eprintln!("Clearing existing snapshots...");
    delete_existing_snapshots(&db).await?;

    let days = 30;
    let mut total_inserted = 0usize;

    for dock in &docks {
        eprintln!(
            "Generating trend for dock: {} (path_size={})",
            dock.id, dock.path_size
        );
        let trend = generate_trend_for_entity(dock.path_size, dock.files_count, days, &mut rng);
        for day in &trend {
            let date_str = day.date.format("%Y-%m-%d").to_string();
            insert_snapshot(
                &db,
                Some(&dock.id),
                &date_str,
                day.path_size,
                day.sync_items_size,
                day.source_size,
                day.release_size,
                day.files_count,
                day.sync_items_count,
            )
            .await?;
            total_inserted += 1;
        }
    }

    let global_path_size: i64 = docks.iter().map(|d| d.path_size).sum();
    let global_files_count: i64 = docks.iter().map(|d| d.files_count).sum();
    eprintln!("Generating global trend (dock_id=NULL)...");
    let global_trend =
        generate_trend_for_entity(global_path_size, global_files_count, days, &mut rng);
    for day in &global_trend {
        let date_str = day.date.format("%Y-%m-%d").to_string();
        insert_snapshot(
            &db,
            None,
            &date_str,
            day.path_size,
            day.sync_items_size,
            day.source_size,
            day.release_size,
            day.files_count,
            day.sync_items_count,
        )
        .await?;
        total_inserted += 1;
    }

    eprintln!(
        "Done! Inserted {} snapshot records ({} docks + 1 global, {} days each).",
        total_inserted,
        docks.len(),
        days
    );

    Ok(())
}
