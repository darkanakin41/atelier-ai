use std::process::Command;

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
