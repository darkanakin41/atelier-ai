import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useOverlayOpen } from "./useOverlayOpen";

describe("useOverlayOpen", () => {
  it("closes with its pane and stays closed when the pane comes back", () => {
    const { result, rerender } = renderHook(({ shown }) => useOverlayOpen(shown), { initialProps: { shown: true } });
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);

    rerender({ shown: false });
    expect(result.current[0]).toBe(false);
    rerender({ shown: true });
    expect(result.current[0]).toBe(false);
  });

  it("does not open for a pane that is not shown", () => {
    const { result } = renderHook(() => useOverlayOpen(false));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(false);
  });
});
