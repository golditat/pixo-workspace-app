//! Вход через OAuth device flow (RFC 8628) на GitLab и GitHub. Токен сразу уходит в keychain
//! и наружу не возвращается.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::keychain::TokenStore;
use crate::secret::Secret;

const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HostKind {
    Gitlab,
    Github,
}

/// Хостинг и OAuth-приложение на нём.
#[derive(Debug, Clone)]
pub struct Provider {
    pub kind: HostKind,
    /// Адрес хостинга без `/` на конце: `https://gitlab.com` или свой GitLab.
    pub base_url: String,
    pub client_id: String,
    pub scopes: String,
}

impl Provider {
    /// GitLab. `client_id` — из `PIXO_GITLAB_CLIENT_ID` при сборке, если не передан явно.
    pub fn gitlab(base_url: Option<&str>, client_id: Option<&str>) -> Result<Self> {
        let client_id = client_id
            .map(str::to_owned)
            .or_else(|| option_env!("PIXO_GITLAB_CLIENT_ID").map(str::to_owned))
            .filter(|id| !id.is_empty())
            .ok_or(Error::NotConfigured("GitLab"))?;
        Ok(Self {
            kind: HostKind::Gitlab,
            base_url: base_url
                .unwrap_or("https://gitlab.com")
                .trim_end_matches('/')
                .to_owned(),
            client_id,
            // api — MR для импорта и изменений на утверждение (read_api этого не умеет),
            // write_repository — push.
            scopes: "api write_repository".into(),
        })
    }

    /// GitHub. `client_id` — из `PIXO_GITHUB_CLIENT_ID` при сборке, если не передан явно.
    pub fn github(base_url: Option<&str>, client_id: Option<&str>) -> Result<Self> {
        let client_id = client_id
            .map(str::to_owned)
            .or_else(|| option_env!("PIXO_GITHUB_CLIENT_ID").map(str::to_owned))
            .filter(|id| !id.is_empty())
            .ok_or(Error::NotConfigured("GitHub"))?;
        Ok(Self {
            kind: HostKind::Github,
            base_url: base_url
                .unwrap_or("https://github.com")
                .trim_end_matches('/')
                .to_owned(),
            client_id,
            scopes: "repo".into(),
        })
    }

    /// Хостинг без OAuth-приложения: вход токеном доступа, git и API работают так же
    /// (device flow без `client_id` недоступен).
    pub fn without_oauth(kind: HostKind, base_url: Option<&str>) -> Self {
        let default = match kind {
            HostKind::Gitlab => "https://gitlab.com",
            HostKind::Github => "https://github.com",
        };
        Self {
            kind,
            base_url: base_url.unwrap_or(default).trim_end_matches('/').to_owned(),
            client_id: String::new(),
            scopes: String::new(),
        }
    }

    /// Есть ли OAuth-приложение (device flow).
    pub fn has_oauth(&self) -> bool {
        !self.client_id.is_empty()
    }

    /// Учётная запись в keychain — хост без схемы: `gitlab.com`.
    pub fn account(&self) -> String {
        self.base_url
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .to_owned()
    }

    fn device_code_url(&self) -> String {
        match self.kind {
            HostKind::Gitlab => format!("{}/oauth/authorize_device", self.base_url),
            HostKind::Github => format!("{}/login/device/code", self.base_url),
        }
    }

    fn token_url(&self) -> String {
        match self.kind {
            HostKind::Gitlab => format!("{}/oauth/token", self.base_url),
            HostKind::Github => format!("{}/login/oauth/access_token", self.base_url),
        }
    }

    /// Имя пользователя для HTTPS-доступа к git с OAuth-токеном.
    pub fn git_username(&self) -> &'static str {
        match self.kind {
            HostKind::Gitlab => "oauth2",
            HostKind::Github => "x-access-token",
        }
    }
}

/// Код, который человек вводит на странице хостинга.
#[derive(Debug, Clone, Deserialize)]
pub struct DeviceCode {
    /// Код для опроса. Короткоживущий, в интерфейс не отдаётся.
    #[serde(rename = "device_code")]
    device_code: Secret,
    pub user_code: String,
    pub verification_uri: String,
    #[serde(default)]
    pub verification_uri_complete: Option<String>,
    pub expires_in: u64,
    #[serde(default = "default_interval")]
    pub interval: u64,
}

fn default_interval() -> u64 {
    5
}

