import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

const mockApplyStatusEvent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/statusEventCorrelation", () => ({ applyStatusEvent: mockApplyStatusEvent }));

const mockFindLeafByPtyId = vi.hoisted(() => vi.fn());
vi.mock("@/lib/paneTree", () => ({ findLeafByPtyId: mockFindLeafByPtyId }));

const mockApplySessionEvent = vi.hoisted(() => vi.fn());
const mockSetSessionBackgroundActivity = vi.hoisted(() => vi.fn());
const mockSetSessionScheduled = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: {
    getState: () => ({
      layouts: {},
      applySessionEvent: mockApplySessionEvent,
      setSessionBackgroundActivity: mockSetSessionBackgroundActivity,
      setSessionScheduled: mockSetSessionScheduled,
    }),
  },
}));

const { useGlobalStatusListener } = await import("./globalStatusListener");

describe("useGlobalStatusListener", () => {
  let statusHandler: (e: { payload: { id: string; event: string; toolName?: string; toolTarget?: string } }) => void;

  beforeEach(() => {
    eventApi.listen.mockReset();
    mockApplyStatusEvent.mockReset();
    mockFindLeafByPtyId.mockReset();
    mockApplySessionEvent.mockReset();
    mockSetSessionBackgroundActivity.mockReset();
    mockSetSessionScheduled.mockReset();
    eventApi.listen.mockImplementation((_channel: string, cb: typeof statusHandler) => {
      statusHandler = cb;
      return Promise.resolve(vi.fn());
    });
  });

  it("does nothing when applyStatusEvent never invokes its emit callback", async () => {
    mockApplyStatusEvent.mockImplementation(() => {});
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "started" } });

    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("does nothing when no local pane leaf matches the ptyId", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, emit) => emit("blocked"));
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-backgrounded", event: "blocked" } });

    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("applies the session event to the matching workspace/session", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, emit) => emit("blocked"));
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "blocked" } });

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "blocked");
  });

  it("passes toolName/toolTarget through to applyStatusEvent", async () => {
    mockApplyStatusEvent.mockImplementation(() => {});
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "tool", toolName: "Edit", toolTarget: "foo.rs" } });

    expect(mockApplyStatusEvent).toHaveBeenCalledWith(
      "pty-1",
      "tool",
      { toolName: "Edit", toolTarget: "foo.rs" },
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
  });

  it("resolves the pane leaf at emit time, not at dispatch time (a debounced done can land after the leaf moved)", async () => {
    let capturedEmit: ((event: string) => void) | undefined;
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, emit) => {
      capturedEmit = emit;
    });
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "done" } });
    expect(mockApplySessionEvent).not.toHaveBeenCalled();

    capturedEmit?.("done");
    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "done");
  });

  it("applies backgroundActivity to the matching workspace/session", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, _emit, onBackgroundActivity) => {
      onBackgroundActivity?.("workflow", true);
    });
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "workflow_start" } });

    expect(mockSetSessionBackgroundActivity).toHaveBeenCalledWith("ws-1", "sess-1", "workflow", true);
  });

  it("does nothing for backgroundActivity when no local pane leaf matches the ptyId", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, _emit, onBackgroundActivity) => {
      onBackgroundActivity?.("workflow", false);
    });
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-backgrounded", event: "workflow_done" } });

    expect(mockSetSessionBackgroundActivity).not.toHaveBeenCalled();
  });

  it("applies scheduled to the matching workspace/session", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, _emit, _onBackgroundActivity, onScheduledChange) => {
      onScheduledChange?.(true);
    });
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "scheduled_on" } });

    expect(mockSetSessionScheduled).toHaveBeenCalledWith("ws-1", "sess-1", true);
  });

  it("does nothing for scheduled when no local pane leaf matches the ptyId", async () => {
    mockApplyStatusEvent.mockImplementation((_id, _event, _detail, _emit, _onBackgroundActivity, onScheduledChange) => {
      onScheduledChange?.(false);
    });
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-backgrounded", event: "scheduled_off" } });

    expect(mockSetSessionScheduled).not.toHaveBeenCalled();
  });
});
