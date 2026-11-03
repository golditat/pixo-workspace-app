//! Хранилище токенов: keychain ОС (macOS Keychain, Windows Credential Manager, Secret Service).

use std::collections::HashMap;
use std::sync::Mutex;

use crate::error::{Error, Result};
use crate::secret::Secret;

/// Имя сервиса в keychain.
pub const SERVICE: &str = "pro.pixo.workspace";

/// Где лежат токены. Ключ — учётная запись вида `gitlab.com`.
pub trait TokenStore: Send + Sync {
    fn get(&self, account: &str) -> Result<Option<Secret>>;
    fn set(&self, account: &str, token: &Secret) -> Result<()>;
    fn delete(&self, account: &str) -> Result<()>;
}

/// Keychain операционной системы.
pub struct KeyringStore {
    service: String,
}

impl KeyringStore {
    pub fn new() -> Self {
        Self::with_service(SERVICE)
    }

    pub fn with_service(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, account: &str) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.service, account).map_err(keychain_error)
    }
}

impl Default for KeyringStore {
    fn default() -> Self {
        Self::new()
    }
}

/// Текст ошибки keychain без подробностей платформы — в них не должно быть ничего секретного,
/// но и пользователю они ничего не скажут.
fn keychain_error(error: keyring::Error) -> Error {
    Error::Keychain(match error {
        keyring::Error::NoStorageAccess(_) => "нет доступа к keychain".into(),
        keyring::Error::PlatformFailure(_) => "keychain ОС вернул ошибку".into(),
        other => other.to_string(),
    })
}

impl TokenStore for KeyringStore {
    fn get(&self, account: &str) -> Result<Option<Secret>> {
        match self.entry(account)?.get_password() {
            Ok(token) => Ok(Some(Secret::new(token))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(keychain_error(error)),
        }
    }

    fn set(&self, account: &str, token: &Secret) -> Result<()> {
        self.entry(account)?
            .set_password(token.expose())
            .map_err(keychain_error)
    }

    fn delete(&self, account: &str) -> Result<()> {
        match self.entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(keychain_error(error)),
        }
    }
}

/// Хранилище в памяти — для тестов. Ничего не пишет на диск.
#[derive(Default)]
pub struct MemoryStore {
    tokens: Mutex<HashMap<String, Secret>>,
}

impl MemoryStore {
    fn tokens(&self) -> std::sync::MutexGuard<'_, HashMap<String, Secret>> {
        self.tokens
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl TokenStore for MemoryStore {
    fn get(&self, account: &str) -> Result<Option<Secret>> {
        Ok(self.tokens().get(account).cloned())
    }

    fn set(&self, account: &str, token: &Secret) -> Result<()> {
        self.tokens().insert(account.to_owned(), token.clone());
        Ok(())
    }

    fn delete(&self, account: &str) -> Result<()> {
        self.tokens().remove(account);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip() {
        let store = MemoryStore::default();
        assert_eq!(store.get("gitlab.com").unwrap(), None);
        store.set("gitlab.com", &Secret::new("t1")).unwrap();
        assert_eq!(store.get("gitlab.com").unwrap(), Some(Secret::new("t1")));
        store.delete("gitlab.com").unwrap();
        store.delete("gitlab.com").unwrap();
        assert_eq!(store.get("gitlab.com").unwrap(), None);
    }

    /// Настоящий keychain есть не на всех машинах CI, поэтому тест запускается вручную:
    /// `cargo test -- --ignored keyring_store`.
    #[test]
    #[ignore]
    fn keyring_store_roundtrip() {
        let store = KeyringStore::with_service("pro.pixo.workspace.test");
        store.set("test-account", &Secret::new("t2")).unwrap();
        assert_eq!(store.get("test-account").unwrap(), Some(Secret::new("t2")));
        store.delete("test-account").unwrap();
        assert_eq!(store.get("test-account").unwrap(), None);
    }
}
