//! API хостинга: открыть MR в GitLab или PR в GitHub из ветки, которую приложение уже отправило.
//! Нужен для импорта (M8) и для изменений, уходящих на утверждение.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::auth::{HostKind, Provider};
use crate::error::{Error, Result};
use crate::secret::Secret;

/// Что открыть: ветка с изменениями → `main`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequestDraft {
    pub source: String,
    pub target: String,
    pub title: String,
    pub description: String,
}

/// Открытый MR/PR.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    pub url: String,
    pub number: u64,
}

/// `group/project` из адреса репозитория: `https://gitlab.com/pixo_pro/knowledge.git`,
/// `git@gitlab.com:pixo_pro/knowledge.git`, с подгруппами GitLab.
pub fn project_path(remote: &str) -> Result<String> {
    let rest = if let Some(rest) = remote.strip_prefix("git@") {
        rest.split_once(':').map(|(_, path)| path)
    } else {
        remote
            .split_once("://")
            .and_then(|(_, rest)| rest.split_once('/'))
            .map(|(_, path)| path)
    };
    let path = rest
        .map(|p| p.trim_end_matches('/').trim_end_matches(".git"))
        .filter(|p| p.contains('/') && !p.starts_with('/'))
        .ok_or_else(|| Error::Other(format!("Не понять проект по адресу {remote}")))?;
    Ok(path.to_owned())
}

/// Адрес API хостинга.
pub fn api_base(provider: &Provider) -> String {
    match provider.kind {
        HostKind::Gitlab => format!("{}/api/v4", provider.base_url),
        HostKind::Github if provider.base_url == "https://github.com" => "https://api.github.com".into(),
        HostKind::Github => format!("{}/api/v3", provider.base_url),
    }
}

#[derive(Deserialize)]
struct GitlabMr {
    iid: u64,
    web_url: String,
}

#[derive(Deserialize)]
struct GithubPr {
    number: u64,
    html_url: String,
}

/// Открыть MR (GitLab) или PR (GitHub). `api` — адрес API (в тестах — локальный сервер).
pub fn open_merge_request(
    kind: HostKind,
    api: &str,
    token: &Secret,
    project: &str,
    draft: &MergeRequestDraft,
) -> Result<MergeRequest> {
    let agent: ureq::Agent = api_agent();
    let mut response = match kind {
        HostKind::Gitlab => {
            let encoded = project.replace('/', "%2F");
            agent
                .post(&format!("{api}/projects/{encoded}/merge_requests"))
                .header("Authorization", &format!("Bearer {}", token.expose()))
                .send_json(serde_json::json!({
                    "source_branch": draft.source,
                    "target_branch": draft.target,
                    "title": draft.title,
                    "description": draft.description,
                    "remove_source_branch": true,
                }))?
        }
        HostKind::Github => agent
            .post(&format!("{api}/repos/{project}/pulls"))
            .header("Authorization", &format!("Bearer {}", token.expose()))
            .header("Accept", "application/vnd.github+json")
            .send_json(serde_json::json!({
                "head": draft.source,
                "base": draft.target,
                "title": draft.title,
                "body": draft.description,
            }))?,
    };
    let status = response.status();
    if !status.is_success() {
        // Тело ответа без токена: хостинг его не возвращает, а заголовки мы не пишем.
        let text = response.body_mut().read_to_string().unwrap_or_default();
        let short: String = text.chars().take(300).collect();
        return Err(Error::Http(format!(
            "{} при открытии MR: {short}",
            status.as_u16()
        )));
    }
    match kind {
        HostKind::Gitlab => {
            let mr: GitlabMr = response.body_mut().read_json()?;
            Ok(MergeRequest {
                url: mr.web_url,
                number: mr.iid,
            })
        }
        HostKind::Github => {
            let pr: GithubPr = response.body_mut().read_json()?;
            Ok(MergeRequest {
                url: pr.html_url,
                number: pr.number,
            })
        }
    }
}

/// Кто вошёл: логин, имя и почта для подписи коммитов.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostingUser {
    pub login: String,
    pub name: String,
    pub email: String,
}

/// Проект, доступный человеку, — для выбора репозитория данных при подключении.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostingProject {
    pub path: String,
    pub name: String,
    pub url: String,
}

