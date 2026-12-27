import { invoke } from "@tauri-apps/api/core";
import { plural } from "@/lib/machineList";
import { repoRootOf } from "@/lib/worktreePath";
import { localOrRemote } from "@/lib/workspaceIpc";

/** What Git leaves out of its status, and that goes with the folder. */
export type IgnoredFiles = {
  count: number;
  /** The first of them. */
  names: string[];
  id: string;
};

export type FinishBlocker = "mainWorktree" | "locked" | "submodules" | "nestedWorktree" | "pausedOperation";

export type MergeState =
  | { kind: "sameCommits" }
  | { kind: "sameChanges" }
  | { kind: "notMerged" }
  | { kind: "unknown"; reason: string };

export type FinishState = {
  root: string;
  /** Where the folder asked about sits inside `root`: "" or "sub/dir/". */
  prefix: string;
  repo: string;
  blocker: FinishBlocker | null;
  /** Null when no branch is checked out. */
  branch: string | null;
  commit: string | null;
  /** A branch has the commit, so that it outlives the folder. */
  keptByBranch: boolean;
  uncommitted: number;
  ignored: IgnoredFiles;
  /** Commits that the base does not have. */
  commits: number;
  base: { name: string; branch: string; fullRef: string; remoteUrl: string | null } | null;
  /** Null without a remote named origin. */
  remote: { url: string; commit: string | null; unpushed: number | null; deletable: boolean } | null;
  merge: MergeState;
};

export type CleanUpPart = "folder" | "localBranch" | "remoteBranch";

/** What the user confirmed. The backend checks all of it again before it deletes anything. */
export type CleanUpPlan = {
  root: string;
  repo: string;
  branch: string | null;
  commit: string | null;
  baseRef: string | null;
  ignoredId: string;
  parts: CleanUpPart[];
  remoteCommit: string | null;
};

export type CleanUpResult = { done: CleanUpPart[]; failed: { part: CleanUpPart; message: string } | null };

/** Fetches first when asked to. */
export function readFinishState(folder: string, remoteHost: string | undefined, fetch: boolean): Promise<FinishState> {
  const [cmd, args] = localOrRemote(remoteHost, "read_finish_state", "read_remote_finish_state", { folder, fetch });
  return invoke<FinishState>(cmd, args);
}

export function readIgnoredFiles(folder: string, remoteHost?: string): Promise<IgnoredFiles> {
  const [cmd, args] = localOrRemote(remoteHost, "read_ignored_files", "read_remote_ignored_files", { folder });
  return invoke<IgnoredFiles>(cmd, args);
}

/** With `checkOnly`, runs every check and deletes nothing. */
export function cleanUpWorktree(plan: CleanUpPlan, remoteHost: string | undefined, checkOnly: boolean): Promise<CleanUpResult> {
  const [cmd, args] = localOrRemote(remoteHost, "clean_up_worktree", "clean_up_remote_worktree", { plan, checkOnly });
  return invoke<CleanUpResult>(cmd, args);
}

export function cleanUpPlan(state: FinishState, parts: CleanUpPart[]): CleanUpPlan {
  return {
    root: state.root,
    repo: state.repo,
    branch: state.branch,
    commit: state.commit,
    baseRef: state.base?.fullRef ?? null,
    ignoredId: state.ignored.id,
    parts,
    remoteCommit: state.remote?.commit ?? null,
  };
}

export function isMerged(state: FinishState): boolean {
  return state.merge.kind === "sameCommits" || state.merge.kind === "sameChanges";
}

/** The worktree as git names it, and as the workspace does: they differ through a link or a "~". */
export function worktreeNames(state: FinishState, folder: string): string[] {
  return [...new Set([state.root, repoRootOf(folder, state.prefix)])];
}

export type StepId = "commit" | "push" | "merge" | "cleanUp";
export type FinishStepView = { id: StepId; title: string; detail: string; done: boolean };

const baseName = (state: FinishState) => state.base?.branch ?? "its base";

function commitStep(state: FinishState): FinishStepView {
  if (state.uncommitted > 0) {
    return { id: "commit", title: "Commit", detail: `${plural(state.uncommitted, "uncommitted change")}.`, done: false };
  }
  const detail = state.commits > 0 ? `${plural(state.commits, "commit")}, nothing left to commit.` : "Nothing left to commit.";
  return { id: "commit", title: "Committed", detail, done: true };
}

