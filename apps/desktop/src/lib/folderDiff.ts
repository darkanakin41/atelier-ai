import { readGitDiff, readRemoteGitDiff, type DiffScope, type GitDiff } from "@/lib/gitDiff";

export function readFolderDiff(folder: string, remoteHost: string | undefined, ...what: [scope: DiffScope, base?: string]): Promise<GitDiff> {
  return remoteHost ? readRemoteGitDiff(remoteHost, folder, ...what) : readGitDiff(folder, ...what);
}
