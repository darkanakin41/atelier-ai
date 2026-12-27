import type { FinishState } from "@/lib/finishWorktree";

/** A branch that is committed and pushed, and not merged. */
export function finishState(overrides: Partial<FinishState> = {}): FinishState {
  const commit = "a".repeat(40);
  return {
    root: "/repo/wt",
    prefix: "",
    repo: "/repo/.git",
    blocker: null,
    branch: "feat/a",
    commit,
    keptByBranch: true,
    uncommitted: 0,
    ignored: { count: 0, names: [], id: "id" },
    commits: 3,
    base: { name: "origin/main", branch: "main", fullRef: "refs/remotes/origin/main", remoteUrl: "git@github.com:acme/shop.git" },
    remote: { url: "git@github.com:acme/shop.git", commit, unpushed: 0, deletable: true },
    merge: { kind: "notMerged" },
    ...overrides,
  };
}
