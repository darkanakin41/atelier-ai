import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useResolvedTheme } from "./useResolvedTheme";
import { useSettings } from "@/store/settings";

const { prefersLight } = vi.hoisted(() => ({ prefersLight: { value: false } }));
vi.mock("@/lib/useMediaQuery", () => ({
  useMediaQuery: (query: string) => query === "(prefers-color-scheme: light)" && prefersLight.value,
}));

afterEach(() => {
  prefersLight.value = false;
  useSettings.setState({ terminalTheme: "atelier-dark", systemDarkTheme: "atelier-dark" });
});

describe("useResolvedTheme", () => {
  it("returns the selected theme's entry", () => {
    useSettings.setState({ terminalTheme: "tokyo-night" });
    expect(renderHook(() => useResolvedTheme()).result.current.id).toBe("tokyo-night");
  });

  it("resolves System to the chosen dark theme when the OS prefers dark", () => {
    useSettings.setState({ terminalTheme: "system", systemDarkTheme: "gruvbox-dark" });
    expect(renderHook(() => useResolvedTheme()).result.current.id).toBe("gruvbox-dark");
  });

  it("resolves System to the light theme when the OS prefers light", () => {
    prefersLight.value = true;
    useSettings.setState({ terminalTheme: "system", systemDarkTheme: "gruvbox-dark" });
    expect(renderHook(() => useResolvedTheme()).result.current.id).toBe("atelier-light");
  });

  it("falls back to the default for an unknown dark half", () => {
    useSettings.setState({ terminalTheme: "system", systemDarkTheme: "does-not-exist" });
    expect(renderHook(() => useResolvedTheme()).result.current.id).toBe("atelier-dark");
  });
});
