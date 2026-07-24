import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useAnyOverlayOpen } from "./useAnyOverlayOpen";
import { useOverlayVisibility } from "@/store/overlayVisibility";

describe("useAnyOverlayOpen", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    useOverlayVisibility.setState({ anyOverlayOpen: false });
  });

  it("returns false when nothing is open", () => {
    const { result } = renderHook(() => useAnyOverlayOpen());
    expect(result.current).toBe(false);
  });

  it("returns true once a Radix-style overlay opens", async () => {
    const { result } = renderHook(() => useAnyOverlayOpen());

    act(() => {
      const el = document.createElement("div");
      el.setAttribute("data-slot", "dialog-content");
      el.setAttribute("data-state", "open");
      document.body.appendChild(el);
    });

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("stops observing once unmounted", async () => {
    const { unmount } = renderHook(() => useAnyOverlayOpen());
    unmount();

    act(() => {
      const el = document.createElement("div");
      el.setAttribute("data-slot", "dialog-content");
      el.setAttribute("data-state", "open");
      document.body.appendChild(el);
    });

    // No subscriber left to observe — the store must stay at its last value.
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);
  });
});
