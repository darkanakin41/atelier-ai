# Deterministic Agent Status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Derive agent session status (working/blocked/done) from Claude Code lifecycle hooks via a per-session status file, for both local and remote sessions, keeping `classifyScreen` as the fallback.

**Architecture:** Opt-in, env-gated Claude Code hooks (`UserPromptSubmit`/`Stop`/`Notification:permission_prompt`) append `{ts,event}` JSONL to a per-session file whose path Atelier injects at launch (local: child env; remote: `export` in the SSH script). Atelier observes the file (local: `notify` watcher; remote: 1 s SSH poll), parses appended lines, and feeds the existing `onEvent → applySessionEvent → reduceStatus` pipeline. When hooks are installed for a target, `classifyScreen` is skipped for that session.

**Tech Stack:** Rust (Tauri commands, `serde_json`, `notify`, `ssh` via `ssh_command()`), TypeScript/React 19, Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-06-07-deterministic-agent-status-design.md`

---

## File structure

**Rust (new):**
- `apps/desktop/src-tauri/src/commands/status_hooks.rs` — settings.json merge/unmerge (pure) + hook-command builders + `install_status_hooks` / `uninstall_status_hooks` (local + remote).
- `apps/desktop/src-tauri/src/commands/status_watch.rs` — `StatusWatcherMap` state + `status_watch_start`/`status_watch_stop` (local `notify`) + `status_watch_remote_start`/`status_watch_remote_stop` (1 s SSH poll). Emits `status-event`.

**Rust (modified):**
- `apps/desktop/src-tauri/src/commands/mod.rs` — declare the two new modules.
- `apps/desktop/src-tauri/src/lib.rs` — `app.manage(StatusWatcherMap::default())`; register the 4 commands.

**TypeScript (new):**
- `apps/desktop/src/lib/statusFile.ts` — `parseStatusLine` (line → `SessionEvent | null`) + `remoteStatusFilePath(ptyId)` (pure path helper) + `STATUS_DIR_REMOTE` const.
- `apps/desktop/src/lib/statusFile.test.ts`.

**TypeScript (modified):**
- `apps/desktop/src/lib/agents.ts` — `buildCommand` injects the remote `export ATELIER_STATUS_FILE` when a status path is supplied.
- `apps/desktop/src/lib/usePtySession.ts` — start/stop the status source, inject local env, gate `classifyScreen`.
- `apps/desktop/src/store/settings.ts` — `deterministicStatus` flag + `statusHooks` install-state.
- `apps/desktop/src/components/organisms/SettingsScreen.tsx` — toggle wired to install/uninstall.
- `apps/desktop/src/App.tsx` — pass the remote status path into `buildCommand`.
- `apps/desktop/src/components/SessionPane.tsx` + `Terminal.tsx` — thread `deterministic`/`statusFile` props.
- `docs/architecture.md` — document the status side-channel.

---

## Phase 1 — Rust: settings merge + hook builders (pure)

### Task 1: Hook-command builders + sentinel

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/status_hooks.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`

- [ ] **Step 1: Declare the module**

In `apps/desktop/src-tauri/src/commands/mod.rs`, add (alphabetically near `skills`):

```rust
pub mod status_hooks;
```

- [ ] **Step 2: Write failing tests for the command builders**

Create `apps/desktop/src-tauri/src/commands/status_hooks.rs`:

```rust
use serde_json::{json, Map, Value};

/// Marker embedded in every hook command we install, so uninstall removes
/// exactly our entries and never touches user-authored hooks.
pub const SENTINEL: &str = "atelier-status-hook";

/// Hook command for one event. `os` is "windows" (PowerShell) or "unix" (sh).
/// The command is env-gated on ATELIER_STATUS_FILE so it no-ops outside Atelier.
pub fn hook_command(event: &str, os: &str) -> String {
    if os == "windows" {
        format!(
            "if ($env:ATELIER_STATUS_FILE) {{ Add-Content -LiteralPath $env:ATELIER_STATUS_FILE -Value ('{{\"ts\":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',\"event\":\"{event}\"}}') }} # {SENTINEL}"
        )
    } else {
        format!(
            "[ -n \"$ATELIER_STATUS_FILE\" ] && printf '{{\"ts\":%s,\"event\":\"{event}\"}}\\n' \"$(date +%s%3N)\" >> \"$ATELIER_STATUS_FILE\" # {SENTINEL}"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_command_is_env_gated_and_marked() {
        let c = hook_command("done", "windows");
        assert!(c.contains("$env:ATELIER_STATUS_FILE"));
        assert!(c.contains("\"event\":\"done\""));
        assert!(c.contains(SENTINEL));
    }

    #[test]
    fn unix_command_is_env_gated_and_marked() {
        let c = hook_command("blocked", "unix");
        assert!(c.contains("$ATELIER_STATUS_FILE"));
        assert!(c.contains("\"event\":\"blocked\""));
        assert!(c.contains(SENTINEL));
    }
}
```

