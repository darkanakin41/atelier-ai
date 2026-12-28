use crate::commands::pty::PtyMap;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System};
use tauri::State;

/// Minimal per-process shape the ppid-chain walk needs — decoupled from
/// `sysinfo::Process` so the filtering logic below is testable against plain
/// mocked data, without spawning real processes.
pub struct ProcessRecord {
    pub pid: u32,
    pub ppid: Option<u32>,
}

/// One `System`, shared across every `pty_background_children_batch` call
/// instead of a fresh `System::new_with_specifics(...)` (a full OS process
/// enumeration) per pane per poll — the frontend now drives one batched call
/// per poll tick regardless of how many panes are tracked (see
/// `backgroundShellDetector.ts`), and this reuses the same `System` across
/// ticks too. Refreshed via `refresh_processes_specifics` with
/// `remove_dead_processes: true`, not `refresh_specifics` — that method
/// hardcodes `remove_dead_processes: false`, which on a long-lived `System`
/// would let every exited descendant linger in `processes()` forever,
/// permanently latching the background-shell indicator on after the first
/// transient subprocess.
#[derive(Clone)]
pub struct SharedSystem(Arc<Mutex<System>>);

impl Default for SharedSystem {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(System::new_with_specifics(
            RefreshKind::new().with_processes(ProcessRefreshKind::new()),
        ))))
    }
}

/// Indexes `processes` by ppid once per snapshot so the BFS walk below can
/// look up a parent's children in O(1) instead of rescanning the full slice
/// per frontier node.
pub fn index_by_ppid(processes: &[ProcessRecord]) -> HashMap<u32, Vec<u32>> {
    let mut index: HashMap<u32, Vec<u32>> = HashMap::new();
    for proc in processes {
        if let Some(ppid) = proc.ppid {
            index.entry(ppid).or_default().push(proc.pid);
        }
    }
    index
}

/// Every live process whose ppid chain reaches `root_pid` (children,
/// grandchildren, ...), not including `root_pid` itself. `root_pid` need not
/// be present in `index` — its descendants (if any) are still found.
/// The `pid != root_pid` guard matters even though a real process tree can't
/// cycle back to its own root: mocked test data can, and without it a cycle
/// would insert `root_pid` into the result once the walk loops back.
pub fn descendant_pids(index: &HashMap<u32, Vec<u32>>, root_pid: u32) -> HashSet<u32> {
    let mut descendants: HashSet<u32> = HashSet::new();
    let mut frontier = vec![root_pid];
    while let Some(parent) = frontier.pop() {
        let Some(children) = index.get(&parent) else {
            continue;
        };
        for &pid in children {
            if pid != root_pid && descendants.insert(pid) {
                frontier.push(pid);
            }
        }
    }
    descendants
}

fn process_records(system: &System) -> Vec<ProcessRecord> {
    system
        .processes()
        .values()
        .map(|proc| ProcessRecord { pid: proc.pid().as_u32(), ppid: proc.parent().map(|p| p.as_u32()) })
        .collect()
}

/// The live descendants of one process, for a caller that asks once and not on a poll.
#[cfg(unix)]
pub(crate) fn live_descendants(root_pid: u32) -> HashSet<u32> {
    let system = System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new()));
    descendant_pids(&index_by_ppid(&process_records(&system)), root_pid)
}

// async so the process-table enumeration below (a full OS-level snapshot,
// same cost class as the blocking calls in commands::system) runs off the
// main thread — a synchronous command body would otherwise block it.
//
// Batched over `ids` rather than one call per pane: the frontend now runs a
// single shared poll interval (see backgroundShellDetector.ts) that fetches
// descendants for every currently-tracked ptyId in one round trip, so the
// process table is enumerated once per tick no matter how many panes are
// tracked.
#[tauri::command]
pub async fn pty_background_children_batch(
    pty_state: State<'_, PtyMap>,
    system_state: State<'_, SharedSystem>,
    ids: Vec<String>,
) -> Result<HashMap<String, Vec<u32>>, String> {
    let roots: Vec<(String, u32)> = ids
        .into_iter()
        .filter_map(|id| pty_state.pid_for(&id).map(|pid| (id, pid)))
        .collect();

    let system = system_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut system = system.0.lock().unwrap_or_else(|e| e.into_inner());
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::new());
        let processes = process_records(&system);
        drop(system);

        let index = index_by_ppid(&processes);
        roots
            .into_iter()
            .map(|(id, root_pid)| (id, descendant_pids(&index, root_pid).into_iter().collect()))
            .collect::<HashMap<String, Vec<u32>>>()
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(pid: u32, ppid: u32) -> ProcessRecord {
        ProcessRecord { pid, ppid: Some(ppid) }
    }

    fn descendants_of(processes: &[ProcessRecord], root_pid: u32) -> HashSet<u32> {
        descendant_pids(&index_by_ppid(processes), root_pid)
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_live_child_of_a_running_process() {
        let mut child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
        let descendants = live_descendants(std::process::id());
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(descendants.contains(&child.id()));
    }

    #[test]
    fn finds_direct_and_transitive_children() {
        let processes = vec![rec(2, 1), rec(3, 2), rec(4, 3), rec(99, 1)];
        let descendants = descendants_of(&processes, 1);
        assert_eq!(descendants, HashSet::from([2, 3, 4, 99]));
    }

    #[test]
    fn ignores_processes_outside_the_ppid_chain() {
        let processes = vec![rec(2, 1), rec(50, 60)];
        let descendants = descendants_of(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }

    #[test]
    fn returns_empty_when_root_has_no_children() {
        let processes = vec![rec(2, 99)];
        assert!(descendants_of(&processes, 1).is_empty());
    }

    #[test]
    fn root_pid_itself_is_never_included() {
        let processes = vec![ProcessRecord { pid: 1, ppid: None }, rec(2, 1)];
        let descendants = descendants_of(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }

    #[test]
    fn a_process_with_no_ppid_is_never_a_descendant() {
        let processes = vec![ProcessRecord { pid: 5, ppid: None }];
        assert!(descendants_of(&processes, 1).is_empty());
    }

    #[test]
    fn a_reparented_cycle_does_not_infinite_loop() {
        // Pathological/mocked data only (a real process tree can't cycle) —
        // guards the frontier walk against ever repeating a pid.
        let processes = vec![rec(2, 1), rec(1, 2)];
        let descendants = descendants_of(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }

    #[test]
    fn index_by_ppid_groups_children_under_their_parent() {
        let processes = vec![rec(2, 1), rec(3, 1), rec(4, 2)];
        let index = index_by_ppid(&processes);
        assert_eq!(index.get(&1).map(|v| v.len()), Some(2));
        assert_eq!(index.get(&2), Some(&vec![4]));
        assert_eq!(index.get(&3), None);
    }

    #[test]
    fn index_by_ppid_omits_processes_with_no_ppid() {
        let processes = vec![ProcessRecord { pid: 1, ppid: None }];
        let index = index_by_ppid(&processes);
        assert!(index.values().flatten().next().is_none());
    }
}
