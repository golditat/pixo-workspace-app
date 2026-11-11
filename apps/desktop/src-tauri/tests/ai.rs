//! Claude API на фейковом сервере (mockito): ключ — только в заголовке, журнал — без текста.

use mockito::{Matcher, Server};
use pixo_workspace_lib::ai::{allowed, append_log, check_key, log_entry, send};
use pixo_workspace_lib::secret::Secret;

const BODY: &str = r#"{"model":"claude-opus-5-5","messages":[{"role":"user","content":[
  {"type":"search_result","source":"docs/sbp.md#L12","title":"СБП","content":[{"type":"text","text":"Выплата через СБП."}],"citations":{"enabled":true}},
  {"type":"search_result","source":"tasks/TASK-0147.md#L1","title":"Таймер","content":[{"type":"text","text":"Три дня."}]},
  {"type":"text","text":"Вопрос: когда деньги?"}]}]}"#;

#[test]
fn only_messages_are_allowed() {
    assert!(allowed("POST", "/v1/messages"));
    assert!(allowed("post", "/v1/messages?beta=true"));
    assert!(!allowed("GET", "/v1/messages"));
    assert!(!allowed("POST", "/v1/files"));
    assert!(!allowed("POST", "/v1/messages/batches"));
    assert!(!allowed("POST", "https://evil.example/v1/messages"));
}

#[test]
fn send_puts_key_and_forwards_only_known_headers() {
    let mut server = Server::new();
    let mock = server
        .mock("POST", "/v1/messages?beta=true")
        .match_header("x-api-key", "sk-test-key")
        .match_header("anthropic-version", "2023-06-01")
        .match_header("anthropic-beta", "server-side-fallback-2026-07-01")
        .match_header("authorization", Matcher::Missing)
        .match_header("x-stainless-os", Matcher::Missing)
        .match_body(Matcher::Exact(BODY.into()))
        .with_status(200)
        .with_header("content-type", "application/json")
        .with_header("request-id", "req_1")
        .with_header("set-cookie", "x=1")
        .with_body(r#"{"usage":{"input_tokens":120,"output_tokens":40}}"#)
        .create();
    let headers = vec![
        ("anthropic-version".to_owned(), "2023-06-01".to_owned()),
        (
            "Anthropic-Beta".to_owned(),
            "server-side-fallback-2026-07-01".to_owned(),
        ),
        // Ключ из интерфейса не принимаем — только свой из keychain.
        ("x-api-key".to_owned(), "from-ui".to_owned()),
        ("authorization".to_owned(), "Bearer x".to_owned()),
        ("x-stainless-os".to_owned(), "MacOS".to_owned()),
    ];
    let reply = send(
        &server.url(),
        &Secret::new("sk-test-key"),
        "/v1/messages?beta=true",
        &headers,
        BODY,
    )
    .unwrap();
    mock.assert();
    assert_eq!(reply.status, 200);
    assert!(reply
        .headers
        .contains(&("request-id".to_owned(), "req_1".to_owned())));
    assert!(!reply.headers.iter().any(|(name, _)| name == "set-cookie"));

    let entry = log_entry(BODY, Some(&reply), 1_793_300_000);
    assert_eq!(entry["model"], "claude-opus-5-5");
    assert_eq!(
        entry["sources"],
        serde_json::json!(["docs/sbp.md#L12", "tasks/TASK-0147.md#L1"])
    );
    assert_eq!(entry["chars"], 18 + 8 + 21);
    assert_eq!(entry["input_tokens"], 120);
    assert_eq!(entry["status"], 200);
    let line = entry.to_string();
    assert!(!line.contains("Выплата") && !line.contains("Вопрос") && !line.contains("sk-test"));

    let dir = std::env::temp_dir().join(format!("pixo-ai-log-{}", std::process::id()));
    append_log(&dir, &entry);
    append_log(&dir, &log_entry("не json", None, 1));
    let log = std::fs::read_to_string(dir.join("ai-requests.log")).unwrap();
    assert_eq!(log.lines().count(), 2);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn send_refuses_other_paths_and_reports_errors_as_is() {
    let mut server = Server::new();
    assert!(send(&server.url(), &Secret::new("k"), "/v1/files", &[], "{}").is_err());
    let mock = server
        .mock("POST", "/v1/messages")
        .with_status(429)
        .with_header("retry-after", "3")
        .with_body(r#"{"type":"error"}"#)
        .create();
    let reply = send(&server.url(), &Secret::new("k"), "/v1/messages", &[], "{}").unwrap();
    mock.assert();
    assert_eq!(reply.status, 429);
    assert!(reply
        .headers
        .contains(&("retry-after".to_owned(), "3".to_owned())));
}

#[test]
fn check_key_uses_models_list() {
    let mut server = Server::new();
    let ok = server
        .mock("GET", "/v1/models?limit=1")
        .match_header("x-api-key", "good")
        .with_status(200)
        .with_body("{}")
        .create();
    let bad = server
        .mock("GET", "/v1/models?limit=1")
        .match_header("x-api-key", "bad")
        .with_status(401)
        .create();
    let down = server
        .mock("GET", "/v1/models?limit=1")
        .match_header("x-api-key", "busy")
        .with_status(529)
        .create();
    check_key(&server.url(), &Secret::new("good")).unwrap();
    let error = check_key(&server.url(), &Secret::new("bad")).unwrap_err();
    assert_eq!(error.to_string(), "Ключ Claude API не подошёл");
    assert!(check_key(&server.url(), &Secret::new("busy"))
        .unwrap_err()
        .to_string()
        .contains("529"));
    ok.assert();
    bad.assert();
    down.assert();
}

#[test]
fn offline_is_reported_as_offline() {
    let error = check_key("http://127.0.0.1:9", &Secret::new("k")).unwrap_err();
    assert_eq!(error.kind(), "offline");
}
