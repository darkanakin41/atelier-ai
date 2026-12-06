//! Updates from the manifest each GitHub release carries, `latest.json`. The updater plugin installs a bundle only when
//! its signature matches the public key in tauri.conf.json. See docs/releasing.md.

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct AvailableUpdate {
    version: String,
    notes: Option<String>,
    /// False for a build the updater cannot replace, such as a .deb: the frontend links to the releases instead.
    installable: bool,
}

#[derive(Clone, Serialize)]
pub struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
}

/// The updater replaces an AppImage on Linux, never a package that dpkg owns.
fn installs_itself(appimage: bool) -> bool {
    !cfg!(target_os = "linux") || appimage
}

fn installs_itself_from_env() -> bool {
    installs_itself(std::env::var_os("APPIMAGE").is_some())
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<AvailableUpdate>, String> {
    // Dev builds stay off the network, and their version means nothing to the releases.
    if cfg!(debug_assertions) {
        return Err("Debug builds do not check for updates".into());
    }
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    Ok(update.map(|update| AvailableUpdate {
        version: update.version,
        notes: update.body,
        installable: installs_itself_from_env(),
    }))
}

/// Downloads the newest release, installs it once its signature matches, and restarts into it.
#[tauri::command]
pub async fn install_update(app: AppHandle, progress: Channel<UpdateProgress>) -> Result<(), String> {
    if cfg!(debug_assertions) || !installs_itself_from_env() {
        return Err("This installation cannot update itself".into());
    }
    let exiting = app.clone();
    let Some(update) = app
        .updater_builder()
        .on_before_exit(move || {
            exiting.cleanup_before_exit();
            crate::flush_before_exit(&exiting);
        })
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
    else {
        return Err("No update is available".into());
    };
    let mut downloaded = 0;
    update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                // A closed channel only loses the progress, not the update.
                let _ = progress.send(UpdateProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_appimage_installs_itself_on_linux() {
        assert!(installs_itself(true));
        assert_eq!(installs_itself(false), !cfg!(target_os = "linux"));
    }
}
