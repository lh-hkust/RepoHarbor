mod common;
use common::setup_test_db;
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::*;

#[tokio::test]
async fn test_root_crud() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test")
        .await
        .unwrap();
    assert_eq!(root.path, "D:/test");
    assert_eq!(RootDirectoryRepository::list(&db).await.unwrap().len(), 1);
    RootDirectoryRepository::delete(&db, &root.id)
        .await
        .unwrap();
    assert!(RootDirectoryRepository::list(&db).await.unwrap().is_empty());
}

#[tokio::test]
async fn test_sync_item_crud() {
    let db = setup_test_db().await;
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo")
        .await
        .unwrap();
    let item = SyncItemRepository::create(
        &db,
        NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        SyncItemRepository::get(&db, &item.id)
            .await
            .unwrap()
            .unwrap()
            .repo_id,
        repo.id
    );
    let updated = SyncItemRepository::update(
        &db,
        &item.id,
        ItemPatch {
            mirror: Some(true),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(updated.mirror);
    SyncItemRepository::delete(&db, &item.id).await.unwrap();
    assert!(SyncItemRepository::get(&db, &item.id)
        .await
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn test_destination_direct_count() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test")
        .await
        .unwrap();
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo")
        .await
        .unwrap();
    let item = SyncItemRepository::create(
        &db,
        NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: "".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
        },
    )
    .await
    .unwrap();
    DestinationRepository::create(
        &db,
        &item.id,
        NewDestination {
            root_id: root.id,
            folder_group: "".into(),
            destination_name: "repo".into(),
            mode: "direct".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        DestinationRepository::count_direct(&db, &item.id)
            .await
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn test_settings_upsert() {
    let db = setup_test_db().await;
    SettingsRepository::set(&db, "theme", "dark").await.unwrap();
    assert_eq!(
        SettingsRepository::get(&db, "theme").await.unwrap(),
        Some("dark".into())
    );
    SettingsRepository::set(&db, "theme", "light")
        .await
        .unwrap();
    assert_eq!(
        SettingsRepository::get(&db, "theme").await.unwrap(),
        Some("light".into())
    );
}

#[tokio::test]
async fn test_cascade_delete() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test")
        .await
        .unwrap();
    FolderGroupRepository::create(&db, &root.id, "group1")
        .await
        .unwrap();
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo")
        .await
        .unwrap();
    let item = SyncItemRepository::create(
        &db,
        NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: "".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
        },
    )
    .await
    .unwrap();
    DestinationRepository::create(
        &db,
        &item.id,
        NewDestination {
            root_id: root.id.clone(),
            folder_group: "group1".into(),
            destination_name: "repo".into(),
            mode: "direct".into(),
        },
    )
    .await
    .unwrap();
    RootDirectoryRepository::delete(&db, &root.id)
        .await
        .unwrap();
    assert!(FolderGroupRepository::list_by_root(&db, &root.id)
        .await
        .unwrap()
        .is_empty());
}

async fn setup_item(db: &SqliteRepository) -> (Dock, GitRepository, SyncItem) {
    let dock = DockRepository::create(db, "Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(db, "https://github.com/user/repo")
        .await
        .unwrap();
    let item = SyncItemRepository::create(
        db,
        NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
        },
    )
    .await
    .unwrap();
    (dock, repo, item)
}

fn make_new_task(item_id: &str, dock_id: &str, status: &str) -> NewSyncTask {
    NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(dock_id.to_string()),
        status: status.to_string(),
        commit: None,
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }
}

#[tokio::test]
async fn test_sync_item_current_state_default() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;
    let fetched = SyncItemRepository::get(&db, &item.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fetched.current_state, "idle");
}

#[tokio::test]
async fn test_update_current_state() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;
    SyncItemRepository::update_current_state(&db, &item.id, "syncing")
        .await
        .unwrap();
    let fetched = SyncItemRepository::get(&db, &item.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(fetched.current_state, "syncing");
}

#[tokio::test]
async fn test_sync_task_source_default() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    assert_eq!(task.source, "manual");
}

#[tokio::test]
async fn test_set_cancel_requested() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    SyncTaskRepository::set_cancel_requested(&db, &task.id)
        .await
        .unwrap();
    let tasks = SyncTaskRepository::list_by_item(&db, &item.id, 10)
        .await
        .unwrap();
    let fetched = tasks.iter().find(|t| t.id == task.id).unwrap();
    assert!(fetched.cancel_requested);
}

