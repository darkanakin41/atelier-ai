use std::collections::{HashMap, HashSet};

// Shared kill-before-start / stop-before-start race-avoidance primitives. A
// "start" registers a value under an id while a "stop" removes it; because the
// two can arrive in either order (a pane can unmount while its start is still in
// flight), the removal is remembered in a pending set and consumed by the next
// start under the SAME lock acquisition — so a stop is never missed and a
// value is never left live and unreachable. Used by pty.rs, session_title.rs,
// and status_watch.rs, each over its own stored value type.

/// Outcome of trying to register a just-started value for `id`.
pub enum StartOutcome<V> {
    /// Inserted cleanly; nothing to tear down.
    Inserted,
    /// A concurrent start for the same id had already inserted a value —
    /// insert displaced it. The OLD one (returned here) must be torn down;
    /// the NEW one just went live and stays in the map.
    Displaced(V),
    /// A stop was requested for this id before it could be inserted — the
    /// NEW one (returned here) must be torn down instead of left live.
    RejectedPendingKill(V),
}

/// Insert `value` for `id` unless a stop was requested for it first (checked
/// and consumed in the SAME map-lock acquisition as the insert, so there's no
/// window where a stop can be missed). Generic over the stored value so this
/// exact logic is unit-testable without spawning a real resource.
pub fn start_or_reject<V>(
    sessions: &mut HashMap<String, V>,
    pending_kills: &mut HashSet<String>,
    id: String,
    value: V,
) -> StartOutcome<V> {
    if pending_kills.remove(&id) {
        return StartOutcome::RejectedPendingKill(value);
    }
    match sessions.insert(id, value) {
        Some(prev) => StartOutcome::Displaced(prev),
        None => StartOutcome::Inserted,
    }
}

/// Remove `id`'s value; if none is registered yet (its start is still in
/// flight), mark it pending-stop so the eventual insert tears it down
/// immediately instead of leaving it live and unreachable.
pub fn stop_or_mark_pending<V>(
    sessions: &mut HashMap<String, V>,
    pending_kills: &mut HashSet<String>,
    id: &str,
) -> Option<V> {
    match sessions.remove(id) {
        Some(v) => Some(v),
        None => {
            pending_kills.insert(id.to_string());
            None
        }
    }
}

/// Remove `id`'s value iff `matches` holds for it — used by a reader thread's
/// self-reap so a stale (superseded-by-restart) instance's exit doesn't
/// remove or misattribute exit to a newer, still-live instance. Returns
/// whether it matched (and was removed). Shared by pty.rs and chat.rs, both
/// of which key their session map by a monotonic per-instance generation.
pub fn reap_if<V>(sessions: &mut HashMap<String, V>, id: &str, matches: impl FnOnce(&V) -> bool) -> bool {
    let is_match = sessions.get(id).is_some_and(matches);
    if is_match {
        sessions.remove(id);
    }
    is_match
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kill_before_start_marks_pending_and_start_tears_down_instead_of_leaking() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        let mut pending_kills: HashSet<String> = HashSet::new();

        // stop runs first: no value registered yet for this id.
        let removed = stop_or_mark_pending(&mut sessions, &mut pending_kills, "a");
        assert!(removed.is_none());
        assert!(pending_kills.contains("a"));

        // start's insert-time check must find the pending stop and refuse to
        // leave the value live.
        match start_or_reject(&mut sessions, &mut pending_kills, "a".to_string(), 1u64) {
            StartOutcome::RejectedPendingKill(value) => assert_eq!(value, 1),
            _ => panic!("expected RejectedPendingKill"),
        }
        assert!(!sessions.contains_key("a"));
        assert!(pending_kills.is_empty());
    }

    #[test]
    fn normal_start_then_kill_removes_the_live_value_without_marking_pending() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        let mut pending_kills: HashSet<String> = HashSet::new();

        match start_or_reject(&mut sessions, &mut pending_kills, "a".to_string(), 1u64) {
            StartOutcome::Inserted => {}
            _ => panic!("expected a clean insert"),
        }

        let removed = stop_or_mark_pending(&mut sessions, &mut pending_kills, "a");
        assert_eq!(removed, Some(1));
        assert!(pending_kills.is_empty());
    }

    #[test]
    fn concurrent_start_for_the_same_id_displaces_the_prior_value() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        let mut pending_kills: HashSet<String> = HashSet::new();

        start_or_reject(&mut sessions, &mut pending_kills, "a".to_string(), 1u64);
        match start_or_reject(&mut sessions, &mut pending_kills, "a".to_string(), 2u64) {
            StartOutcome::Displaced(prev) => assert_eq!(prev, 1),
            _ => panic!("expected the second start to displace the first"),
        }
        assert_eq!(sessions.get("a"), Some(&2));
    }

    #[test]
    fn reap_if_removes_only_the_matching_generation() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        sessions.insert("a".to_string(), 1);
        // A restart replaces the entry before the first instance's exit is reaped.
        sessions.insert("a".to_string(), 2);

        // A stale (superseded) generation's exit must not remove the newer entry.
        assert!(!reap_if(&mut sessions, "a", |gen| *gen == 1));
        assert!(sessions.contains_key("a"));

        // The current (matching) generation's exit does remove the entry.
        assert!(reap_if(&mut sessions, "a", |gen| *gen == 2));
        assert!(!sessions.contains_key("a"));
    }

    #[test]
    fn reap_if_is_a_no_op_when_the_id_is_absent() {
        let mut sessions: HashMap<String, u64> = HashMap::new();
        assert!(!reap_if(&mut sessions, "missing", |_| true));
    }
}
