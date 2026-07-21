import { useEffect, useState } from "react";
import { sessionContextTransport, type ContextSnapshot } from "./sessionContextTransport";

const EMPTY: ContextSnapshot = { turns: [], files: [] };

// A transcript appends on every tool call/message, so `context-changed` can
// fire in quick bursts — debounce re-fetches the same way WorkspacePanel
// debounces `git-changed`, instead of re-parsing the whole file per event.
const REFRESH_DEBOUNCE_MS = 500;

/**
 * Read-only view of a running session's transcript: fetches the current
 * snapshot and re-fetches on `context-changed`, mirroring the fetch-on-event
 * split used by session-title watching. Returns an empty snapshot until a
 * concrete session/transcript is known — no agent-side control is exposed.
 */
export function useSessionContext(
  sessionId: string | undefined,
  cwd: string | undefined,
  claudeSessionId: string | undefined,
): ContextSnapshot {
  const [snapshot, setSnapshot] = useState<ContextSnapshot>(EMPTY);

  useEffect(() => {
    setSnapshot(EMPTY);
    if (!sessionId || !cwd || !claudeSessionId) return;

    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      sessionContextTransport
        .read(cwd, claudeSessionId)
        .then((snap) => {
          if (!cancelled) setSnapshot(snap);
        })
        .catch(() => {});
    };
    const debouncedRefresh = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(refresh, REFRESH_DEBOUNCE_MS);
    };

    refresh();
    sessionContextTransport.start(sessionId, cwd, claudeSessionId);
    const unsubscribe = sessionContextTransport.onChanged(sessionId, debouncedRefresh);

    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      unsubscribe();
      sessionContextTransport.stop(sessionId);
    };
  }, [sessionId, cwd, claudeSessionId]);

  return snapshot;
}
