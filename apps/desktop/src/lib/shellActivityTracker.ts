// Pure, transport-agnostic core shared by the local (poll-driven,
// backgroundShellDetector.ts) and remote (SSH-event-driven,
// remoteBackgroundShellDetector.ts, #447) background-shell detectors — one
// implementation of the baseline + persistence-filter algorithm rather than
// two copies that could drift.
//
// A session's own permanent process(es) (e.g. an agent pane's `claude`
// child, always present) must never register as background activity: the
// first observation captures whatever's alive as the baseline, and only a
// pid appearing *beyond* that baseline counts. Beyond-baseline alone isn't
// enough either — an agent's own ordinary foreground tool calls (a
// `git`/`rg`/single Bash invocation) are just as "beyond baseline" as a
// genuine `run_in_background` shell. A pid only counts as real background
// activity once it's survived `requiredConsecutiveObservations` observations
// IN A ROW — a short-lived foreground command has usually already exited
// well before then, while a backgrounded shell trivially persists across
// many. The count is a parameter (not a fixed 2) because it means a
// different real time span depending on how often the caller observes:
// local polls every 3s and wants ~2 observations' worth of persistence;
// remote polls every 1s and needs more observations to mean the same thing
// (see remoteBackgroundShellDetector.ts's REQUIRED_CONSECUTIVE_OBSERVATIONS).
export function createShellActivityTracker(
  onChange: (present: boolean) => void,
  requiredConsecutiveObservations = 2,
): (pids: number[]) => void {
  let baseline: Set<number> | undefined;
  const streaks = new Map<number, number>();
  let lastPresent = false;

  return (pids: number[]) => {
    if (!baseline) {
      baseline = new Set(pids);
      return;
    }
    const beyondBaseline = new Set(pids.filter((pid) => !baseline!.has(pid)));
    for (const pid of streaks.keys()) {
      if (!beyondBaseline.has(pid)) streaks.delete(pid);
    }
    for (const pid of beyondBaseline) {
      streaks.set(pid, (streaks.get(pid) ?? 0) + 1);
    }
    const present = [...streaks.values()].some((count) => count >= requiredConsecutiveObservations);
    if (present === lastPresent) return;
    lastPresent = present;
    onChange(present);
  };
}
