use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::process::Command;
use std::time::Duration;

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