function pushStep(state: FinishState): FinishStepView {
  const { remote, branch } = state;
  if (!remote) return { id: "push", title: "Push", detail: "There is no remote named origin to push to.", done: true };
  if (remote.unpushed === 0) return { id: "push", title: "Pushed", detail: `origin/${branch} is up to date.`, done: true };
  if (isMerged(state)) return { id: "push", title: "Nothing to push", detail: `${baseName(state)} has it all already.`, done: true };
  const detail = remote.unpushed === null ? `${branch} is not on origin yet.` : `${plural(remote.unpushed, "commit")} not on origin yet.`;
  return { id: "push", title: "Push", detail, done: false };
}

function mergeStep(state: FinishState, hasPage: boolean): FinishStepView {
  const base = baseName(state);
  const open = (detail: string): FinishStepView => ({ id: "merge", title: `Merge into ${base}`, detail, done: false });
  switch (state.merge.kind) {
    case "sameCommits":
      return { id: "merge", title: `Nothing left to merge into ${base}`, detail: `${base} has every commit of this branch.`, done: true };
    case "sameChanges":
      return { id: "merge", title: `Merged into ${base}`, detail: `${base} has every change of this branch, in commits of its own.`, done: true };
    case "unknown":
      return open(
        state.base
          ? `Atelier cannot confirm that ${base} has every change. ${state.merge.reason}`
          : "Choose the branch that this one goes into.",
      );
    case "notMerged": {
      const missing = `${plural(state.commits, "commit")} ${state.commits === 1 ? "is" : "are"} not in ${base}.`;
      return open(
        hasPage
          ? `${missing} Atelier opens the pull request page in your browser. You create and merge it there. Then come back and check.`
          : `${missing} Merge in your own way, then come back and check.`,
      );
    }
  }
}

const BLOCKED: Record<FinishBlocker, string> = {
  mainWorktree: "This is the main folder of the repository.",
  locked: "This worktree is locked in Git. Unlock it first with git worktree unlock.",
  submodules: "This worktree has submodules, which Git does not remove with it.",
  nestedWorktree: "Another worktree is inside this folder. Remove that one first.",
  pausedOperation: "A rebase, a merge or another Git operation is paused here. Finish or abort it first.",
};

/** What the last step offers: everything, only the folder, or nothing and why. */
export function cleanUpOffer(state: FinishState, agentsBusy: boolean): { offer: "all" | "folder" | null; reason: string } {
  const none = (reason: string) => ({ offer: null, reason });
  if (state.blocker) return none(BLOCKED[state.blocker]);
  if (agentsBusy) return none("An agent in this folder works or needs you. Wait or stop it first.");
  if (state.uncommitted > 0) return none("Commit or discard the uncommitted changes first.");
  if (state.commit && !state.keptByBranch) {
    return none("No branch has the last commits made here, so removing the folder would lose them. Create a branch first.");
  }
  if (!state.branch) return { offer: "folder", reason: "No branch is checked out. Other branches have these commits, so you can remove the folder." };
  if (isMerged(state)) return { offer: "all", reason: `${baseName(state)} has every change. Nothing is deleted before you confirm.` };
  return {
    offer: "folder",
    reason: `Available once ${baseName(state)} has every change. You can still remove the folder and keep the branch, so no commit is lost.`,
  };
}

export function finishSteps(state: FinishState, { agentsBusy, hasPage }: { agentsBusy: boolean; hasPage: boolean }): FinishStepView[] {
  const cleanUp: FinishStepView = { id: "cleanUp", title: "Clean up", detail: cleanUpOffer(state, agentsBusy).reason, done: false };
  if (!state.branch) return [commitStep(state), cleanUp];
  return [commitStep(state), pushStep(state), mergeStep(state, hasPage), cleanUp];
}

const DONE: Record<CleanUpPart, string> = {
  folder: "Folder removed.",
  localBranch: "Local branch deleted.",
  remoteBranch: "Branch on origin deleted.",
};

const NOT_DONE: Record<CleanUpPart, string> = {
  folder: "The folder was not removed.",
  localBranch: "The local branch was not deleted.",
  remoteBranch: "The branch on origin was not deleted.",
};

/** What was done, then what is left of the parts that were asked for. */
export function describeCleanUp(done: CleanUpPart[], left: CleanUpPart[]): string {
  return [...done.map((part) => DONE[part]), ...left.map((part) => NOT_DONE[part])].join(" ");
}

const SHOWN_NAMES = 8;

export function ignoredFilesText({ count, names }: IgnoredFiles): { title: string; names: string } {
  const shown = names.slice(0, SHOWN_NAMES);
  const more = count - shown.length;
  return {
    title: count === 1 ? "1 item that Git ignores is deleted too" : `${count} items that Git ignores are deleted too`,
    names: `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
  };
}
