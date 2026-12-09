mod common;
use common::{setup_test_db, TestDb};
use repoharbor_core::models::*;

#[tokio::test]
async fn test_root_crud() {
    let db = setup_test_db().await;
    let root = db
        .config_repo
        .create_root_directory("D:/test")
        .await
        .unwrap();
    assert_eq!(root.path, "D:/test");
    assert_eq!(
        db.config_repo.list_root_directories().await.unwrap().len(),
        1
    );
    db.config_repo
        .delete_root_directory(&root.id)
        .await
        .unwrap();
    assert!(db
        .config_repo
        .list_root_directories()
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn test_sync_item_crud() {
    let db = setup_test_db().await;
    let dock = db
        .dock_repo
        .create("Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/user/repo", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    assert_eq!(
        db.sync_item_repo
            .get(&item.id)
            .await
            .unwrap()
            .unwrap()
            .repo_id,
        repo.id
    );
    let updated = db
        .sync_item_repo
        .update(
            &item.id,
            ItemPatch {
                mirror: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(updated.mirror);
    db.sync_item_repo.delete(&item.id).await.unwrap();
    assert!(db.sync_item_repo.get(&item.id).await.unwrap().is_none());
}

#[tokio::test]
async fn test_destination_direct_count() {
    let db = setup_test_db().await;
    let root = db
        .config_repo
        .create_root_directory("D:/test")
        .await
        .unwrap();
    let dock = db
        .dock_repo
        .create("Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/user/repo", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    db.destination_repo
        .create(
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
    assert_eq!(db.destination_repo.count_direct(&item.id).await.unwrap(), 1);
}

#[tokio::test]
async fn test_settings_upsert() {
    let db = setup_test_db().await;
    db.settings_repo.set("theme", "dark").await.unwrap();
    assert_eq!(
        db.settings_repo.get("theme").await.unwrap(),
        Some("dark".into())
    );
    db.settings_repo.set("theme", "light").await.unwrap();
    assert_eq!(
        db.settings_repo.get("theme").await.unwrap(),
        Some("light".into())
    );
}

#[tokio::test]
async fn test_cascade_delete() {
    let db = setup_test_db().await;
    let root = db
        .config_repo
        .create_root_directory("D:/test")
        .await
        .unwrap();
    db.config_repo
        .create_folder_group(&root.id, "group1")
        .await
        .unwrap();
    let dock = db
        .dock_repo
        .create("Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/user/repo", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    db.destination_repo
        .create(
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
    db.config_repo
        .delete_root_directory(&root.id)
        .await
        .unwrap();
    assert!(db
        .config_repo
        .list_folder_groups_by_root(&root.id)
        .await
        .unwrap()
        .is_empty());
}

async fn setup_item(db: &TestDb) -> (Dock, GitRepository, SyncItem) {
    let dock = db
        .dock_repo
        .create("Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/user/repo", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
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
    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(fetched.current_state, "idle");
}

#[tokio::test]
async fn test_update_current_state() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;
    db.sync_item_repo
        .update_current_state(&item.id, "syncing")
        .await
        .unwrap();
    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(fetched.current_state, "syncing");
}

#[tokio::test]
async fn test_sync_task_source_default() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    assert_eq!(task.source, "manual");
}

#[tokio::test]
async fn test_set_cancel_requested() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    db.sync_task_repo
        .set_cancel_requested(&task.id)
        .await
        .unwrap();
    let tasks = db.sync_task_repo.list_by_item(&item.id, 10).await.unwrap();
    let fetched = tasks.iter().find(|t| t.id == task.id).unwrap();
    assert!(fetched.cancel_requested);
}

#[tokio::test]
async fn test_find_orphaned() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    let _task2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "completed"))
        .await
        .unwrap();
    let orphaned = db.sync_task_repo.find_orphaned().await.unwrap();
    assert_eq!(orphaned.len(), 1);
    assert_eq!(orphaned[0].id, task1.id);
}

#[tokio::test]
async fn test_mark_interrupted() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let task1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    let task2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "running"))
        .await
        .unwrap();
    let ids = vec![task1.id.clone(), task2.id.clone()];
    db.sync_task_repo.mark_interrupted(&ids).await.unwrap();
    let tasks = db.sync_task_repo.list_by_item(&item.id, 10).await.unwrap();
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
    let task = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "pending"))
        .await
        .unwrap();
    db.sync_task_repo
        .update_task_status(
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
    let tasks = db.sync_task_repo.list_by_item(&item.id, 10).await.unwrap();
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
    let dock2 = db
        .dock_repo
        .create("Test Dock 2", "/tmp/test2", "{owner}/{repo}")
        .await
        .unwrap();
    let repo2 = db
        .git_repo
        .create("https://github.com/user/repo2", &[])
        .await
        .unwrap();
    let item2 = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    let _t1 = db
        .sync_task_repo
        .create(make_new_task(&item1.id, &dock1.id, "success"))
        .await
        .unwrap();
    let _t2 = db
        .sync_task_repo
        .create(make_new_task(&item2.id, &dock2.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        dock_id: Some(dock1.id.clone()),
        ..Default::default()
    };
    let deleted = db
        .sync_task_repo
        .cleanup_tasks_with_filter(&filter)
        .await
        .unwrap();
    assert_eq!(deleted, 1);
    let remaining = db.sync_task_repo.list_by_item(&item2.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_status() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let _t2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let _t3 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "interrupted"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        status: Some(vec!["failed".to_string(), "interrupted".to_string()]),
        ..Default::default()
    };
    let deleted = db
        .sync_task_repo
        .cleanup_tasks_with_filter(&filter)
        .await
        .unwrap();
    assert_eq!(deleted, 2);
    let remaining = db.sync_task_repo.list_by_item(&item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].status, "success");
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_source() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let mut t1 = make_new_task(&item.id, &dock.id, "success");
    t1.source = "scheduler".to_string();
    let _t1 = db.sync_task_repo.create(t1).await.unwrap();
    let _t2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        source: Some("scheduler".to_string()),
        ..Default::default()
    };
    let deleted = db
        .sync_task_repo
        .cleanup_tasks_with_filter(&filter)
        .await
        .unwrap();
    assert_eq!(deleted, 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_no_match() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        dock_id: Some("nonexistent".to_string()),
        ..Default::default()
    };
    let deleted = db
        .sync_task_repo
        .cleanup_tasks_with_filter(&filter)
        .await
        .unwrap();
    assert_eq!(deleted, 0);
}

