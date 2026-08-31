import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { findMatches } from "@/lib/codeSearch";

type Listener = (e: MessageEvent) => void;

class MockWorker {
  static instances: MockWorker[] = [];
  terminated = false;
  private listeners: Record<string, Listener[]> = {};
  // Set to true to simulate a worker that never responds (e.g. stuck in a
  // pathological regex), so tests can exercise the deadline/termination path.
  static hang = false;
  static throwOnConstruct = false;

  constructor() {
    if (MockWorker.throwOnConstruct) throw new Error("worker construction failed");
    MockWorker.instances.push(this);
  }

  addEventListener(type: string, cb: Listener) {
    (this.listeners[type] ??= []).push(cb);
  }

  removeEventListener(type: string, cb: Listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== cb);
  }

  postMessage(data: { lines: string[]; query: string; options: { caseSensitive?: boolean; regex?: boolean } }) {
    if (MockWorker.hang || this.terminated) return;
    const matches = findMatches(data.lines, data.query, data.options);
    for (const cb of this.listeners["message"] ?? []) cb({ data: matches } as MessageEvent);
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
});

// A stable reference across renders — mirroring CodeViewer's own contract:
// `contentLines` there is memoized via useMemo, only changing when `content`
// actually changes. Passing a fresh array literal on every render here would
// make the hook's effect refire after every state update it causes,
// spinning forever — a real invariant of this hook, not a test artifact.
const STABLE_LINES = ["foo", "bar", "foobar"];

describe("useCodeSearchMatches", () => {
  it("returns an empty array for an empty query, without creating a worker", () => {
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "", {}));
    expect(result.current).toEqual({ matches: [], matchedQuery: "" });
    expect(MockWorker.instances).toHaveLength(0);
  });

  it("resolves with matches, and matchedQuery catches up to query, once the worker responds", async () => {
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "foo", {}));
    await waitFor(() =>
      expect(result.current).toEqual({
        matches: [
          { line: 0, start: 0, end: 3 },
          { line: 2, start: 0, end: 3 },
        ],
        matchedQuery: "foo",
      }),
    );
  });

  it("matchedQuery lags query while a search is in flight (not yet resolved)", async () => {
    MockWorker.hang = true;
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "foo", {}));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    expect(result.current.matchedQuery).not.toBe("foo");
  });

  it("creates exactly one worker per dispatched search, never reusing one across requests", async () => {
    const { result, rerender } = renderHook(({ q }) => useCodeSearchMatches(STABLE_LINES, q, {}), {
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
    const { unmount } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "foo", {}));
    await waitFor(() => expect(MockWorker.instances).toHaveLength(1));
    unmount();
    expect(MockWorker.instances[0].terminated).toBe(true);
  });

  it("terminates a worker that never responds once the deadline elapses, resolving matchedQuery to an empty result", () => {
    // Uses fake timers rather than a real wall-clock wait so this doesn't
    // race actual worker termination against CI scheduling jitter (#425) —
    // the deadline is a plain setTimeout in the hook, so advancing the fake
    // clock past it deterministically exercises the same give-up path.
    vi.useFakeTimers();
    try {
      MockWorker.hang = true;
      const { result } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "(a+)+$", { regex: true }));

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(MockWorker.instances[0].terminated).toBe(true);
      expect(result.current).toEqual({ matches: [], matchedQuery: "(a+)+$" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("terminates the abandoned worker of a search that's superseded before its deadline, rather than letting it run unbounded", async () => {
    MockWorker.hang = true;
    const { rerender } = renderHook(({ q }) => useCodeSearchMatches(STABLE_LINES, q, { regex: true }), {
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

  it("degrades to no results without throwing when worker construction itself fails", () => {
    MockWorker.throwOnConstruct = true;
    const { result } = renderHook(() => useCodeSearchMatches(STABLE_LINES, "foo", {}));
    expect(result.current).toEqual({ matches: [], matchedQuery: "foo" });
  });
});
