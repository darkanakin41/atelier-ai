import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { FinishState } from "@/lib/finishWorktree";
import { finishState } from "@/test/finishState";

const { readFinishState } = vi.hoisted(() => ({ readFinishState: vi.fn() }));
vi.mock("@/lib/finishWorktree", () => ({ readFinishState }));

import { useFinishState } from "./useFinishState";

beforeEach(() => {
  readFinishState.mockReset();
});

it("drops the answer of a read that a later one took over", async () => {
  const answers: ((state: FinishState) => void)[] = [];
  readFinishState.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const { result } = renderHook(() => useFinishState("/repo/wt", "box"));
  let first!: Promise<FinishState | null>;
  let second!: Promise<FinishState | null>;
  act(() => void (first = result.current.reload()));
  act(() => void (second = result.current.reload(true)));
  await act(async () => answers[1](finishState({ commits: 1 })));
  expect(await first).toBeNull();
  expect(result.current).toMatchObject({ state: null, reading: "fetch" });
  await act(async () => answers[2](finishState({ commits: 2 })));
  expect(await second).toMatchObject({ commits: 2 });
  await act(async () => answers[0](finishState({ commits: 0 })));
  expect(result.current).toMatchObject({ state: { commits: 2 }, reading: null });
  expect(readFinishState.mock.calls.map(([, , fetch]) => fetch)).toEqual([false, false, true]);
});

it("reports a failed read instead of an older state", async () => {
  readFinishState.mockResolvedValueOnce(finishState());
  const { result } = renderHook(() => useFinishState("/repo/wt"));
  await waitFor(() => expect(result.current.state).not.toBeNull());
  readFinishState.mockRejectedValueOnce(new Error("offline"));
  await act(async () => expect(await result.current.reload(true)).toBeNull());
  expect(result.current).toMatchObject({ state: null, error: new Error("offline"), reading: null });
});