- [ ] **Step 3: Run tests, expect FAIL (module/file new)**

Run: `cd apps/desktop/src-tauri && cargo test status_hooks::tests::`
Expected: compiles after Step 1+2; tests PASS. (If they fail to compile, fix the module declaration.)

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_hooks.rs apps/desktop/src-tauri/src/commands/mod.rs
git commit -m "feat(status): hook-command builders for deterministic agent status (#31)"
```

### Task 2: settings.json merge/unmerge (pure)

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/status_hooks.rs`

- [ ] **Step 1: Write failing tests**

Append to the `tests` module in `status_hooks.rs`:

```rust
    #[test]
    fn merge_adds_three_events_preserving_user_hooks() {
        let mut settings: Value = json!({
            "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "user-thing" } ] } ] }
        });
        merge_status_hooks(&mut settings, "unix");

        let hooks = settings["hooks"].as_object().unwrap();
        // User's Stop hook is still present alongside ours.
        let stop = hooks["Stop"].as_array().unwrap();
        assert!(stop.iter().any(|e| e.to_string().contains("user-thing")));
        assert!(stop.iter().any(|e| e.to_string().contains(SENTINEL)));
        // Our other two events were added.
        assert!(hooks["UserPromptSubmit"].as_array().unwrap().iter().any(|e| e.to_string().contains(SENTINEL)));
        let notif = hooks["Notification"].as_array().unwrap();
        assert!(notif.iter().any(|e| e["matcher"] == "permission_prompt"));
    }

    #[test]
    fn merge_is_idempotent() {
        let mut settings = json!({});
        merge_status_hooks(&mut settings, "unix");
        let once = settings.clone();
        merge_status_hooks(&mut settings, "unix");
        assert_eq!(settings, once, "second merge must not duplicate entries");
    }

    #[test]
    fn unmerge_removes_only_ours() {
        let mut settings = json!({
            "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "user-thing" } ] } ] }
        });
        merge_status_hooks(&mut settings, "unix");
        unmerge_status_hooks(&mut settings);
        let stop = settings["hooks"]["Stop"].as_array().unwrap();
        assert!(stop.iter().any(|e| e.to_string().contains("user-thing")));
        assert!(!stop.iter().any(|e| e.to_string().contains(SENTINEL)));
        // Events that only held our entries are emptied but the object stays valid.
        assert!(settings["hooks"]["UserPromptSubmit"].as_array().map(|a| a.is_empty()).unwrap_or(true));
    }
```

- [ ] **Step 2: Run tests, expect FAIL ("cannot find function `merge_status_hooks`")**

Run: `cd apps/desktop/src-tauri && cargo test status_hooks::tests::`
Expected: FAIL to compile (functions undefined).

- [ ] **Step 3: Implement merge/unmerge**

Add to `status_hooks.rs` (above the tests module):

```rust
/// The three (event, optional matcher) entries we manage.
fn managed_events() -> [(&'static str, &'static str, Option<&'static str>); 3] {
    [
        ("UserPromptSubmit", "started", None),
        ("Stop", "done", None),
        ("Notification", "blocked", Some("permission_prompt")),
    ]
}

fn is_ours(group: &Value) -> bool {
    group["hooks"].as_array().map_or(false, |hs| {
        hs.iter().any(|h| h["command"].as_str().map_or(false, |c| c.contains(SENTINEL)))
    })
}

/// Non-destructively add our env-gated hooks to a settings JSON value.
/// Idempotent: existing Atelier entries for an event are replaced, not duplicated.
pub fn merge_status_hooks(settings: &mut Value, os: &str) {
    if !settings.is_object() {
        *settings = Value::Object(Map::new());
    }
    let root = settings.as_object_mut().unwrap();
    let hooks = root.entry("hooks").or_insert_with(|| Value::Object(Map::new()));
    let hooks = hooks.as_object_mut().expect("hooks must be an object");

    for (event, mapped, matcher) in managed_events() {
        let arr = hooks.entry(event).or_insert_with(|| Value::Array(vec![]))
            .as_array_mut().expect("event must be an array");
        // Drop any prior Atelier group for this event (idempotency).
        arr.retain(|g| !is_ours(g));
        let mut group = Map::new();
        if let Some(m) = matcher {
            group.insert("matcher".into(), json!(m));
        }
        group.insert("hooks".into(), json!([{
            "type": "command",
            "command": hook_command(mapped, os),
            ..windows_shell(os)
        }]));
        arr.push(Value::Object(group));
    }
}

/// Helper: on windows add `"shell":"powershell"` to the command object.
fn windows_shell(os: &str) -> Map<String, Value> {
    let mut m = Map::new();
    if os == "windows" {
        m.insert("shell".into(), json!("powershell"));
    }
    m
}

/// Remove only the entries we added; leaves user hooks intact.
pub fn unmerge_status_hooks(settings: &mut Value) {
    let Some(hooks) = settings.get_mut("hooks").and_then(|h| h.as_object_mut()) else { return };
    for (event, _, _) in managed_events() {
        if let Some(arr) = hooks.get_mut(event).and_then(|e| e.as_array_mut()) {
            arr.retain(|g| !is_ours(g));
        }
    }
}
```

