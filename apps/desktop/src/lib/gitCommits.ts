import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";
import type { FileDiff } from "@/lib/gitDiff";

export type GitCommit = { hash: string; author: string; date: string; message: string };

export const COMMIT_LOG_PAGE_SIZE = 50;

export function readGitCommitLog(folder: string, page: number, remoteHost?: string): Promise<GitCommit[]> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_commit_log", "read_remote_git_commit_log", {
    folder,
    page,
    pageSize: COMMIT_LOG_PAGE_SIZE,
  });
  return invokeList<GitCommit>(cmd, args);
}

export function readGitCommitDiff(folder: string, hash: string, remoteHost?: string): Promise<FileDiff[]> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_commit_diff", "read_remote_git_commit_diff", {
    folder,
    hash,
  });
  return invokeList<FileDiff>(cmd, args);
}
