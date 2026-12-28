import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BranchBase } from "@/lib/branchBase";

const { readBranchBase } = vi.hoisted(() => ({ readBranchBase: vi.fn() }));
vi.mock("@/lib/branchBase", () => ({ readBranchBase }));

import { useBranchBase } from "./useBranchBase";

const baseOf = (branch: string, commits = 1): BranchBase => ({ branch, base: "origin/main", commit: "a".repeat(40), commits });

beforeEach(() => {
  readBranchBase.mockReset().mockResolvedValue(baseOf("feat/a"));
});

it("reads the base of a folder on its machine", async () => {
  const { result } = renderHook(() => useBranchBase("/a", "buildbox"));
  await waitFor(() => expect(result.current.data).toEqual(baseOf("feat/a")));
  expect(readBranchBase.mock.calls).toEqual([["/a", "buildbox"]]);
});

it("never shows the base of another folder, however late it is read", async () => {
  let answerA!: (base: BranchBase) => void;
  readBranchBase.mockImplementation((folder: string) =>
    folder === "/a" ? new Promise((resolve) => { answerA = resolve; }) : Promise.resolve(baseOf("feat/b")));
  const { result, rerender } = renderHook(({ folder }) => useBranchBase(folder), { initialProps: { folder: "/a" } });
  rerender({ folder: "/b" });
  await waitFor(() => expect(result.current.data?.branch).toBe("feat/b"));
  await act(async () => answerA(baseOf("feat/a")));
  expect(result.current.data?.branch).toBe("feat/b");
  rerender({ folder: "/c" });
  expect(result.current.data).toBeNull();
});

it("keeps the latest of two reads of one folder", async () => {
  const answers: ((base: BranchBase) => void)[] = [];
  readBranchBase.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const { result } = renderHook(() => useBranchBase("/a"));
  act(() => void result.current.reload());
  await act(async () => answers[1](baseOf("feat/a", 2)));
  await act(async () => answers[0](baseOf("feat/a", 1)));
  expect(result.current.data?.commits).toBe(2);
});

it("ignores a reload that was kept from the previous folder", async () => {
  let answerB!: (base: BranchBase) => void;
  readBranchBase.mockImplementation((folder: string) =>
    folder === "/b" ? new Promise((resolve) => { answerB = resolve; }) : Promise.resolve(baseOf("feat/a")));
  const { result, rerender } = renderHook(({ folder }) => useBranchBase(folder), { initialProps: { folder: "/a" } });
  await waitFor(() => expect(result.current.data?.branch).toBe("feat/a"));
  const reloadA = result.current.reload;
  rerender({ folder: "/b" });
  await act(async () => expect(await reloadA()).toBeNull());
  await act(async () => answerB(baseOf("feat/b")));
  expect(result.current.data?.branch).toBe("feat/b");
  await act(async () => void (await reloadA()));
  expect(result.current.data?.branch).toBe("feat/b");
  expect(readBranchBase.mock.calls.filter(([folder]) => folder === "/a")).toHaveLength(1);
});

it("keeps the same object when nothing changed", async () => {
  readBranchBase.mockImplementation(async () => baseOf("feat/a"));
  const { result } = renderHook(() => useBranchBase("/a"));
  await waitFor(() => expect(result.current.data).not.toBeNull());
  const first = result.current.data;
  await act(async () => void (await result.current.reload()));
  expect(result.current.data).toBe(first);
});

it("reports a failed read, and forgets it once a read works", async () => {
  readBranchBase.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => useBranchBase("/a"));
  await waitFor(() => expect(result.current.error).toEqual(new Error("offline")));
  expect(result.current.data).toBeNull();
  await act(async () => void (await result.current.reload()));
  expect(result.current).toMatchObject({ data: baseOf("feat/a"), error: null });
});

it("reads nothing by itself with auto off", async () => {
  const { result } = renderHook(() => useBranchBase("/a", undefined, { auto: false }));
  expect(readBranchBase).not.toHaveBeenCalled();
  await act(async () => expect(await result.current.reload()).toEqual(baseOf("feat/a")));
  expect(result.current.data).toEqual(baseOf("feat/a"));
});