#[tokio::test]
async fn test_find_orphaned() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    let _task2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "completed"))
        .await
        .unwrap();
    let orphaned = SyncTaskRepository::find_orphaned(&db).await.unwrap();
    assert_eq!(orphaned.len(), 1);
    assert_eq!(orphaned[0].id, task1.id);
}

#[tokio::test]
async fn test_mark_interrupted() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    let task2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "running"))
        .await
        .unwrap();
    let ids = vec![task1.id.clone(), task2.id.clone()];
    SyncTaskRepository::mark_interrupted(&db, &ids)
        .await
        .unwrap();
    let tasks = SyncTaskRepository::list_by_item(&db, &item.id, 10)
        .await
        .unwrap();
    for t in &tasks {
        if ids.contains(&t.id) {
            assert_eq!(t.status, "interrupted");
        }
    }
}

#[tokio::test]
async fn test_update_task_status() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    SyncTaskRepository::update_task_status(
        &db,
        &task.id,
        "completed",
        Some("2025-01-01T00:00:00Z"),
        Some(5),
        Some(3),
        Some(1),
        None,
        None,
        Some("abc123"),
    )
    .await
    .unwrap();
    let tasks = SyncTaskRepository::list_by_item(&db, &item.id, 10)
        .await
        .unwrap();
    let fetched = tasks.iter().find(|t| t.id == task.id).unwrap();
    assert_eq!(fetched.status, "completed");
    assert_eq!(fetched.files_added, 5);
    assert_eq!(fetched.files_modified, 3);
    assert_eq!(fetched.files_deleted, 1);
    assert_eq!(fetched.commit, Some("abc123".to_string()));
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_dock() {
    let db = setup_test_db().await;
    let (dock1, _repo1, item1) = setup_item(&db).await;
    let dock2 = DockRepository::create(&db, "Test Dock 2", "/tmp/test2", "{owner}/{repo}")
        .await
        .unwrap();
    let repo2 = GitRepoRepository::create(&db, "https://github.com/user/repo2")
        .await
        .unwrap();
    let item2 = SyncItemRepository::create(
        &db,
        NewSyncItem {
            repo_id: repo2.id.clone(),
            dock_id: dock2.id.clone(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
        },
    )
    .await
    .unwrap();
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item1.id, &dock1.id, "success"))
        .await
        .unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item2.id, &dock2.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        dock_id: Some(dock1.id.clone()),
        ..Default::default()
    };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter)
        .await
        .unwrap();
    assert_eq!(deleted, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item2.id, 10)
        .await
        .unwrap();
    assert_eq!(remaining.len(), 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_status() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let _t3 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "interrupted"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        status: Some(vec!["failed".to_string(), "interrupted".to_string()]),
        ..Default::default()
    };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter)
        .await
        .unwrap();
    assert_eq!(deleted, 2);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10)
        .await
        .unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].status, "success");
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_source() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let mut t1 = make_new_task(&item.id, &dock.id, "success");
    t1.source = "scheduler".to_string();
    let _t1 = SyncTaskRepository::create(&db, t1).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        source: Some("scheduler".to_string()),
        ..Default::default()
    };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter)
        .await
        .unwrap();
    assert_eq!(deleted, 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_no_match() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        dock_id: Some("nonexistent".to_string()),
        ..Default::default()
    };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter)
        .await
        .unwrap();
    assert_eq!(deleted, 0);
}

#[tokio::test]
async fn test_cleanup_tasks_preview_returns_count_without_deleting() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        status: Some(vec!["failed".to_string()]),
        ..Default::default()
    };
    let count = SyncTaskRepository::cleanup_tasks_preview(&db, &filter)
        .await
        .unwrap();
    assert_eq!(count, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10)
        .await
        .unwrap();
    assert_eq!(remaining.len(), 2);
}

#[tokio::test]
async fn test_cleanup_end_date_includes_same_day_records() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
    let filter = TaskCleanupFilter {
        end_date: Some(today),
        ..Default::default()
    };
    let count = SyncTaskRepository::cleanup_tasks_preview(&db, &filter)
        .await
        .unwrap();
    assert_eq!(count, 2, "end_date should include same-day records");
}
