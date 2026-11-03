//! Device flow на фейковом сервере хостинга (mockito).

use std::time::Duration;

use mockito::{Matcher, Server};
use pixo_workspace_lib::auth::{self, DeviceFlow, GitCredentials, HostKind, Poll, Provider};
use pixo_workspace_lib::error::Error;
use pixo_workspace_lib::keychain::{MemoryStore, TokenStore};

const TOKEN: &str = "glpat-secret-from-server";

fn code_body() -> &'static str {
    r#"{"device_code":"dev-123","user_code":"ABCD-EFGH","verification_uri":"https://gitlab.example/oauth/device","verification_uri_complete":"https://gitlab.example/oauth/device?user_code=ABCD-EFGH","expires_in":300,"interval":5}"#
}

fn gitlab(server: &Server) -> Provider {
    Provider::gitlab(Some(&server.url()), Some("client-1")).unwrap()
}

#[test]
fn gitlab_device_flow_stores_token_in_keychain_only() {
    let mut server = Server::new();
    let start = server
        .mock("POST", "/oauth/authorize_device")
        .match_body(Matcher::AllOf(vec![
            Matcher::UrlEncoded("client_id".into(), "client-1".into()),
            Matcher::UrlEncoded("scope".into(), "read_api write_repository".into()),
        ]))
        .with_body(code_body())
        .create();
    let pending = server
        .mock("POST", "/oauth/token")
        .match_body(Matcher::UrlEncoded("device_code".into(), "dev-123".into()))
        .with_status(400)
        .with_body(r#"{"error":"authorization_pending"}"#)
        .expect(1)
        .create();

    let store = MemoryStore::default();
    let provider = gitlab(&server);
    let flow = DeviceFlow::new(provider.clone(), &store);
    let code = flow.start().unwrap();
    start.assert();
    assert_eq!(code.user_code, "ABCD-EFGH");
    assert_eq!(code.interval, 5);
    assert!(
        !format!("{code:?}").contains("dev-123"),
        "device_code не должен печататься"
    );

    assert_eq!(flow.poll(&code).unwrap(), Poll::Pending);
    pending.assert();

    let slow = server
        .mock("POST", "/oauth/token")
        .with_status(400)
        .with_body(r#"{"error":"slow_down"}"#)
        .expect(1)
        .create();
    assert_eq!(flow.poll(&code).unwrap(), Poll::SlowDown);
    slow.assert();

    server
        .mock("POST", "/oauth/token")
        .match_body(Matcher::UrlEncoded(
            "grant_type".into(),
            "urn:ietf:params:oauth:grant-type:device_code".into(),
        ))
        .with_body(format!(r#"{{"access_token":"{TOKEN}","token_type":"Bearer"}}"#))
        .create();
    assert_eq!(flow.poll(&code).unwrap(), Poll::SignedIn);

    let account = provider.account();
    assert!(account.starts_with("127.0.0.1:"), "{account}");
    assert_eq!(store.get(&account).unwrap().unwrap().expose(), TOKEN);
    assert!(auth::is_signed_in(&provider, &store).unwrap());
    let credentials = GitCredentials::from_store(&provider, &store).unwrap();
    assert_eq!(credentials.username, "oauth2");
    assert!(!format!("{credentials:?}").contains(TOKEN));

    auth::sign_out(&provider, &store).unwrap();
    assert!(!auth::is_signed_in(&provider, &store).unwrap());
    assert!(matches!(
        GitCredentials::from_store(&provider, &store),
        Err(Error::NotSignedIn(_))
    ));
}

#[test]
fn wait_respects_interval_and_slow_down() {
    let mut server = Server::new();
    server
        .mock("POST", "/login/device/code")
        .with_body(code_body())
        .create();
    // GitHub отвечает 200 и с ошибкой в теле.
    server
        .mock("POST", "/login/oauth/access_token")
        .with_body(r#"{"error":"slow_down"}"#)
        .expect(1)
        .create();
    let store = MemoryStore::default();
    let provider = Provider::github(Some(&server.url()), Some("gh-client")).unwrap();
    assert_eq!(provider.kind, HostKind::Github);
    assert_eq!(provider.git_username(), "x-access-token");
    let flow = DeviceFlow::new(provider.clone(), &store);
    let code = flow.start().unwrap();

    let mut sleeps = Vec::new();
    let mut calls = 0;
    let result = flow.wait(&code, |d| {
        sleeps.push(d);
        calls += 1;
        if calls == 2 {
            server
                .mock("POST", "/login/oauth/access_token")
                .with_body(format!(r#"{{"access_token":"{TOKEN}"}}"#))
                .create();
        }
    });
    assert!(result.is_ok(), "{result:?}");
    assert_eq!(sleeps, vec![Duration::from_secs(5), Duration::from_secs(10)]);
    assert_eq!(store.get(&provider.account()).unwrap().unwrap().expose(), TOKEN);
}

#[test]
fn wait_gives_up_when_code_expires() {
    let mut server = Server::new();
    server
        .mock("POST", "/oauth/authorize_device")
        .with_body(r#"{"device_code":"d","user_code":"U","verification_uri":"https://x","expires_in":10,"interval":5}"#)
        .create();
    server
        .mock("POST", "/oauth/token")
        .with_status(400)
        .with_body(r#"{"error":"authorization_pending"}"#)
        .create();
    let store = MemoryStore::default();
    let flow = DeviceFlow::new(gitlab(&server), &store);
    let code = flow.start().unwrap();
    assert!(code.verification_uri_complete.is_none());
    assert!(matches!(flow.wait(&code, |_| {}), Err(Error::Expired)));
}

#[test]
fn poll_errors() {
    let cases = [
        (400, r#"{"error":"access_denied"}"#, "AccessDenied"),
        (400, r#"{"error":"expired_token"}"#, "Expired"),
        (
            400,
            r#"{"error":"invalid_client","error_description":"Неизвестный клиент"}"#,
            "Неизвестный клиент",
        ),
        (400, r#"{"error":"invalid_grant"}"#, "invalid_grant"),
        (200, r#"{}"#, "без токена"),
        (500, "not json", "500"),
    ];
    for (status, body, expected) in cases {
        let mut server = Server::new();
        server
            .mock("POST", "/oauth/authorize_device")
            .with_body(code_body())
            .create();
        server
            .mock("POST", "/oauth/token")
            .with_status(status)
            .with_body(body)
            .create();
        let store = MemoryStore::default();
        let flow = DeviceFlow::new(gitlab(&server), &store);
        let code = flow.start().unwrap();
        let error = flow.poll(&code).unwrap_err();
        let text = format!("{error:?} {error}");
        assert!(text.contains(expected), "{status} {body}: {text}");
        assert_eq!(store.get(&flow.provider().account()).unwrap(), None);
    }
}

#[test]
fn start_errors_and_configuration() {
    let mut server = Server::new();
    server
        .mock("POST", "/oauth/authorize_device")
        .with_status(401)
        .with_body("{}")
        .create();
    let store = MemoryStore::default();
    let flow = DeviceFlow::new(gitlab(&server), &store);
    assert!(matches!(flow.start(), Err(Error::Http(message)) if message.contains("401")));

    // Без client_id при сборке вход не настроен.
    if option_env!("PIXO_GITLAB_CLIENT_ID").is_none() {
        assert!(matches!(
            Provider::gitlab(None, None),
            Err(Error::NotConfigured("GitLab"))
        ));
    }
    if option_env!("PIXO_GITHUB_CLIENT_ID").is_none() {
        assert!(matches!(
            Provider::github(None, Some("")),
            Err(Error::NotConfigured("GitHub"))
        ));
    }
    let custom = Provider::gitlab(Some("https://git.pixo.example/"), Some("id")).unwrap();
    assert_eq!(custom.base_url, "https://git.pixo.example");
    assert_eq!(custom.account(), "git.pixo.example");
    assert_eq!(
        Provider::github(None, Some("id")).unwrap().account(),
        "github.com"
    );

    // Хостинг недоступен.
    let offline = Provider::gitlab(Some("http://127.0.0.1:9"), Some("id")).unwrap();
    assert!(matches!(
        DeviceFlow::new(offline, &store).start(),
        Err(Error::Http(_))
    ));
}

#[test]
fn errors_serialize_as_kind_and_text() {
    let error = Error::NotSignedIn("gitlab.com".into());
    assert_eq!(
        serde_json::to_string(&error).unwrap(),
        r#"{"kind":"not-signed-in","message":"Нет сохранённого входа для gitlab.com"}"#
    );
}