#[tokio::test]
async fn test_cleanup_tasks_preview_returns_count_without_deleting() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let _t2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let filter = TaskCleanupFilter {
        status: Some(vec!["failed".to_string()]),
        ..Default::default()
    };
    let count = db
        .sync_task_repo
        .cleanup_tasks_preview(&filter)
        .await
        .unwrap();
    assert_eq!(count, 1);
    let remaining = db.sync_task_repo.list_by_item(&item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 2);
}

#[tokio::test]
async fn test_cleanup_end_date_includes_same_day_records() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "success"))
        .await
        .unwrap();
    let _t2 = db
        .sync_task_repo
        .create(make_new_task(&item.id, &dock.id, "failed"))
        .await
        .unwrap();
    let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
    let filter = TaskCleanupFilter {
        end_date: Some(today),
        ..Default::default()
    };
    let count = db
        .sync_task_repo
        .cleanup_tasks_preview(&filter)
        .await
        .unwrap();
    assert_eq!(count, 2, "end_date should include same-day records");
}

#[tokio::test]
async fn test_new_sync_item_dirty_defaults_false() {
    let db = setup_test_db().await;
    let dock = db
        .dock_repo
        .create("Test Dock", "/tmp/test", "{owner}/{repo}")
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/user/repo", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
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
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    assert!(!item.dirty, "new sync item should have dirty=false");

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(!fetched.dirty, "fetched sync item should have dirty=false");
}

#[tokio::test]
async fn test_mark_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    assert!(!item.dirty, "item should start with dirty=false");

    db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        fetched.dirty,
        "item should have dirty=true after mark_dirty"
    );
}

#[tokio::test]
async fn test_clear_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        fetched.dirty,
        "item should have dirty=true after mark_dirty"
    );

    db.sync_item_repo.clear_dirty(&item.id).await.unwrap();
    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        !fetched.dirty,
        "item should have dirty=false after clear_dirty"
    );
}

#[tokio::test]
async fn test_dangerous_field_branch_marks_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    let patch = ItemPatch {
        branch: Some("develop".to_string()),
        ..Default::default()
    };
    let has_dangerous = patch.has_dangerous_fields();
    let _updated = db.sync_item_repo.update(&item.id, patch).await.unwrap();
    if has_dangerous {
        db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    }

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(fetched.dirty, "dirty should be true after updating branch");
}

#[tokio::test]
async fn test_dangerous_field_mirror_marks_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    let patch = ItemPatch {
        mirror: Some(true),
        ..Default::default()
    };
    let has_dangerous = patch.has_dangerous_fields();
    let _updated = db.sync_item_repo.update(&item.id, patch).await.unwrap();
    if has_dangerous {
        db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    }

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(fetched.dirty, "dirty should be true after updating mirror");
}

#[tokio::test]
async fn test_non_dangerous_field_sync_frequency_no_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    let patch = ItemPatch {
        sync_frequency: Some(Some("hourly".to_string())),
        ..Default::default()
    };
    let has_dangerous = patch.has_dangerous_fields();
    let _updated = db.sync_item_repo.update(&item.id, patch).await.unwrap();
    if has_dangerous {
        db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    }

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        !fetched.dirty,
        "dirty should be false after updating sync_frequency"
    );
}

#[tokio::test]
async fn test_non_dangerous_field_proxy_no_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    let patch = ItemPatch {
        proxy: Some("http://proxy:8080".to_string()),
        ..Default::default()
    };
    let has_dangerous = patch.has_dangerous_fields();
    let _updated = db.sync_item_repo.update(&item.id, patch).await.unwrap();
    if has_dangerous {
        db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    }

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(!fetched.dirty, "dirty should be false after updating proxy");
}

#[tokio::test]
async fn test_multiple_dangerous_fields_marks_dirty() {
    let db = setup_test_db().await;
    let (_dock, _repo, item) = setup_item(&db).await;

    let patch = ItemPatch {
        branch: Some("develop".to_string()),
        mirror: Some(true),
        exclude_patterns: Some(vec!["*.log".to_string()]),
        ..Default::default()
    };
    let has_dangerous = patch.has_dangerous_fields();
    let _updated = db.sync_item_repo.update(&item.id, patch).await.unwrap();
    if has_dangerous {
        db.sync_item_repo.mark_dirty(&item.id, None).await.unwrap();
    }

    let fetched = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        fetched.dirty,
        "dirty should be true after updating multiple dangerous fields"
    );
}
