//! The optional `default_branch` of adding a repository to a dock.
//!
//! The branch of the default sync item used to be `main`, always. A request
//! may now name the branch; whatever it names is also the branch of the
//! candidate the path check looks at. When no branch is named, the
//! repository's DB-cached `default_branch` is used; if that is also absent
//! the request is rejected with a 400.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::{ItemFilter, NewSyncItem, SyncItem};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::ConnectionTrait;
use std::sync::Arc;
use tower::ServiceExt;

/// A dock and a repository that is not in it yet. The folder of the dock is
/// kept alive along with the dock.
struct Fixture {
    state: Arc<AppState>,
    app: axum::Router,
    dock_id: String,
    repo_id: String,
    _folder: tempfile::TempDir,
}

async fn dock_and_repo(naming_strategy: &str) -> Fixture {
    let state = common::setup_test_state().await;
    let folder = tempfile::tempdir().expect("failed to create the dock folder");
    let dock = state
        .dock_repo
        .create(
            "branch-dock",
            folder.path().to_str().unwrap(),
            naming_strategy,
        )
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/branched.git", &[])
        .await
        .unwrap();
    Fixture {
        app: routes::create_router(state.clone()),
        state,
        dock_id: dock.id,
        repo_id: repo.id,
        _folder: folder,
    }
}

impl Fixture {
    /// `POST /api/docks/:id/repositories` with `body`, plus the repository.
    async fn add(&self, body: serde_json::Value) -> (StatusCode, serde_json::Value) {
        let mut body = body;
        body["repo_id"] = serde_json::json!(self.repo_id);
        let request = Request::builder()
            .method("POST")
            .uri(format!("/api/docks/{}/repositories", self.dock_id))
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let response = self.app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json = serde_json::from_slice(&bytes).unwrap_or_else(|_| {
            serde_json::Value::String(String::from_utf8_lossy(&bytes).to_string())
        });
        (status, json)
    }

    /// The sync items of the repository in the dock.
    async fn items(&self) -> Vec<SyncItem> {
        self.state
            .sync_item_repo
            .list(ItemFilter {
                dock_id: Some(self.dock_id.clone()),
                repo_id: Some(self.repo_id.clone()),
                ..Default::default()
            })
            .await
            .unwrap()
    }

    async fn repositories_in_dock(&self) -> usize {
        self.state
            .git_repo
            .list_by_dock(&self.dock_id)
            .await
            .unwrap()
            .len()
    }

    /// The one default item of the repository, and its branch.
    async fn the_default_item(&self) -> SyncItem {
        let items = self.items().await;
        assert_eq!(items.len(), 1, "exactly one default item: {items:?}");
        assert_eq!(items[0].item_type, "source");
        items.into_iter().next().unwrap()
    }
}

const CONFLICT: StatusCode = StatusCode::CONFLICT;
const OK: StatusCode = StatusCode::OK;

#[tokio::test]
async fn a12_a_default_branch_becomes_the_branch_of_the_new_default_item() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;

    let (status, json) = fixture
        .add(serde_json::json!({ "default_branch": "develop" }))
        .await;

    assert_eq!(status, OK, "{json}");
    assert_eq!(json, serde_json::json!({ "status": "ok" }));
    assert_eq!(fixture.the_default_item().await.branch, "develop");
    assert_eq!(fixture.repositories_in_dock().await, 1);
}

#[tokio::test]
async fn a12_the_default_branch_is_trimmed() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;

    let (status, _) = fixture
        .add(serde_json::json!({ "default_branch": "  develop \t" }))
        .await;

    assert_eq!(status, OK);
    assert_eq!(fixture.the_default_item().await.branch, "develop");
}

const BAD: StatusCode = StatusCode::BAD_REQUEST;

#[tokio::test]
async fn a12_without_a_default_branch_and_no_repo_default_is_400() {
    // The repository is created with no default_branch in the DB, and no
    // platform lookup is performed by this route, so neither source nor
    // null yields a branch. Both are rejected with 400.
    let without = dock_and_repo("{owner}/{repo}/{type}").await;
    let (status, json) = without.add(serde_json::json!({})).await;
    assert_eq!(status, BAD, "{json}");
    assert!(without.items().await.is_empty());

    let null = dock_and_repo("{owner}/{repo}/{type}").await;
    let (status, _) = null
        .add(serde_json::json!({ "default_branch": null }))
        .await;
    assert_eq!(status, BAD);
    assert!(null.items().await.is_empty());
}

#[tokio::test]
async fn a12_an_empty_default_branch_with_no_repo_default_is_400() {
    for blank in ["", "   "] {
        let fixture = dock_and_repo("{owner}/{repo}/{type}").await;
        let (status, json) = fixture
            .add(serde_json::json!({ "default_branch": blank }))
            .await;
        assert_eq!(status, BAD, "{json}");
        assert!(fixture.items().await.is_empty(), "{blank:?}");
    }
}

