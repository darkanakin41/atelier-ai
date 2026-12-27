import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

/** Where the work on a branch started. */
export type BranchBase = {
  /** Null when no branch is checked out. */
  branch: string | null;
  /** Such as "origin/main". Null when it is not known, so the user must choose. */
  base: string | null;
  /** The commit that the branch shares with its base, or null when they have none. */
  commit: string | null;
  /** Commits on the branch that its base does not have. */
  commits: number;
};

export function readBranchBase(folder: string, remoteHost?: string): Promise<BranchBase> {
  const [cmd, args] = localOrRemote(remoteHost, "read_branch_base", "read_remote_branch_base", { folder });
  return invoke<BranchBase>(cmd, args);
}

/** Kept in the repository's git config, for that branch only. */
export function setBranchBase(folder: string, branch: string, base: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "set_branch_base", "set_remote_branch_base", { folder, branch, base });
  return invoke<void>(cmd, args);
}
