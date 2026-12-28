import type { BranchBase } from "@/lib/branchBase";
import type { FileDiff } from "@/lib/gitDiff";

/** What the Branch scope of a review is about. */
export type BranchReview = {
  folder: string;
  remoteHost?: string;
  /** Null until it is read. */
  base: BranchBase | null;
  /** Repo-root relative paths of the files with uncommitted changes, or null when they are not known. */
  uncommitted: ReadonlySet<string> | null;
  onBaseChosen: () => void;
};

/** A remote status names an untracked folder and not the files in it, but their rows are untracked too. */
export function isUncommitted(file: FileDiff, uncommitted: BranchReview["uncommitted"]): boolean {
  return file.status === "?" || !!uncommitted?.has(file.path);
}

/** Whether a branch has work to review once nothing is left to commit. */
export function hasCommittedWork(base: BranchBase | null): boolean {
  return !!base?.commit && base.commits > 0;
}
