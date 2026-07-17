fn toolbox_scripts_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("LOCALAPPDATA").ok().map(|d| {
            std::path::PathBuf::from(d)
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOME").ok().map(|h| {
            std::path::PathBuf::from(h)
                .join("Library").join("Application Support")
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::env::var("HOME").ok().map(|h| {
            std::path::PathBuf::from(h)
                .join(".local").join("share")
                .join("JetBrains").join("Toolbox").join("scripts")
        })
    }
}

// Launching an IDE/Gateway is meant to return immediately while the external
// app starts up on its own, so the child is reaped on a detached thread
// rather than waited on synchronously — leaving it un-reaped at all would
// zombie the process on Unix/macOS once it exits (benign on Windows, but this
// repo targets both).
fn spawn_detached(mut cmd: std::process::Command) -> bool {
    match cmd.spawn() {
        Ok(mut child) => {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            true
        }
        Err(_) => false,
    }
}

fn launch_script(script: &std::path::Path, arg: Option<&str>) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", &script.to_string_lossy().into_owned()])
            .creation_flags(0x08000000);
        if let Some(a) = arg { cmd.arg(a); }
        spawn_detached(cmd)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cmd = std::process::Command::new(script);
        if let Some(a) = arg { cmd.arg(a); }
        spawn_detached(cmd)
    }
}

fn launch_jetbrains_local(folder: &str) -> bool {
    const IDES: &[&str] = &["idea", "webstorm", "goland", "phpstorm", "pycharm", "clion", "rider"];

    if let Some(scripts_dir) = toolbox_scripts_dir() {
        for &name in IDES {
            #[cfg(target_os = "windows")]
            let script = scripts_dir.join(format!("{}.cmd", name));
            #[cfg(not(target_os = "windows"))]
            let script = scripts_dir.join(name);

            if script.exists() && launch_script(&script, Some(folder)) {
                return true;
            }
        }
    }

    for &name in IDES {
        let mut cmd = std::process::Command::new(name);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.arg(folder);
        if spawn_detached(cmd) {
            return true;
        }
    }

    false
}

fn launch_gateway_app() -> bool {
    if let Some(scripts_dir) = toolbox_scripts_dir() {
        #[cfg(target_os = "windows")]
        let script = scripts_dir.join("gateway.cmd");
        #[cfg(not(target_os = "windows"))]
        let script = scripts_dir.join("gateway");

        if script.exists() && launch_script(&script, None) {
            return true;
        }
    }

    let mut cmd = std::process::Command::new("gateway");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    spawn_detached(cmd)
}

#[tauri::command]
pub fn open_in_jetbrains(folder: String, remote_host: Option<String>) -> Result<(), String> {
    if remote_host.is_some() {
        if !launch_gateway_app() {
            return Err(
                "JetBrains Gateway not found. Install it via JetBrains Toolbox.".to_string()
            );
        }
    } else if !launch_jetbrains_local(&folder) {
        return Err(
            "No JetBrains IDE found. Install a JetBrains IDE via Toolbox or ensure its launcher is on your PATH.".to_string()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trivial_command() -> std::process::Command {
        #[cfg(target_os = "windows")]
        {
            let mut cmd = std::process::Command::new("cmd");
            cmd.args(["/C", "exit", "0"]);
            cmd
        }
        #[cfg(not(target_os = "windows"))]
        {
            std::process::Command::new("true")
        }
    }

    #[test]
    fn spawn_detached_returns_true_and_reaps_the_child_without_blocking() {
        assert!(spawn_detached(trivial_command()));
    }

    #[test]
    fn spawn_detached_returns_false_for_a_missing_executable() {
        let cmd = std::process::Command::new("atelier-jetbrains-test-nonexistent-binary");
        assert!(!spawn_detached(cmd));
    }
}
