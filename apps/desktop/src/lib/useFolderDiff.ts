import { useEffect, useState } from "react";
import { readGitDiff, readRemoteGitDiff, type GitDiff } from "@/lib/gitDiff";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import type { DiffLoad } from "@/lib/workspaceCompare";

// A diff is empty, not an error, for a folder that is missing or not a repository.
async function readComparedDiff(folder: string, host: string | undefined): Promise<GitDiff> {
  const files = await (host ? readRemoteGitDiff(host, folder, "all") : readGitDiff(folder, "all"));
  if (files.length === 0 && !files.untrackedError && !(await readGitRepoInfo(folder, host)).isRepo) {
    throw new Error("Not a git repository.");
  }
  return files;
}

export function useFolderDiff(folder: string | undefined, host: string | undefined, reloadToken: number): DiffLoad {
  const [load, setLoad] = useState<DiffLoad>({ status: "idle", files: [], error: null });

  useEffect(() => {
    if (!folder) {
      setLoad({ status: "idle", files: [], error: null });
      return;
    }

    let cancelled = false;
    setLoad({ status: "loading", files: [], error: null });

    readComparedDiff(folder, host)
      .then((files) => {
        if (!cancelled) setLoad({ status: "ready", files, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ status: "error", files: [], error });
      });

    return () => {
      cancelled = true;
    };
  }, [folder, host, reloadToken]);

  return load;
}
