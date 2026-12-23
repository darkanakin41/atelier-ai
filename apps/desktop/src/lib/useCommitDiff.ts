import { useCallback, useRef, useState } from "react";
import { readGitCommitDiff } from "@/lib/gitCommits";
import type { FileDiff } from "@/lib/gitDiff";

type OpenCommit = { hash: string; files: FileDiff[] | null; error: unknown };

const CLOSED = { hash: null, files: null, error: null };

/** The one commit whose diff is open. Both `files` and `error` are null while it loads. */
export function useCommitDiff(folder: string | undefined, remoteHost?: string) {
  const [commit, setCommit] = useState<OpenCommit | null>(null);
  // Only the latest request may land: opening A then B can settle in either order.
  const requestIdRef = useRef(0);

  const open = useCallback(
    (hash: string) => {
      if (!folder) return;
      const requestId = ++requestIdRef.current;
      const settle = (result: Pick<OpenCommit, "files" | "error">) => {
        if (requestIdRef.current === requestId) setCommit({ hash, ...result });
      };
      setCommit({ hash, files: null, error: null });
      readGitCommitDiff(folder, hash, remoteHost).then(
        (files) => settle({ files, error: null }),
        (error: unknown) => settle({ files: null, error }),
      );
    },
    [folder, remoteHost],
  );

  const close = useCallback(() => {
    requestIdRef.current += 1;
    setCommit(null);
  }, []);

  return { ...(commit ?? CLOSED), open, close };
}
