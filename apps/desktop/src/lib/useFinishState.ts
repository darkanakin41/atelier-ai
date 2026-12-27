import { useCallback, useEffect, useRef, useState } from "react";
import { readFinishState, type FinishState } from "@/lib/finishWorktree";

type Reading = "state" | "fetch" | null;

/** How far a worktree is from done. Fetches only when `reload` is asked to. */
export function useFinishState(folder: string, remoteHost?: string) {
  const [state, setState] = useState<FinishState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reading, setReading] = useState<Reading>("state");
  const requestIdRef = useRef(0);

  /** Resolves to what it read, or null when that failed or a later read took over. */
  const reload = useCallback(
    async (fetch = false): Promise<FinishState | null> => {
      const requestId = ++requestIdRef.current;
      setReading(fetch ? "fetch" : "state");
      const settle = (next: FinishState | null, failure: unknown) => {
        if (requestIdRef.current !== requestId) return null;
        setState(next);
        setError(failure);
        setReading(null);
        return next;
      };
      try {
        return settle(await readFinishState(folder, remoteHost, fetch), null);
      } catch (e) {
        return settle(null, e);
      }
    },
    [folder, remoteHost],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  return { state, error, reading, reload };
}
