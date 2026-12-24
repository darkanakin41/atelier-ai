use crate::commands::process_tree::index_by_ppid;
use crate::commands::remote_process_tree::{parse_processes, shell_event, RemoteShellEvent};
use crate::commands::ssh::{check_ssh_output, shell_quote, SshTarget};
use crate::commands::status_watch::{status_events, StatusEvent};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// What a remote pane asks its host's poll to read, each with its remote path.
pub(crate) enum RemoteWork {
    /// The status file, tailed.
    Status(String),
    /// The marker holding the pid at the root of the pane's process tree.
    Shell(String),
}

#[derive(Clone, Copy)]
pub(crate) enum Slot {
    Status,
    Shell,
}

#[derive(Clone)]
struct StatusTail {
    path: String,
    offset: u64,
    /// Until a poll is known to have emptied the file, nothing is read from it,
    /// so a prior run's events don't replay.
    needs_reset: bool,
    /// Tells a restarted watch from the one an in-flight poll was started for.
    serial: u64,
}

struct SessionWatch {
    /// `None` until `connect`. Set once, so a host edited between the two
    /// starts of a pane can't have two poll threads read the same lines.
    connection: Option<PathBuf>,
    status: Option<StatusTail>,
    root_pid_path: Option<String>,
}

#[derive(Default)]
struct Registry {
    sessions: HashMap<String, SessionWatch>,
    // Ids for which a stop found no entry yet: its matching start is still in
    // flight over a separate async IPC call. Same kill-before-start race
    // pending_registry.rs guards for PtyMap/TitleWatcherMap/the local
    // StatusWatcherMap. Without it the eventual start would be polled for good,
    // with nothing left to stop it (#514).
    pending_stops: HashSet<String>,
    /// Each shared connection with a live poll thread, and whether a new status
    /// file asks it not to wait for its next turn.
    pollers: HashMap<PathBuf, bool>,
    last_serial: u64,
}

/// Every remote pane's watches. One thread per host polls all of the host's
/// panes with one ssh command, so the number of ssh processes doesn't grow
/// with the number of panes.
#[derive(Clone, Default)]
pub struct RemoteWatchMap(Arc<(Mutex<Registry>, Condvar)>);

struct SessionPoll {
    id: String,
    status: Option<StatusTail>,
    root_pid_path: Option<String>,
}

enum PollEvent {
    Status(StatusEvent),
    Shell(RemoteShellEvent),
}

impl RemoteWatchMap {
    fn lock(&self) -> MutexGuard<'_, Registry> {
        self.0 .0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Adds `work` to `id`'s entry, creating it if needed; the same kind of
    /// work registered again (a restart without a stop) replaces the first.
    /// Returns whether the caller must `connect` a new entry. An id stopped
    /// before its first start is dropped instead (`pending_stops`, consumed
    /// under the same lock as the insert).
    fn register(&self, id: &str, work: RemoteWork) -> bool {
        let mut guard = self.lock();
        let registry = &mut *guard;
        let is_new = !registry.sessions.contains_key(id);
        if is_new && registry.pending_stops.remove(id) {
            return false;
        }
        registry.last_serial += 1;
        let watch = registry.sessions.entry(id.to_string()).or_insert_with(|| SessionWatch {
            connection: None,
            status: None,
            root_pid_path: None,
        });
        match work {
            RemoteWork::Status(path) => {
                watch.status = Some(StatusTail { path, offset: 0, needs_reset: true, serial: registry.last_serial });
                if let Some(woken) = watch.connection.as_ref().and_then(|connection| registry.pollers.get_mut(connection)) {
                    *woken = true;
                    self.0 .1.notify_all();
                }
            }
            RemoteWork::Shell(path) => watch.root_pid_path = Some(path),
        }
        is_new
    }

