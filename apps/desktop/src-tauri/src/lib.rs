mod commands;
mod error;
pub use error::AppError;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A re-invocation of this same binary as a hook subprocess (see
    // commands::status_hook_relay) — handle it and exit immediately instead
    // of starting the GUI.
    if let Some(code) = commands::status_hook_relay::handle_cli_args() {
        std::process::exit(code);
    }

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
            app.manage(commands::claude_accounts::AccountSwapLocks::default());
            app.manage(commands::status_watch::StatusWatcherMap::default());
            app.manage(commands::preview::PreviewState::default());
            app.manage(commands::preview::BrowserProcessState::default());
            app.manage(commands::scrollback::ScrollbackLocks::default());
            app.manage(commands::session_title::TitleWatcherMap::default());
            app.manage(commands::context_inspector::ContextWatcherMap::default());
            app.manage(commands::ssh::SshForwardMap::default());

            // WebView2 intercepts Ctrl+F/Ctrl+P/F3/etc. as native "browser accelerator
            // keys" (its own find-in-page, print, etc.) before they ever reach the DOM,
            // so no amount of JS preventDefault() stops them. Disable them app-wide so
            // our own in-app search (Terminal/CodeViewer) is the only Ctrl+F handler.
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.with_webview(|platform| {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
                    use windows::core::Interface;
                    unsafe {
                        if let Ok(core) = platform.controller().CoreWebView2() {
                            if let Ok(settings) = core.Settings() {
                                if let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() {
                                    let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
                                }
                            }
                        }
                    }
                });
            }

            // The window stays alive (just hidden) on close instead of quitting
            // the process — see on_window_event below — so a relay-launch
            // target machine's control socket keeps running even when
            // the window isn't open. The tray is the only way back in, and its
            // own "Quit" item is the sole path that actually terminates the app.
            let show_i = MenuItem::with_id(app, "show", "Show Atelier", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    // Quitting can mean killing in-flight agent sessions, so the
                    // actual decision (and any confirmation) lives in the
                    // frontend, same as the window's own close-confirm used to
                    // — this just asks it to run that flow.
                    "quit" => {
                        let _ = app.emit("tray://quit-requested", ());
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            // Scoped to "main" explicitly rather than relying on it being the
            // only window today — a future second window shouldn't silently
            // become un-closable.
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::pty::pty_start,
            commands::pty::pty_attach,
            commands::pty::pty_write,
            commands::pty::pty_resize,
            commands::pty::pty_kill,
            commands::agents::check_agent_binary,
            commands::system::get_hostname,
            commands::ssh::read_ssh_hosts,
            commands::ssh::remote_ls,
            commands::ssh::preview_ssh_forward_open,
            commands::ssh::preview_ssh_forward_close,
            commands::claude_account::read_local_claude_account,
            commands::claude_account::read_remote_claude_account,
            commands::claude_accounts::list_local_accounts,
            commands::claude_accounts::create_local_account,
            commands::claude_accounts::snapshot_local_account,
            commands::claude_accounts::delete_local_account,
            commands::claude_accounts::activate_local_account,
            commands::claude_accounts::list_remote_accounts,
            commands::claude_accounts::create_remote_account,
            commands::claude_accounts::snapshot_remote_account,
            commands::claude_accounts::delete_remote_account,
            commands::claude_accounts::activate_remote_account,
            commands::usage::read_local_usage,
            commands::usage::read_remote_usage,
            commands::rate_limits::read_local_rate_limits,
            commands::rate_limits::read_remote_rate_limits,
            commands::workspace_tools::read_run_config,
            commands::workspace_tools::read_npm_scripts,
            commands::workspace_tools::read_make_targets,
            commands::workspace_tools::read_remote_npm_scripts,
            commands::workspace_tools::read_remote_make_targets,
            commands::workspace_tools::read_git_status,
            commands::workspace_tools::read_remote_git_status,
            commands::workspace_tools::read_git_diff,
            commands::workspace_tools::read_remote_git_diff,
            commands::fs::local_read_dir,
            commands::fs::remote_read_dir,
            commands::fs::local_read_file,
            commands::fs::remote_read_file,
            commands::fs::write_text_file,
            commands::fs::write_binary_file,
            commands::fs::remote_write_text_file,
            commands::fs::write_atelier_file,
            commands::fs::write_atelier_binary_file,
            commands::fs::remote_write_atelier_binary_file,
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
            commands::context_inspector::read_session_context,
            commands::context_inspector::context_watch_start,
            commands::context_inspector::context_watch_stop,
            commands::preview::preview_open,
            commands::preview::preview_close,
            commands::preview::preview_navigate,
            commands::preview::preview_back,
            commands::preview::preview_forward,
            commands::preview::preview_reload,
            commands::preview::preview_grab_set_armed,
            commands::preview::detect_edge_path,
            commands::scrollback::scrollback_read,
            commands::scrollback::scrollback_clear,
            commands::pi_session::discover_pi_session,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
