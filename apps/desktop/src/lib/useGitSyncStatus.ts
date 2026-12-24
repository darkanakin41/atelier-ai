import { useCallback, useEffect, useRef, useState } from "react";
import { readCurrentGitBranch } from "@/lib/gitBranches";
import { readGitSyncStatus, type GitSyncStatus } from "@/lib/gitSync";

export type GitSyncState = {
  status: GitSyncStatus | null;
  /** The branch that `status` is about. */
  branch: string | null;
  error: unknown;
  /** Resolves to the branch that it read. */
  reload: () => Promise<string | null>;
};

function isSameStatus(a: GitSyncStatus | null, b: GitSyncStatus | null): boolean {
  return a?.hasUpstream === b?.hasUpstream && a?.ahead === b?.ahead && a?.behind === b?.behind;
}

// Owned by WorkspacePanel, so the Git tab's chips and Sync section and the Diff
// tab's commit bar show the same counts.
// Only the latest reload for the current folder may land, so a reload from a
// since-switched folder (or an older, slower one) can't overwrite newer counts.
export function useGitSyncStatus(folder: string, remoteHost?: string): GitSyncState {
  const [status, setStatus] = useState<GitSyncStatus | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const key = `${folder}\u0000${remoteHost ?? ""}`;
  const keyRef = useRef(key);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    if (keyRef.current !== key) return null;
    const requestId = ++requestIdRef.current;
    const branchRead = readCurrentGitBranch(folder, remoteHost).catch(() => null);
    let nextStatus: GitSyncStatus | null = null;
    let nextError: unknown = null;
    try {
      nextStatus = await readGitSyncStatus(folder, remoteHost);
    } catch (e) {
      nextError = e;
    }
    const nextBranch = await branchRead;
    if (requestIdRef.current === requestId && keyRef.current === key) {
      setStatus((prev) => (isSameStatus(prev, nextStatus) ? prev : nextStatus));
      setBranch(nextBranch);
      setError(nextError);
    }
    return nextBranch;
  }, [folder, remoteHost, key]);

  useEffect(() => {
    keyRef.current = key;
    setStatus(null);
    setBranch(null);
    setError(null);
    void reload();
  }, [key, reload]);

  return { status, branch, error, reload };
}