    /// Puts `id`'s entry on `connection`, unless it stopped since or already has
    /// one. Returns whether the caller must run the connection's poll loop.
    fn connect(&self, id: &str, connection: &Path) -> bool {
        let mut guard = self.lock();
        let registry = &mut *guard;
        let Some(watch) = registry.sessions.get_mut(id).filter(|watch| watch.connection.is_none()) else { return false };
        watch.connection = Some(connection.to_path_buf());
        if let Some(woken) = registry.pollers.get_mut(connection) {
            *woken |= watch.status.is_some();
            self.0 .1.notify_all();
            return false;
        }
        registry.pollers.insert(connection.to_path_buf(), false);
        true
    }

    /// Drops one kind of work for `id`, and the whole entry once both are gone.
    /// The host's poll thread ends by itself when no entry uses it. Never waits
    /// for a poll in progress.
    pub(crate) fn unregister(&self, id: &str, slot: Slot) {
        let mut registry = self.lock();
        let Some(watch) = registry.sessions.get_mut(id) else {
            registry.pending_stops.insert(id.to_string());
            return;
        };
        match slot {
            Slot::Status => watch.status = None,
            Slot::Shell => watch.root_pid_path = None,
        }
        if watch.status.is_none() && watch.root_pid_path.is_none() {
            registry.sessions.remove(id);
        }
    }

    /// What to poll on `connection` now, or `None` when nothing uses it any
    /// more: the poller is then forgotten under the same lock, so a pane that
    /// starts later gets a new thread. `with_shells` is false for a poll ahead
    /// of time, as the frontend counts process-tree observations as time.
    fn next_polls(&self, connection: &Path, with_shells: bool) -> Option<Vec<SessionPoll>> {
        let mut registry = self.lock();
        let polls: Vec<SessionPoll> = registry
            .sessions
            .iter()
            .filter(|(_, watch)| watch.connection.as_deref() == Some(connection))
            .map(|(id, watch)| SessionPoll {
                id: id.clone(),
                status: watch.status.clone(),
                root_pid_path: watch.root_pid_path.clone().filter(|_| with_shells),
            })
            .collect();
        if polls.is_empty() {
            registry.pollers.remove(connection);
            return None;
        }
        registry.pollers.insert(connection.to_path_buf(), false);
        Some(polls)
    }

    fn wait_for_next_poll(&self, connection: &Path, until: Instant) {
        let left = until.saturating_duration_since(Instant::now());
        let asleep = |registry: &mut Registry| registry.pollers.get(connection) == Some(&false);
        let _ = self.0 .1.wait_timeout_while(self.lock(), left, asleep);
    }

    /// Turns a poll's output into events and moves the offsets past the lines
    /// it read. A session stopped or restarted since the poll began is skipped.
    fn apply(&self, polls: &[SessionPoll], output: &[u8]) -> Vec<PollEvent> {
        let mut frames = split_frames(output);
        let processes = index_by_ppid(&parse_processes(&String::from_utf8_lossy(&frames.remove("P").unwrap_or_default())));
        let mut events = Vec::new();
        let mut registry = self.lock();
        for (i, poll) in polls.iter().enumerate() {
            let Some(watch) = registry.sessions.get_mut(&poll.id) else { continue };
            let mut current =
                watch.status.as_mut().filter(|now| poll.status.as_ref().is_some_and(|then| then.serial == now.serial));
            if let Some(tail) = current.as_mut().filter(|_| frames.contains_key(&format!("N{i}"))) {
                tail.needs_reset = false;
            }
            let current = current.filter(|tail| !tail.needs_reset);
            if let (Some(tail), Some(bytes)) = (current, frames.remove(&format!("S{i}"))) {
                // Only consume up to the last newline so a line read mid-append
                // isn't dropped; the rest is reread from the same offset. A full
                // chunk without one is no status line, and is skipped.
                let consumed = match bytes.iter().rposition(|&b| b == b'\n') {
                    Some(newline) => newline + 1,
                    None if bytes.len() >= MAX_CHUNK_BYTES => bytes.len(),
                    None => 0,
                };
                tail.offset += consumed as u64;
                let lines = String::from_utf8_lossy(&bytes[..consumed]);
                events.extend(status_events(&poll.id, &lines).into_iter().map(PollEvent::Status));
            }
            // `ps` always lists itself, so an empty table means it failed.
            if processes.is_empty() || watch.root_pid_path != poll.root_pid_path {
                continue;
            }
            if let Some(marker) = frames.remove(&format!("R{i}")) {
                let event = shell_event(&poll.id, &String::from_utf8_lossy(&marker), &processes);
                events.extend(event.map(PollEvent::Shell));
            }
        }
        events
    }
}

