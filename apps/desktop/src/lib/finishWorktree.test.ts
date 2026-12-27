import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishState } from "@/test/finishState";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  cleanUpOffer,
  cleanUpPlan,
  cleanUpWorktree,
  describeCleanUp,
  finishSteps,
  ignoredFilesText,
  readFinishState,
  readIgnoredFiles,
  worktreeNames,
  type FinishState,
} from "./finishWorktree";

const steps = (state: Partial<FinishState>, hasPage = true) => finishSteps(finishState(state), { agentsBusy: false, hasPage });
const doneIds = (state: Partial<FinishState>) => steps(state).filter((step) => step.done).map((step) => step.id);
const merge = (state: Partial<FinishState>, hasPage = true) => steps(state, hasPage).find((step) => step.id === "merge")!;

beforeEach(() => invoke.mockClear());

describe("commands", () => {
  it("run on the machine of the folder", () => {
    const plan = cleanUpPlan(finishState(), ["folder"]);
    void readFinishState("/wt", undefined, true);
    void readFinishState("/wt", "box", false);
    void readIgnoredFiles("/wt", "box");
    void cleanUpWorktree(plan, undefined, true);
    void cleanUpWorktree(plan, "box", false);
    expect(invoke.mock.calls).toEqual([
      ["read_finish_state", { folder: "/wt", fetch: true }],
      ["read_remote_finish_state", { host: "box", folder: "/wt", fetch: false }],
      ["read_remote_ignored_files", { host: "box", folder: "/wt" }],
      ["clean_up_worktree", { plan, checkOnly: true }],
      ["clean_up_remote_worktree", { host: "box", plan, checkOnly: false }],
    ]);
  });
});

it("confirms exactly what was read", () => {
  const state = finishState();
  expect(cleanUpPlan(state, ["folder", "remoteBranch"])).toEqual({
    root: "/repo/wt",
    repo: "/repo/.git",
    branch: "feat/a",
    commit: state.commit,
    baseRef: "refs/remotes/origin/main",
    ignoredId: "id",
    parts: ["folder", "remoteBranch"],
    remoteCommit: state.commit,
  });
});

it("knows the worktree by the name git has for it, and by the one of the workspace", () => {
  expect(worktreeNames(finishState({ prefix: "web/" }), "~/link/web")).toEqual(["/repo/wt", "~/link"]);
  expect(worktreeNames(finishState(), "/repo/wt")).toEqual(["/repo/wt"]);
});

describe("finishSteps", () => {
  it("ticks what is done, so that a pushed branch starts at the merge", () => {
    expect(doneIds({})).toEqual(["commit", "push"]);
    expect(steps({})[0].detail).toBe("3 commits, nothing left to commit.");
    expect(steps({})[1].detail).toBe("origin/feat/a is up to date.");
  });

  it("counts what is left to commit and to push", () => {
    const state = { uncommitted: 2, remote: { ...finishState().remote!, unpushed: 1 } };
    expect(doneIds(state)).toEqual([]);
    expect(steps(state).slice(0, 2).map((step) => step.detail)).toEqual(["2 uncommitted changes.", "1 commit not on origin yet."]);
    expect(steps({ remote: { ...finishState().remote!, commit: null, unpushed: null } })[1].detail).toBe("feat/a is not on origin yet.");
  });

  it("asks for no push without a remote, nor of a branch that is merged", () => {
    expect(doneIds({ remote: null })).toEqual(["commit", "push"]);
    expect(doneIds({ remote: { ...finishState().remote!, unpushed: null }, merge: { kind: "sameChanges" } })).toEqual(["commit", "push", "merge"]);
  });

  it("does not call a branch without commits of its own merged", () => {
    expect(merge({ merge: { kind: "sameCommits" } }).title).toBe("Nothing left to merge into main");
    expect(merge({ merge: { kind: "sameChanges" } }).title).toBe("Merged into main");
  });

  it("says why a merge is not confirmed, and what to do", () => {
    expect(merge({}).detail).toMatch(/^3 commits are not in main\. Atelier opens the pull request page/);
    expect(merge({ commits: 1 }, false).detail).toBe("1 commit is not in main. Merge in your own way, then come back and check.");
    const unknown = merge({ merge: { kind: "unknown", reason: "Because." } });
    expect(unknown).toMatchObject({ done: false, detail: "Atelier cannot confirm that main has every change. Because." });
    expect(merge({ base: null, merge: { kind: "unknown", reason: "x" } }).detail).toBe("Choose the branch that this one goes into.");
  });

  it("has nothing to push or merge without a branch", () => {
    expect(steps({ branch: null }).map((step) => step.id)).toEqual(["commit", "cleanUp"]);
  });
});

describe("cleanUpOffer", () => {
  const offer = (state: Partial<FinishState>, agentsBusy = false) => cleanUpOffer(finishState({ merge: { kind: "sameChanges" }, ...state }), agentsBusy).offer;

  it("offers the branches only once the base has every change", () => {
    expect(offer({})).toBe("all");
    expect(offer({ merge: { kind: "sameCommits" } })).toBe("all");
    expect(offer({ merge: { kind: "notMerged" } })).toBe("folder");
    expect(offer({ merge: { kind: "unknown", reason: "x" } })).toBe("folder");
  });

  it.each([
    ["an agent at work", {}, true],
    ["uncommitted changes", { uncommitted: 1 }, false],
    ["commits that no branch has", { branch: null, keptByBranch: false }, false],
    ["a locked worktree", { blocker: "locked" }, false],
    ["submodules", { blocker: "submodules" }, false],
    ["a worktree inside", { blocker: "nestedWorktree" }, false],
    ["a paused operation", { blocker: "pausedOperation" }, false],
    ["the main folder", { blocker: "mainWorktree" }, false],
  ] as [string, Partial<FinishState>, boolean][])("offers nothing with %s", (_, state, agentsBusy) => {
    expect(offer(state, agentsBusy)).toBeNull();
  });

  it("offers only the folder without a branch", () => {
    expect(offer({ branch: null })).toBe("folder");
  });
});

it("says what was done and what is left", () => {
  expect(describeCleanUp(["folder"], ["remoteBranch"])).toBe("Folder removed. The branch on origin was not deleted.");
});

it("names the first ignored files and counts the rest", () => {
  expect(ignoredFilesText({ count: 2, names: [".env.local", "var/"], id: "" })).toEqual({
    title: "2 items that Git ignores are deleted too",
    names: ".env.local, var/",
  });
  const names = Array.from({ length: 100 }, (_, i) => `f${i}`);
  expect(ignoredFilesText({ count: 140, names, id: "" }).names).toBe("f0, f1, f2, f3, f4, f5, f6, f7 and 132 more");
});