/// Результат одного опроса.
#[derive(Debug, PartialEq, Eq)]
pub enum Poll {
    /// Человек ещё не подтвердил вход.
    Pending,
    /// Опрашиваем слишком часто — интервал увеличить на 5 с.
    SlowDown,
    /// Вход подтверждён, токен сохранён в keychain.
    SignedIn,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<Secret>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Device flow для одного хостинга.
pub struct DeviceFlow<'a> {
    provider: Provider,
    store: &'a dyn TokenStore,
    agent: ureq::Agent,
}

impl<'a> DeviceFlow<'a> {
    pub fn new(provider: Provider, store: &'a dyn TokenStore) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        Self {
            provider,
            store,
            agent,
        }
    }

    pub fn provider(&self) -> &Provider {
        &self.provider
    }

    /// Шаг 1: получить код для человека.
    pub fn start(&self) -> Result<DeviceCode> {
        if !self.provider.has_oauth() {
            return Err(Error::NotConfigured(match self.provider.kind {
                HostKind::Gitlab => "GitLab",
                HostKind::Github => "GitHub",
            }));
        }
        let mut response = self
            .agent
            .post(&self.provider.device_code_url())
            .header("Accept", "application/json")
            .send_form([
                ("client_id", self.provider.client_id.as_str()),
                ("scope", self.provider.scopes.as_str()),
            ])?;
        let status = response.status();
        if !status.is_success() {
            return Err(Error::Http(format!("{} при запросе кода входа", status.as_u16())));
        }
        Ok(response.body_mut().read_json::<DeviceCode>()?)
    }

    /// Шаг 2: один опрос. При успехе токен сохраняется в keychain.
    pub fn poll(&self, code: &DeviceCode) -> Result<Poll> {
        let mut response = self
            .agent
            .post(&self.provider.token_url())
            .header("Accept", "application/json")
            .send_form([
                ("client_id", self.provider.client_id.as_str()),
                ("device_code", code.device_code.expose()),
                ("grant_type", DEVICE_GRANT),
            ])?;
        let status = response.status();
        let body: TokenResponse = response
            .body_mut()
            .read_json()
            .map_err(|_| Error::Http(format!("{} при обмене кода на токен", status.as_u16())))?;
        if let Some(token) = body.access_token {
            self.store.set(&self.provider.account(), &token)?;
            return Ok(Poll::SignedIn);
        }
        match body.error.as_deref() {
            Some("authorization_pending") => Ok(Poll::Pending),
            Some("slow_down") => Ok(Poll::SlowDown),
            Some("access_denied") => Err(Error::AccessDenied),
            Some("expired_token") => Err(Error::Expired),
            Some(other) => Err(Error::Http(
                body.error_description.unwrap_or_else(|| other.to_owned()),
            )),
            None => Err(Error::Http(format!("{} без токена", status.as_u16()))),
        }
    }

    /// Шаг 2 целиком: опрашивать, пока человек не подтвердит вход или код не истечёт.
    /// `sleep` подменяется в тестах.
    pub fn wait(&self, code: &DeviceCode, mut sleep: impl FnMut(Duration)) -> Result<()> {
        let mut interval = code.interval.max(1);
        let mut waited = 0;
        while waited < code.expires_in {
            sleep(Duration::from_secs(interval));
            waited += interval;
            match self.poll(code)? {
                Poll::SignedIn => return Ok(()),
                Poll::SlowDown => interval += 5,
                Poll::Pending => {}
            }
        }
        Err(Error::Expired)
    }
}

/// Данные для HTTPS-доступа к git: имя и токен из keychain.
#[derive(Debug, Clone)]
pub struct GitCredentials {
    pub username: String,
    pub token: Secret,
}

impl GitCredentials {
    /// Токен из keychain для хостинга.
    pub fn from_store(provider: &Provider, store: &dyn TokenStore) -> Result<Self> {
        let account = provider.account();
        let token = store.get(&account)?.ok_or(Error::NotSignedIn(account))?;
        Ok(Self {
            username: provider.git_username().to_owned(),
            token,
        })
    }
}

/// Выйти: удалить токен хостинга из keychain.
pub fn sign_out(provider: &Provider, store: &dyn TokenStore) -> Result<()> {
    store.delete(&provider.account())
}

/// Есть ли сохранённый вход.
pub fn is_signed_in(provider: &Provider, store: &dyn TokenStore) -> Result<bool> {
    Ok(store.get(&provider.account())?.is_some())
}
