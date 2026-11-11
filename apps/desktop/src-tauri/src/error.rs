//! Ошибки git-слоя и входа. Ни одна не содержит токен.

use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("git: {0}")]
    Git(String),
    #[error("Есть незакоммиченные изменения — сначала коммит")]
    DirtyWorktree,
    #[error("Нет ветки origin/main — сначала fetch")]
    NoUpstream,
    #[error("Вход не настроен: нет client_id для {0}")]
    NotConfigured(&'static str),
    #[error("Хостинг ответил ошибкой: {0}")]
    Http(String),
    #[error("Вход отклонён пользователем")]
    AccessDenied,
    #[error("Код входа истёк — начните заново")]
    Expired,
    #[error("Нет сохранённого входа для {0}")]
    NotSignedIn(String),
    #[error("keychain: {0}")]
    Keychain(String),
    #[error("{0}")]
    Other(String),
}

impl From<git2::Error> for Error {
    fn from(error: git2::Error) -> Self {
        Error::Git(error.message().to_owned())
    }
}

impl From<ureq::Error> for Error {
    fn from(error: ureq::Error) -> Self {
        Error::Http(error.to_string())
    }
}

/// Для команд Tauri: в интерфейс уходит текст ошибки.
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
