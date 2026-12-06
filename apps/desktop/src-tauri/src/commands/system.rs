use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::process::Command;
use std::time::Duration;
use tauri::Manager;

#[derive(serde::Serialize)]
pub struct AppDiagnostics {
    version: String,
    commit_hash: String,
    os: String,
    os_version: String,
    arch: String,
    // A user's home directory sits inside this path on Windows/macOS, so it's
    // not scrubbed — this is a local diagnostics dump the user chooses to
    // copy/paste themselves, not something sent anywhere automatically, and
    // the raw path is what actually helps triage a "can't find my config"
    // report.
    config_dir: Option<String>,
}

// Everything the About tab's "Copy diagnostics" action needs (#396) — kept
// as one command rather than several so the frontend can't display a
// partially-stale mix of values from independent calls.
#[tauri::command]
pub fn get_app_diagnostics(app: tauri::AppHandle) -> AppDiagnostics {
    let os_info = os_info::get();
    AppDiagnostics {
        // The release build injects the tag into the Tauri config; Cargo.toml keeps a placeholder version.
        version: app.package_info().version.to_string(),
        commit_hash: env!("GIT_HASH").to_string(),
        os: os_info.os_type().to_string(),
        os_version: os_info.version().to_string(),
        arch: std::env::consts::ARCH.to_string(),
        config_dir: app
            .path()
            .app_config_dir()
            .ok()
            .map(|p| p.display().to_string()),
    }
}

#[cfg(target_os = "windows")]
fn hostname_command() -> Command {
    let mut cmd = Command::new("hostname");
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    cmd
}

#[cfg(not(target_os = "windows"))]
fn hostname_command() -> Command {
    Command::new("hostname")
}

fn hostname_blocking() -> String {
    hostname_command()
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

#[tauri::command]
pub async fn get_hostname() -> String {
    tauri::async_runtime::spawn_blocking(hostname_blocking)
        .await
        .unwrap_or_else(|_| "unknown".to_string())
}

// Dev-server detection only promotes a `localhost:PORT` match to a preview
// target once something is actually listening there — otherwise a
// ready-marker line quoting a URL that never bound (or bound to a different
// port) would still surface a preview toast. Short timeout: this runs inline
// on every detected match, on the UI's behalf.
#[tauri::command]
pub async fn is_port_listening(port: u16) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let timeout = Duration::from_millis(200);
        // A dev server bound only to ::1 (Node resolves "localhost" to the
        // IPv6 loopback first on modern Windows/Node) would otherwise never
        // be confirmed listening.
        let v4: SocketAddr = (Ipv4Addr::LOCALHOST, port).into();
        let v6: SocketAddr = (Ipv6Addr::LOCALHOST, port).into();
        TcpStream::connect_timeout(&v4, timeout).is_ok() || TcpStream::connect_timeout(&v6, timeout).is_ok()
    })
    .await
    .unwrap_or(false)
}
