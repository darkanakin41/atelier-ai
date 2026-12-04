import { afterEach, describe, expect, it, vi } from "vitest";
import { isWindowsHost } from "./platform";
import { LINUX_USER_AGENT, MAC_USER_AGENT, WINDOWS_USER_AGENT } from "@/test/userAgents";

describe("isWindowsHost", () => {
  afterEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(WINDOWS_USER_AGENT);
  });

  it("is true in the Windows WebView2", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(WINDOWS_USER_AGENT);
    expect(isWindowsHost()).toBe(true);
  });

  it("is false in the Linux WebKitGTK webview", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(LINUX_USER_AGENT);
    expect(isWindowsHost()).toBe(false);
  });

  it("is false in the macOS WKWebView", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_USER_AGENT);
    expect(isWindowsHost()).toBe(false);
  });
});
