use serde::Serialize;
use std::collections::HashMap;

/// Where connector secrets live: one keychain entry per (connector, name),
/// under this service. Values never cross back to the webview.
const SERVICE: &str = "Atelier MCP connectors";

pub(crate) trait SecretStore {
    fn get(&self, connector: &str, key: &str) -> Result<Option<String>, String>;
    fn set(&self, connector: &str, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, connector: &str, key: &str) -> Result<(), String>;
}

/// The OS keychain: Keychain on macOS, Credential Manager on Windows, the
/// Secret Service (GNOME Keyring, KWallet) on Linux.
pub(crate) struct Keychain;

fn entry(connector: &str, key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, &format!("{connector}/{key}")).map_err(|e| format!("Couldn't open the keychain: {e}"))
}

impl SecretStore for Keychain {
    fn get(&self, connector: &str, key: &str) -> Result<Option<String>, String> {
        match entry(connector, key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Couldn't read {key} of {connector} from the keychain: {e}")),
        }
    }

    fn set(&self, connector: &str, key: &str, value: &str) -> Result<(), String> {
        entry(connector, key)?
            .set_password(value)
            .map_err(|e| format!("Couldn't store {key} of {connector} in the keychain: {e}"))
    }

    fn delete(&self, connector: &str, key: &str) -> Result<(), String> {
        match entry(connector, key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Couldn't delete {key} of {connector} from the keychain: {e}")),
        }
    }
}

