mod commands;
mod error;
pub use error::AppError;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};
use tauri_plugin_store::StoreExt;

pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

// DSN is baked in at build time (Sentry DSNs are not secret) via the SENTRY_DSN
// env var. Left unset, the app just runs without Sentry.
fn resolved_sentry_dsn(raw: Option<&str>) -> Option<&str> {
    raw.filter(|dsn| !dsn.is_empty())
}

// Strips an exception's free-text value — the panic integration's only
// free-text field (it never sets `event.message`) — keeping the exception
// type and stacktrace, which are enough to group and locate an issue without
// sending whatever a panic message interpolated (a path, SSH stderr, etc.).
// Doesn't touch `event.message`: that's report()'s code-only text (error.rs),
// the one piece of context intentionally kept for a capture_message event.
fn strip_free_text(mut event: sentry::protocol::Event<'static>) -> Option<sentry::protocol::Event<'static>> {
    for exception in event.exception.iter_mut() {
        exception.value = None;
    }
    Some(event)
}

// The removed chat pane mode persisted its history to this tauri-plugin-store
// file (resolved against the app data dir); nothing reads it any more.
fn remove_orphaned_chat_store(app_data_dir: &std::path::Path) {
    let _ = std::fs::remove_file(app_data_dir.join("chat-messages.json"));
}

// Also run by the updater, which on Windows ends the process itself to start the installer, without a RunEvent::Exit.
pub(crate) fn flush_before_exit(app_handle: &tauri::AppHandle) {
    app_handle.state::<commands::project_check::ProjectChecks>().stop_all_and_wait();
    app_handle
        .state::<commands::scrollback::ScrollbackLocks>()
        .flush_all_blocking();
    if let Some(client) = sentry::Hub::current().client() {
        client.close(Some(std::time::Duration::from_secs(2)));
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        // A new page has none of the old one's panes: without this their sessions
        // would wait for them.
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(ptys) = webview.try_state::<commands::pty::PtyMap>() {
                    ptys.detach_all();
                }
                // Nobody is left to receive their results.
                if let Some(checks) = webview.try_state::<commands::project_check::ProjectChecks>() {
                    checks.stop_all();
                }
            }
        })
        .setup(|app| {
            // Sentry is opt-in (Settings → General → Privacy, @/store/settings.ts's
            // `telemetryEnabled`) — read the same settings.json the frontend
            // already owns rather than inventing a second config surface. Only
            // read once at startup: toggling the setting takes effect immediately
            // on the React side, but the native side needs a restart to pick it
            // up (see the toggle's caption in SettingsScreen.tsx). The returned
            // guard is kept alive for the app's lifetime via app.manage so it
            // isn't dropped (and silently stop reporting) at the end of this
            // closure — actual flushing happens on RunEvent::Exit below.
            let telemetry_enabled = app
                .store("settings.json")
                .ok()
                .and_then(|store| store.get("settings"))
                .and_then(|settings| settings.get("telemetryEnabled").cloned())
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if telemetry_enabled {
                if let Some(dsn) = resolved_sentry_dsn(option_env!("SENTRY_DSN")) {
                    let mut options = sentry::ClientOptions::default();
                    options.release = sentry::release_name!();
                    // sentry-contexts would otherwise fill this with the machine's
                    // hostname, which on a personal machine is often the user's name.
                    options.server_name = Some("".into());
                    // Gives capture_message calls (error.rs's report()) a stack
                    // trace/source location without sending any message text.
                    options.attach_stacktrace = true;
                    // Unlike report()'s capture_message calls, a panic's own
                    // message isn't scrubbed of user data (a path or SSH stderr
                    // interpolated into a .expect(...) message, say) — strip it
                    // here, keeping the exception type and stacktrace.
                    options.before_send = Some(std::sync::Arc::new(strip_free_text));
                    app.manage(sentry::init((dsn, options)));
                }
            }

            app.manage(commands::pty::PtyMap::default());
            if let Ok(dir) = app.path().app_data_dir() {
                remove_orphaned_chat_store(&dir);
            }
            app.manage(commands::project_check::ProjectChecks::default());
            app.manage(commands::process_tree::SharedSystem::default());
            app.manage(commands::watcher::WatcherMap::default());
            app.manage(commands::file_watch::FileWatcherMap::default());
            app.manage(commands::usage::UsageCache::default());
            app.manage(commands::session_stats::SessionStatsCache::default());
            app.manage(commands::status_watch::StatusWatcherMap::default());
            app.manage(commands::remote_watch::RemoteWatchMap::default());
            app.manage(commands::preview::PreviewState::default());
            app.manage(commands::preview::BrowserProcessState::default());
            app.manage(commands::scrollback::ScrollbackLocks::default());
            app.manage(commands::session_title::TitleWatcherMap::default());
            app.manage(commands::ssh::SshForwardMap::default());
            commands::ssh::init_ssh_host_registry(app.handle());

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

            let tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                // Quitting can mean killing in-flight agent sessions, so the
                // actual decision (and any confirmation) lives in the
                // frontend, same as the window's own close-confirm used to
                // — this just asks it to run that flow. The per-session menu
                // items (added dynamically by commands::tray::update_tray_attention_state)
                // are handled the same way.
                .on_menu_event(|app, event| commands::tray::handle_menu_event(app, event.id().as_ref()))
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
            app.manage(commands::tray::TrayHandle(tray));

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
            commands::pty::pty_detach,
            commands::pty::pty_ack,
            commands::pty::pty_write,
            commands::pty::pty_resize,
            commands::pty::pty_kill,
            commands::process_tree::pty_background_children_batch,
            commands::agents::check_agent_binary,
            commands::agents::detect_machine_agents,
            commands::agent_sync::run_agent_sync_step,
            commands::agent_sync::set_claude_auto_updater,
            commands::connectors::read_machine_connectors,
            commands::connectors::run_connector_sync_step,
            commands::connectors::remove_connector,
            commands::connectors::set_connector_secret,
            commands::connectors::delete_connector_secret,
            commands::connectors::connector_secrets_status,
            commands::system::get_hostname,
            commands::system::is_port_listening,
            commands::system::get_app_diagnostics,
            commands::updates::check_update,
            commands::updates::install_update,
            commands::ssh::read_ssh_hosts,
            commands::ssh::remote_ls,
            commands::ssh::preview_ssh_forward_open,
            commands::ssh::preview_ssh_forward_close,
            commands::ssh::validate_ssh_identity_file,
            commands::ssh_connection_test::test_ssh_connection,
            commands::claude_account::read_local_claude_account,
            commands::claude_account::read_remote_claude_account,
            commands::usage::read_local_usage,
            commands::usage::read_remote_usage,
            commands::session_stats::read_local_session_stats,
            commands::session_stats::read_remote_session_stats,
            commands::session_stats::forget_session_stats,
            commands::rate_limits::read_local_rate_limits,
            commands::rate_limits::read_remote_rate_limits,
            commands::project_check::run_project_check,
            commands::project_check::stop_project_check,
            commands::project_check::read_work_state,
            commands::run_config::read_run_config,
            commands::run_config::read_npm_scripts,
            commands::run_config::read_remote_npm_scripts,
            commands::git_status::read_git_status,
            commands::git_status::read_remote_git_status,
            commands::git_status::read_git_repo_info,
            commands::git_status::read_remote_git_repo_info,
            commands::git_status::list_workspace_files,
            commands::git_status::list_remote_workspace_files,
            commands::git_diff::read_git_diff,
            commands::git_diff::read_remote_git_diff,
            commands::branch_base::read_branch_base,
            commands::branch_base::read_remote_branch_base,
            commands::branch_base::set_branch_base,
            commands::branch_base::set_remote_branch_base,
            commands::finish_worktree::read_finish_state,
            commands::finish_worktree::read_remote_finish_state,
            commands::finish_worktree::read_ignored_files,
            commands::finish_worktree::read_remote_ignored_files,
            commands::finish_worktree::clean_up_worktree,
            commands::finish_worktree::clean_up_remote_worktree,
            commands::shared_changes::read_shared_changes,
            commands::shared_changes::read_remote_shared_changes,
            commands::git_commit_ops::stage_git_file,
            commands::git_commit_ops::unstage_git_file,
            commands::git_commit_ops::stage_remote_git_file,
            commands::git_commit_ops::unstage_remote_git_file,
            commands::git_commit_ops::commit_git_changes,
            commands::git_commit_ops::commit_remote_git_changes,
            commands::git_commit_ops::stage_all_git_changes,
            commands::git_commit_ops::stage_all_remote_git_changes,
            commands::git_commit_ops::unstage_all_git_changes,
            commands::git_commit_ops::unstage_all_remote_git_changes,
            commands::git_commit_ops::discard_git_file,
            commands::git_commit_ops::discard_remote_git_file,
            commands::git_stash::list_git_stashes,
            commands::git_stash::list_remote_git_stashes,
            commands::git_stash::create_git_stash,
            commands::git_stash::create_remote_git_stash,
            commands::git_stash::apply_git_stash,
            commands::git_stash::apply_remote_git_stash,
            commands::git_stash::drop_git_stash,
            commands::git_stash::drop_remote_git_stash,
            commands::git_sync::push_git_branch,
            commands::git_sync::push_remote_git_branch,
            commands::git_sync::pull_git_branch,
            commands::git_sync::pull_remote_git_branch,
            commands::git_sync::fetch_git_remote,
            commands::git_sync::fetch_remote_git_remote,
            commands::git_sync::read_git_sync_status,
            commands::git_sync::read_remote_git_sync_status,
            commands::git_branches::list_git_branches,
            commands::git_branches::list_remote_git_branches,
            commands::git_branches::checkout_git_branch,
            commands::git_branches::checkout_remote_git_branch,
            commands::git_worktrees::create_git_worktree,
            commands::git_worktrees::create_remote_git_worktree,
            commands::git_worktrees::remove_git_worktree,
            commands::git_worktrees::remove_remote_git_worktree,
            commands::git_commits::read_git_commit_log,
            commands::git_commits::read_remote_git_commit_log,
            commands::git_diff::read_git_commit_diff,
            commands::git_diff::read_remote_git_commit_diff,
            commands::git_blame::read_git_blame,
            commands::git_blame::read_remote_git_blame,
            commands::git_graph::read_git_commit_graph,
            commands::git_graph::read_remote_git_commit_graph,
            commands::git_sync::merge_git_branch,
            commands::git_sync::merge_remote_git_branch,
            commands::git_sync::abort_git_merge,
            commands::git_sync::abort_remote_git_merge,
            commands::conflict_resolution::list_git_conflicts,
            commands::conflict_resolution::list_remote_git_conflicts,
            commands::conflict_resolution::resolve_git_conflict_hunk,
            commands::conflict_resolution::resolve_remote_git_conflict_hunk,
            commands::rebase::list_git_rebase_commits,
            commands::rebase::list_remote_git_rebase_commits,
            commands::rebase::git_rebase_state,
            commands::rebase::remote_git_rebase_state,
            commands::rebase::apply_git_rebase,
            commands::rebase::apply_remote_git_rebase,
            commands::rebase::continue_git_rebase,
            commands::rebase::continue_remote_git_rebase,
            commands::rebase::abort_git_rebase,
            commands::rebase::abort_remote_git_rebase,
            commands::cherry_pick::git_cherry_pick_state,
            commands::cherry_pick::remote_git_cherry_pick_state,
            commands::cherry_pick::cherry_pick_git_commit,
            commands::cherry_pick::cherry_pick_remote_git_commit,
            commands::cherry_pick::continue_git_cherry_pick,
            commands::cherry_pick::continue_remote_git_cherry_pick,
            commands::cherry_pick::abort_git_cherry_pick,
            commands::cherry_pick::abort_remote_git_cherry_pick,
            commands::fs::local_read_dir,
            commands::fs::remote_read_dir,
            commands::fs::local_read_file,
            commands::fs::remote_read_file,
            commands::fs::local_read_file_binary,
            commands::fs::remote_read_file_binary,
            commands::fs::write_text_file,
            commands::fs::write_binary_file,
            commands::fs::remote_write_text_file,
            commands::fs::write_atelier_file,
            commands::fs::write_atelier_binary_file,
            commands::fs::remote_write_atelier_binary_file,
            commands::watcher::start_git_watch,
            commands::watcher::stop_git_watch,
            commands::file_watch::start_file_watch,
            commands::file_watch::stop_file_watch,
            commands::status_integration::ensure_status_integration,
            commands::status_integration::remove_status_integration,
            commands::status_watch::status_watch_start,
            commands::status_watch::status_watch_stop,
            commands::status_watch::status_watch_remote_start,
            commands::status_watch::status_watch_remote_stop,
            commands::remote_process_tree::remote_shell_watch_start,
            commands::remote_process_tree::remote_shell_watch_stop,
            commands::session_title::session_title_watch_start,
            commands::session_title::session_title_watch_stop,
            commands::preview::preview_open,
            commands::preview::preview_close,
            commands::preview::preview_navigate,
            commands::preview::preview_back,
            commands::preview::preview_forward,
            commands::preview::preview_reload,
            commands::preview::preview_grab_set_armed,
            commands::preview::preview_bring_to_front,
            commands::preview::preview_thumbnail,
            commands::preview::detect_edge_path,
            commands::scrollback::scrollback_read,
            commands::scrollback::scrollback_clear,
            commands::scrollback::scrollback_prune,
            commands::pi_session::discover_pi_session,
            commands::tray::update_tray_attention_state,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // Managed state (the Sentry guard included) isn't dropped on quit —
            // the tray's Quit item just hides/destroys the window — so flushing
            // has to happen explicitly here, otherwise the highest-value events
            // (a panic or error right before exit) never get sent, and any
            // scrollback writer still holding buffered-but-unflushed bytes
            // would lose them.
            if let tauri::RunEvent::Exit = event {
                flush_before_exit(app_handle);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolved_sentry_dsn_none_when_unset() {
        assert_eq!(resolved_sentry_dsn(None), None);
    }

    #[test]
    fn resolved_sentry_dsn_none_when_empty() {
        assert_eq!(resolved_sentry_dsn(Some("")), None);
    }

    #[test]
    fn resolved_sentry_dsn_some_when_present() {
        assert_eq!(resolved_sentry_dsn(Some("https://key@example.com/1")), Some("https://key@example.com/1"));
    }

    #[test]
    fn strip_free_text_blanks_exception_values_but_keeps_type() {
        let mut event = sentry::protocol::Event::default();
        event.exception.values.push(sentry::protocol::Exception {
            ty: "panic".into(),
            value: Some("panicked at src/commands/fs.rs:133: C:\\Users\\pierre\\repo".into()),
            ..Default::default()
        });

        let stripped = strip_free_text(event).expect("before_send should not drop the event");

        assert_eq!(stripped.exception.values[0].ty, "panic");
        assert_eq!(stripped.exception.values[0].value, None);
    }

    #[test]
    fn strip_free_text_leaves_capture_message_events_untouched() {
        let mut event = sentry::protocol::Event::default();
        event.message = Some("io_error".into());

        let stripped = strip_free_text(event).expect("before_send should not drop the event");

        assert_eq!(stripped.message, Some("io_error".into()));
    }

    fn temp_app_data_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-lib-test-{}-{}", tag, std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn remove_orphaned_chat_store_deletes_only_the_chat_file() {
        let dir = temp_app_data_dir("chat-store-present");
        std::fs::write(dir.join("chat-messages.json"), "{}").unwrap();
        std::fs::write(dir.join("settings.json"), "{}").unwrap();

        remove_orphaned_chat_store(&dir);

        assert!(!dir.join("chat-messages.json").exists());
        assert!(dir.join("settings.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn remove_orphaned_chat_store_is_a_noop_when_missing() {
        let dir = temp_app_data_dir("chat-store-missing");

        remove_orphaned_chat_store(&dir);

        assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