> NOTE: the `..windows_shell(os)` struct-update syntax does not work inside `json!`. Replace the
> command-object construction with an explicit build:
> ```rust
> let mut cmd_obj = Map::new();
> cmd_obj.insert("type".into(), json!("command"));
> cmd_obj.insert("command".into(), json!(hook_command(mapped, os)));
> if os == "windows" { cmd_obj.insert("shell".into(), json!("powershell")); }
> group.insert("hooks".into(), Value::Array(vec![Value::Object(cmd_obj)]));
> ```
> Use this explicit form and delete the `windows_shell` helper.

- [ ] **Step 4: Run tests, expect PASS**

Run: `cd apps/desktop/src-tauri && cargo test status_hooks::tests::`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_hooks.rs
git commit -m "feat(status): non-destructive settings.json hook merge/unmerge (#31)"
```

---

## Phase 2 — Rust: install/uninstall commands

### Task 3: Local + remote install/uninstall commands

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/status_hooks.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs:22-56`

- [ ] **Step 1: Implement the commands**

Add to `status_hooks.rs` (use the same `ssh_command`/`AppError` patterns as `skills.rs`):

```rust
use crate::commands::ssh::ssh_command;
use crate::AppError;
use std::path::PathBuf;

fn local_settings_path() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
        .join(".claude").join("settings.json")
}

fn host_os() -> &'static str {
    if cfg!(target_os = "windows") { "windows" } else { "unix" }
}

fn load_json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| Value::Object(Map::new()))
}

#[tauri::command]
pub async fn install_status_hooks(host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path();
            let text = std::fs::read_to_string(&path).unwrap_or_default();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, host_os());
            if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(AppError::io)?; }
            std::fs::write(&path, serde_json::to_vec_pretty(&json).map_err(|e| AppError::io(std::io::Error::other(e)))?).map_err(AppError::io)
        }
        Some(host) => {
            let text = String::from_utf8_lossy(&ssh_run(&host, "cat ~/.claude/settings.json 2>/dev/null")?).to_string();
            let mut json = load_json(&text);
            merge_status_hooks(&mut json, "unix");
            let body = serde_json::to_string_pretty(&json).map_err(|e| AppError::io(std::io::Error::other(e)))?;
            write_remote_file(&host, "~/.claude/settings.json", &body)
        }
    }).await.map_err(AppError::io)?
}

#[tauri::command]
pub async fn uninstall_status_hooks(host: Option<String>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || match host {
        None => {
            let path = local_settings_path();
            let Ok(text) = std::fs::read_to_string(&path) else { return Ok(()) };
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json);
            std::fs::write(&path, serde_json::to_vec_pretty(&json).map_err(|e| AppError::io(std::io::Error::other(e)))?).map_err(AppError::io)
        }
        Some(host) => {
            let text = String::from_utf8_lossy(&ssh_run(&host, "cat ~/.claude/settings.json 2>/dev/null")?).to_string();
            if text.trim().is_empty() { return Ok(()); }
            let mut json = load_json(&text);
            unmerge_status_hooks(&mut json);
            let body = serde_json::to_string_pretty(&json).map_err(|e| AppError::io(std::io::Error::other(e)))?;
            write_remote_file(&host, "~/.claude/settings.json", &body)
        }
    }).await.map_err(AppError::io)?
}

// Copy `ssh_run` from skills.rs (or make it pub there and import). Reuse the
// stdin-pipe pattern from write_remote_skill_tree for write_remote_file:
fn ssh_run(host: &str, remote_cmd: &str) -> Result<Vec<u8>, AppError> {
    let output = ssh_command()
        .args(["-o","ConnectTimeout=5","-o","BatchMode=no","-o","StrictHostKeyChecking=accept-new", host, remote_cmd])
        .output().map_err(AppError::io)?;
    if !output.status.success() {
        let e = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if e.is_empty() { format!("ssh exited {}", output.status) } else { e }));
    }
    Ok(output.stdout)
}

fn write_remote_file(host: &str, remote_path: &str, body: &str) -> Result<(), AppError> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let b64 = STANDARD.encode(body.as_bytes());
    let cmd = format!("mkdir -p \"$(dirname {p})\" && base64 -d > {p}", p = remote_path);
    let mut child = ssh_command()
        .args(["-o","ConnectTimeout=5","-o","BatchMode=no","-o","StrictHostKeyChecking=accept-new", host, &cmd])
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped())
        .spawn().map_err(AppError::io)?;
    use std::io::Write;
    child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
    let out = child.wait_with_output().map_err(AppError::io)?;
    if !out.status.success() {
        return Err(AppError::ssh(String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    Ok(())
}
```

