import "@testing-library/jest-dom";
import { vi } from "vitest";
import { WINDOWS_USER_AGENT } from "./userAgents";

// Suites assert the Windows launch shape (pwsh.exe) by default; POSIX tests override this per test.
vi.spyOn(navigator, "userAgent", "get").mockReturnValue(WINDOWS_USER_AGENT);

window.matchMedia = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
}) as unknown as MediaQueryList;

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