const MAX_CHUNK_BYTES: usize = 1024 * 1024;

/// One command that reads every polled file and, if a process tree is wanted,
/// the host's process table once. Programs on the host write the status files,
/// so `frame` puts its tag in front of every line it copies: no content can
/// pass for another session's frame. `echo` ends each frame, so a last line
/// without a newline stays apart from the next frame and `split_frames` can
/// restore the exact bytes. The leading blank line does the same for what a
/// login shell prints first. `-f` keeps a FIFO from blocking the host's poll. An
/// `N` line says that a new status file was emptied.
///
/// Paths have passed `is_safe_remote_path`, and are double-quoted so `$HOME`
/// still expands. It runs in `sh` whatever the user's login shell is.
fn poll_script(polls: &[SessionPoll]) -> String {
    let mut script = format!(
        "exec 2>/dev/null; export LC_ALL=C; frame() {{ echo; [ -f \"$2\" ] || return 0; \
         {{ tail -c +\"$3\" \"$2\" | head -c {MAX_CHUNK_BYTES}; echo; }} | sed \"s/^/$1 /\"; }}; "
    );
    for (i, poll) in polls.iter().enumerate() {
        if let Some(StatusTail { path, offset, needs_reset, .. }) = &poll.status {
            if *needs_reset {
                script += &format!("mkdir -p \"$(dirname \"{path}\")\"; rm -f \"{path}\"; ( : > \"{path}\" ) && printf '\\nN{i} \\n'; ");
            }
            // tail -c +N is 1-based.
            script += &format!("frame S{i} \"{path}\" {}; ", offset + 1);
        }
        if let Some(path) = &poll.root_pid_path {
            script += &format!("frame R{i} \"{path}\" 1; ");
        }
    }
    if polls.iter().any(|poll| poll.root_pid_path.is_some()) {
        script += "echo; ps -Ao pid=,ppid= | sed 's/^/P /'; ";
    }
    format!("sh -c {}", shell_quote(&(script + "exit 0")))
}

/// Each frame's content by tag, without the newline `poll_script` adds at its
/// end. Lines without a tag are not from `poll_script` and are left out.
fn split_frames(output: &[u8]) -> HashMap<String, Vec<u8>> {
    let mut frames: HashMap<String, Vec<u8>> = HashMap::new();
    for line in output.split_inclusive(|&b| b == b'\n') {
        let Some(space) = line.iter().position(|&b| b == b' ') else { continue };
        let tag = String::from_utf8_lossy(&line[..space]).into_owned();
        frames.entry(tag).or_default().extend(&line[space + 1..]);
    }
    for content in frames.values_mut() {
        content.pop();
    }
    frames
}

/// Without a shared connection, every poll pays a full connection and re-auth
/// instead of reusing one, so the cadence backs off (#418, #420).
fn poll_interval(shares_connection: bool) -> Duration {
    Duration::from_secs(if shares_connection { 1 } else { 5 })
}

/// A remote read that hangs would otherwise stop the polls of all of the
/// host's panes for good.
const POLL_TIMEOUT: Duration = Duration::from_secs(30);

/// A failed poll moves no offset, so the next one reads the same lines again.
fn poll_until_unused(
    map: &RemoteWatchMap,
    connection: &Path,
    interval: impl Fn() -> Duration,
    run: impl Fn(&str) -> Result<Vec<u8>, String>,
    mut emit: impl FnMut(PollEvent),
) {
    let mut next_turn = Instant::now();
    loop {
        let on_time = Instant::now() >= next_turn;
        let Some(polls) = map.next_polls(connection, on_time) else { return };
        if let Ok(output) = run(&poll_script(&polls)) {
            map.apply(&polls, &output).into_iter().for_each(&mut emit);
        }
        if on_time {
            next_turn = Instant::now() + interval();
        }
        map.wait_for_next_poll(connection, next_turn);
    }
}

