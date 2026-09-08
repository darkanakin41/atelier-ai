import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useAsyncList } from "./useAsyncList";

describe("useAsyncList", () => {
  it("starts in loading status with empty data", () => {
    const { result } = renderHook(() => useAsyncList(() => new Promise<number[]>(() => {})));
    expect(result.current.status).toBe("loading");
    expect(result.current.data).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  it("transitions loading to ready with fetched data", async () => {
    const fetcher = vi.fn().mockResolvedValue([1, 2, 3]);
    const { result } = renderHook(() => useAsyncList(fetcher));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual([1, 2, 3]);
    expect(result.current.error).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("transitions loading to error and keeps data empty", async () => {
    const err = new Error("boom");
    const fetcher = vi.fn().mockRejectedValue(err);
    const { result } = renderHook(() => useAsyncList(fetcher));

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.data).toEqual([]);
    expect(result.current.error).toBe(err);
  });

  it("reload re-fetches and can recover from an error to ready", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(["a"]);
    const { result } = renderHook(() => useAsyncList(fetcher));

    await waitFor(() => expect(result.current.status).toBe("error"));

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual(["a"]);
    expect(result.current.error).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reload sets status back to loading immediately", async () => {
    const fetcher = vi.fn().mockResolvedValue(["a"]);
    const { result } = renderHook(() => useAsyncList(fetcher));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let resolveSecond!: (rows: string[]) => void;
    fetcher.mockReturnValueOnce(new Promise((resolve) => { resolveSecond = resolve; }));

    act(() => result.current.reload());
    expect(result.current.status).toBe("loading");

    act(() => resolveSecond(["b"]));
    await waitFor(() => expect(result.current.data).toEqual(["b"]));
  });

  it("ignores a stale response from a superseded request", async () => {
    let resolveFirst!: (rows: string[]) => void;
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(new Promise<string[]>((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(["second"]);

    const { result } = renderHook(() => useAsyncList(fetcher));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.data).toEqual(["second"]));

    act(() => resolveFirst(["first"]));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.data).toEqual(["second"]);
  });

  it("re-fetches when a value in deps changes", async () => {
    const fetcher = vi.fn().mockResolvedValue(["a"]);
    const { result, rerender } = renderHook(
      ({ dep }: { dep: string }) => useAsyncList(fetcher, { deps: [dep] }),
      { initialProps: { dep: "one" } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetcher).toHaveBeenCalledTimes(1);

    rerender({ dep: "two" });

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  it("does not re-fetch when deps are unchanged across renders", async () => {
    const fetcher = vi.fn().mockResolvedValue(["a"]);
    const { result, rerender } = renderHook(() => useAsyncList(fetcher, { deps: ["stable"] }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender();

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("calls onSettled with the fetched rows on success", async () => {
    const onSettled = vi.fn();
    const fetcher = vi.fn().mockResolvedValue(["a", "b"]);
    const { result } = renderHook(() => useAsyncList(fetcher, { onSettled }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(onSettled).toHaveBeenCalledWith(["a", "b"]);
  });

  it("calls onSettled with an empty array on error", async () => {
    const onSettled = vi.fn();
    const fetcher = vi.fn().mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useAsyncList(fetcher, { onSettled }));

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(onSettled).toHaveBeenCalledWith([]);
  });

  it("ignores a resolution that arrives after unmount", async () => {
    let resolveFetch!: (rows: string[]) => void;
    const fetcher = vi.fn().mockReturnValue(new Promise<string[]>((resolve) => { resolveFetch = resolve; }));
    const onSettled = vi.fn();
    const { result, unmount } = renderHook(() => useAsyncList(fetcher, { onSettled }));

    unmount();
    act(() => resolveFetch(["late"]));
    await new Promise((r) => setTimeout(r, 0));

    expect(onSettled).not.toHaveBeenCalled();
    expect(result.current.data).toEqual([]);
    expect(result.current.status).toBe("loading");
  });

  it("ignores a rejection that arrives after unmount", async () => {
    let rejectFetch!: (e: unknown) => void;
    const fetcher = vi.fn().mockReturnValue(new Promise<string[]>((_resolve, reject) => { rejectFetch = reject; }));
    const onSettled = vi.fn();
    const { unmount } = renderHook(() => useAsyncList(fetcher, { onSettled }));

    unmount();
    act(() => rejectFetch(new Error("late boom")));
    await new Promise((r) => setTimeout(r, 0));

    expect(onSettled).not.toHaveBeenCalled();
  });
});
