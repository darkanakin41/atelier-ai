import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

type Payload = { id: string; pids: number[]; rootPid: number };
type Handler = (e: { payload: Payload }) => void;

const {
  startTracking,
  stopTracking,
  __resetRemoteBackgroundShellTracking,
} = await import("./remoteBackgroundShellDetector");

const SETTLE_MS = 5000;

// Fires `handler` with pids, root pid fixed at 999 unless overridden — the
// common case for tests that aren't specifically exercising a root-pid
// change.
function fire(handler: Handler, id: string, pids: number[], rootPid = 999) {
  handler({ payload: { id, pids, rootPid } });
}

// The settle window is anchored to the first observation actually received,
// not to when tracking started (see remoteBackgroundShellDetector.ts) — so
// exercising post-settle behavior means firing one priming observation
// first (arms the clock; itself dropped, pre-settle), then advancing past
// SETTLE_MS before firing the real observations.
function primeSettle(handler: Handler, id: string, rootPid = 999) {
  fire(handler, id, [], rootPid);
  vi.advanceTimersByTime(SETTLE_MS);
}

describe("remoteBackgroundShellDetector", () => {
  let handler: Handler;
  let unlisten: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockInvoke.mockReset().mockResolvedValue(undefined);
    eventApi.listen.mockReset();
    unlisten = vi.fn();
    eventApi.listen.mockImplementation((_event: string, cb: Handler) => {
      handler = cb;
      return Promise.resolve(unlisten);
    });
    __resetRemoteBackgroundShellTracking();
    vi.useFakeTimers();
  });

  afterEach(() => {
    __resetRemoteBackgroundShellTracking();
    vi.useRealTimers();
  });

  it("starts the remote poll thread with id/host/rootPidPath", () => {
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    expect(mockInvoke).toHaveBeenCalledWith("remote_shell_watch_start", {
      id: "s1:0",
      host: "myhost",
      rootPidPath: "$HOME/.atelier/pid/s1_0.pid",
    });
  });

  it("subscribes to remote-shell-children events", () => {
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    expect(eventApi.listen).toHaveBeenCalledWith("remote-shell-children", expect.any(Function));
  });

  it("ignores events for a different ptyId", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    fire(handler, "other:0", [1, 2]);
    fire(handler, "other:0", [1, 2]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not start the settle clock until the first observation actually arrives (a slow remote launch doesn't shrink the window)", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    vi.advanceTimersByTime(SETTLE_MS * 2); // slow remote launch — no observations arrive yet
    fire(handler, "s1:0", [111]); // the first observation still starts a fresh settle window
    fire(handler, "s1:0", [111, 222]);
    fire(handler, "s1:0", [111, 222]);
    fire(handler, "s1:0", [111, 222]);
    // Confirmed only because none of the above happened before ITS OWN
    // settle window (measured from the first observation) elapsed — this
    // would wrongly baseline on [111] if the clock had started at
    // startTracking instead.
    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores every observation received before the baseline settle window (from the first observation) elapses", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    fire(handler, "s1:0", [111]); // arms the settle clock — dropped, not baselined
    vi.advanceTimersByTime(SETTLE_MS - 1);
    fire(handler, "s1:0", [111, 222]); // still pre-settle — also dropped
    expect(onChange).not.toHaveBeenCalled();
  });

  it("captures the first post-settle observation as the baseline, then confirms a beyond-baseline pid after enough observations", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    primeSettle(handler, "s1:0");
    fire(handler, "s1:0", [111]); // baseline
    fire(handler, "s1:0", [111, 222]); // observation 1
    fire(handler, "s1:0", [111, 222]); // observation 2
    expect(onChange).not.toHaveBeenCalled();
    fire(handler, "s1:0", [111, 222]); // observation 3 — confirmed
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("does not confirm a beyond-baseline pid seen on only one or two observations (routine foreground command)", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    primeSettle(handler, "s1:0");
    fire(handler, "s1:0", [111]); // baseline
    fire(handler, "s1:0", [111, 222]);
    fire(handler, "s1:0", [111]); // 222 already gone
    expect(onChange).not.toHaveBeenCalled();
  });

  it("re-baselines when the observed root pid changes mid-tracking (stale marker from a previous run), with its own fresh settle window", async () => {
    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    primeSettle(handler, "s1:0", 100);
    fire(handler, "s1:0", [111], 100); // baseline under stale root pid 100
    fire(handler, "s1:0", [111, 222], 100);
    fire(handler, "s1:0", [111, 222], 200); // root pid changed -> re-baseline, settle re-armed
    fire(handler, "s1:0", [111, 222], 200); // still pre-settle for the NEW window — dropped
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SETTLE_MS);
    fire(handler, "s1:0", [111, 222], 200); // baseline under root pid 200 = {111, 222}
    fire(handler, "s1:0", [111, 222], 200);
    fire(handler, "s1:0", [111, 222], 200);
    // Nothing beyond the fresh baseline — never confirms.
    expect(onChange).not.toHaveBeenCalled();
  });

  it("startTracking is idempotent — a second call for the same ptyId does not double-register", () => {
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    expect(eventApi.listen).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("stopTracking unsubscribes and stops the remote poll thread", async () => {
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    await Promise.resolve();
    stopTracking("s1:0");
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("remote_shell_watch_stop", { id: "s1:0" });
  });

  it("stopTracking lets a later startTracking for the same ptyId track again", async () => {
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", vi.fn());
    await Promise.resolve();
    stopTracking("s1:0");

    const onChange = vi.fn();
    startTracking("s1:0", "myhost", "$HOME/.atelier/pid/s1_0.pid", onChange);
    await Promise.resolve();
    primeSettle(handler, "s1:0");
    fire(handler, "s1:0", [1]);
    fire(handler, "s1:0", [1, 2]);
    fire(handler, "s1:0", [1, 2]);
    fire(handler, "s1:0", [1, 2]);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("tracks two ptyIds independently", async () => {
    const onChangeA = vi.fn();
    const onChangeB = vi.fn();
    startTracking("a:0", "myhost", "$HOME/.atelier/pid/a_0.pid", onChangeA);
    await Promise.resolve();
    const handlerA = handler;
    startTracking("b:0", "myhost", "$HOME/.atelier/pid/b_0.pid", onChangeB);
    await Promise.resolve();
    const handlerB = handler;

    primeSettle(handlerA, "a:0");
    fire(handlerA, "a:0", [1]);
    fire(handlerA, "a:0", [1, 2]);
    fire(handlerA, "a:0", [1, 2]);
    fire(handlerA, "a:0", [1, 2]);
    fire(handlerB, "b:0", []);

    expect(onChangeA).toHaveBeenCalledWith(true);
    expect(onChangeB).not.toHaveBeenCalled();
  });
});