/// Watches `work` for pane `id` on `host`'s poll thread, and starts that thread
/// if the host has none. A pane keeps the target the host had when it started:
/// after an edit, panes on the old and the new target are polled apart. The
/// entry is made at once, so a later stop finds it, and the target is resolved
/// off the caller's thread, which is the main one.
pub(crate) fn start(app: &AppHandle, id: String, host: &str, work: RemoteWork) {
    let map = app.state::<RemoteWatchMap>().inner().clone();
    if !map.register(&id, work) {
        return;
    }
    let (app, host) = (app.clone(), host.to_string());
    std::thread::spawn(move || {
        let target = SshTarget::current(&host);
        if !map.connect(&id, target.control_path()) {
            return;
        }
        let run = |script: &str| {
            let output = target.run_within(script, POLL_TIMEOUT)?;
            check_ssh_output(&output)?;
            Ok(output.stdout)
        };
        let emit = |event| {
            let _ = match event {
                PollEvent::Status(event) => app.emit("status-event", event),
                PollEvent::Shell(event) => app.emit("remote-shell-children", event),
            };
        };
        poll_until_unused(&map, target.control_path(), || poll_interval(target.shares_connection()), run, emit);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOST: &str = "/run/box.sock";

    fn status(path: &str) -> RemoteWork {
        RemoteWork::Status(path.into())
    }

    fn shell(path: &str) -> RemoteWork {
        RemoteWork::Shell(path.into())
    }

    fn register(map: &RemoteWatchMap, id: &str, work: RemoteWork) -> bool {
        map.register(id, work) && map.connect(id, Path::new(HOST))
    }

    fn polled_ids(map: &RemoteWatchMap, connection: &str) -> Vec<String> {
        let polls = map.next_polls(Path::new(connection), true).unwrap_or_default();
        let mut ids: Vec<String> = polls.into_iter().map(|poll| poll.id).collect();
        ids.sort();
        ids
    }

    fn status_names(events: &[PollEvent]) -> Vec<(String, String)> {
        let mut names: Vec<_> = events
            .iter()
            .filter_map(|event| match event {
                PollEvent::Status(event) => Some((event.id.clone(), event.event.clone())),
                PollEvent::Shell(_) => None,
            })
            .collect();
        names.sort();
        names
    }

    fn pair(id: &str, event: &str) -> (String, String) {
        (id.into(), event.into())
    }

    #[test]
    fn only_the_first_work_on_a_host_starts_a_poll_thread() {
        let map = RemoteWatchMap::default();
        assert!(register(&map, "a", status("a")));
        assert!(!register(&map, "a", shell("a")));
        assert!(!register(&map, "b", status("b")));
        assert!(map.register("c", status("c")));
        assert!(map.connect("c", Path::new("/run/other.sock")));
        assert_eq!(polled_ids(&map, HOST), ["a", "b"]);
        assert_eq!(polled_ids(&map, "/run/other.sock"), ["c"]);
    }

    #[test]
    fn a_session_is_polled_until_both_kinds_of_work_stop() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        register(&map, "a", shell("a"));
        register(&map, "b", status("b"));

        map.unregister("a", Slot::Status);
        assert_eq!(polled_ids(&map, HOST), ["a", "b"]);
        map.unregister("a", Slot::Shell);
        assert_eq!(polled_ids(&map, HOST), ["b"]);
    }

    #[test]
    fn a_host_gets_a_new_poll_thread_after_its_last_pane_stopped() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        map.unregister("a", Slot::Status);
        assert!(map.next_polls(Path::new(HOST), true).is_none(), "the thread must end");
        assert!(register(&map, "b", status("b")));
    }

    #[test]
    fn a_stop_that_races_ahead_of_its_start_is_honored_not_dropped() {
        for (slot, work) in [(Slot::Status, status("a")), (Slot::Shell, shell("a"))] {
            let map = RemoteWatchMap::default();
            map.unregister("a", slot);
            assert!(map.lock().pending_stops.contains("a"));

            assert!(!register(&map, "a", work), "must not start a poll thread for a stopped id");
            let registry = map.lock();
            assert!(registry.sessions.is_empty());
            assert!(registry.pending_stops.is_empty(), "the pending stop must be consumed");
        }
    }

    #[test]
    fn a_host_edited_between_a_panes_two_starts_does_not_split_its_polling() {
        let map = RemoteWatchMap::default();
        assert!(map.register("a", status("a")));
        assert!(!map.register("a", shell("a")), "one entry, one connection");
        assert!(map.connect("a", Path::new(HOST)));
        assert!(!map.connect("a", Path::new("/run/edited.sock")));
        assert_eq!(polled_ids(&map, HOST), ["a"]);
        assert!(polled_ids(&map, "/run/edited.sock").is_empty());
    }

    #[test]
    fn a_pane_stopped_before_its_host_is_resolved_starts_no_poll_thread() {
        let map = RemoteWatchMap::default();
        assert!(map.register("a", status("a")));
        map.unregister("a", Slot::Status);
        assert!(!map.connect("a", Path::new(HOST)));
        assert!(map.lock().pollers.is_empty());
    }

    #[test]
    fn a_poll_answers_the_wake_so_the_loop_waits_again() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        register(&map, "b", status("b"));
        map.next_polls(Path::new(HOST), true).unwrap();
        let started = Instant::now();
        map.wait_for_next_poll(Path::new(HOST), started + Duration::from_millis(50));
        assert!(started.elapsed() >= Duration::from_millis(50));
    }

    #[test]
    fn a_new_status_file_is_polled_early_without_shifting_the_turns_of_the_rest() {
        let interval = Duration::from_millis(1500);
        let map = RemoteWatchMap::default();
        register(&map, "a", shell("a.pid"));
        let runs = std::cell::RefCell::new(Vec::new());
        let run = |script: &str| {
            runs.borrow_mut().push((script.contains("ps -Ao"), Instant::now()));
            match runs.borrow().len() {
                1 => drop(register(&map, "b", status("b"))),
                3 => {
                    map.unregister("a", Slot::Shell);
                    map.unregister("b", Slot::Status);
                }
                _ => {}
            }
            Err("no output".to_string())
        };
        poll_until_unused(&map, Path::new(HOST), || interval, run, |_| {});
        let runs = runs.into_inner();
        let with_trees: Vec<bool> = runs.iter().map(|(trees, _)| *trees).collect();
        assert_eq!(with_trees, [true, false, true]);
        assert!(runs[2].1.duration_since(runs[0].1) >= interval);
    }

    #[test]
    fn a_process_tree_watch_stopped_or_changed_during_a_poll_gives_no_event() {
        let map = RemoteWatchMap::default();
        for id in ["changed", "kept", "stopped"] {
            register(&map, id, status(id));
            register(&map, id, shell(id));
        }
        let polls = map.next_polls(Path::new(HOST), true).unwrap();
        map.unregister("stopped", Slot::Shell);
        register(&map, "changed", shell("other.pid"));

        let markers: String = (0..3).map(|i| format!("R{i} 100\nR{i} \n")).collect();
        let events = map.apply(&polls, format!("{markers}P 100 1\n").as_bytes());
        let ids: Vec<&str> = events
            .iter()
            .map(|event| match event {
                PollEvent::Shell(event) => event.id.as_str(),
                PollEvent::Status(event) => panic!("{}", event.id),
            })
            .collect();
        assert_eq!(ids, ["kept"]);
    }

    #[test]
    fn a_poll_ahead_of_time_leaves_out_the_process_trees() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        register(&map, "a", shell("a.pid"));
        let polls = map.next_polls(Path::new(HOST), false).unwrap();
        assert!(polls[0].status.is_some());
        assert!(polls[0].root_pid_path.is_none());
        assert!(!poll_script(&polls).contains("ps -Ao"));
    }

    #[test]
    fn a_new_status_file_ends_the_wait_and_a_process_tree_does_not() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        map.next_polls(Path::new(HOST), true);
        register(&map, "b", shell("b"));
        let started = Instant::now();
        map.wait_for_next_poll(Path::new(HOST), started + Duration::from_millis(50));
        assert!(started.elapsed() >= Duration::from_millis(50));

        register(&map, "b", status("b"));
        map.wait_for_next_poll(Path::new(HOST), Instant::now() + Duration::from_secs(60));
        assert!(started.elapsed() < Duration::from_secs(30));
    }

    #[test]
    fn a_result_for_a_stopped_or_restarted_watch_is_dropped() {
        let map = RemoteWatchMap::default();
        register(&map, "gone", status("gone"));
        register(&map, "again", status("again"));
        let polls = map.next_polls(Path::new(HOST), true).unwrap();
        map.unregister("gone", Slot::Status);
        register(&map, "again", status("again"));

        let line = "{\"event\":\"done\"}";
        let events = map.apply(&polls, format!("N0 \nN1 \nS0 {line}\nS0 \nS1 {line}\nS1 \n").as_bytes());
        assert!(events.is_empty());
        let tail = map.lock().sessions["again"].status.clone().unwrap();
        assert_eq!((tail.offset, tail.needs_reset), (0, true));
    }

    #[test]
    fn a_failed_process_listing_is_no_event() {
        let map = RemoteWatchMap::default();
        register(&map, "a", shell("a"));
        let polls = map.next_polls(Path::new(HOST), true).unwrap();
        assert!(map.apply(&polls, b"R0 100\nR0 \n").is_empty());
        assert_eq!(map.apply(&polls, b"R0 100\nR0 \nP 100 1\n").len(), 1);
    }

    #[test]
    fn a_huge_chunk_without_a_line_is_skipped_rather_than_reread_forever() {
        let map = RemoteWatchMap::default();
        register(&map, "a", status("a"));
        let polls = map.next_polls(Path::new(HOST), true).unwrap();
        let output = [b"N0 \nS0 ".as_slice(), &vec![b'x'; MAX_CHUNK_BYTES], b"\n"].concat();
        map.apply(&polls, &output);
        assert_eq!(map.lock().sessions["a"].status.as_ref().unwrap().offset, MAX_CHUNK_BYTES as u64);
    }

    #[test]
    fn split_frames_leaves_out_lines_without_a_tag() {
        let frames = split_frames(b"motd\n\nS0 a\nS0 b\n\nS1 \n");
        assert_eq!(frames["S0"], b"a\nb");
        assert_eq!(frames["S1"], b"");
        assert_eq!(frames.len(), 2);
    }

    #[test]
    fn the_poll_backs_off_only_without_a_shared_connection() {
        assert_eq!(poll_interval(true), Duration::from_secs(1));
        assert_eq!(poll_interval(false), Duration::from_secs(5));
    }

    /// Runs the poll command in a local shell, as sshd would on the host.
    #[cfg(unix)]
    mod run {
        use super::*;
        use std::cell::Cell;
        use std::io::Write;
        use std::process::Command;

        const DONE: &str = "{\"event\":\"done\"}\n";
        const STARTED: &str = "{\"event\":\"started\"}\n";

        struct Scratch(PathBuf);

        impl Scratch {
            fn new(name: &str) -> Self {
                let dir = std::env::temp_dir().join(format!("atelier-remote-watch-{name}-{}", std::process::id()));
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::create_dir_all(&dir).unwrap();
                Self(dir)
            }

            fn path(&self, name: &str) -> String {
                self.0.join(name).to_str().unwrap().to_string()
            }

            fn append(&self, name: &str, text: &str) {
                let mut file = std::fs::OpenOptions::new().create(true).append(true).open(self.0.join(name)).unwrap();
                file.write_all(text.as_bytes()).unwrap();
            }
        }

        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        fn run_in(shell: &str, script: &str) -> Result<Vec<u8>, String> {
            let output = Command::new(shell).arg("-c").arg(script).output().map_err(|e| e.to_string())?;
            check_ssh_output(&output)?;
            Ok(output.stdout)
        }

        fn poll(map: &RemoteWatchMap) -> Vec<PollEvent> {
            let polls = map.next_polls(Path::new(HOST), true).unwrap();
            map.apply(&polls, &run_in("sh", &poll_script(&polls)).unwrap())
        }

        #[test]
        fn each_session_reads_its_own_lines_once_across_polls_and_panes_coming_and_going() {
            let dir = Scratch::new("offsets");
            let map = RemoteWatchMap::default();
            dir.append("a", "{\"event\":\"blocked\"}\n");
            register(&map, "a", status(&dir.path("a")));
            assert!(poll(&map).is_empty(), "a prior run's events must not replay");

            dir.append("a", STARTED);
            register(&map, "b", status(&dir.path("new/b")));
            assert_eq!(status_names(&poll(&map)), [pair("a", "started")]);
            assert!(poll(&map).is_empty());

            dir.append("a", "{\"event\":");
            dir.append("new/b", DONE);
            assert_eq!(status_names(&poll(&map)), [pair("b", "done")]);
            dir.append("a", "\"done\"}\n");
            map.unregister("b", Slot::Status);
            assert_eq!(status_names(&poll(&map)), [pair("a", "done")]);
        }

        #[test]
        fn a_failed_poll_neither_loses_nor_repeats_a_line() {
            let dir = Scratch::new("failed");
            let map = RemoteWatchMap::default();
            register(&map, "a", status(&dir.path("a")));
            poll(&map);
            dir.append("a", DONE);
            map.next_polls(Path::new(HOST), true).unwrap();
            assert_eq!(status_names(&poll(&map)), [pair("a", "done")]);
            assert!(poll(&map).is_empty());
        }

        #[test]
        fn a_failed_first_poll_does_not_replay_a_prior_run() {
            let dir = Scratch::new("failed-first");
            let map = RemoteWatchMap::default();
            dir.append("a", STARTED);
            register(&map, "a", status(&dir.path("a")));
            map.next_polls(Path::new(HOST), true).unwrap();
            assert!(poll(&map).is_empty());
            dir.append("a", DONE);
            assert_eq!(status_names(&poll(&map)), [pair("a", "done")]);
        }

        #[test]
        fn a_file_that_cannot_be_emptied_is_not_read() {
            let dir = Scratch::new("no-reset");
            let map = RemoteWatchMap::default();
            register(&map, "a", status(&dir.path("a")));
            let polls = map.next_polls(Path::new(HOST), true).unwrap();
            let output = format!("S0 {STARTED}S0 \n");
            assert!(map.apply(&polls, output.as_bytes()).is_empty());
            assert!(map.lock().sessions["a"].status.as_ref().unwrap().needs_reset);
        }

        #[test]
        fn a_missing_unreadable_or_blocking_file_does_not_stop_the_other_sessions() {
            let dir = Scratch::new("bad-files");
            let map = RemoteWatchMap::default();
            for id in ["dir", "fifo", "missing", "ok"] {
                register(&map, id, status(&dir.path(id)));
            }
            poll(&map);
            for id in ["dir", "fifo", "missing"] {
                std::fs::remove_file(dir.path(id)).unwrap();
            }
            std::fs::create_dir(dir.path("dir")).unwrap();
            assert!(Command::new("mkfifo").arg(dir.path("fifo")).status().unwrap().success());
            dir.append("ok", DONE);
            assert_eq!(status_names(&poll(&map)), [pair("ok", "done")]);
        }

        #[test]
        fn a_status_file_cannot_pass_for_another_session() {
            let dir = Scratch::new("forged");
            let map = RemoteWatchMap::default();
            for id in ["a", "b"] {
                register(&map, id, status(&dir.path(id)));
            }
            register(&map, "b", shell(&dir.path("b.pid")));
            poll(&map);
            let forged: String = (0..2).map(|i| format!("\nS{i} {DONE}\r\nR{i} 1\nP 2 1\n")).collect();
            dir.append("a", &format!("{STARTED}{forged}"));
            let events = poll(&map);
            assert_eq!(status_names(&events), [pair("a", "started")]);
            assert_eq!(events.len(), 1, "no process tree without b's marker");
            assert_eq!(map.lock().sessions["b"].status.as_ref().unwrap().offset, 0);
        }

        #[test]
        fn one_process_listing_serves_every_session() {
            let dir = Scratch::new("trees");
            let map = RemoteWatchMap::default();
            let parent = std::process::id();
            let mut child = Command::new("sleep").arg("60").spawn().unwrap();
            for (id, root) in [("a", parent), ("b", child.id())] {
                std::fs::write(dir.path(id), format!("{root}\n")).unwrap();
                register(&map, id, shell(&dir.path(id)));
            }
            register(&map, "starting", shell(&dir.path("no-marker-yet")));
            let polls = map.next_polls(Path::new(HOST), true).unwrap();
            let script = poll_script(&polls);
            let events = map.apply(&polls, &run_in("sh", &script).unwrap());
            child.kill().unwrap();
            child.wait().unwrap();

            assert_eq!(script.matches("ps -Ao").count(), 1);
            let trees: HashMap<String, RemoteShellEvent> = events
                .into_iter()
                .filter_map(|event| match event {
                    PollEvent::Shell(event) => Some((event.id.clone(), event)),
                    PollEvent::Status(_) => None,
                })
                .collect();
            assert_eq!(trees.len(), 2);
            assert!(trees["a"].pids.contains(&child.id()));
            assert_eq!((trees["b"].root_pid, trees["b"].pids.len()), (child.id(), 0));
        }

        #[test]
        fn the_poll_works_from_any_login_shell() {
            let dir = Scratch::new("login-shells");
            let mut ran = Vec::new();
            for login in ["sh", "bash", "zsh", "fish", "csh", "tcsh", "dash"] {
                if Command::new(login).arg("-c").arg("true").output().is_err() {
                    continue;
                }
                let map = RemoteWatchMap::default();
                register(&map, "a", status(&dir.path(login)));
                let polls = map.next_polls(Path::new(HOST), true).unwrap();
                map.apply(&polls, &run_in(login, &poll_script(&polls)).unwrap());
                dir.append(login, DONE);
                let polls = map.next_polls(Path::new(HOST), true).unwrap();
                let events = map.apply(&polls, &run_in(login, &poll_script(&polls)).unwrap());
                assert_eq!(status_names(&events), [pair("a", "done")], "{login}");
                ran.push(login);
            }
            if cfg!(target_os = "linux") {
                assert!(ran.contains(&"sh") && ran.contains(&"bash"), "only ran {ran:?}");
            }
        }

        #[test]
        fn one_command_per_turn_whatever_the_number_of_panes() {
            let dir = Scratch::new("starts");
            for panes in [1, 8] {
                let map = RemoteWatchMap::default();
                for i in 0..panes {
                    register(&map, &i.to_string(), status(&dir.path(&format!("{panes}-{i}"))));
                    register(&map, &i.to_string(), shell(&dir.path("pid")));
                }
                let runs = Cell::new(0);
                let run = |script: &str| {
                    runs.set(runs.get() + 1);
                    if runs.get() == 5 {
                        (0..panes).for_each(|i| map.unregister(&i.to_string(), Slot::Status));
                        (0..panes).for_each(|i| map.unregister(&i.to_string(), Slot::Shell));
                    }
                    run_in("sh", script)
                };
                poll_until_unused(&map, Path::new(HOST), || Duration::ZERO, run, |_| {});
                assert_eq!(runs.get(), 5, "{panes} panes");
            }
        }

        #[test]
        fn a_stop_does_not_wait_for_a_poll_in_progress() {
            let map = RemoteWatchMap::default();
            register(&map, "a", status("a"));
            let run = |_: &str| {
                let map = map.clone();
                let stop = std::thread::spawn(move || map.unregister("a", Slot::Status));
                let deadline = Instant::now() + Duration::from_secs(10);
                while !stop.is_finished() {
                    assert!(Instant::now() < deadline, "the stop waits for the poll");
                    std::thread::sleep(Duration::from_millis(5));
                }
                Err("connection lost".to_string())
            };
            poll_until_unused(&map, Path::new(HOST), || Duration::ZERO, run, |_| {});
            assert!(map.lock().pollers.is_empty());
        }
    }
}
