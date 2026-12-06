import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const { granted, request, send } = vi.hoisted(() => ({
  granted: vi.fn(async () => true),
  request: vi.fn(async (): Promise<"granted" | "denied"> => "granted"),
  send: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: granted,
  requestPermission: request,
  sendNotification: send,
}));

import { useNotificationPermission } from "./useNotificationPermission";

beforeEach(() => {
  granted.mockReset().mockResolvedValue(true);
  request.mockReset().mockResolvedValue("granted");
  send.mockReset();
});

describe("useNotificationPermission", () => {
  it("stays idle until activated, then reports granted", async () => {
    const idle = renderHook(() => useNotificationPermission(false));
    await act(async () => {});
    expect(granted).not.toHaveBeenCalled();
    expect(idle.result.current.state).toBe("checking");

    const { result: active } = renderHook(() => useNotificationPermission(true));
    await act(async () => {});
    expect(active.current.state).toBe("granted");
  });

  it("reports denied", async () => {
    granted.mockResolvedValue(false);
    const { result } = renderHook(() => useNotificationPermission(true));
    await act(async () => {});
    expect(result.current.state).toBe("denied");
  });

  it("reports unavailable when the platform can't answer", async () => {
    granted.mockRejectedValue(new Error("no tauri"));
    const { result } = renderHook(() => useNotificationPermission(true));
    await act(async () => {});
    expect(result.current.state).toBe("unavailable");
  });

  it("sends a test notification when permission is granted", async () => {
    const { result } = renderHook(() => useNotificationPermission(true));
    await act(async () => {});
    await act(async () => {
      expect(await result.current.sendTest()).toBe(true);
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ title: "Atelier" }));
  });

  it("requests permission on test and reports refusal without sending", async () => {
    granted.mockResolvedValue(false);
    request.mockResolvedValue("denied");
    const { result } = renderHook(() => useNotificationPermission(true));
    await act(async () => {});
    await act(async () => {
      expect(await result.current.sendTest()).toBe(false);
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(result.current.state).toBe("denied");
  });
});
