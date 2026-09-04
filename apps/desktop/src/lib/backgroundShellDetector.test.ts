import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { startTracking, stopTracking, __resetBackgroundShellTracking } = await import("./backgroundShellDetector");

const SETTLE_MS = 5000;
const POLL_MS = 3000;

describe("startTracking / stopTracking", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    vi.useFakeTimers();
    __resetBackgroundShellTracking();
  });

  afterEach(() => {
    __resetBackgroundShellTracking();
    vi.useRealTimers();
  });

  it("asks the backend for every ready pty's descendants in one batched call", async () => {
    mockInvoke.mockResolvedValue({ "abc:0": [] });
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(mockInvoke).toHaveBeenCalledWith("pty_background_children_batch", { ids: ["abc:0"] });
  });

  it("does not report present for the session's own baseline children", async () => {
    mockInvoke.mockResolvedValue({ "abc:0": [111] });
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // captures {111} as baseline
    await vi.advanceTimersByTimeAsync(POLL_MS); // still just {111}
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not report present for a pid beyond baseline that only appears on a single poll", async () => {
    // A short-lived foreground command (e.g. a single `git`/`rg` invocation)
    // shows up on exactly one poll and is gone by the next — must not count.
    mockInvoke
      .mockResolvedValueOnce({ "abc:0": [111] }) // baseline = {111}
      .mockResolvedValueOnce({ "abc:0": [111, 222] }) // transient pid 222
      .mockResolvedValue({ "abc:0": [111] }); // 222 already exited
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports present once the same beyond-baseline pid survives two consecutive polls", async () => {
    mockInvoke
      .mockResolvedValueOnce({ "abc:0": [111] }) // baseline = {111}
      .mockResolvedValueOnce({ "abc:0": [111, 222] }) // 222 appears
      .mockResolvedValue({ "abc:0": [111, 222] }); // 222 still alive next poll
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("reports absent again once the confirmed extra descendant exits", async () => {
    mockInvoke
      .mockResolvedValueOnce({ "abc:0": [111] })
      .mockResolvedValueOnce({ "abc:0": [111, 222] })
      .mockResolvedValueOnce({ "abc:0": [111, 222] })
      .mockResolvedValue({ "abc:0": [111] });
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).toHaveBeenNthCalledWith(1, true);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).toHaveBeenNthCalledWith(2, false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("a terminal pane with no baseline children still requires the extra child to persist a poll", async () => {
    mockInvoke.mockResolvedValueOnce({ "abc:0": [] }).mockResolvedValue({ "abc:0": [999] });
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // baseline = {}
    await vi.advanceTimersByTimeAsync(POLL_MS); // 999 appears, not yet confirmed
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_MS); // 999 still alive
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("keeps the previous reading when a poll fails, instead of flipping to absent", async () => {
    mockInvoke
      .mockResolvedValueOnce({ "abc:0": [111] })
      .mockResolvedValueOnce({ "abc:0": [111, 222] })
      .mockResolvedValueOnce({ "abc:0": [111, 222] }) // confirms present: true
      .mockRejectedValueOnce(new Error("no backend"))
      .mockResolvedValue({ "abc:0": [111, 222] });
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS); // present: true
    await vi.advanceTimersByTimeAsync(POLL_MS); // failed poll, no change
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("does not overlap a tick with one still in flight", async () => {
    let resolveCount = 0;
    const resolvers: Array<(value: Record<string, number[]>) => void> = [];
    mockInvoke.mockImplementation(
      () =>
        new Promise<Record<string, number[]>>((resolve) => {
          resolvers.push((value) => {
            resolveCount += 1;
            resolve(value);
          });
        }),
    );
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // fires the first (still-pending) tick
    await vi.advanceTimersByTimeAsync(POLL_MS); // would fire a second tick if not in-flight-guarded
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    resolvers[0]?.({ "abc:0": [] });
    expect(resolveCount).toBe(1);
  });

  it("startTracking is idempotent — a second call for the same ptyId does not double-poll", async () => {
    mockInvoke.mockResolvedValue({ "abc:0": [] });
    startTracking("abc:0", vi.fn());
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("stopTracking halts polling for that ptyId", async () => {
    mockInvoke.mockResolvedValue({ "abc:0": [] });
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    stopTracking("abc:0");
    mockInvoke.mockClear();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("stopTracking lets a later startTracking for the same ptyId track again", async () => {
    mockInvoke.mockResolvedValue({ "abc:0": [] });
    startTracking("abc:0", vi.fn());
    stopTracking("abc:0");
    const onChange = vi.fn();
    mockInvoke.mockResolvedValueOnce({ "abc:0": [1] }).mockResolvedValue({ "abc:0": [1, 2] });
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("suppresses a poll that resolves after stopTracking", async () => {
    let resolveInvoke: ((value: Record<string, number[]>) => void) | undefined;
    mockInvoke.mockImplementation(() => new Promise((resolve) => { resolveInvoke = resolve; }));
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    stopTracking("abc:0");
    resolveInvoke?.({ "abc:0": [1] });
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tracks two ptyIds independently in a single batched call", async () => {
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) =>
      Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, id === "a:0" ? [1] : []]))),
    );
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();
    startTracking("a:0", onChangeA);
    startTracking("b:0", onChangeB);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) =>
      Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, id === "a:0" ? [1, 2] : []]))),
    );
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChangeA).toHaveBeenCalledWith(true);
    expect(onChangeB).not.toHaveBeenCalled();
  });

  it("stopping one of several tracked ptyIds leaves the shared interval running for the other", async () => {
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) =>
      Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, []]))),
    );
    startTracking("a:0", vi.fn());
    startTracking("b:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // both baseline
    stopTracking("a:0");
    mockInvoke.mockClear();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    const calledIds = mockInvoke.mock.calls.map((c) => (c[1] as { ids: string[] }).ids);
    expect(calledIds.some((ids) => ids.includes("a:0"))).toBe(false);
    expect(calledIds.some((ids) => ids.includes("b:0"))).toBe(true);
  });

  it("a newly started ptyId is excluded from the batch until its own settle window elapses", async () => {
    const calledIds: string[][] = [];
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) => {
      calledIds.push(args?.ids ?? []);
      return Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, []])));
    });
    startTracking("a:0", vi.fn());
    await vi.advanceTimersByTimeAsync(2000); // a:0's settle window is at 5000, not yet elapsed
    startTracking("b:0", vi.fn()); // b:0's own settle window is at 2000+5000=7000
    await vi.advanceTimersByTimeAsync(3000); // t=5000: a:0 settles, b:0 still not ready
    expect(calledIds[calledIds.length - 1]).toEqual(["a:0"]);
    await vi.advanceTimersByTimeAsync(2000); // t=7000: b:0 settles too
    expect(calledIds[calledIds.length - 1]).toEqual(["a:0", "b:0"]);
  });

  it("a session that settles while a batch is in flight is picked up as soon as it resolves, not on the next scheduled tick", async () => {
    let resolveFirst: ((value: Record<string, number[]>) => void) | undefined;
    const calls: string[][] = [];
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) => {
      calls.push(args?.ids ?? []);
      if (calls.length === 1) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, []])));
    });
    startTracking("a:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // a:0 settles, batch #1 starts and hangs
    expect(calls).toEqual([["a:0"]]);
    startTracking("b:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // b:0's own settle fires while #1 is still in flight
    expect(calls).toEqual([["a:0"]]); // queued, not fired yet
    resolveFirst?.({ "a:0": [] });
    await vi.advanceTimersByTimeAsync(0); // the queued rerun drains immediately
    expect(calls).toEqual([["a:0"], ["a:0", "b:0"]]);
  });

  it("a queued rerun still runs after the in-flight batch rejects", async () => {
    let rejectFirst: ((err: Error) => void) | undefined;
    const calls: string[][] = [];
    mockInvoke.mockImplementation((_cmd: string, args?: { ids: string[] }) => {
      calls.push(args?.ids ?? []);
      if (calls.length === 1) return new Promise((_resolve, reject) => { rejectFirst = reject; });
      return Promise.resolve(Object.fromEntries((args?.ids ?? []).map((id) => [id, []])));
    });
    startTracking("a:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // batch #1 in flight
    startTracking("b:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS); // b:0 settles while #1 still pending -> queues a rerun
    rejectFirst?.(new Error("boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([["a:0"], ["a:0", "b:0"]]);
  });
});
