use crate::commands::remote_file::{resolve_local, resolve_remote, write_remote_file};
use crate::commands::ssh::{check_ssh_output, ssh_exec};
use crate::AppError;
use std::path::PathBuf;

pub const PLUGIN_FILENAME: &str = "atelier-status.js";

/// Describes one JS-plugin harness (e.g. OpenCode): where its plugin
/// directory lives (relative to $HOME) and which of its own event names
/// mean "done"/"blocked". The written file is exclusively Atelier's — other
/// files in the same directory are never touched.
#[derive(Debug, PartialEq, Eq)]
pub struct JsPluginConfig {
    pub plugin_dir_components: &'static [&'static str],
    pub done_event: &'static str,
    pub blocked_event: &'static str,
}

fn plugin_body(cfg: &JsPluginConfig) -> String {
    format!(
        "// Installed by Atelier — do not edit by hand.\n\
         export const AtelierStatus = async () => ({{\n\
         \x20\x20event: async ({{ event }}) => {{\n\
         \x20\x20\x20\x20const f = process.env.ATELIER_STATUS_FILE;\n\
         \x20\x20\x20\x20if (!f) return;\n\
         \x20\x20\x20\x20const fs = await import(\"node:fs\");\n\
         \x20\x20\x20\x20if (event.type === \"{done}\") fs.appendFileSync(f, JSON.stringify({{ ts: Date.now(), \"event\": \"done\" }}) + \"\\n\");\n\
         \x20\x20\x20\x20if (event.type === \"{blocked}\") fs.appendFileSync(f, JSON.stringify({{ ts: Date.now(), \"event\": \"blocked\" }}) + \"\\n\");\n\
         \x20\x20}},\n\
         }});\n",
        done = cfg.done_event,
        blocked = cfg.blocked_event,
    )
}

fn local_plugin_path(cfg: &JsPluginConfig) -> PathBuf {
    resolve_local(cfg.plugin_dir_components, Some(PLUGIN_FILENAME))
}

fn remote_plugin_path(cfg: &JsPluginConfig) -> String {
    resolve_remote(cfg.plugin_dir_components, Some(PLUGIN_FILENAME))
}

pub async fn install(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError> {
    let body = plugin_body(cfg);
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_plugin_path(cfg);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            std::fs::write(&path, body).map_err(AppError::io)
        }
        Some(host) => write_remote_file(&host, &remote_plugin_path(cfg), &body),
    })
    .await
    .map_err(AppError::io)?
}

pub async fn uninstall(cfg: &'static JsPluginConfig, host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_plugin_path(cfg);
            match std::fs::remove_file(&path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(AppError::io(e)),
            }
        }
        Some(host) => {
            let out = ssh_exec(&host, &format!("rm -f {}", remote_plugin_path(cfg)))
                .output()
                .map_err(AppError::io)?;
            check_ssh_output(&out).map_err(AppError::ssh)
        }
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_CFG: JsPluginConfig = JsPluginConfig {
        plugin_dir_components: &[".config", "opencode", "plugins"],
        done_event: "session.idle",
        blocked_event: "permission.asked",
    };

    #[test]
    fn plugin_body_wires_configured_events() {
        let body = plugin_body(&TEST_CFG);
        assert!(body.contains(r#"event.type === "session.idle""#));
        assert!(body.contains(r#"event.type === "permission.asked""#));
        assert!(body.contains("ATELIER_STATUS_FILE"));
        assert!(body.contains("\"event\": \"done\""));
        assert!(body.contains("\"event\": \"blocked\""));
    }

    #[test]
    fn remote_plugin_path_is_home_relative() {
        assert_eq!(
            remote_plugin_path(&TEST_CFG),
            "~/.config/opencode/plugins/atelier-status.js"
        );
    }

    #[test]
    fn local_plugin_path_ends_in_filename() {
        let path = local_plugin_path(&TEST_CFG);
        assert_eq!(path.file_name().unwrap(), PLUGIN_FILENAME);
    }

    // A `static` (not `const`) so `&NONEXISTENT` satisfies uninstall's `&'static`
    // bound. Components point at a subdir that cannot exist, so removal hits the
    // NotFound branch without touching any real install.
    static NONEXISTENT: JsPluginConfig = JsPluginConfig {
        plugin_dir_components: &[".config", "opencode-test-nonexistent-xyz", "plugins"],
        done_event: "session.idle",
        blocked_event: "permission.asked",
    };

    #[test]
    fn uninstall_local_missing_file_is_ok() {
        let result = tauri::async_runtime::block_on(uninstall(&NONEXISTENT, None));
        assert!(result.is_ok());
    }

    // A `static` (not `const`) so `&INSTALL_TARGET` satisfies install's
    // `&'static` bound. Points at a test-only subdir under the real home that
    // no real install uses, so writing here can't clobber a live plugin.
    static INSTALL_TARGET: JsPluginConfig = JsPluginConfig {
        plugin_dir_components: &[".config", "opencode-test-install-xyz", "plugins"],
        done_event: "session.idle",
        blocked_event: "permission.asked",
    };

    #[test]
    fn install_local_writes_plugin_body() {
        let result = tauri::async_runtime::block_on(install(&INSTALL_TARGET, None));
        assert!(result.is_ok());

        let path = local_plugin_path(&INSTALL_TARGET);
        let written = std::fs::read_to_string(&path).unwrap();
        assert_eq!(written, plugin_body(&INSTALL_TARGET));

        let dir = resolve_local(&[".config", "opencode-test-install-xyz"], None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
