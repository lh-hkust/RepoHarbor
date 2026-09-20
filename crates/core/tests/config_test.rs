use repoharbor_core::config::*;

fn valid_v4() -> &'static str {
    r#"{"schemaVersion":4,"settings":{"cacheTtlDays":7,"pauseTimeoutHours":24},
    "rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[{"rootId":"r1","path":"projects"}],
    "items":[{"sourceUrl":"https://github.com/user/repo","repoUrl":"https://github.com/user/repo",
    "branch":"","sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],
    "destinations":[{"rootId":"r1","folderGroup":"projects","destinationName":"repo","mode":"direct"}],
    "schedule":null}],"llm":{"model":null}}"#
}

#[test]
fn test_parse_v4() {
    let c = parse_config_json(valid_v4(), &[]).unwrap();
    assert_eq!(c.schema_version, 4);
}

#[test]
fn test_v2_rejected() {
    assert!(parse_config_json(r#"{"schemaVersion":2}"#, &[]).is_err());
}

#[test]
fn test_v3_migration() {
    let v3 = r#"{"schemaVersion":3,"rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/user/repo","repoUrl":"https://github.com/user/repo",
    "branch":"main","sourcePath":"","rootId":"r1","folderGroup":"","destinationName":"repo","mirror":false}]}"#;
    let c = parse_config_json(v3, &[]).unwrap();
    assert_eq!(c.schema_version, 4);
    assert_eq!(c.items[0].item_type, "repo");
    assert_eq!(c.items[0].destinations[0].mode, "direct");
}

#[test]
fn test_v3_directory_type() {
    let v3 = r#"{"schemaVersion":3,"rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/user/repo/tree/main/src",
    "repoUrl":"https://github.com/user/repo","branch":"main","sourcePath":"src",
    "rootId":"r1","folderGroup":"","destinationName":"src","mirror":false}]}"#;
    let c = parse_config_json(v3, &[]).unwrap();
    assert_eq!(c.items[0].item_type, "directory");
}

#[test]
fn test_invalid_url() {
    assert!(parse_config_json(r#"{"schemaVersion":4,"settings":{},"rootDirectories":[],
    "folderGroups":[],"items":[{"sourceUrl":"http://example.com","repoUrl":"","branch":"",
    "sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],"destinations":[],"schedule":null}],
    "llm":{}}"#, &[]).is_err());
}

#[test]
fn test_multiple_direct() {
    let bad = r#"{"schemaVersion":4,"settings":{},"rootDirectories":[{"id":"r1","path":"D:/r"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/u/r","repoUrl":"https://github.com/u/r",
    "branch":"","sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],
    "destinations":[{"rootId":"r1","folderGroup":"","destinationName":"a","mode":"direct"},
    {"rootId":"r1","folderGroup":"","destinationName":"b","mode":"direct"}],"schedule":null}],"llm":{}}"#;
    assert!(parse_config_json(bad, &[]).is_err());
}

#[test]
fn test_api_key_serialized_when_present() {
    let json = r#"{"schemaVersion":4,"settings":{},"rootDirectories":[],"folderGroups":[],"items":[],"llm":{"apiKey":"sk-test123","model":"gpt-4"}}"#;
    let c = parse_config_json(json, &[]).unwrap();
    let out = serde_json::to_string(&c).unwrap();
    assert!(out.contains("apiKey"));
    assert!(out.contains("sk-test123"));
}

#[test]
fn test_self_hosted_gitlab_accepted() {
    let json = r#"{"schemaVersion":4,"settings":{},"rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://gitlab.example.com/myteam/myrepo","repoUrl":"https://gitlab.example.com/myteam/myrepo",
    "branch":"","sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],
    "destinations":[{"rootId":"r1","folderGroup":"","destinationName":"repo","mode":"direct"}],
    "schedule":null}],"llm":{}}"#;
    let result = parse_config_json(json, &["gitlab.example.com".to_string()]);
    assert!(
        result.is_ok(),
        "self-hosted GitLab should be accepted: {:?}",
        result.err()
    );
}
