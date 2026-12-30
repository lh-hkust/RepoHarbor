pub mod collections;
pub mod config;
pub mod dashboard;
pub mod destinations;
pub mod disk_usage;
pub mod docks;
pub mod error;
pub mod events;
pub mod filesystem;
pub mod fs_open;
pub mod groups;
pub mod health;
pub mod items;
pub mod notifications;
/// The OAuth flows of the platform account routes: their session
/// management and their calls to GitHub's OAuth endpoints.
///
/// The module's file lives at the crate root, as the task contract pins
/// it; it is declared here — with a path, because nothing outside these
/// routes reaches it.
#[path = "../oauth.rs"]
pub mod oauth;
pub mod platform_accounts;
pub mod platforms;
pub mod quota;
pub mod releases;
pub mod repositories;
pub mod roots;
pub mod scheduler;
pub mod server;
pub mod settings;
pub mod stats;
pub mod sync;
pub mod task_events;
pub mod tasks;

use crate::state::AppState;
use axum::extract::DefaultBodyLimit;
use axum::routing::{delete, get, patch, post, put};
use axum::Router;
use serde::Serialize;
use std::sync::Arc;

#[derive(Serialize)]
pub struct TaskSubmitResponse {
    pub task_id: String,
    pub status: String,
}

pub fn create_router(state: Arc<AppState>) -> Router {
    let activity_state = state.clone();
    let small = DefaultBodyLimit::max(4 * 1024);
    let medium = DefaultBodyLimit::max(64 * 1024);
    Router::new()
        .route("/api/health", get(health::health_check))
        .route("/api/config", get(config::get_config))
        .route("/api/config/import", post(config::import_config))
        .route(
            "/api/config/import/apply",
            post(config::import_config_apply).layer(DefaultBodyLimit::max(50 * 1024 * 1024)),
        )
        .route("/api/config/export", get(config::export_config))
        .route(
            "/api/config/preview",
            post(config::preview_config).layer(medium),
        )
        .route(
            "/api/roots",
            get(roots::list_roots).post(roots::create_root).layer(small),
        )
        .route("/api/roots/:id", delete(roots::delete_root))
        .route(
            "/api/groups",
            post(groups::create_group)
                .delete(groups::delete_group)
                .layer(small),
        )
        .route(
            "/api/settings",
            get(settings::get_settings)
                .put(settings::update_settings)
                .layer(medium),
        )
        .route("/api/settings/git-check", get(settings::git_check))
        .route(
            "/api/settings/cache/clear",
            post(settings::clear_cache).layer(axum::middleware::from_fn(
                crate::middleware::require_localhost::require_localhost,
            )),
        )
        .route(
            "/api/settings/restart",
            post(settings::restart_server).layer(axum::middleware::from_fn(
                crate::middleware::require_localhost::require_localhost,
            )),
        )
        .route(
            "/api/settings/factory-reset",
            post(settings::factory_reset).layer(axum::middleware::from_fn(
                crate::middleware::require_localhost::require_localhost,
            )),
        )
        .route("/api/fs/browse", get(filesystem::browse))
        .route("/api/fs/validate", post(filesystem::validate).layer(small))
        .route("/api/fs/mkdir", post(filesystem::mkdir).layer(small))
        .route("/api/fs/canonical", get(filesystem::canonical))
        .route("/api/fs/system-browse", get(filesystem::system_browse))
        .route("/api/fs/drives", get(filesystem::list_drives))
        .route(
            "/api/fs/system-validate",
            post(filesystem::system_validate).layer(small),
        )
        .route(
            "/api/fs/system-mkdir",
            post(filesystem::system_mkdir).layer(small),
        )
        .route(
            "/api/fs/system-canonical",
            get(filesystem::system_canonical),
        )
        .route("/api/fs/open", post(fs_open::open_folder).layer(small))
        .route(
            "/api/items/:id/destinations",
            get(destinations::list_destinations)
                .post(destinations::create_destination)
                .layer(small),
        )
        .route(
            "/api/items/:id/destinations/:dest_id",
            patch(destinations::update_destination)
                .delete(destinations::delete_destination)
                .layer(small),
        )
        .route("/api/sync/preview", post(sync::preview).layer(medium))
        .route("/api/sync/execute", post(sync::execute).layer(medium))
        .route("/api/releases/list", get(releases::list_releases))
        .route(
            "/api/releases/sync",
            post(releases::sync_releases).layer(medium),
        )
        .route(
            "/api/releases/preview",
            post(releases::preview_release_sync).layer(medium),
        )
        .route(
            "/api/releases/classify",
            post(releases::classify).layer(small),
        )
        .route(
            "/api/docks",
            get(docks::list_docks).post(docks::create_dock).layer(small),
        )
        .route("/api/docks/reorder", put(docks::reorder_docks).layer(small))
        .route(
            "/api/docks/:id",
            get(docks::get_dock)
                .patch(docks::update_dock)
                .delete(docks::delete_dock)
                .layer(small),
        )
        .route("/api/docks/:id/overlaps", get(docks::get_dock_overlaps))
        .route(
            "/api/docks/:id/deletion-preview",
            get(docks::dock_deletion_preview),
        )
        .route(
            "/api/docks/:id/edit-preview",
            post(docks::dock_edit_preview).layer(small),
        )
        .route(
            "/api/docks/:id/recover",
            post(docks::recover_dock).layer(small),
        )
        .route(
            "/api/docks/:id/repositories",
            post(docks::add_repo_to_dock).layer(small),
        )
        .route(
            "/api/docks/:id/repositories/:repo_id",
            delete(docks::remove_repo_from_dock),
        )
        // Fleets (collections): pure-metadata grouping — body limits per
        // design §4.1: the batch membership endpoints take `medium` (64
        // KB), the single-object ones `small`.
        .route(
            "/api/collections",
            get(collections::list_collections)
                .post(collections::create_collection)
                .layer(small),
        )
        .route("/api/collections/stats", get(collections::list_stats))
        .route(
            "/api/collections/:id",
            patch(collections::update_collection)
                .delete(collections::delete_collection)
                .layer(small),
        )
        .route(
            "/api/collections/:id/repos",
            post(collections::add_repos)
                .delete(collections::remove_repos)
                .layer(medium),
        )
        .route(
            "/api/repositories",
            get(repositories::list_repositories)
                .post(repositories::create_repository)
                .layer(small),
        )
        .route(
            "/api/repositories/preview-identity",
            post(repositories::preview_repo_identity).layer(small),
        )
        .route(
            "/api/repositories/:id",
            get(repositories::get_repository).delete(repositories::delete_repository),
        )
        .route(
            "/api/repositories/:id/delete-preview",
            get(repositories::delete_preview),
        )
        .route(
            "/api/repositories/:id/branches",
            get(repositories::list_branches),
        )
        .route("/api/sync-tasks", get(tasks::list_tasks))
        .route(
            "/api/tasks/:id/cancel",
            post(task_events::cancel_task).layer(small),
        )
        .route("/api/tasks/:id/events", get(task_events::task_events))
        .route("/api/tasks/:id/status", get(task_events::get_task_status))
        .route("/api/events/stream", get(events::event_stream))
        .route("/api/logs/cleanup", post(tasks::cleanup_logs).layer(small))
        .route("/api/logs/stats", get(tasks::logs_stats))
        .route(
            "/api/sync-items",
            post(items::create_item).get(items::list_items).layer(small),
        )
        .route(
            "/api/sync-items/:id",
            get(items::get_item)
                .patch(items::update_item)
                .delete(items::delete_item)
                .layer(small),
        )
        .route(
            "/api/sync-items/:id/deletion-preview",
            get(items::item_deletion_preview),
        )
        .route(
            "/api/sync-items/:id/move",
            post(items::move_item).layer(small),
        )
        .route(
            "/api/sync-items/:id/config-preview",
            post(items::config_preview).layer(small),
        )
        .route("/api/stats/storage", get(stats::get_storage_stats))
        .route(
            "/api/stats/storage-analysis",
            get(stats::get_storage_analysis),
        )
        .route(
            "/api/stats/storage-overview",
            get(stats::get_storage_overview),
        )
        .route(
            "/api/stats/storage-snapshot",
            get(stats::get_storage_snapshot_status)
                .post(stats::trigger_snapshot)
                .layer(small),
        )
        .route("/api/stats/storage-trend", get(stats::get_storage_trend))
        .route(
            "/api/stats/storage-by-platform",
            get(stats::get_storage_by_platform),
        )
        .route(
            "/api/stats/storage-top-repos",
            get(stats::get_storage_top_repos),
        )
        .route("/api/scheduler/status", get(scheduler::get_status))
        .route(
            "/api/scheduler/toggle",
            post(scheduler::toggle).layer(small),
        )
        .route("/api/platforms", get(platforms::list_platforms))
        // The account routes take the router's default body limit: the
        // token in the body of an add is short.
        .route(
            "/api/platform-accounts/providers",
            get(platform_accounts::list_providers),
        )
        .route(
            "/api/platform-accounts",
            get(platform_accounts::list_accounts).post(platform_accounts::add_account),
        )
        .route(
            "/api/platform-accounts/:id",
            delete(platform_accounts::delete_account),
        )
        .route(
            "/api/platform-accounts/:id/verify",
            post(platform_accounts::verify_account),
        )
        .route(
            "/api/platform-accounts/:id/lists/:kind/sync",
            post(platform_accounts::sync_account_list),
        )
        .route(
            "/api/platform-accounts/:id/repos",
            get(platform_accounts::list_account_repos),
        )
        // The avatar of an account: the server loads it from the platform
        // so the browser never has to reach the platform's image host.
        .route(
            "/api/platform-accounts/:id/avatar",
            get(platform_accounts::get_account_avatar),
        )
        .route(
            "/api/platform-accounts/oauth/start",
            post(platform_accounts::oauth_start).layer(small),
        )
        .route(
            "/api/platform-accounts/oauth/poll",
            post(platform_accounts::oauth_poll).layer(small),
        )
        // The browser callback of the web flow. GitHub redirects the
        // user's browser here, so the route sits outside `/api`: it
        // answers a page for a human, not a JSON document for the
        // frontend.
        .route("/oauth/callback", get(platform_accounts::oauth_callback))
        .route(
            "/api/platforms/:platform/enabled",
            put(platforms::set_platform_enabled).layer(small),
        )
        .route(
            "/api/platforms/:platform/token",
            get(platforms::get_token)
                .put(platforms::set_token)
                .delete(platforms::delete_token)
                .layer(small),
        )
        .route("/api/platforms/:platform/quota", get(platforms::get_quota))
        .route(
            "/api/platforms/:platform/verify",
            post(platforms::verify_platform_token).layer(small),
        )
        .route("/api/github/quota", get(quota::get_quota))
        .route("/api/disk-usage", get(disk_usage::get_disk_usage))
        .route(
            "/api/docks/:id/disk-space",
            get(disk_usage::check_disk_space),
        )
        .route("/api/disk-space", get(disk_usage::check_global_disk_space))
        .route(
            "/api/dashboard/summary",
            get(dashboard::get_dashboard_summary),
        )
        .route(
            "/api/notifications",
            get(notifications::list_notifications)
                .delete(notifications::delete_all_notifications)
                .layer(small),
        )
        .route(
            "/api/notifications/:id/read",
            post(notifications::mark_as_read).layer(small),
        )
        .route(
            "/api/notifications/read-all",
            post(notifications::mark_all_as_read).layer(small),
        )
        .route(
            "/api/notifications/:id",
            delete(notifications::delete_notification),
        )
        .nest("/api/server", server::router())
        .layer(DefaultBodyLimit::max(10 * 1024 * 1024))
        .layer(axum::middleware::from_fn_with_state(
            activity_state,
            crate::middleware::activity_tracker::activity_tracker,
        ))
        .layer(axum::middleware::from_fn(
            crate::middleware::rate_limit::rate_limit,
        ))
        .fallback(crate::embed::serve_static)
        .with_state(state)
}
