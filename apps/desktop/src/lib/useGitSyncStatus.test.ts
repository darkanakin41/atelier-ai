import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const { mockReadGitSyncStatus, mockReadCurrentGitBranch } = vi.hoisted(() => ({
  mockReadGitSyncStatus: vi.fn(),
  mockReadCurrentGitBranch: vi.fn(),
}));
vi.mock("@/lib/gitBranches", () => ({ readCurrentGitBranch: mockReadCurrentGitBranch }));
vi.mock("@/lib/gitSync", () => ({ readGitSyncStatus: mockReadGitSyncStatus }));

import { useGitSyncStatus } from "./useGitSyncStatus";

const AHEAD = { hasUpstream: true, ahead: 2, behind: 0 };
const BEHIND = { hasUpstream: true, ahead: 0, behind: 3 };

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  mockReadGitSyncStatus.mockReset();
  mockReadCurrentGitBranch.mockReset().mockResolvedValue("main");
});

describe("useGitSyncStatus", () => {
  it("loads the status on mount, forwarding remoteHost", async () => {
    mockReadGitSyncStatus.mockResolvedValue(AHEAD);
    const { result } = renderHook(() => useGitSyncStatus("/repo", "host"));
    await waitFor(() => expect(result.current.status).toEqual(AHEAD));
    expect(mockReadGitSyncStatus).toHaveBeenCalledWith("/repo", "host");
  });

  it("reload re-reads and replaces the status", async () => {
    mockReadGitSyncStatus.mockResolvedValueOnce(AHEAD).mockResolvedValueOnce(BEHIND);
    const { result } = renderHook(() => useGitSyncStatus("/repo"));
    await waitFor(() => expect(result.current.status).toEqual(AHEAD));

    await act(() => result.current.reload());

    expect(result.current.status).toEqual(BEHIND);
  });

  it("reads the branch along with its counts, and keeps the counts when only the branch cannot be read", async () => {
    mockReadGitSyncStatus.mockResolvedValue(AHEAD);
    const { result } = renderHook(() => useGitSyncStatus("/repo", "host"));
    await waitFor(() => expect(result.current.branch).toBe("main"));
    expect(mockReadCurrentGitBranch).toHaveBeenCalledWith("/repo", "host");

    mockReadCurrentGitBranch.mockResolvedValueOnce("feature");
    await act(async () => expect(await result.current.reload()).toBe("feature"));
    expect(result.current.branch).toBe("feature");

    mockReadCurrentGitBranch.mockRejectedValueOnce(new Error("no refs"));
    await act(() => result.current.reload());
    expect(result.current).toMatchObject({ branch: null, status: AHEAD, error: null });
  });

  it("keeps the same status object while nothing changed", async () => {
    mockReadGitSyncStatus.mockImplementation(() => Promise.resolve({ ...AHEAD }));
    const { result } = renderHook(() => useGitSyncStatus("/repo"));
    await waitFor(() => expect(result.current.status).toEqual(AHEAD));
    const before = result.current.status;
    await act(() => result.current.reload());
    expect(result.current.status).toBe(before);
  });

  it("replaces the status with the error when the read fails, until it succeeds again", async () => {
    mockReadGitSyncStatus.mockResolvedValueOnce(AHEAD).mockRejectedValueOnce(new Error("no repo"));
    const { result } = renderHook(() => useGitSyncStatus("/repo"));
    await waitFor(() => expect(result.current.status).toEqual(AHEAD));

    await act(() => result.current.reload());

    expect(result.current.status).toBeNull();
    expect(result.current.error).toEqual(new Error("no repo"));

    mockReadGitSyncStatus.mockResolvedValueOnce(BEHIND);
    await act(() => result.current.reload());

    expect(result.current.error).toBeNull();
  });

  it("ignores an older reload that settles after a newer one", async () => {
    const slow = deferred<typeof AHEAD>();
    mockReadGitSyncStatus.mockResolvedValueOnce(AHEAD).mockReturnValueOnce(slow.promise).mockResolvedValueOnce(BEHIND);
    const { result } = renderHook(() => useGitSyncStatus("/repo"));
    await waitFor(() => expect(result.current.status).toEqual(AHEAD));

    let stale: Promise<unknown> = Promise.resolve();
    act(() => {
      stale = result.current.reload();
    });
    await act(() => result.current.reload());
    await act(async () => {
      slow.resolve(AHEAD);
      await stale;
    });

    expect(result.current.status).toEqual(BEHIND);
  });

  it("drops a previous folder's in-flight load and never reloads through its stale reload", async () => {
    const first = deferred<typeof AHEAD>();
    mockReadGitSyncStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce(BEHIND);
    const { result, rerender } = renderHook(({ folder }) => useGitSyncStatus(folder), { initialProps: { folder: "/a" } });
    const staleReload = result.current.reload;

    rerender({ folder: "/b" });
    await waitFor(() => expect(result.current.status).toEqual(BEHIND));
    await act(async () => {
      first.resolve(AHEAD);
      await staleReload();
    });

    expect(result.current.status).toEqual(BEHIND);
    expect(mockReadGitSyncStatus).toHaveBeenCalledTimes(2);
  });
});
