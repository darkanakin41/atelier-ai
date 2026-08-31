use crate::commands::pty::PtyMap;
use std::collections::HashSet;
use sysinfo::{ProcessRefreshKind, RefreshKind, System};
use tauri::State;

/// Minimal per-process shape the ppid-chain walk needs — decoupled from
/// `sysinfo::Process` so the filtering logic below is testable against plain
/// mocked data, without spawning real processes.
pub struct ProcessRecord {
    pub pid: u32,
    pub ppid: Option<u32>,
}

/// Every live process whose ppid chain reaches `root_pid` (children,
/// grandchildren, ...), not including `root_pid` itself. `root_pid` need not
/// be present in `processes` — its descendants (if any) are still found.
/// The `proc.pid != root_pid` guard matters even though a real process tree
/// can't cycle back to its own root: mocked test data can, and without it a
/// cycle would insert `root_pid` into the result once the walk loops back.
pub fn descendant_pids(processes: &[ProcessRecord], root_pid: u32) -> HashSet<u32> {
    let mut descendants: HashSet<u32> = HashSet::new();
    let mut frontier = vec![root_pid];
    while let Some(parent) = frontier.pop() {
        for proc in processes {
            if proc.pid != root_pid && proc.ppid == Some(parent) && descendants.insert(proc.pid) {
                frontier.push(proc.pid);
            }
        }
    }
    descendants
}

// async so the process-table enumeration below (a full OS-level snapshot,
// same cost class as the blocking calls in commands::system) runs off the
// main thread — a synchronous command body would otherwise block it.
#[tauri::command]
pub async fn pty_background_children(state: State<'_, PtyMap>, id: String) -> Result<Vec<u32>, String> {
    let Some(root_pid) = state.pid_for(&id) else {
        return Ok(Vec::new());
    };

    tauri::async_runtime::spawn_blocking(move || {
        let system =
            System::new_with_specifics(RefreshKind::new().with_processes(ProcessRefreshKind::new()));
        let processes: Vec<ProcessRecord> = system
            .processes()
            .values()
            .map(|proc| ProcessRecord {
                pid: proc.pid().as_u32(),
                ppid: proc.parent().map(|p| p.as_u32()),
            })
            .collect();
        descendant_pids(&processes, root_pid).into_iter().collect()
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

    #[test]
    fn finds_direct_and_transitive_children() {
        let processes = vec![rec(2, 1), rec(3, 2), rec(4, 3), rec(99, 1)];
        let descendants = descendant_pids(&processes, 1);
        assert_eq!(descendants, HashSet::from([2, 3, 4, 99]));
    }

    #[test]
    fn ignores_processes_outside_the_ppid_chain() {
        let processes = vec![rec(2, 1), rec(50, 60)];
        let descendants = descendant_pids(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }

    #[test]
    fn returns_empty_when_root_has_no_children() {
        let processes = vec![rec(2, 99)];
        assert!(descendant_pids(&processes, 1).is_empty());
    }

    #[test]
    fn root_pid_itself_is_never_included() {
        let processes = vec![ProcessRecord { pid: 1, ppid: None }, rec(2, 1)];
        let descendants = descendant_pids(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }

    #[test]
    fn a_process_with_no_ppid_is_never_a_descendant() {
        let processes = vec![ProcessRecord { pid: 5, ppid: None }];
        assert!(descendant_pids(&processes, 1).is_empty());
    }

    #[test]
    fn a_reparented_cycle_does_not_infinite_loop() {
        // Pathological/mocked data only (a real process tree can't cycle) —
        // guards the frontier walk against ever repeating a pid.
        let processes = vec![rec(2, 1), rec(1, 2)];
        let descendants = descendant_pids(&processes, 1);
        assert_eq!(descendants, HashSet::from([2]));
    }
}
