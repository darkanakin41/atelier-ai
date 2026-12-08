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

/// Every named secret of a connector, or an error naming the first one the
/// keychain doesn't hold.
pub(crate) fn load_secrets(
    store: &dyn SecretStore,
    connector: &str,
    keys: &[String],
) -> Result<HashMap<String, String>, String> {
    let mut values = HashMap::new();
    for key in keys {
        match store.get(connector, key)? {
            Some(value) => {
                values.insert(key.clone(), value);
            }
            None => {
                return Err(format!(
                    "{key} of {connector} is not in the keychain. Edit the connector in Profiles to store it."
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

    #[test]
    fn load_secrets_reads_every_key() {
        let store = MemoryStore::with(&[("github", "GITHUB_TOKEN", "ghp_x"), ("github", "OTHER", "y")]);
        let values = load_secrets(&store, "github", &["GITHUB_TOKEN".to_string()]).unwrap();
        assert_eq!(values.len(), 1);
        assert_eq!(values["GITHUB_TOKEN"], "ghp_x");
    }

    #[test]
    fn load_secrets_names_a_missing_key_without_any_value() {
        let store = MemoryStore::with(&[("github", "A", "secret-a")]);
        let err = load_secrets(&store, "github", &["A".to_string(), "B".to_string()]).unwrap_err();
        assert!(err.starts_with("B of github is not in the keychain"));
        assert!(!err.contains("secret-a"));
    }
}
