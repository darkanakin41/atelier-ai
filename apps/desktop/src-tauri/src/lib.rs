mod commands;
mod error;
pub use error::AppError;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            app.manage(commands::pty::PtyMap::default());
            app.manage(commands::watcher::WatcherMap::default());
            app.manage(commands::usage::UsageCache::default());
            app.manage(commands::status_watch::StatusWatcherMap::default());
            app.manage(commands::preview::PreviewState::default());
            app.manage(commands::session_title::TitleWatcherMap::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::pty::pty_start,
            commands::pty::pty_write,
            commands::pty::pty_resize,
            commands::pty::pty_kill,
            commands::agents::check_agent_binary,
            commands::system::get_hostname,
            commands::ssh::read_ssh_hosts,
            commands::ssh::remote_ls,
            commands::claude_account::read_local_claude_account,
            commands::claude_account::read_remote_claude_account,
            commands::usage::read_local_usage,
            commands::usage::read_remote_usage,
            commands::workspace_tools::read_run_config,
            commands::workspace_tools::read_npm_scripts,
            commands::workspace_tools::read_make_targets,
            commands::workspace_tools::read_remote_npm_scripts,
            commands::workspace_tools::read_remote_make_targets,
            commands::workspace_tools::read_git_status,
            commands::workspace_tools::read_remote_git_status,
            commands::fs::local_read_dir,
            commands::fs::remote_read_dir,
            commands::fs::local_read_file,
            commands::fs::remote_read_file,
            commands::fs::write_text_file,
            commands::fs::write_ticket_file,
            commands::watcher::start_git_watch,
            commands::watcher::stop_git_watch,
            commands::jetbrains::open_in_jetbrains,
            commands::skills::read_local_skills,
            commands::skills::read_local_skill_tree,
            commands::skills::write_local_skill_tree,
            commands::skills::read_remote_skills,
            commands::skills::read_remote_skill_tree,
            commands::skills::write_remote_skill_tree,
            commands::status_integration::ensure_status_integration,
            commands::status_integration::remove_status_integration,
            commands::status_watch::status_watch_start,
            commands::status_watch::status_watch_stop,
            commands::status_watch::status_watch_remote_start,
            commands::status_watch::status_watch_remote_stop,
            commands::session_title::session_title_watch_start,
            commands::session_title::session_title_watch_stop,
            commands::preview::preview_open,
            commands::preview::preview_resize,
            commands::preview::preview_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
