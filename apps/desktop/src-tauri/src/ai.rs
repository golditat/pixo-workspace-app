//! Claude API для вкладки «Спросить» (M5). Ключ — только в keychain и в заголовке запроса: в
//! интерфейс он не выходит. Интерфейс (официальный SDK) шлёт запрос через [`send`], а сюда можно
//! только `POST /v1/messages`. Журнал запросов — без текста: модель, пути фрагментов, объём.

use std::io::Write;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::secret::Secret;

/// Учётная запись ключа в keychain (сервис — как у токенов хостинга).
pub const ACCOUNT: &str = "api.anthropic.com";
/// Адрес API.
pub const API: &str = "https://api.anthropic.com";

/// Заголовки SDK, которые уходят дальше; ключ ставим сами, остальное отбрасываем.
const FORWARDED: [&str; 4] = ["anthropic-version", "anthropic-beta", "content-type", "accept"];
/// Заголовки ответа, нужные SDK (повторы, ошибки, id запроса).
const RETURNED: [&str; 4] = ["content-type", "request-id", "retry-after", "x-should-retry"];

/// Разрешённый запрос: только создание сообщения (бета-вызовы SDK добавляют `?beta=true`).
pub fn allowed(method: &str, path: &str) -> bool {
    method.eq_ignore_ascii_case("POST") && (path == "/v1/messages" || path == "/v1/messages?beta=true")
}

/// Ответ API как есть — SDK разберёт его сам.
#[derive(Debug, Serialize)]
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        // Ответ с размышлением модели может идти минуты.
        .timeout_global(Some(Duration::from_secs(600)))
        .build()
        .into()
}

/// Отправить запрос SDK с ключом из keychain. `base` — адрес API (в тестах — локальный сервер).
pub fn send(base: &str, key: &Secret, path: &str, headers: &[(String, String)], body: &str) -> Result<Reply> {
    if !allowed("POST", path) {
        return Err(Error::Other(format!("Запрос к Claude API {path} не разрешён")));
    }
    let mut request = agent()
        .post(&format!("{base}{path}"))
        .header("x-api-key", key.expose());
    for (name, value) in headers {
        if FORWARDED.contains(&name.to_ascii_lowercase().as_str()) {
            request = request.header(name, value);
        }
    }
    let mut response = request.send(body).map_err(network)?;
    let status = response.status().as_u16();
    let headers = RETURNED
        .iter()
        .filter_map(|name| {
            let value = response.headers().get(*name)?.to_str().ok()?;
            Some(((*name).to_owned(), value.to_owned()))
        })
        .collect();
    let body = response.body_mut().read_to_string().map_err(network)?;
    Ok(Reply {
        status,
        headers,
        body,
    })
}

/// Проверить ключ, ничего не тратя: список моделей. 401 — ключ не подошёл.
pub fn check_key(base: &str, key: &Secret) -> Result<()> {
    let response = agent()
        .get(&format!("{base}/v1/models?limit=1"))
        .header("x-api-key", key.expose())
        .header("anthropic-version", "2023-06-01")
        .call()
        .map_err(network)?;
    match response.status().as_u16() {
        200..=299 => Ok(()),
        401 | 403 => Err(Error::Other("Ключ Claude API не подошёл".into())),
        status => Err(Error::Http(format!("Claude API ответил {status}"))),
    }
}

fn network(error: ureq::Error) -> Error {
    match error {
        ureq::Error::Io(_)
        | ureq::Error::HostNotFound
        | ureq::Error::ConnectionFailed
        | ureq::Error::Timeout(_) => Error::Offline(error.to_string()),
        other => Error::from(other),
    }
}

/// Строка журнала: что ушло и сколько, без текста вопроса, фрагментов и ответа (НФТ «Безопасность»).
pub fn log_entry(request: &str, reply: Option<&Reply>, time: u64) -> Value {
    let body: Value = serde_json::from_str(request).unwrap_or(Value::Null);
    let mut sources = Vec::new();
    let mut chars = 0usize;
    let blocks = body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|m| m["content"].as_array().cloned().unwrap_or_default());
    for block in blocks {
        match block["type"].as_str() {
            Some("search_result") => {
                if let Some(source) = block["source"].as_str() {
                    sources.push(source.to_owned());
                }
                for part in block["content"].as_array().into_iter().flatten() {
                    chars += part["text"].as_str().map_or(0, |t| t.chars().count());
                }
            }
            Some("text") => chars += block["text"].as_str().map_or(0, |t| t.chars().count()),
            _ => {}
        }
    }
    let usage = reply
        .and_then(|r| serde_json::from_str::<Value>(&r.body).ok())
        .map(|v| v["usage"].clone())
        .unwrap_or(Value::Null);
    serde_json::json!({
        "time": time,
        "model": body["model"],
        "sources": sources,
        "chars": chars,
        "status": reply.map(|r| r.status),
        "input_tokens": usage["input_tokens"],
        "output_tokens": usage["output_tokens"],
    })
}

/// Дописать строку в журнал `ai-requests.log`. Ошибка записи журнала запрос не ломает.
pub fn append_log(dir: &Path, entry: &Value) {
    let _ = std::fs::create_dir_all(dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("ai-requests.log"))
    {
        let _ = writeln!(file, "{entry}");
    }
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
