import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CleanUpPart } from "@/lib/finishWorktree";
import { finishState } from "@/test/finishState";

const calls = vi.hoisted(() => [] as string[]);
const mocks = vi.hoisted(() => ({ clean: vi.fn(), busy: vi.fn(), panes: vi.fn() }));
vi.mock("@/lib/finishWorktree", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/finishWorktree")>()),
  cleanUpWorktree: mocks.clean,
}));
vi.mock("@/lib/worktreeWorkspaces", () => ({
  hasBusyAgent: mocks.busy,
  panesInWorktree: mocks.panes,
  closePanesInWorktree: () => calls.push("close panes"),
  dropClosedPanes: () => calls.push("drop closed panes"),
  forgetWorktree: async () => void calls.push("forget"),
}));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => ({ workspaces: [], layouts: {} }) } }));

import { useCleanUp } from "./useCleanUp";

const PLACE = { names: ["/repo/wt"], remoteHost: "box" };
const state = finishState({ merge: { kind: "sameChanges" } });

function answer(result: { done: CleanUpPart[]; failed?: { part: CleanUpPart; message: string } }) {
  mocks.clean.mockImplementation(async (plan: { parts: CleanUpPart[] }, host: string, checkOnly: boolean) => {
    calls.push(`${checkOnly ? "check" : "delete"} ${plan.parts.join("+")} on ${host}`);
    return checkOnly ? { done: [], failed: null } : { failed: null, ...result };
  });
}

beforeEach(() => {
  calls.length = 0;
  mocks.busy.mockReset().mockReturnValue(false);
  mocks.panes.mockReset().mockReturnValue([{ workspaceId: "w", sessionId: "s" }]);
});

it("checks, closes the panes, deletes, and only then forgets the folder", async () => {
  answer({ done: ["folder", "localBranch"] });
  const { result } = renderHook(() => useCleanUp(PLACE));
  await act(async () => void (await result.current.start(state, ["folder", "localBranch"])));
  expect(calls).toEqual(["check folder+localBranch on box", "close panes", "delete folder+localBranch on box", "drop closed panes", "forget"]);
  expect(result.current.progress).toMatchObject({ done: ["folder", "localBranch"], left: [], message: null });
});

it("closes no pane when a check stops it", async () => {
  mocks.clean.mockRejectedValue(new Error("a new commit"));
  const { result } = renderHook(() => useCleanUp(PLACE));
  await act(async () => void (await result.current.start(state, ["folder"])));
  expect(calls).toEqual([]);
  expect(result.current).toMatchObject({ progress: null, running: false, error: "a new commit" });
});

it("deletes nothing while an agent works, even one that started during the checks", async () => {
  answer({ done: ["folder"] });
  const { result } = renderHook(() => useCleanUp(PLACE));
  mocks.busy.mockReturnValue(true);
  await act(async () => void (await result.current.start(state, ["folder"])));
  expect(calls).toEqual([]);
  mocks.busy.mockReturnValueOnce(false);
  await act(async () => void (await result.current.start(state, ["folder"])));
  expect(calls).toEqual(["check folder on box"]);
  expect(result.current.error).toMatch(/an agent in this folder works/);
});

it("keeps the workspace and the closed panes when the folder stays", async () => {
  answer({ done: [], failed: { part: "folder", message: "Folder in use." } });
  const { result } = renderHook(() => useCleanUp(PLACE));
  await act(async () => void (await result.current.start(state, ["folder"])));
  expect(calls).not.toContain("forget");
  expect(calls).not.toContain("drop closed panes");
  expect(result.current).toMatchObject({ progress: null, error: "Folder in use. The panes in this folder were closed. You can reopen them." });
});

it("says that the panes were closed when the deletion itself fails", async () => {
  mocks.clean.mockResolvedValueOnce({ done: [], failed: null }).mockRejectedValueOnce(new Error("The connection was lost."));
  const { result } = renderHook(() => useCleanUp(PLACE));
  await act(async () => expect(await result.current.start(state, ["folder"])).toBeNull());
  expect(calls).toEqual(["close panes"]);
  expect(result.current).toMatchObject({
    progress: null,
    running: false,
    error: "The connection was lost. The panes in this folder were closed. You can reopen them.",
  });
});

it("tries again only what is left, with what was confirmed", async () => {
  answer({ done: ["folder", "localBranch"], failed: { part: "remoteBranch", message: "offline" } });
  const { result } = renderHook(() => useCleanUp(PLACE));
  await act(async () => void (await result.current.start(state, ["folder", "localBranch", "remoteBranch"])));
  expect(result.current.progress).toMatchObject({ left: ["remoteBranch"], message: "offline" });
  calls.length = 0;
  answer({ done: ["remoteBranch"] });
  await act(async () => void (await result.current.retry()));
  expect(calls).toEqual(["check remoteBranch on box", "delete remoteBranch on box"]);
  expect(mocks.clean).toHaveBeenLastCalledWith(expect.objectContaining({ commit: state.commit, remoteCommit: state.commit }), "box", false);
  expect(result.current.progress).toMatchObject({ done: ["folder", "localBranch", "remoteBranch"], left: [], message: null });
});
