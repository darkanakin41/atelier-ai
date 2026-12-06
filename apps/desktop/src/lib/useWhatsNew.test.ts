import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const settings = vi.hoisted(() => ({
  loaded: true,
  lastSeenVersion: undefined as string | undefined,
  update: vi.fn(),
}));
vi.mock("@/store/settings", () => ({
  useSettings: Object.assign((sel: (s: typeof settings) => unknown) => sel(settings), { getState: () => settings }),
}));

import { useWhatsNew } from "./useWhatsNew";

const entry = (version: string) => ({ version, compareUrl: null, date: "2026-01-01", body: "" });
const ENTRIES = ["2.2.0", "2.1.0", "2.0.0"].map(entry);

describe("useWhatsNew", () => {
  beforeEach(() => {
    settings.loaded = true;
    settings.lastSeenVersion = undefined;
    settings.update.mockReset();
  });

  it("opens with every version since the last one seen", () => {
    settings.lastSeenVersion = "2.0.0";
    const { result } = renderHook(() => useWhatsNew(ENTRIES));
    expect(result.current.open).toBe(true);
    expect(result.current.entries.map((e) => e.version)).toEqual(["2.2.0", "2.1.0"]);
  });

  it("marks the running version seen on close", () => {
    settings.lastSeenVersion = "2.0.0";
    const { result } = renderHook(() => useWhatsNew(ENTRIES));
    act(() => result.current.close());
    expect(result.current.open).toBe(false);
    expect(settings.update).toHaveBeenCalledWith({ lastSeenVersion: "2.2.0" });
  });

  it("stays closed on a first install and only records the version", () => {
    const { result } = renderHook(() => useWhatsNew(ENTRIES));
    expect(result.current.open).toBe(false);
    expect(settings.update).toHaveBeenCalledWith({ lastSeenVersion: "2.2.0" });
  });

  it("stays closed when the running version was already seen", () => {
    settings.lastSeenVersion = "2.2.0";
    const { result } = renderHook(() => useWhatsNew(ENTRIES));
    expect(result.current.open).toBe(false);
    expect(settings.update).not.toHaveBeenCalled();
  });

  it("waits for the settings to load", () => {
    settings.loaded = false;
    settings.lastSeenVersion = "2.0.0";
    const { result } = renderHook(() => useWhatsNew(ENTRIES));
    expect(result.current.open).toBe(false);
  });

  it("does nothing without a bundled changelog", () => {
    const { result } = renderHook(() => useWhatsNew([]));
    expect(result.current.open).toBe(false);
    expect(settings.update).not.toHaveBeenCalled();
  });
});
