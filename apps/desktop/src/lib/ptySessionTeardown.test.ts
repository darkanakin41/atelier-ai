import { describe, it, expect, vi } from "vitest";

const { mockKill, mockStopLocal, mockStopRemote, mockClearPendingState, mockStopTracking, mockStopRemoteTracking } =
  vi.hoisted(() => ({
    mockKill: vi.fn(),
    mockStopLocal: vi.fn(),
    mockStopRemote: vi.fn(),
    mockClearPendingState: vi.fn(),
    mockStopTracking: vi.fn(),
    mockStopRemoteTracking: vi.fn(),
  }));

vi.mock("./SessionManager", () => ({ default: { kill: mockKill } }));
vi.mock("./statusTransport", () => ({
  statusTransport: { stopLocal: mockStopLocal, stopRemote: mockStopRemote },
}));
vi.mock("./statusEventCorrelation", () => ({ clearPendingState: mockClearPendingState }));
vi.mock("./backgroundShellDetector", () => ({ stopTracking: mockStopTracking }));
vi.mock("./remoteBackgroundShellDetector", () => ({ stopTracking: mockStopRemoteTracking }));

const { teardownPtySession } = await import("./ptySessionTeardown");

describe("teardownPtySession", () => {
  it("tears down the Rust PTY, both status watcher transports, pending correlation state, and both background-shell trackers for the given ptyId", () => {
    teardownPtySession("ws-1:0");

    expect(mockClearPendingState).toHaveBeenCalledWith("ws-1:0");
    expect(mockStopTracking).toHaveBeenCalledWith("ws-1:0");
    expect(mockStopRemoteTracking).toHaveBeenCalledWith("ws-1:0");
    expect(mockStopLocal).toHaveBeenCalledWith("ws-1:0");
    expect(mockStopRemote).toHaveBeenCalledWith("ws-1:0");
    expect(mockKill).toHaveBeenCalledWith("ws-1:0");
  });
});