/// Текущий пользователь по токену. GitLab отдаёт почту для коммитов (`commit_email`) или основную.
pub fn current_user(api: &str, token: &Secret) -> Result<HostingUser> {
    let user = gitlab_call(api, token, "GET", "/user", None)?;
    let text = |key: &str| user[key].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
    let login = text("username").ok_or_else(|| Error::Http("хостинг не вернул логин".into()))?;
    Ok(HostingUser {
        name: text("name").unwrap_or_else(|| login.clone()),
        email: text("commit_email")
            .or_else(|| text("public_email"))
            .or_else(|| text("email"))
            .unwrap_or_else(|| format!("{login}@users.noreply.gitlab.com")),
        login,
    })
}

/// Проекты, где человек участник; `search` — по имени.
pub fn member_projects(api: &str, token: &Secret, search: &str) -> Result<Vec<HostingProject>> {
    let query: String = search
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
        .collect::<String>()
        .replace(' ', "%20");
    let endpoint =
        format!("/projects?membership=true&simple=true&order_by=last_activity_at&per_page=50&search={query}");
    let list = gitlab_call(api, token, "GET", &endpoint, None)?;
    Ok(list
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|p| {
                    Some(HostingProject {
                        path: p["path_with_namespace"].as_str()?.to_owned(),
                        name: p["name"].as_str()?.to_owned(),
                        url: p["http_url_to_repo"].as_str()?.to_owned(),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Можно ли вызвать этот адрес API от имени человека: читать — проекты и пользователей,
/// менять — только свой проект. Защита на случай, если в интерфейс попадёт чужой код.
pub fn allowed_endpoint(method: &str, endpoint: &str, own_project: &str) -> bool {
    if endpoint.contains("..") || !endpoint.starts_with('/') {
        return false;
    }
    let own = format!("/projects/{}/", own_project.replace('/', "%2F"));
    let own_exact = format!("/projects/{}", own_project.replace('/', "%2F"));
    match method {
        "GET" => endpoint.starts_with("/projects/") || endpoint.starts_with("/users?username="),
        "POST" | "PUT" => endpoint.starts_with(&own) || endpoint == own_exact,
        _ => false,
    }
}

/// Вызов API GitLab: ответ — JSON как есть. Ошибка хостинга — `Error::Http` со статусом.
/// HTTP-клиент для API хостинга. Свой User-Agent обязателен: gitlab.com за Cloudflare,
/// дефолтный `ureq/…` считает ботом и отдаёт челлендж «Just a moment…» вместо JSON.
pub fn api_agent() -> ureq::Agent {
    let version = env!("CARGO_PKG_VERSION");
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)))
        .user_agent(format!(
            "PixoWorkspace/{version} (+https://github.com/golditat/pixo-workspace-app)"
        ))
        .build()
        .into()
}

/// Вызов API GitLab: ответ — JSON как есть. Ошибка хостинга — `Error::Http` со статусом.
pub fn gitlab_call(
    api: &str,
    token: &Secret,
    method: &str,
    endpoint: &str,
    body: Option<&serde_json::Value>,
) -> Result<serde_json::Value> {
    let agent: ureq::Agent = api_agent();
    let url = format!("{api}{endpoint}");
    let auth = format!("Bearer {}", token.expose());
    let mut response = match (method, body) {
        ("GET", _) => agent.get(&url).header("Authorization", &auth).call()?,
        ("POST", Some(body)) => agent.post(&url).header("Authorization", &auth).send_json(body)?,
        ("POST", None) => agent.post(&url).header("Authorization", &auth).send_empty()?,
        ("PUT", Some(body)) => agent.put(&url).header("Authorization", &auth).send_json(body)?,
        ("PUT", None) => agent.put(&url).header("Authorization", &auth).send_empty()?,
        _ => return Err(Error::Other(format!("Метод {method} не поддерживается"))),
    };
    let status = response.status();
    let text = response.body_mut().read_to_string().unwrap_or_default();
    if !status.is_success() {
        let short: String = text.chars().take(300).collect();
        return Err(Error::Http(format!("{} {endpoint}: {short}", status.as_u16())));
    }
    if text.trim().is_empty() {
        return Ok(serde_json::Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| Error::Http(format!("ответ не JSON: {e}")))
}
