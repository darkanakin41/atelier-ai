use std::process::Command;

fn main() {
    // Exposed via env!("GIT_HASH") for the About tab's diagnostics block
    // (#396) — falls back to "unknown" in a build with no .git (e.g. a
    // source tarball) rather than failing the build.
    let git_hash = Command::new("git")
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|hash| !hash.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    println!("cargo:rustc-env=GIT_HASH={git_hash}");
    println!("cargo:rerun-if-changed=../../../.git/HEAD");

    tauri_build::build()
}
