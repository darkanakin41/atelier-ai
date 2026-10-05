import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const mockOnExit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/SessionManager", () => ({ default: { onExit: mockOnExit } }));

const mockFindLeafByPtyId = vi.hoisted(() => vi.fn());
vi.mock("@/lib/paneTree", () => ({ findLeafByPtyId: mockFindLeafByPtyId }));

const mockApplySessionEvent = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: { getState: () => ({ layouts: {}, applySessionEvent: mockApplySessionEvent }) },
}));

const { useGlobalExitListener } = await import("./globalExitListener");

describe("useGlobalExitListener", () => {
  let exitHandler: (id: string, code: number | null) => void;
  const mockUnsubscribe = vi.fn();

  beforeEach(() => {
    mockOnExit.mockReset();
    mockFindLeafByPtyId.mockReset();
    mockApplySessionEvent.mockReset();
    mockUnsubscribe.mockReset();
    mockOnExit.mockImplementation((cb: typeof exitHandler) => {
      exitHandler = cb;
      return mockUnsubscribe;
    });
  });

  it("does nothing when no leaf (active or backgrounded) matches the ptyId", () => {
    mockFindLeafByPtyId.mockReturnValue(undefined);

    renderHook(() => useGlobalExitListener());
    exitHandler("pty-1", 0);

    expect(mockApplySessionEvent).not.toHaveBeenCalled();
  });

  it("applies the exited event to the matching workspace/session, including a backgrounded workspace", () => {
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-2", sessionId: "sess-2" });

    renderHook(() => useGlobalExitListener());
    exitHandler("pty-2", 1);

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-2", "sess-2", "exited", 1);
  });

  it("records a null exit code as unknown rather than a clean exit", () => {
    mockFindLeafByPtyId.mockReturnValue({ workspaceId: "ws-2", sessionId: "sess-2" });

    renderHook(() => useGlobalExitListener());
    exitHandler("pty-2", null);

    expect(mockApplySessionEvent).toHaveBeenCalledWith("ws-2", "sess-2", "exited", undefined);
  });

  it("unsubscribes on unmount", () => {
    mockFindLeafByPtyId.mockReturnValue(undefined);
    const { unmount } = renderHook(() => useGlobalExitListener());
    expect(mockUnsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });
});
