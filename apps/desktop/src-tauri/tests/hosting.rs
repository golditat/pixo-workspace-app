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

#[test]
fn endpoints_allowed_for_people() {
    use pixo_workspace_lib::hosting::allowed_endpoint;
    let own = "pixo_pro/knowledge";
    assert!(allowed_endpoint(
        "GET",
        "/projects/pixo_pro%2Fknowledge/members/all",
        own
    ));
    assert!(allowed_endpoint(
        "GET",
        "/projects/pixo_pro%2Ffinance/members/all",
        own
    ));
    assert!(allowed_endpoint("GET", "/users?username=olga", own));
    assert!(allowed_endpoint(
        "POST",
        "/projects/pixo_pro%2Fknowledge/merge_requests/3/approve",
        own
    ));
    assert!(allowed_endpoint(
        "PUT",
        "/projects/pixo_pro%2Fknowledge/merge_requests/3/merge",
        own
    ));
    assert!(!allowed_endpoint(
        "POST",
        "/projects/pixo_pro%2Fother/members",
        own
    ));
    assert!(!allowed_endpoint("DELETE", "/projects/pixo_pro%2Fknowledge", own));
    assert!(!allowed_endpoint("GET", "/admin/users", own));
    assert!(!allowed_endpoint("GET", "/projects/../admin", own));
    assert!(!allowed_endpoint("GET", "projects/x", own));
}

#[test]
fn gitlab_call_get_post_and_errors() {
    use pixo_workspace_lib::hosting::gitlab_call;
    let mut server = Server::new();
    server
        .mock("GET", "/projects/p%2Fq/members/all")
        .match_header("authorization", "Bearer glpat-x")
        .with_body(r#"[{"username":"a","name":"A","access_level":40}]"#)
        .create();
    server
        .mock("POST", "/projects/p%2Fq/merge_requests/3/approve")
        .with_status(201)
        .with_body("")
        .create();
    server
        .mock("PUT", "/projects/p%2Fq/merge_requests/3/merge")
        .match_body(Matcher::PartialJsonString(
            r#"{"merge_when_pipeline_succeeds":true}"#.into(),
        ))
        .with_body(r#"{"state":"merged"}"#)
        .create();
    server
        .mock("GET", "/projects/p%2Fq/bad")
        .with_status(403)
        .with_body("forbidden")
        .create();
    server
        .mock("GET", "/projects/p%2Fq/html")
        .with_body("<html>")
        .create();
    let token = Secret::new("glpat-x");
    let url = server.url();
    let members = gitlab_call(&url, &token, "GET", "/projects/p%2Fq/members/all", None).unwrap();
    assert_eq!(members[0]["username"], "a");
    assert!(gitlab_call(
        &url,
        &token,
        "POST",
        "/projects/p%2Fq/merge_requests/3/approve",
        None
    )
    .unwrap()
    .is_null());
    let merged = gitlab_call(
        &url,
        &token,
        "PUT",
        "/projects/p%2Fq/merge_requests/3/merge",
        Some(&serde_json::json!({ "merge_when_pipeline_succeeds": true })),
    )
    .unwrap();
    assert_eq!(merged["state"], "merged");
    let error = gitlab_call(&url, &token, "GET", "/projects/p%2Fq/bad", None)
        .unwrap_err()
        .to_string();
    assert!(error.contains("403") && error.contains("forbidden") && !error.contains("glpat-x"));
    assert!(gitlab_call(&url, &token, "GET", "/projects/p%2Fq/html", None).is_err());
    assert!(gitlab_call(&url, &token, "DELETE", "/x", None).is_err());
}

#[test]
fn current_user_and_member_projects() {
    use pixo_workspace_lib::hosting::{current_user, member_projects};
    let mut server = Server::new();
    server
        .mock("GET", "/user")
        .with_body(r#"{"username":"margarita-p","name":"Маргарита П.","commit_email":"m@pixo.example","email":"x@y"}"#)
        .create();
    server
        .mock("GET", Matcher::Regex(r"^/projects\?membership=true.*search=pixo%20know$".into()))
        .with_body(r#"[{"path_with_namespace":"pixo_pro/knowledge","name":"knowledge","http_url_to_repo":"https://gitlab.com/pixo_pro/knowledge.git"},{"broken":true}]"#)
        .create();
    let token = Secret::new("glpat-x");
    let user = current_user(&server.url(), &token).unwrap();
    assert_eq!(
        (user.login.as_str(), user.name.as_str(), user.email.as_str()),
        ("margarita-p", "Маргарита П.", "m@pixo.example")
    );
    let projects = member_projects(&server.url(), &token, "pixo know;&").unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].path, "pixo_pro/knowledge");

    let mut bare = Server::new();
    bare.mock("GET", "/user")
        .with_body(r#"{"username":"ivan"}"#)
        .create();
    let user = current_user(&bare.url(), &token).unwrap();
    assert_eq!(
        (user.name.as_str(), user.email.as_str()),
        ("ivan", "ivan@users.noreply.gitlab.com")
    );
    let mut empty = Server::new();
    empty.mock("GET", "/user").with_body(r#"{}"#).create();
    assert!(current_user(&empty.url(), &token).is_err());
}

#[test]
fn provider_without_oauth_has_no_device_flow() {
    use pixo_workspace_lib::auth::DeviceFlow;
    use pixo_workspace_lib::error::Error;
    use pixo_workspace_lib::keychain::MemoryStore;
    let provider = Provider::without_oauth(HostKind::Gitlab, Some("https://gitlab.example/"));
    assert_eq!(provider.base_url, "https://gitlab.example");
    assert_eq!(provider.account(), "gitlab.example");
    assert!(!provider.has_oauth());
    assert_eq!(
        Provider::without_oauth(HostKind::Github, None).base_url,
        "https://github.com"
    );
    let store = MemoryStore::default();
    assert!(matches!(
        DeviceFlow::new(provider, &store).start(),
        Err(Error::NotConfigured("GitLab"))
    ));
    assert!(Provider::gitlab(None, Some("client")).unwrap().has_oauth());
}
