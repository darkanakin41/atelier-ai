import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

const mockApplyStatusEvent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/statusEventCorrelation", () => ({ applyStatusEvent: mockApplyStatusEvent }));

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
    mockFindLeafByPtyId.mockReset();
    mockApplySessionEvent.mockReset();
    eventApi.listen.mockImplementation((_channel: string, cb: typeof statusHandler) => {
      statusHandler = cb;
      return Promise.resolve(vi.fn());
    });
  });

  it("does nothing when applyStatusEvent yields no session event", async () => {
    mockApplyStatusEvent.mockReturnValue(undefined);
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "started" } });

    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("does nothing when no local pane leaf matches the ptyId", async () => {
    mockApplyStatusEvent.mockReturnValue("blocked");
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-backgrounded", event: "blocked" } });

    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("applies the session event to the matching workspace/session", async () => {
    mockApplyStatusEvent.mockReturnValue("blocked");
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-1", sessionId: "sess-1" });

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "blocked" } });

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-1", "sess-1", "blocked");
  });

  it("passes toolName/toolTarget through to applyStatusEvent", async () => {
    mockApplyStatusEvent.mockReturnValue(undefined);
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalStatusListener());
    await Promise.resolve();

    statusHandler({ payload: { id: "pty-1", event: "tool", toolName: "Edit", toolTarget: "foo.rs" } });

    expect(mockApplyStatusEvent).toHaveBeenCalledWith("pty-1", "tool", { toolName: "Edit", toolTarget: "foo.rs" });
  });
});
