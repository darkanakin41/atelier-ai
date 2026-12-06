import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const check = vi.hoisted(() => vi.fn());
vi.mock("@/store/updates", () => ({ useUpdates: { getState: () => ({ check }) } }));

const settings = vi.hoisted(() => ({ loaded: true, checkUpdates: true }));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof settings) => unknown) => sel(settings),
}));

import { useUpdateChecks } from "./useUpdateChecks";

describe("useUpdateChecks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    check.mockReset();
    settings.loaded = true;
    settings.checkUpdates = true;
  });
  afterEach(() => vi.useRealTimers());

  it("checks quietly once the settings load, then every six hours", () => {
    const { unmount } = renderHook(() => useUpdateChecks());
    expect(check).toHaveBeenCalledWith({ quiet: true });
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(check).toHaveBeenCalledTimes(2);
    unmount();
    vi.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("waits for the settings to load", () => {
    settings.loaded = false;
    renderHook(() => useUpdateChecks());
    expect(check).not.toHaveBeenCalled();
  });

  it("never checks when the user turned it off", () => {
    settings.checkUpdates = false;
    renderHook(() => useUpdateChecks());
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    expect(check).not.toHaveBeenCalled();
  });
});