> NOTE: `ssh_run` is currently private in `skills.rs`. To avoid duplication, make it `pub(crate)`
> there and `use crate::commands::skills::ssh_run;` here instead of copying it (DRY). Verify
> `AppError::other`/`std::io::Error::other` availability; if `Error::other` is unavailable on the
> toolchain, use `std::io::Error::new(std::io::ErrorKind::Other, e)`.

- [ ] **Step 2: Register the commands**

In `lib.rs`, add to `generate_handler!` after the `skills` block:

```rust
            commands::status_hooks::install_status_hooks,
            commands::status_hooks::uninstall_status_hooks,
```

- [ ] **Step 3: Build to verify**

Run: `cd apps/desktop/src-tauri && cargo build`
Expected: compiles clean.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_hooks.rs apps/desktop/src-tauri/src/lib.rs apps/desktop/src-tauri/src/commands/skills.rs
git commit -m "feat(status): install/uninstall status hooks (local + remote) (#31)"
```

---

## Phase 3 — TS: status primitives (pure)

### Task 4: parseStatusLine + remoteStatusFilePath

**Files:**
- Create: `apps/desktop/src/lib/statusFile.ts`
- Test: `apps/desktop/src/lib/statusFile.test.ts`

- [ ] **Step 1: Write failing tests**

Create `apps/desktop/src/lib/statusFile.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseStatusLine, remoteStatusFilePath } from "./statusFile";

describe("parseStatusLine", () => {
  it("maps known events", () => {
    expect(parseStatusLine('{"ts":1,"event":"done"}')).toBe("done");
    expect(parseStatusLine('{"ts":1,"event":"started"}')).toBe("started");
    expect(parseStatusLine('{"ts":1,"event":"blocked"}')).toBe("blocked");
  });
  it("returns null for blank, malformed, or unknown-event lines", () => {
    expect(parseStatusLine("")).toBeNull();
    expect(parseStatusLine("   ")).toBeNull();
    expect(parseStatusLine("not json")).toBeNull();
    expect(parseStatusLine('{"event":"banana"}')).toBeNull();
    expect(parseStatusLine('{"ts":1}')).toBeNull();
  });
});

describe("remoteStatusFilePath", () => {
  it("derives a colon-free path under $HOME/.atelier from the ptyId", () => {
    expect(remoteStatusFilePath("abc-123:0")).toBe("$HOME/.atelier/status/abc-123_0.jsonl");
  });
  it("is deterministic for the same ptyId", () => {
    expect(remoteStatusFilePath("x:2")).toBe(remoteStatusFilePath("x:2"));
  });
});
```

- [ ] **Step 2: Run, expect FAIL (module missing)**

Run: `cd apps/desktop && pnpm vitest run src/lib/statusFile.test.ts`
Expected: FAIL — cannot resolve `./statusFile`.

- [ ] **Step 3: Implement**

Create `apps/desktop/src/lib/statusFile.ts`:

```ts
import type { SessionEvent } from "./sessionStatus";

const VALID = new Set<SessionEvent>(["started", "done", "blocked"]);

/** Parse one JSONL status line into a SessionEvent, or null if unusable. */
export function parseStatusLine(line: string): SessionEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const event = (obj as { event?: unknown })?.event;
  return typeof event === "string" && VALID.has(event as SessionEvent)
    ? (event as SessionEvent)
    : null;
}

/** Remote ($HOME-relative) status file path; colon-free so it is a valid filename. */
export function remoteStatusFilePath(ptyId: string): string {
  return `$HOME/.atelier/status/${ptyId.replace(/:/g, "_")}.jsonl`;
}
```

- [ ] **Step 4: Run, expect PASS**

Run: `cd apps/desktop && pnpm vitest run src/lib/statusFile.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/statusFile.ts apps/desktop/src/lib/statusFile.test.ts
git commit -m "feat(status): parseStatusLine + remoteStatusFilePath helpers (#31)"
```

---

## Phase 4 — Rust: local file watcher

### Task 5: status_watch_start / status_watch_stop (local)

**Files:**
- Create: `apps/desktop/src-tauri/src/commands/status_watch.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`, `apps/desktop/src-tauri/src/lib.rs`

- [ ] **Step 1: Declare module + state**

In `commands/mod.rs` add `pub mod status_watch;`. In `lib.rs` `setup` add:

```rust
            app.manage(commands::status_watch::StatusWatcherMap::default());
