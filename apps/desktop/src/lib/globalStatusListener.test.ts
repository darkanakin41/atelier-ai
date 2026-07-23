import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

const mockApplyStatusEvent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/statusEventCorrelation", () => ({ applyStatusEvent: mockApplyStatusEvent }));

const mockPushStatusEventToBackend = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/lib/statusEventBackendPush", () => ({ pushStatusEventToBackend: mockPushStatusEventToBackend }));

const mockFindLeafByPtyId = vi.hoisted(() => vi.fn());
vi.mock("@/lib/paneTree", () => ({ findLeafByPtyId: mockFindLeafByPtyId }));

const mockApplySessionEvent = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: { getState: () => ({ layouts: {}, applySessionEvent: mockApplySessionEvent }) },
}));

const { useGlobalStatusListener } = await import("./globalStatusListener");

describe("useGlobalStatusListener", () => {
  let statusHandler: (e: { payload: { id: string; event: string; toolName?: string; toolTarget?: string } }) => void;

  beforeEach(() => {
    eventApi.listen.mockReset();
    mockApplyStatusEvent.mockReset();
    mockPushStatusEventToBackend.mockReset().mockResolvedValue(undefined);
    mockFindLeafByPtyId.mockReset();
    mockApplySessionEvent.mockReset();
    eventApi.listen.mockImplementation((_channel: string, cb: typeof statusHandler) => {
      statusHandler = cb;
      return Promise.resolve(vi.fn());
    });
  });

  it("forwards every status event to the backend regardless of whether a pane is mounted for it", async () => {
    mockApplyStatusEvent.mockReturnValue(undefined);
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "started" } });

    expect(mockPushStatusEventToBackend).toHaveBeenCalledWith("pty-1", "started", { toolName: undefined, toolTarget: undefined });
  });

  it("still forwards to the backend even when no local pane leaf matches the ptyId", async () => {
    mockApplyStatusEvent.mockReturnValue("blocked");
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-backgrounded", event: "blocked" } });

    expect(mockPushStatusEventToBackend).toHaveBeenCalledWith("pty-backgrounded", "blocked", { toolName: undefined, toolTarget: undefined });
    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("passes toolName/toolTarget through to the backend push", async () => {
    mockApplyStatusEvent.mockReturnValue(undefined);
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "tool", toolName: "Edit", toolTarget: "foo.rs" } });

    expect(mockPushStatusEventToBackend).toHaveBeenCalledWith("pty-1", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
  });
});

describe("useGlobalStatusListener — backend-down regression (issue #221)", () => {
  let statusHandler: (e: { payload: { id: string; event: string; toolName?: string; toolTarget?: string } }) => void;

  beforeEach(() => {
    eventApi.listen.mockReset();
    mockApplyStatusEvent.mockReset();
    mockPushStatusEventToBackend.mockReset().mockResolvedValue(undefined);
    mockFindLeafByPtyId.mockReset();
    mockApplySessionEvent.mockReset();
    eventApi.listen.mockImplementation((_channel: string, cb: typeof statusHandler) => {
      statusHandler = cb;
      return Promise.resolve(vi.fn());
    });
  });

  it("applies the local session event synchronously when the backend push rejects immediately", async () => {
    mockPushStatusEventToBackend.mockReset().mockRejectedValue(new Error("network error"));
    mockApplyStatusEvent.mockReturnValue("blocked");
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "blocked" } });

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "blocked");
  });

  it("applies the local session event synchronously when the backend push rejects after a delay", async () => {
    let rejectBackendPush!: (err: Error) => void;
    mockPushStatusEventToBackend.mockReset().mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectBackendPush = reject;
      }),
    );
    mockApplyStatusEvent.mockReturnValue("done");
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "done" } });

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "done");

    rejectBackendPush(new Error("delayed network error"));
    await Promise.resolve().catch(() => {});
  });

  it("applies the local session event synchronously even when the backend push never resolves", async () => {
    mockPushStatusEventToBackend.mockReset().mockReturnValue(new Promise(() => {}));
    mockApplyStatusEvent.mockReturnValue("started");
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "started" } });

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "started");
  });

  it("produces no unhandled promise rejection when the backend push rejects", async () => {
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => unhandledRejections.push(reason);
    process.on("unhandledRejection", onUnhandledRejection);

    mockPushStatusEventToBackend.mockReset().mockRejectedValue(new Error("network error"));
    mockApplyStatusEvent.mockReturnValue(undefined);
    mockFindLeafByPtyId.mockReturnValue(undefined);

    try {
      renderHook(() => useGlobalStatusListener());
      await Promise.resolve();

      statusHandler({ payload: { id: "pty-1", event: "blocked" } });

      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});
