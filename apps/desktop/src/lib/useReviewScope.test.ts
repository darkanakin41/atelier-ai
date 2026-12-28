import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BranchBase } from "@/lib/branchBase";
import type { GitDiff } from "@/lib/gitDiff";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";

const { readBranchBase } = vi.hoisted(() => ({ readBranchBase: vi.fn() }));
vi.mock("@/lib/branchBase", () => ({ readBranchBase }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { useReviewScope, type DiffSection } from "./useReviewScope";

const COMMIT = "a".repeat(40);
const BASE: BranchBase = { branch: "feat/a", base: "origin/main", commit: COMMIT, commits: 2 };
const LOADING: DiffSection = { status: "loading", data: null, error: null };
const read = (paths: string[], base?: string): DiffSection => ({
  status: "done",
  data: paths.map((path) => ({ path, status: "M", staged: false, hunks: [] })),
  error: null,
  base,
});

type Options = Parameters<typeof useReviewScope>[0];

async function open(first: Partial<Options> = {}) {
  let props: Options = { workspaceId: "w", folder: "/a", shown: true, diff: LOADING, onShowBranch, ...first };
  const { result, rerender } = renderHook((current: Options) => useReviewScope(current), { initialProps: props });
  const update = async (next: Partial<Options>) => {
    props = { ...props, ...next };
    await act(async () => rerender(props));
  };
  await act(async () => {});
  return { result, update };
}

const onShowBranch = vi.fn();

beforeEach(() => {
  onShowBranch.mockReset();
  readBranchBase.mockReset().mockImplementation(async () => ({ ...BASE }));
});

it("reads nothing before the review is on screen", async () => {
  const { result, update } = await open({ shown: false });
  expect(readBranchBase).not.toHaveBeenCalled();
  await update({ shown: true });
  expect(readBranchBase).toHaveBeenCalledTimes(1);
  expect(result.current.scope).toBe("all");
});

it("starts on Branch when nothing is left to commit and the branch has work", async () => {
  const { result, update } = await open();
  await update({ diff: read([]) });
  expect(result.current).toMatchObject({ scope: "branch", baseCommit: COMMIT });
});

it.each<[string, DiffSection, Partial<BranchBase>]>([
  ["there is uncommitted work", read(["a.ts"]), {}],
  ["the branch has no commits of its own", read([]), { commits: 0 }],
  ["the untracked files could not be read", { ...read([]), data: Object.assign([], { untrackedError: "denied" }) as GitDiff }, {}],
  ["the diff could not be read", { status: "error", data: null, error: "x" }, {}],
])("starts on All when %s", async (_why, diff, base) => {
  readBranchBase.mockResolvedValue({ ...BASE, ...base });
  const { result, update } = await open();
  await update({ diff });
  expect(result.current.scope).toBe("all");
  expect(result.current.shownDiff).toBe(diff);
});

it("holds back an empty diff until the base says whether Branch takes its place", async () => {
  let answer!: (base: BranchBase) => void;
  readBranchBase.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const { result, update } = await open();
  await update({ diff: read([]) });
  expect(result.current.shownDiff.status).toBe("loading");
  await act(async () => answer({ ...BASE, commits: 0 }));
  expect(result.current.shownDiff.status).toBe("done");
});

it("keeps the scope that the user picked, until the review is asked for again", async () => {
  const { result, update } = await open();
  act(() => result.current.pickScope("staged"));
  await update({ diff: read([]) });
  expect(result.current.scope).toBe("staged");
  await act(async () => revealWorkspacePanelTab("other", "diff"));
  expect(result.current).toMatchObject({ scope: "staged", reviewRequests: 0 });
  await act(async () => revealWorkspacePanelTab("w", "diff"));
  expect(result.current).toMatchObject({ scope: "branch", reviewRequests: 1 });
});

it("starts again on All for another folder", async () => {
  const { result, update } = await open();
  await act(async () => result.current.pickScope("branch"));
  await update({ folder: "/b", diff: LOADING });
  expect(result.current.scope).toBe("all");
  expect(readBranchBase).toHaveBeenLastCalledWith("/b", undefined);
});

it("reads the base again when Branch comes back on screen", async () => {
  const { result, update } = await open();
  await update({ diff: read([]) });
  await update({ shown: false });
  await update({ shown: true });
  expect(readBranchBase).toHaveBeenCalledTimes(2);
  expect(result.current.scope).toBe("branch");
});

it("says when Branch is shown, picked or not, and for no other scope", async () => {
  const { result, update } = await open();
  await act(async () => result.current.pickScope("staged"));
  expect(onShowBranch).not.toHaveBeenCalled();
  await act(async () => result.current.pickScope("branch"));
  expect(onShowBranch).toHaveBeenCalledTimes(1);
  await act(async () => revealWorkspacePanelTab("w", "diff"));
  await update({ diff: read([]) });
  expect(result.current.scope).toBe("branch");
  expect(onShowBranch).toHaveBeenCalledTimes(2);
});

it("shows no diff that was read for another scope or commit", async () => {
  const { result, update } = await open();
  await update({ diff: read(["a.ts"]) });
  await act(async () => result.current.pickScope("branch"));
  expect(result.current.shownDiff).toEqual(LOADING);
  await update({ diff: read(["a.ts"], "b".repeat(40)) });
  expect(result.current.shownDiff).toEqual(LOADING);
  const current = read(["a.ts"], COMMIT);
  await update({ diff: current });
  expect(result.current.shownDiff).toBe(current);
});

it("shows why the base could not be read, and retries only after a failure", async () => {
  const { result } = await open();
  await act(async () => result.current.retryFailedBase());
  expect(readBranchBase).toHaveBeenCalledTimes(1);
  readBranchBase.mockRejectedValueOnce(new Error("host is down"));
  await act(async () => result.current.pickScope("branch"));
  expect(result.current.shownDiff).toEqual({ status: "error", data: null, error: "host is down" });
  await act(async () => result.current.retryFailedBase());
  expect(readBranchBase).toHaveBeenCalledTimes(3);
  expect(result.current.branchBase).toEqual(BASE);
});
