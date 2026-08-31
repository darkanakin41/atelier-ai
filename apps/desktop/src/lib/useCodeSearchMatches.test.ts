import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { findMatches } from "@/lib/codeSearch";

type Listener = (e: MessageEvent) => void;

class MockWorker {
  static instances: MockWorker[] = [];
  terminated = false;
  private listeners: Record<string, Listener[]> = {};
  // Set to true to simulate a worker that never responds to a dispatched
  // search (e.g. stuck in a pathological regex), so tests can exercise the
  // deadline/termination path.
  static hang = false;
  static throwOnConstruct = false;
  // Set to true to simulate a worker that never signals readiness (e.g. a
  // module load that never settles) — the deadline must not start in this
  // case since it hasn't been dispatched yet either.
  static neverReady = false;

  constructor() {
    if (MockWorker.throwOnConstruct) throw new Error("worker construction failed");
    MockWorker.instances.push(this);
    if (!MockWorker.neverReady) {
      queueMicrotask(() => this.emit("message", { type: "ready" }));
    }
  }

  addEventListener(type: string, cb: Listener) {
    (this.listeners[type] ??= []).push(cb);
  }

  removeEventListener(type: string, cb: Listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== cb);
  }

  emit(type: string, data: unknown) {
    for (const cb of this.listeners[type] ?? []) cb({ data } as MessageEvent);
  }

  postMessage(data: { content: string; query: string; options: { caseSensitive?: boolean; regex?: boolean } }) {
    if (MockWorker.hang || this.terminated) return;
    const matches = findMatches(data.content.split("\n"), data.query, data.options);
    this.emit("message", { type: "result", matches });
  }

  terminate() {
    this.terminated = true;
  }
}

vi.mock("@/lib/codeSearchWorkerFactory", () => ({
  createCodeSearchWorker: () => new MockWorker(),
}));

const { useCodeSearchMatches } = await import("./useCodeSearchMatches");

beforeEach(() => {
  MockWorker.instances = [];
  MockWorker.hang = false;
  MockWorker.throwOnConstruct = false;
  MockWorker.neverReady = false;
});

// A stable reference across renders — mirroring CodeViewer's own contract:
// `content` there only changes when the file's actual content changes.
// Passing a fresh string on every render can't happen here since strings
// compare by value, but the hook's effect deps rely on that same stability.
const STABLE_CONTENT = "foo\nbar\nfoobar";

describe("useCodeSearchMatches", () => {
  it("returns an empty array for an empty query, without creating a worker", () => {
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "", {}));
    expect(result.current).toEqual({ matches: [], matchedQuery: "", status: "ok" });
    expect(MockWorker.instances).toHaveLength(0);
  });

  it("resolves with matches, and matchedQuery catches up to query, once the worker responds", async () => {
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));
    await waitFor(() =>
      expect(result.current).toEqual({
        matches: [
          { line: 0, start: 0, end: 3 },
          { line: 2, start: 0, end: 3 },
        ],
        matchedQuery: "foo",
        status: "ok",
      }),
    );
  });

  it("matchedQuery lags query while a search is in flight (not yet resolved)", async () => {
    MockWorker.hang = true;
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    expect(result.current.matchedQuery).not.toBe("foo");
  });

  it("creates exactly one worker per dispatched search, never reusing one across requests", async () => {
    const { result, rerender } = renderHook(({ q }) => useCodeSearchMatches(STABLE_CONTENT, q, {}), {
      initialProps: { q: "foo" },
    });
    await waitFor(() => expect(result.current.matchedQuery).toBe("foo"));
    expect(MockWorker.instances).toHaveLength(1);

    rerender({ q: "bar" });
    await waitFor(() => expect(result.current.matchedQuery).toBe("bar"));
    expect(MockWorker.instances).toHaveLength(2);
    // The first search's worker must not still be alive once a second search
    // has been dispatched — reusing one worker across requests is exactly
    // the design this hook avoids (see the file's top comment).
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it("terminates the worker on unmount", async () => {
    const { unmount } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    unmount();
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it("terminates a worker that never responds once the deadline elapses, resolving to a timeout status", async () => {
    // Uses fake timers rather than a real wall-clock wait so this doesn't
    // race actual worker termination against CI scheduling jitter (#425) —
    // the deadline is a plain setTimeout in the hook, so advancing the fake
    // clock past it deterministically exercises the same give-up path. The
    // `ready` handshake itself arrives via a real microtask (unaffected by
    // fake timers), so it's flushed with an `act(async () => {})` first.
    vi.useFakeTimers();
    try {
      MockWorker.hang = true;
      const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "(a+)+$", { regex: true }));
      await act(async () => {});

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(MockWorker.instances[0].terminated).toBe(true);
      expect(result.current).toEqual({ matches: [], matchedQuery: "(a+)+$", status: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("terminates the abandoned worker of a search that's superseded before its deadline, rather than letting it run unbounded", async () => {
    MockWorker.hang = true;
    const { rerender } = renderHook(({ q }) => useCodeSearchMatches(STABLE_CONTENT, q, { regex: true }), {
      initialProps: { q: "(a+)+$" },
    });
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    const abandoned = MockWorker.instances[0];
    expect(abandoned.terminated).toBe(false);

    // Superseding the search (a new query — e.g. the user kept typing before
    // the pathological pattern's deadline fired) must terminate the
    // abandoned worker immediately via effect cleanup, not merely let its
    // deadline lapse — a worker left running past supersession is the exact
    // "escapes its bound" failure mode this design exists to prevent.
    MockWorker.hang = false;
    rerender({ q: "foo" });
    expect(abandoned.terminated).toBe(true);
  });

  it("degrades to a failed status without throwing when worker construction itself fails", () => {
    MockWorker.throwOnConstruct = true;
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));
    expect(result.current).toEqual({ matches: [], matchedQuery: "foo", status: "failed" });
  });

  it("resolves to a failed status when the worker fires an error instead of responding", async () => {
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    MockWorker.instances[0].emit("error", undefined);
    await waitFor(() => expect(result.current).toEqual({ matches: [], matchedQuery: "foo", status: "failed" }));
  });

  it("does not dispatch a search or start the 300ms search deadline until the worker signals it is ready", () => {
    vi.useFakeTimers();
    try {
      MockWorker.neverReady = true;
      const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      // No ready signal ever arrived, so the 300ms search deadline never
      // started and the search was never dispatched — the worker is still
      // alive (the longer ready-watchdog above hasn't elapsed yet) and the
      // query is still in flight rather than having resolved to a timeout.
      expect(MockWorker.instances[0].terminated).toBe(false);
      expect(result.current.matchedQuery).not.toBe("foo");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up with a failed status if the worker never signals it is ready", () => {
    vi.useFakeTimers();
    try {
      MockWorker.neverReady = true;
      const { result } = renderHook(() => useCodeSearchMatches(STABLE_CONTENT, "foo", {}));

      act(() => {
        vi.advanceTimersByTime(2000);
      });

      expect(MockWorker.instances[0].terminated).toBe(true);
      expect(result.current).toEqual({ matches: [], matchedQuery: "foo", status: "failed" });
    } finally {
      vi.useRealTimers();
    }
  });
});
