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
    #[error("Нет сети: {0}")]
    Offline(String),
    #[error("Путь вне рабочей копии: {0}")]
    BadPath(String),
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
        use git2::ErrorClass;
        match error.class() {
            // Хостинг недоступен: интерфейс покажет «Нет сети — работаем локально».
            ErrorClass::Net | ErrorClass::Http | ErrorClass::Ssl | ErrorClass::Ssh => {
                Error::Offline(error.message().to_owned())
            }
            _ => Error::Git(error.message().to_owned()),
        }
    }
}

impl Error {
    /// Машиночитаемый вид ошибки для интерфейса.
    pub fn kind(&self) -> &'static str {
        match self {
            Error::Git(_) => "git",
            Error::DirtyWorktree => "dirty-worktree",
            Error::NoUpstream => "no-upstream",
            Error::Offline(_) => "offline",
            Error::BadPath(_) => "bad-path",
            Error::NotConfigured(_) => "not-configured",
            Error::Http(_) => "http",
            Error::AccessDenied => "access-denied",
            Error::Expired => "expired",
            Error::NotSignedIn(_) => "not-signed-in",
            Error::Keychain(_) => "keychain",
            Error::Other(_) => "other",
        }
    }
}

impl From<ureq::Error> for Error {
    fn from(error: ureq::Error) -> Self {
        Error::Http(error.to_string())
    }
}

/// Для команд Tauri: в интерфейс уходит `{ kind, message }`.
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut state = serializer.serialize_struct("Error", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

pub type Result<T> = std::result::Result<T, Error>;