```

- [ ] **Step 2: Implement the local watcher**

Create `apps/desktop/src-tauri/src/commands/status_watch.rs`:

```rust
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Seek, SeekFrom, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct StatusWatcherMap {
    pub local: Mutex<HashMap<String, RecommendedWatcher>>,
    pub remote: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Serialize, Clone)]
struct StatusEvent { id: String, event: String }

/// Read new bytes from `offset`, emit one status-event per parsed line, return new offset.
fn drain(app: &AppHandle, id: &str, path: &PathBuf, offset: &mut u64) {
    let Ok(mut f) = std::fs::File::open(path) else { return };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len < *offset { *offset = 0; }            // file truncated/replaced
    if f.seek(SeekFrom::Start(*offset)).is_err() { return; }
    let mut buf = String::new();
    if f.read_to_string(&mut buf).is_err() { return; }
    *offset += buf.len() as u64;
    for line in buf.lines() {
        if let Some(event) = parse_event(line) {
            let _ = app.emit("status-event", StatusEvent { id: id.to_string(), event });
        }
    }
}

/// Mirror of the TS parseStatusLine: line -> event string or None.
fn parse_event(line: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let e = v.get("event")?.as_str()?;
    matches!(e, "started" | "done" | "blocked").then(|| e.to_string())
}

/// Resolve the local status-file path for a session id under the app cache dir.
fn local_status_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("status");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{}.jsonl", id.replace(':', "_"))))
}