#[tokio::test]
async fn a12_the_path_check_looks_at_a_candidate_on_the_same_branch() {
    let fixture = dock_and_repo("{owner}/{repo}/{branch}/{type}").await;

    // The dock already holds the repository through a second library row
    // of it — the same owner and name, addressed without `.git` — whose
    // default item is on `develop`. The path check compares the items of
    // this dock only.
    let twin = fixture
        .state
        .git_repo
        .create("https://github.com/owner/branched", &[])
        .await
        .unwrap();
    assert_eq!(
        (twin.owner.as_str(), twin.repo.as_str()),
        ("owner", "branched")
    );
    fixture
        .state
        .git_repo
        .add_to_dock(&fixture.dock_id, &twin.id)
        .await
        .unwrap();
    fixture
        .state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: twin.id,
            dock_id: fixture.dock_id.clone(),
            item_type: "source".to_string(),
            branch: "develop".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();

    // A default item on `develop` would share that item's place.
    let (status, json) = fixture
        .add(serde_json::json!({ "default_branch": "develop" }))
        .await;
    assert_eq!(status, CONFLICT, "{json}");
    assert_eq!(json["error_code"], "path_conflict", "{json}");
    assert_eq!(json["error_category"], "conflict");
    assert!(fixture.items().await.is_empty(), "no item was created");
    assert_eq!(
        fixture.repositories_in_dock().await,
        1,
        "the repository itself did not join the dock"
    );

    // A default item on another branch does not.
    let (status, json) = fixture
        .add(serde_json::json!({ "default_branch": "main" }))
        .await;
    assert_eq!(status, OK, "{json}");
    assert_eq!(
        fixture.repositories_in_dock().await,
        2,
        "the repository joined the dock next to its twin"
    );
    assert_eq!(fixture.the_default_item().await.branch, "main");
}

#[tokio::test]
async fn a12_the_default_branch_is_not_used_when_no_default_item_is_requested() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;

    let (status, json) = fixture
        .add(serde_json::json!({
            "create_default_sync_items": false,
            "default_branch": "develop",
        }))
        .await;

    assert_eq!(status, OK, "{json}");
    assert!(fixture.items().await.is_empty(), "no item was requested");
    assert_eq!(fixture.repositories_in_dock().await, 1);
}

/// Characterization, not a requirement: what the route does today when the
/// repository is already in the dock with its default item and the default
/// request arrives again. The candidate of the path check lands on the place
/// of the existing default item — both are on the same branch — so the
/// request is refused as a path conflict and nothing changes.
#[tokio::test]
async fn a12_re_adding_a_repository_that_has_its_default_item_is_a_path_conflict() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;
    let (status, _) = fixture
        .add(serde_json::json!({
            "create_default_sync_items": true,
            "default_branch": "develop",
        }))
        .await;
    assert_eq!(status, OK);

    let (status, json) = fixture
        .add(serde_json::json!({
            "create_default_sync_items": true,
            "default_branch": "develop",
        }))
        .await;

    assert_eq!(status, CONFLICT, "{json}");
    assert_eq!(json["error_code"], "path_conflict", "{json}");
    assert_eq!(json["error_category"], "conflict", "{json}");
    assert_eq!(json["status"], 409, "{json}");
    // The refusal changes nothing.
    let item = fixture.the_default_item().await;
    assert_eq!(item.branch, "develop");
    assert_eq!(fixture.repositories_in_dock().await, 1);
}

/// The other half of the characterization: without a default item to check,
/// the same request is accepted and leaves the dock as it is.
#[tokio::test]
async fn a12_re_adding_without_a_default_item_changes_nothing_and_is_accepted() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;
    fixture
        .add(serde_json::json!({
            "create_default_sync_items": true,
            "default_branch": "develop",
        }))
        .await;
    let item_id = fixture.the_default_item().await.id;

    let (status, json) = fixture
        .add(serde_json::json!({ "create_default_sync_items": false }))
        .await;

    assert_eq!(status, OK, "{json}");
    assert_eq!(json, serde_json::json!({ "status": "ok" }));
    let item = fixture.the_default_item().await;
    assert_eq!(
        item.id, item_id,
        "the existing default item is kept as it is"
    );
    assert_eq!(fixture.repositories_in_dock().await, 1);
}

/// Set the repository's `default_branch` column in the DB directly, so the
/// route can pick it up without a live platform call.
async fn set_repo_default_branch(state: &AppState, repo_id: &str, branch: &str) {
    state
        .db
        .execute_unprepared(&format!(
            "UPDATE git_repositories SET default_branch = '{branch}' WHERE id = '{repo_id}'"
        ))
        .await
        .unwrap();
}

#[tokio::test]
async fn a12_repo_default_branch_is_used_when_no_branch_is_requested() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;
    set_repo_default_branch(&fixture.state, &fixture.repo_id, "dev").await;

    let (status, json) = fixture.add(serde_json::json!({})).await;
    assert_eq!(status, OK, "{json}");
    assert_eq!(fixture.the_default_item().await.branch, "dev");
}

#[tokio::test]
async fn a12_explicit_branch_overrides_repo_default_branch() {
    let fixture = dock_and_repo("{owner}/{repo}/{type}").await;
    set_repo_default_branch(&fixture.state, &fixture.repo_id, "dev").await;

    let (status, json) = fixture
        .add(serde_json::json!({ "default_branch": "feature/x" }))
        .await;
    assert_eq!(status, OK, "{json}");
    assert_eq!(fixture.the_default_item().await.branch, "feature/x");
}