/// Where the target a secret was saved for is kept: beside the value, under a
/// name no env var or header name can take.
fn binding_key(key: &str) -> String {
    format!("{key}#target")
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SecretStatus {
    Missing,
    Stored,
    /// Stored for another command or URL, or before secrets were bound to one.
    Unbound,
}

/// Drops the old binding first, so a failed write never leaves the new value
/// bound to the old target.
pub(crate) fn store_secret(
    store: &dyn SecretStore,
    connector: &str,
    key: &str,
    value: &str,
    target: &str,
) -> Result<(), String> {
    store.delete(connector, &binding_key(key))?;
    store.set(connector, key, value)?;
    store.set(connector, &binding_key(key), target)
}

pub(crate) fn delete_secret(store: &dyn SecretStore, connector: &str, key: &str) -> Result<(), String> {
    store.delete(connector, key)?;
    store.delete(connector, &binding_key(key))
}

pub(crate) fn secret_status(store: &dyn SecretStore, connector: &str, key: &str, target: &str) -> Result<SecretStatus, String> {
    if store.get(connector, key)?.is_none() {
        return Ok(SecretStatus::Missing);
    }
    Ok(match store.get(connector, &binding_key(key))? {
        Some(bound) if bound == target => SecretStatus::Stored,
        _ => SecretStatus::Unbound,
    })
}

/// Every named secret of a connector, provided each was saved for `target`;
/// otherwise an error naming the first one the keychain doesn't hold or holds
/// for another target.
pub(crate) fn load_secrets(
    store: &dyn SecretStore,
    connector: &str,
    keys: &[String],
    target: &str,
) -> Result<HashMap<String, String>, String> {
    let mut values = HashMap::new();
    for key in keys {
        let Some(value) = store.get(connector, key)? else {
            return Err(format!("{key} of {connector} is not in the keychain. Edit the connector in Profiles to store it."));
        };
        match store.get(connector, &binding_key(key))? {
            Some(bound) if bound == target => {
                values.insert(key.clone(), value);
            }
            Some(_) => {
                return Err(format!(
                    "{key} of {connector} was saved for another command or URL than the one being installed. Edit {connector} in Profiles and enter {key} again."
                ))
            }
            None => {
                return Err(format!(
                    "{key} of {connector} was saved before Atelier tied secrets to their server. Edit {connector} in Profiles and enter {key} again."
                ))
            }
        }
    }
    Ok(values)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::RefCell;

    #[derive(Default)]
    pub(crate) struct MemoryStore(pub(crate) RefCell<HashMap<String, String>>);

    impl MemoryStore {
        pub(crate) fn with(entries: &[(&str, &str, &str)]) -> Self {
            let store = MemoryStore::default();
            for (connector, key, value) in entries {
                store.set(connector, key, value).unwrap();
            }
            store
        }
    }

    impl SecretStore for MemoryStore {
        fn get(&self, connector: &str, key: &str) -> Result<Option<String>, String> {
            Ok(self.0.borrow().get(&format!("{connector}/{key}")).cloned())
        }
        fn set(&self, connector: &str, key: &str, value: &str) -> Result<(), String> {
            self.0.borrow_mut().insert(format!("{connector}/{key}"), value.to_string());
            Ok(())
        }
        fn delete(&self, connector: &str, key: &str) -> Result<(), String> {
            self.0.borrow_mut().remove(&format!("{connector}/{key}"));
            Ok(())
        }
    }

    const TARGET: &str = "stdio-target";

    fn bound(entries: &[(&str, &str, &str)]) -> MemoryStore {
        let store = MemoryStore::default();
        for (connector, key, value) in entries {
            store_secret(&store, connector, key, value, TARGET).unwrap();
        }
        store
    }

    #[test]
    fn load_secrets_reads_every_key() {
        let store = bound(&[("github", "GITHUB_TOKEN", "ghp_x"), ("github", "OTHER", "y")]);
        let values = load_secrets(&store, "github", &["GITHUB_TOKEN".to_string()], TARGET).unwrap();
        assert_eq!(values.len(), 1);
        assert_eq!(values["GITHUB_TOKEN"], "ghp_x");
    }

    #[test]
    fn load_secrets_names_a_missing_key_without_any_value() {
        let store = bound(&[("github", "A", "secret-a")]);
        let err = load_secrets(&store, "github", &["A".to_string(), "B".to_string()], TARGET).unwrap_err();
        assert!(err.starts_with("B of github is not in the keychain"));
        assert!(!err.contains("secret-a"));
    }

    #[test]
    fn load_secrets_refuses_a_secret_saved_for_another_target() {
        let store = bound(&[("github", "A", "secret-a")]);
        let err = load_secrets(&store, "github", &["A".to_string()], "elsewhere").unwrap_err();
        assert!(err.contains("saved for another command or URL"));
        assert!(err.contains("enter A again"));
        assert!(!err.contains("secret-a"));
    }

    #[test]
    fn load_secrets_refuses_a_secret_saved_before_binding() {
        let store = MemoryStore::with(&[("github", "A", "secret-a")]);
        let err = load_secrets(&store, "github", &["A".to_string()], TARGET).unwrap_err();
        assert!(err.starts_with("A of github was saved before Atelier tied secrets to their server"));
    }

    #[test]
    fn secret_status_tells_stored_from_unbound_and_missing() {
        let store = bound(&[("github", "A", "secret-a")]);
        store.set("github", "LEGACY", "old").unwrap();
        assert_eq!(secret_status(&store, "github", "A", TARGET), Ok(SecretStatus::Stored));
        assert_eq!(secret_status(&store, "github", "A", "elsewhere"), Ok(SecretStatus::Unbound));
        assert_eq!(secret_status(&store, "github", "LEGACY", TARGET), Ok(SecretStatus::Unbound));
        assert_eq!(secret_status(&store, "github", "B", TARGET), Ok(SecretStatus::Missing));
    }

    #[test]
    fn storing_again_rebinds_and_deleting_drops_the_binding() {
        let store = bound(&[("github", "A", "secret-a")]);
        store_secret(&store, "github", "A", "secret-b", "elsewhere").unwrap();
        assert_eq!(load_secrets(&store, "github", &["A".to_string()], "elsewhere").unwrap()["A"], "secret-b");
        delete_secret(&store, "github", "A").unwrap();
        assert!(store.0.borrow().is_empty());
    }
}
