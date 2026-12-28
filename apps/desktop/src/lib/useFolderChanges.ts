import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readGitDiff, readRemoteGitDiff } from "@/lib/gitDiff";
import type { FolderChanges, FolderRead } from "@/lib/finishedSessions";
import { queueHostRead } from "@/lib/hostReads";
import { useProjectChecks } from "@/store/projectChecks";
import { summarizeFileDiff, type WorkspaceGitSummary } from "@/store/workspaceGitSummary";

async function readChanges({ host, folder }: FolderRead, isCurrent: () => boolean): Promise<WorkspaceGitSummary | null> {
  const files = host
    ? await queueHostRead(host, async () => (isCurrent() ? readRemoteGitDiff(host, folder) : null))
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
    void useProjectChecks.getState().refreshWorkState(folder);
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
