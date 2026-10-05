import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useMediaQuery } from "./useMediaQuery";

function mockMatchMedia(matchesFor: (query: string) => boolean) {
  const listeners = new Map<string, Set<(e: MediaQueryListEvent) => void>>();
  const lists = new Map<string, { matches: boolean; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> }>();
  const matchMedia = vi.fn((query: string) => {
    if (!lists.has(query)) {
      const set = new Set<(e: MediaQueryListEvent) => void>();
      listeners.set(query, set);
      lists.set(query, {
        matches: matchesFor(query),
        addEventListener: vi.fn((_: string, cb: (e: MediaQueryListEvent) => void) => set.add(cb)),
        removeEventListener: vi.fn((_: string, cb: (e: MediaQueryListEvent) => void) => set.delete(cb)),
      });
    }
    return lists.get(query)!;
  });
  vi.stubGlobal("matchMedia", matchMedia);
  return {
    lists,
    fire(query: string, matches: boolean) {
      lists.get(query)!.matches = matches;
      listeners.get(query)!.forEach((cb) => cb({ matches } as MediaQueryListEvent));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useMediaQuery", () => {
  it("reads the initial state of the given query", () => {
    mockMatchMedia((q) => q === "(a)");
    expect(renderHook(() => useMediaQuery("(a)")).result.current).toBe(true);
    expect(renderHook(() => useMediaQuery("(b)")).result.current).toBe(false);
  });

  it("updates when the query's change event fires", () => {
    const { fire } = mockMatchMedia(() => false);
    const { result } = renderHook(() => useMediaQuery("(a)"));
    act(() => fire("(a)", true));
    expect(result.current).toBe(true);
  });

  it("resubscribes to the new query when it changes, dropping the old one", () => {
    const { lists } = mockMatchMedia((q) => q === "(b)");
    const { result, rerender } = renderHook(({ q }) => useMediaQuery(q), { initialProps: { q: "(a)" } });
    expect(result.current).toBe(false);

    rerender({ q: "(b)" });
    expect(result.current).toBe(true);
    expect(lists.get("(a)")!.removeEventListener).toHaveBeenCalled();
    expect(lists.get("(b)")!.addEventListener).toHaveBeenCalled();
  });
});