#[tauri::command]
pub fn status_watch_start(app: AppHandle, id: String) -> Result<String, String> {
    let path = local_status_path(&app, &id)?;
    // Truncate any stale file from a prior session with this id.
    let _ = std::fs::write(&path, b"");
    let mut offset: u64 = 0;
    let app_c = app.clone();
    let id_c = id.clone();
    let path_c = path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if matches!(ev.kind, EventKind::Modify(_) | EventKind::Create(_)) {
                drain(&app_c, &id_c, &path_c, &mut offset);
            }
        }
    }).map_err(|e| e.to_string())?;
    watcher.watch(&path, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    app.state::<StatusWatcherMap>().local.lock().unwrap_or_else(|e| e.into_inner()).insert(id, watcher);
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn status_watch_stop(app: AppHandle, id: String) {
    let map = app.state::<StatusWatcherMap>();
    map.local.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    if let Ok(p) = local_status_path(&app, &id) { let _ = std::fs::remove_file(p); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_event_maps_and_rejects() {
        assert_eq!(parse_event("{\"ts\":1,\"event\":\"done\"}"), Some("done".into()));
        assert_eq!(parse_event("garbage"), None);
        assert_eq!(parse_event("{\"event\":\"nope\"}"), None);
    }
}
```

- [ ] **Step 3: Register commands**

In `lib.rs` `generate_handler!`:

```rust
            commands::status_watch::status_watch_start,
            commands::status_watch::status_watch_stop,
```

- [ ] **Step 4: Build + test**

Run: `cd apps/desktop/src-tauri && cargo test status_watch:: && cargo build`
Expected: PASS + clean build.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_watch.rs apps/desktop/src-tauri/src/commands/mod.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(status): local status-file watcher emitting status-event (#31)"
```

---

## Phase 5 — Rust: remote poller

### Task 6: status_watch_remote_start / _stop (1 s SSH poll)

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/status_watch.rs`, `lib.rs`

- [ ] **Step 1: Implement the poller**

Add to `status_watch.rs` (reuse `ssh_run` made `pub(crate)` in Task 3):

```rust
use crate::commands::skills::ssh_run;

#[tauri::command]
pub fn status_watch_remote_start(app: AppHandle, id: String, host: String, path: String) {
    let stop = Arc::new(AtomicBool::new(false));
    app.state::<StatusWatcherMap>().remote.lock().unwrap_or_else(|e| e.into_inner())
        .insert(id.clone(), stop.clone());
    std::thread::spawn(move || {
        let mut offset: u64 = 0;
        // Best-effort: start from a clean file so prior runs don't replay.
        let _ = ssh_run(&host, &format!("mkdir -p \"$(dirname {p})\" && : > {p}", p = path));
        while !stop.load(Ordering::Relaxed) {
            // Read from byte offset; tail -c +N is 1-based.
            let cmd = format!("tail -c +{} {} 2>/dev/null", offset + 1, path);
            if let Ok(bytes) = ssh_run(&host, &cmd) {
                let chunk = String::from_utf8_lossy(&bytes);
                if !chunk.is_empty() {
                    offset += bytes.len() as u64;
                    for line in chunk.lines() {
                        if let Some(event) = parse_event(line) {
                            let _ = app.emit("status-event", StatusEvent { id: id.clone(), event });
                        }
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
        let _ = ssh_run(&host, &format!("rm -f {}", path));
    });
}

#[tauri::command]
pub fn status_watch_remote_stop(app: AppHandle, id: String) {
    if let Some(flag) = app.state::<StatusWatcherMap>().remote.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}
```

> NOTE: `path` arrives as the `$HOME`-relative expression from `remoteStatusFilePath` (e.g.
> `$HOME/.atelier/status/<id>.jsonl`). It is interpolated unquoted so the remote shell expands
> `$HOME`; the id segment is colon-sanitized and otherwise app-controlled, so it contains no shell
> metacharacters. Do not quote it (quoting would prevent `$HOME` expansion).

- [ ] **Step 2: Register commands** in `lib.rs`:

```rust
            commands::status_watch::status_watch_remote_start,
            commands::status_watch::status_watch_remote_stop,
```

- [ ] **Step 3: Build**

Run: `cd apps/desktop/src-tauri && cargo build`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/status_watch.rs apps/desktop/src-tauri/src/lib.rs
git commit -m "feat(status): remote status-file poller over SSH (#31)"
```

---

## Phase 6 — TS: settings + wiring

### Task 7: settings store fields

**Files:**
- Modify: `apps/desktop/src/store/settings.ts`
- Test: `apps/desktop/src/store/settings.test.ts` (create if absent; otherwise extend)

- [ ] **Step 1: Write failing test**

Add to the settings test (mock `LazyStore` per the project testing rules with `vi.hoisted` + a `class`):

```ts
it("persists deterministicStatus and statusHooks", async () => {
  const s = useSettings.getState();
  await s.update({ deterministicStatus: true });
  expect(useSettings.getState().deterministicStatus).toBe(true);
});
```

- [ ] **Step 2: Run, expect FAIL** (`deterministicStatus` not on type/state).

Run: `cd apps/desktop && pnpm vitest run src/store/settings.test.ts`

- [ ] **Step 3: Implement**

In `settings.ts`:
- Add to `Settings`: `deterministicStatus: boolean;` and `statusHooks: { local: boolean; hosts: string[] };`
- Add to `DEFAULTS`: `deterministicStatus: false,` and `statusHooks: { local: false, hosts: [] },`.
- In `load`, merge `statusHooks: { ...DEFAULTS.statusHooks, ...(saved.statusHooks ?? {}) }`.
- In `update`'s persisted object, add `deterministicStatus: current.deterministicStatus,` and `statusHooks: current.statusHooks,`.

- [ ] **Step 4: Run, expect PASS.** Commit:

```bash
git add apps/desktop/src/store/settings.ts apps/desktop/src/store/settings.test.ts
git commit -m "feat(status): settings flag + install-state for deterministic status (#31)"
```

### Task 8: usePtySession integration

**Files:**
- Modify: `apps/desktop/src/lib/usePtySession.ts`
- Modify: `apps/desktop/src/lib/usePtySession.test.tsx`

- [ ] **Step 1: Write failing tests**

Add (mock the two new transport calls; see Step 3 for the wrapper they live behind):

```ts
it("starts a local status watch and injects ATELIER_STATUS_FILE when deterministic+local", async () => {
  mockStatus.startLocal.mockResolvedValue("/cache/status/s1.jsonl");
  const term = makeFakeTerm();
  renderHook(() => usePtySession("s1", { current: term } as any, {
    command: "pwsh", args: [], deterministic: true,
  }));
  await act(async () => {});
  expect(mockStatus.startLocal).toHaveBeenCalled();
  const env = mockTransport.start.mock.calls[0][0].env;
  expect(env.ATELIER_STATUS_FILE).toBe("/cache/status/s1.jsonl");
});

it("does NOT classify when deterministic is on", async () => {
  const term = makeFakeTerm();
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", { current: term } as any, {
    command: "pwsh", args: [], onEvent, deterministic: true,
  }));
  await act(async () => {});
  act(() => { term._setScreen("● Done.\n❯ \n"); capturedDataHandler?.(new Uint8Array([1])); });
  // no classifyScreen path -> no "done" purely from screen text
  expect(onEvent).not.toHaveBeenCalledWith("done");
});

it("a status-event for this session drives onEvent", async () => {
  const term = makeFakeTerm();
  const onEvent = vi.fn();
  renderHook(() => usePtySession("s1", { current: term } as any, {
    command: "pwsh", args: [], onEvent, deterministic: true,
  }));
  await act(async () => {});
  act(() => { mockStatus.fire("blocked"); });   // simulate the status-event listener
  expect(onEvent).toHaveBeenCalledWith("blocked");
});
```

- [ ] **Step 2: Run, expect FAIL.**

Run: `cd apps/desktop && pnpm vitest run src/lib/usePtySession.test.tsx`

- [ ] **Step 3: Implement**

Create a thin transport wrapper `apps/desktop/src/lib/statusTransport.ts` (mirrors `SessionManager.ts`, keeps `invoke` calls mockable):

```ts
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type StatusPayload = { id: string; event: string };

export const statusTransport = {
  startLocal: (id: string) => invoke<string>("status_watch_start", { id }),
  stopLocal: (id: string) => invoke("status_watch_stop", { id }).catch(() => {}),
  startRemote: (id: string, host: string, path: string) =>
    invoke("status_watch_remote_start", { id, host, path }).catch(() => {}),
  stopRemote: (id: string) => invoke("status_watch_remote_stop", { id }).catch(() => {}),
  onStatus: (id: string, cb: (event: string) => void): (() => void) => {
    let off: (() => void) | undefined;
    let cancelled = false;
    listen<StatusPayload>("status-event", (e) => { if (e.payload.id === id) cb(e.payload.event); })
      .then((fn) => { if (cancelled) fn(); else off = fn; });
    return () => { cancelled = true; off?.(); };
  },
};
```

In `usePtySession.ts`:
- Extend `Options` with `deterministic?: boolean; remoteHost?: string; statusPath?: string` (statusPath = the remote `$HOME/.atelier/...` expression from `App`).
- Inside the effect, after `ptySessionId` is minted:
  - If `options.deterministic`:
    - **local** (`!options.remoteHost`): `const statusFile = await statusTransport.startLocal(ptySessionId);` then add `ATELIER_STATUS_FILE: statusFile` to the env passed to `start`. Subscribe `unStatus = statusTransport.onStatus(ptySessionId, (e) => options.onEvent?.(e as SessionEvent));`.
    - **remote**: `statusTransport.startRemote(ptySessionId, options.remoteHost, options.statusPath!)` and the same `onStatus` subscription. (Env is injected by the launch command, not here.)
  - Skip the `scheduleClassify()` call in `onData` when `options.deterministic` (guard it).
- In cleanup: call `statusTransport.stopLocal/stopRemote(ptySessionId)` (whichever applies) and `unStatus?.()`.

Env injection point (existing `start` call):

```ts
env: { ...(options.env ?? {}), ...(localStatusFile ? { ATELIER_STATUS_FILE: localStatusFile } : {}) },
```

- [ ] **Step 4: Run, expect PASS.** Commit:

```bash
git add apps/desktop/src/lib/usePtySession.ts apps/desktop/src/lib/usePtySession.test.tsx apps/desktop/src/lib/statusTransport.ts
git commit -m "feat(status): wire status source into usePtySession, gate classifyScreen (#31)"
```

### Task 9: buildCommand remote export + App/SessionPane/Terminal threading

**Files:**
- Modify: `apps/desktop/src/lib/agents.ts`, `apps/desktop/src/lib/agents.test.ts`
- Modify: `apps/desktop/src/App.tsx:356-401`, `SessionPane.tsx`, `Terminal.tsx`

- [ ] **Step 1: Write failing test for buildCommand**

In `agents.test.ts`:

```ts
it("injects ATELIER_STATUS_FILE export into the remote script when statusPath given", () => {
  const { args } = buildCommand("claude", "/srv/app", "myhost", "$HOME/.atelier/status/s1_0.jsonl");
  const script = args[args.length - 1];
  expect(script).toContain("$HOME/.atelier/status/s1_0.jsonl");
});
it("omits the export when no statusPath", () => {
  const { args } = buildCommand("claude", "/srv/app", "myhost");
  expect(args[args.length - 1]).not.toContain("ATELIER_STATUS_FILE");
});
```

- [ ] **Step 2: Run, expect FAIL.**

Run: `cd apps/desktop && pnpm vitest run src/lib/agents.test.ts`

- [ ] **Step 3: Implement**

In `agents.ts`, add an optional 4th param to `buildCommand(agentId, folder, remoteHost?, statusPath?)`. In the remote branch, prepend the export to the inner script:

```ts
const prefix = statusPath
  ? `export ATELIER_STATUS_FILE='${statusPath}'; mkdir -p "$(dirname "$ATELIER_STATUS_FILE")"; `
  : "";
args: ["-t", "--", remoteHost, remoteBashScript(`${prefix}cd '${escapeSingleQuotes(folder)}' && ${agentCmd}`)],
```

(Local branch unchanged — local env injection happens in `usePtySession`.)

- [ ] **Step 4: Thread props in App/SessionPane/Terminal**

In `App.tsx` where `cmd` is built (line ~357-360), compute deterministic + remote status path:

```tsx
const { deterministicStatus, statusHooks } = useSettings.getState(); // or via selector at top of component
const ptyId = `${session.sessionId}:${session.epoch ?? 0}`;
const targetInstalled = ws.remoteHost ? statusHooks.hosts.includes(ws.remoteHost) : statusHooks.local;
const deterministic = deterministicStatus && targetInstalled && session.kind === "agent";
const remoteStatus = deterministic && ws.remoteHost ? remoteStatusFilePath(ptyId) : undefined;
const cmd = session.kind === "terminal"
  ? buildTerminalCommand(ws.folder, ws.remoteHost)
  : buildCommand(ws.agentId, ws.folder, ws.remoteHost, remoteStatus);
```

Pass `deterministic`, `remoteHost={ws.remoteHost}`, and `statusPath={remoteStatus}` down through `SessionPane` (add to its `Props` and `memo` comparator) to `Terminal`, and from `Terminal` into the `usePtySession(ptyId, xtermRef, { ..., deterministic, remoteHost, statusPath })` options.

- [ ] **Step 5: Run all desktop tests + typecheck**

Run: `cd apps/desktop && pnpm vitest run src/lib/agents.test.ts && cd ../.. && pnpm -r typecheck`
Expected: PASS + clean.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/agents.ts apps/desktop/src/lib/agents.test.ts apps/desktop/src/App.tsx apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/Terminal.tsx
git commit -m "feat(status): inject remote status export + thread deterministic props (#31)"
```

---

## Phase 7 — UI toggle + lazy remote install

### Task 10: Settings toggle wired to install/uninstall

**Files:**
- Modify: `apps/desktop/src/components/organisms/SettingsScreen.tsx`
- Modify: `apps/desktop/src/App.tsx` (lazy remote install on remote launch)

- [ ] **Step 1: Add the toggle**

In `SettingsScreen.tsx`, add a labeled switch "Deterministic agent status (Claude Code hooks)" bound to `deterministicStatus`. On enable: `await invoke("install_status_hooks", { host: null })`, then `update({ deterministicStatus: true, statusHooks: { ...statusHooks, local: true } })`. On disable: `await invoke("uninstall_status_hooks", { host: null })` for `local` and each host in `statusHooks.hosts`, then `update({ deterministicStatus: false, statusHooks: { local: false, hosts: [] } })`. Follow the existing accessibility rule (the switch needs an `id` + `<label htmlFor>`).

- [ ] **Step 2: Lazy remote install**

In `App.tsx`, when a remote agent session is about to launch with `deterministicStatus` on and `!statusHooks.hosts.includes(ws.remoteHost)`: call `invoke("install_status_hooks", { host: ws.remoteHost })`, then `update({ statusHooks: { ...statusHooks, hosts: [...statusHooks.hosts, ws.remoteHost] } })`. Do this in an effect keyed on the active remote workspace (not in render). Until install resolves, that session falls back to `classifyScreen` (because `targetInstalled` is false), which is acceptable.

- [ ] **Step 3: Manual smoke test (documented, not automated)**

Run: `pnpm dev`, enable the toggle, launch a local Claude session, submit a prompt and let it finish. Verify the pane status goes working → done without screen-scraping (temporarily) and that `~/.claude/settings.json` contains the three sentinel-tagged hooks. Disable the toggle and confirm they are removed and user hooks remain.

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src/components/organisms/SettingsScreen.tsx apps/desktop/src/App.tsx
git commit -m "feat(status): settings toggle + lazy remote hook install (#31)"
```

---

## Phase 8 — Docs + full verification

### Task 11: Docs + green suite

**Files:**
- Modify: `docs/architecture.md`

- [ ] **Step 1: Document the side-channel**

In `docs/architecture.md`, under "Agent status", add a short subsection describing: env-gated hooks → per-session JSONL file → local `notify` watcher / remote 1 s SSH poll → `status-event` → `onEvent`/`reduceStatus`; opt-in via Settings; `classifyScreen` is the fallback when hooks aren't installed for the target.

- [ ] **Step 2: Full verification**

Run:
```bash
cd apps/desktop/src-tauri && cargo test && cargo build
cd ../../.. && pnpm -r typecheck && pnpm -r test
```
Expected: all green.

- [ ] **Step 3: Commit**

```bash
git add docs/architecture.md
git commit -m "docs(status): document deterministic agent status side-channel (#31)"
```

---

## Self-review notes (addressed)

- **Spec coverage:** install (T2–T3), env injection local (T8) + remote (T9), status source local (T5) + remote (T6), fallback gating (T8/T9), UI + cleanup (T7–T10). All five spec layers covered.
- **Remote write gap:** resolved via the SSH stdin-pipe `write_remote_file` (T3), mirroring `write_remote_skill_tree` — no SFTP library needed.
- **Path agreement:** remote path derives purely from `ptyId` via `remoteStatusFilePath` (used by both `buildCommand` and the poller); local path is resolved by the Rust watcher and returned to `usePtySession` for env injection.
- **Parser parity:** `parse_event` (Rust) and `parseStatusLine` (TS) accept the same three events and reject the same malformed input; both are unit-tested.
- **DRY:** `ssh_run` is shared via `pub(crate)` rather than copied.
