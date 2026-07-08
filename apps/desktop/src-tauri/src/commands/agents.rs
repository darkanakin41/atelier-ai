use std::process::Command;

#[cfg(target_os = "windows")]
fn resolver_command(name: &str) -> Command {
    let mut cmd = Command::new("where");
    cmd.arg(name);
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    cmd
}

#[cfg(not(target_os = "windows"))]
fn resolver_command(name: &str) -> Command {
    let mut cmd = Command::new("which");
    cmd.arg(name);
    cmd
}

fn binary_resolves_blocking(name: &str) -> bool {
    resolver_command(name)
        .output()
        .is_ok_and(|output| output.status.success())
}

#[tauri::command]
pub async fn check_agent_binary(name: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || binary_resolves_blocking(&name))
        .await
        .unwrap_or(false)
}
