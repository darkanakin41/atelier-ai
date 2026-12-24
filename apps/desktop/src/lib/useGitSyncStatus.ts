import { useCallback, useEffect, useRef, useState } from "react";
import { readGitSyncStatus, type GitSyncStatus } from "@/lib/gitSync";

export type GitSyncState = { status: GitSyncStatus | null; error: unknown; reload: () => Promise<void> };

function isSameStatus(a: GitSyncStatus | null, b: GitSyncStatus | null): boolean {
  return a?.hasUpstream === b?.hasUpstream && a?.ahead === b?.ahead && a?.behind === b?.behind;
}

// Owned by WorkspacePanel, so the Git tab's chips and Sync section and the Diff
// tab's commit bar show the same counts.
// Only the latest reload for the current folder may land, so a reload from a
// since-switched folder (or an older, slower one) can't overwrite newer counts.
export function useGitSyncStatus(folder: string, remoteHost?: string): GitSyncState {
  const [status, setStatus] = useState<GitSyncStatus | null>(null);
  const [error, setError] = useState<unknown>(null);
  const key = `${folder}\u0000${remoteHost ?? ""}`;
  const keyRef = useRef(key);
  const requestIdRef = useRef(0);

  const reload = useCallback(() => {
    if (keyRef.current !== key) return Promise.resolve();
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId && keyRef.current === key;
    return readGitSyncStatus(folder, remoteHost)
      .then((result) => {
        if (!isCurrent()) return;
        setStatus((prev) => (isSameStatus(prev, result) ? prev : result));
        setError(null);
      })
      .catch((e) => {
        if (!isCurrent()) return;
        setStatus(null);
        setError(e);
      });
  }, [folder, remoteHost, key]);

  useEffect(() => {
    keyRef.current = key;
    setStatus(null);
    setError(null);
    void reload();
  }, [key, reload]);

  return { status, error, reload };
}
