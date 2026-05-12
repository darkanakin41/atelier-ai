mod jetbrains;
mod pty;
mod ssh;
mod workspace_tools;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(|app| {
            app.manage(pty::PtyMap::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pty::pty_start,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            ssh::read_ssh_hosts,
            ssh::remote_ls,
            workspace_tools::read_workspace_tools,
            workspace_tools::read_remote_workspace_tools,
            jetbrains::open_in_jetbrains,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
