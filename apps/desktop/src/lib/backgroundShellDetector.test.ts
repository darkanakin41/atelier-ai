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

  it("asks the backend for this pty's descendant processes", async () => {
    mockInvoke.mockResolvedValue([]);
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(mockInvoke).toHaveBeenCalledWith("pty_background_children", { id: "abc:0" });
  });

  it("does not report present for the session's own baseline children", async () => {
    mockInvoke.mockResolvedValue([111]);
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
      .mockResolvedValueOnce([111]) // baseline = {111}
      .mockResolvedValueOnce([111, 222]) // transient pid 222
      .mockResolvedValue([111]); // 222 already exited
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("reports present once the same beyond-baseline pid survives two consecutive polls", async () => {
    mockInvoke
      .mockResolvedValueOnce([111]) // baseline = {111}
      .mockResolvedValueOnce([111, 222]) // 222 appears
      .mockResolvedValue([111, 222]); // 222 still alive next poll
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
      .mockResolvedValueOnce([111])
      .mockResolvedValueOnce([111, 222])
      .mockResolvedValueOnce([111, 222])
      .mockResolvedValue([111]);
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
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValue([999]);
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
      .mockResolvedValueOnce([111])
      .mockResolvedValueOnce([111, 222])
      .mockResolvedValueOnce([111, 222]) // confirms present: true
      .mockRejectedValueOnce(new Error("no backend"))
      .mockResolvedValue([111, 222]);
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
    const resolvers: Array<(value: number[]) => void> = [];
    mockInvoke.mockImplementation(
      () =>
        new Promise<number[]>((resolve) => {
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
    resolvers[0]?.([]);
    expect(resolveCount).toBe(1);
  });

  it("startTracking is idempotent — a second call for the same ptyId does not double-poll", async () => {
    mockInvoke.mockResolvedValue([]);
    startTracking("abc:0", vi.fn());
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("stopTracking halts polling for that ptyId", async () => {
    mockInvoke.mockResolvedValue([]);
    startTracking("abc:0", vi.fn());
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    stopTracking("abc:0");
    mockInvoke.mockClear();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("stopTracking lets a later startTracking for the same ptyId track again", async () => {
    mockInvoke.mockResolvedValue([]);
    startTracking("abc:0", vi.fn());
    stopTracking("abc:0");
    const onChange = vi.fn();
    mockInvoke.mockResolvedValueOnce([1]).mockResolvedValue([1, 2]);
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("suppresses a poll that resolves after stopTracking", async () => {
    let resolveInvoke: ((value: number[]) => void) | undefined;
    mockInvoke.mockImplementation(() => new Promise((resolve) => { resolveInvoke = resolve; }));
    const onChange = vi.fn();
    startTracking("abc:0", onChange);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    stopTracking("abc:0");
    resolveInvoke?.([1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tracks two ptyIds independently", async () => {
    mockInvoke.mockImplementation((_cmd: string, args?: { id: string }) =>
      Promise.resolve(args?.id === "a:0" ? [1] : []),
    );
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();
    startTracking("a:0", onChangeA);
    startTracking("b:0", onChangeB);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    mockInvoke.mockImplementation((_cmd: string, args?: { id: string }) =>
      Promise.resolve(args?.id === "a:0" ? [1, 2] : []),
    );
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(onChangeA).toHaveBeenCalledWith(true);
    expect(onChangeB).not.toHaveBeenCalled();
  });
});
