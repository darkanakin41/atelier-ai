import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readGitDiff, readRemoteGitDiff } from "@/lib/gitDiff";
import type { FolderChanges, FolderRead } from "@/lib/finishedSessions";
import { withTimeout } from "@/lib/withTimeout";
import { summarizeFileDiff, type WorkspaceGitSummary } from "@/store/workspaceGitSummary";

export const REMOTE_READ_TIMEOUT_MS = 30_000;

// Shared by every visit to Home: a host answers one read at a time.
const lastReadByHost = new Map<string, Promise<unknown>>();

function afterHostReads<T>(host: string, read: () => Promise<T>): Promise<T> {
  const previous = lastReadByHost.get(host) ?? Promise.resolve();
  const next = previous.then(read, read);
  lastReadByHost.set(host, next);
  return next;
}

async function readChanges({ host, folder }: FolderRead, isCurrent: () => boolean): Promise<WorkspaceGitSummary | null> {
  const files = host
    ? await afterHostReads(host, async () =>
        isCurrent() ? withTimeout(readRemoteGitDiff(host, folder), REMOTE_READ_TIMEOUT_MS) : null,
      )
    : await readGitDiff(folder);
  if (!files) return null;
  if (files.untrackedError && files.length === 0) throw new Error(files.untrackedError);
  const summary = summarizeFileDiff(files);
  return files.untrackedError ? { ...summary, atLeast: true } : summary;
}

/** The uncommitted changes of each folder, read when it is first listed and
 * again when a later agent finishes in it. Kept apart from the open panel's own. */
export function useFolderChanges(folders: FolderRead[]) {
  const [byFolder, setByFolder] = useState<Record<string, FolderChanges>>({});
  const requestId = useRef(0);
  const latestRequest = useRef(new Map<string, number>());
  const readUpTo = useRef(new Map<string, number>());

  const read = useCallback((folder: FolderRead) => {
    const { key } = folder;
    const request = ++requestId.current;
    latestRequest.current.set(key, request);
    const isCurrent = () => latestRequest.current.get(key) === request;
    const settle = (changes: FolderChanges) => {
      if (isCurrent()) setByFolder((current) => ({ ...current, [key]: changes }));
    };
    setByFolder((current) => ({ ...current, [key]: { status: "reading" } }));
    readChanges(folder, isCurrent).then(
      (summary) => summary && settle({ status: "ready", summary }),
      () => settle({ status: "failed" }),
    );
  }, []);

  const signature = folders.map((f) => `${f.key}@${f.finishedAt}`).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => folders, [signature]);
  useEffect(() => {
    for (const folder of stable) {
      if (folder.finishedAt <= (readUpTo.current.get(folder.key) ?? 0)) continue;
      readUpTo.current.set(folder.key, folder.finishedAt);
      read(folder);
    }
  }, [stable, read]);

  useEffect(() => {
    const requests = latestRequest.current;
    const reads = readUpTo.current;
    return () => {
      requests.clear();
      reads.clear();
    };
  }, []);

  return { byFolder, read };
}
