mod common;
use common::setup_test_db;
use repoharbor_core::models::*;
use repoharbor_core::repository::*;

#[tokio::test]
async fn test_root_crud() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
    assert_eq!(root.path, "D:/test");
    assert_eq!(RootDirectoryRepository::list(&db).await.unwrap().len(), 1);
    RootDirectoryRepository::delete(&db, &root.id).await.unwrap();
    assert!(RootDirectoryRepository::list(&db).await.unwrap().is_empty());
}

#[tokio::test]
async fn test_sync_item_crud() {
    let db = setup_test_db().await;
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo").await.unwrap();
    let item = SyncItemRepository::create(&db, NewSyncItem {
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
    }).await.unwrap();
    assert_eq!(SyncItemRepository::get(&db, &item.id).await.unwrap().unwrap().repo_id, repo.id);
    let updated = SyncItemRepository::update(&db, &item.id, ItemPatch { mirror: Some(true), ..Default::default() }).await.unwrap();
    assert!(updated.mirror);
    SyncItemRepository::delete(&db, &item.id).await.unwrap();
    assert!(SyncItemRepository::get(&db, &item.id).await.unwrap().is_none());
}

#[tokio::test]
async fn test_destination_direct_count() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo").await.unwrap();
    let item = SyncItemRepository::create(&db, NewSyncItem {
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
    }).await.unwrap();
    DestinationRepository::create(&db, &item.id, NewDestination {
        root_id: root.id, folder_group: "".into(), destination_name: "repo".into(), mode: "direct".into(),
    }).await.unwrap();
    assert_eq!(DestinationRepository::count_direct(&db, &item.id).await.unwrap(), 1);
}

#[tokio::test]
async fn test_settings_upsert() {
    let db = setup_test_db().await;
    SettingsRepository::set(&db, "theme", "dark").await.unwrap();
    assert_eq!(SettingsRepository::get(&db, "theme").await.unwrap(), Some("dark".into()));
    SettingsRepository::set(&db, "theme", "light").await.unwrap();
    assert_eq!(SettingsRepository::get(&db, "theme").await.unwrap(), Some("light".into()));
}

#[tokio::test]
async fn test_cascade_delete() {
    let db = setup_test_db().await;
    let root = RootDirectoryRepository::create(&db, "D:/test").await.unwrap();
    FolderGroupRepository::create(&db, &root.id, "group1").await.unwrap();
    let dock = DockRepository::create(&db, "Test Dock", "/tmp/test", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/user/repo").await.unwrap();
    let item = SyncItemRepository::create(&db, NewSyncItem {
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
    }).await.unwrap();
    DestinationRepository::create(&db, &item.id, NewDestination {
        root_id: root.id.clone(), folder_group: "group1".into(), destination_name: "repo".into(), mode: "direct".into(),
    }).await.unwrap();
    RootDirectoryRepository::delete(&db, &root.id).await.unwrap();
    assert!(FolderGroupRepository::list_by_root(&db, &root.id).await.unwrap().is_empty());
}
