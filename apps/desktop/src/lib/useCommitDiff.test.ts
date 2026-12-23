import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const { mockReadGitCommitDiff } = vi.hoisted(() => ({ mockReadGitCommitDiff: vi.fn() }));
vi.mock("@/lib/gitCommits", () => ({ readGitCommitDiff: mockReadGitCommitDiff }));

import { useCommitDiff } from "@/lib/useCommitDiff";

const FILES_A = [{ path: "a.ts", status: "M", hunks: [], staged: false }];
const FILES_B = [{ path: "b.ts", status: "M", hunks: [], staged: false }];

type Request = { resolve: (files: unknown) => void; reject: (error: unknown) => void };
let requests: Request[];

beforeEach(() => {
  requests = [];
  mockReadGitCommitDiff.mockReset().mockImplementation(
    () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  );
});

describe("useCommitDiff", () => {
  it("loads the opened commit, and clears it on close", async () => {
    const { result } = renderHook(() => useCommitDiff("/repo", "myserver"));
    expect(result.current).toMatchObject({ hash: null, files: null, error: null });

    act(() => result.current.open("aaa"));
    expect(mockReadGitCommitDiff).toHaveBeenCalledWith("/repo", "aaa", "myserver");
    expect(result.current).toMatchObject({ hash: "aaa", files: null, error: null });

    await act(async () => requests[0].resolve(FILES_A));
    expect(result.current).toMatchObject({ hash: "aaa", files: FILES_A, error: null });

    act(() => result.current.close());
    expect(result.current).toMatchObject({ hash: null, files: null, error: null });
  });

  it("reports a failed load, and clears the error when it is opened again", async () => {
    const { result } = renderHook(() => useCommitDiff("/repo"));
    act(() => result.current.open("aaa"));
    await act(async () => requests[0].reject("boom"));
    expect(result.current).toMatchObject({ hash: "aaa", files: null, error: "boom" });

    act(() => result.current.open("aaa"));
    expect(result.current).toMatchObject({ hash: "aaa", files: null, error: null });
  });

  it("ignores the response and the failure of a commit that is no longer the open one", async () => {
    const { result } = renderHook(() => useCommitDiff("/repo"));
    act(() => result.current.open("aaa"));
    act(() => result.current.open("ccc"));
    act(() => result.current.open("bbb"));
    await act(async () => requests[2].resolve(FILES_B));
    await act(async () => requests[0].resolve(FILES_A));
    await act(async () => requests[1].reject("boom"));
    expect(result.current).toMatchObject({ hash: "bbb", files: FILES_B, error: null });

    act(() => result.current.open("aaa"));
    act(() => result.current.close());
    await act(async () => requests[3].resolve(FILES_A));
    expect(result.current).toMatchObject({ hash: null, files: null });
  });

  it("does nothing without a folder", () => {
    const { result } = renderHook(() => useCommitDiff(undefined));
    act(() => result.current.open("aaa"));
    expect(mockReadGitCommitDiff).not.toHaveBeenCalled();
    expect(result.current.hash).toBeNull();
  });
});
