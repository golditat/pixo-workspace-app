//! MR/PR на фейковом сервере хостинга (mockito).

use mockito::{Matcher, Server};
use pixo_workspace_lib::auth::{HostKind, Provider};
use pixo_workspace_lib::hosting::{api_base, open_merge_request, project_path, MergeRequestDraft};
use pixo_workspace_lib::secret::Secret;

fn draft() -> MergeRequestDraft {
    MergeRequestDraft {
        source: "import/margarita-p/20261104-120000".into(),
        target: "main".into(),
        title: "Импорт из Jira: 12 задач".into(),
        description: "Старые ключи — в external_id.".into(),
    }
}

#[test]
fn project_from_remote_url() {
    assert_eq!(
        project_path("https://gitlab.com/pixo_pro/knowledge.git").unwrap(),
        "pixo_pro/knowledge"
    );
    assert_eq!(
        project_path("https://oauth2@gitlab.example/a/b/c").unwrap(),
        "a/b/c"
    );
    assert_eq!(
        project_path("git@gitlab.com:pixo_pro/knowledge.git").unwrap(),
        "pixo_pro/knowledge"
    );
    assert_eq!(
        project_path("https://github.com/golditat/app/").unwrap(),
        "golditat/app"
    );
    assert!(project_path("https://gitlab.com/").is_err());
    assert!(project_path("/local/path").is_err());
}

#[test]
fn api_base_per_host() {
    let gitlab = Provider::gitlab(Some("https://gitlab.example/"), Some("c")).unwrap();
    assert_eq!(api_base(&gitlab), "https://gitlab.example/api/v4");
    let github = Provider::github(None, Some("c")).unwrap();
    assert_eq!(api_base(&github), "https://api.github.com");
    let enterprise = Provider::github(Some("https://git.corp"), Some("c")).unwrap();
    assert_eq!(api_base(&enterprise), "https://git.corp/api/v3");
}

#[test]
fn gitlab_merge_request() {
    let mut server = Server::new();
    let mock = server
        .mock("POST", "/projects/pixo_pro%2Fknowledge/merge_requests")
        .match_header("authorization", "Bearer glpat-x")
        .match_body(Matcher::PartialJsonString(
            r#"{"source_branch":"import/margarita-p/20261104-120000","target_branch":"main","title":"Импорт из Jira: 12 задач"}"#.into(),
        ))
        .with_status(201)
        .with_body(r#"{"iid":7,"web_url":"https://gitlab.com/pixo_pro/knowledge/-/merge_requests/7"}"#)
        .create();
    let mr = open_merge_request(
        HostKind::Gitlab,
        &server.url(),
        &Secret::new("glpat-x"),
        "pixo_pro/knowledge",
        &draft(),
    )
    .unwrap();
    mock.assert();
    assert_eq!(mr.number, 7);
    assert_eq!(mr.url, "https://gitlab.com/pixo_pro/knowledge/-/merge_requests/7");
}

#[test]
fn github_pull_request_and_errors_without_token() {
    let mut server = Server::new();
    let mock = server
        .mock("POST", "/repos/golditat/data/pulls")
        .match_body(Matcher::PartialJsonString(
            r#"{"head":"import/margarita-p/20261104-120000","base":"main"}"#.into(),
        ))
        .with_status(201)
        .with_body(r#"{"number":3,"html_url":"https://github.com/golditat/data/pull/3"}"#)
        .create();
    let pr = open_merge_request(
        HostKind::Github,
        &server.url(),
        &Secret::new("ghp-x"),
        "golditat/data",
        &draft(),
    )
    .unwrap();
    mock.assert();
    assert_eq!(pr.number, 3);

    server
        .mock("POST", "/repos/golditat/data/pulls")
        .with_status(422)
        .with_body(r#"{"message":"A pull request already exists"}"#)
        .create();
    let error = open_merge_request(
        HostKind::Github,
        &server.url(),
        &Secret::new("ghp-x"),
        "golditat/data",
        &draft(),
    )
    .unwrap_err();
    let text = error.to_string();
    assert!(text.contains("422") && text.contains("already exists"), "{text}");
    assert!(!text.contains("ghp-x"));
}
