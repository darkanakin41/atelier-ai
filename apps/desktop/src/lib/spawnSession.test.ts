import { describe, it, expect, vi, beforeEach } from "vitest";

const mockTransport = vi.hoisted(() => ({
  start: vi.fn(),
  write: vi.fn(),
  resize: vi.fn(),
  kill: vi.fn(),
  onExit: vi.fn(),
  onCwd: vi.fn(),
  onReady: vi.fn(),
}));
vi.mock("./SessionManager", () => ({ default: mockTransport }));

const mockStreamerInstance = vi.hoisted(() => ({
  start: vi.fn(),
  forward: vi.fn(),
  close: vi.fn(),
  sessionId: "backend-session-1",
  constructedWith: undefined as string | undefined,
}));
vi.mock("./ptyStreaming", () => ({
  PtyStreamer: class {
    start = mockStreamerInstance.start;
    forward = mockStreamerInstance.forward;
    close = mockStreamerInstance.close;
    sessionId = mockStreamerInstance.sessionId;
    constructor(id: string) {
      mockStreamerInstance.constructedWith = id;
    }
  },
}));

const { spawnSession } = await import("./spawnSession");

const BASE_OPTIONS = {
  command: "pwsh.exe",
  args: ["-NoLogo"],
  cwd: "/tmp/project",
  env: { FOO: "bar" },
  rows: 24,
  cols: 80,
  workspaceId: "workspace-1",
  ownerMachineId: "machine-a",
  controllerMachineId: "machine-b",
};

beforeEach(() => {
  mockTransport.start.mockReset().mockResolvedValue(undefined);
  mockTransport.write.mockReset();
  mockTransport.resize.mockReset();
  mockTransport.kill.mockReset();
  mockTransport.onExit.mockReset().mockReturnValue(vi.fn());
  mockStreamerInstance.start.mockReset().mockResolvedValue(undefined);
  mockStreamerInstance.forward.mockReset();
  mockStreamerInstance.close.mockReset().mockResolvedValue(undefined);
});

describe("spawnSession", () => {
  it("starts the pty with the given command/args/cwd/env/size", async () => {
    await spawnSession(BASE_OPTIONS);

    expect(mockTransport.start).toHaveBeenCalledTimes(1);
    const [params] = mockTransport.start.mock.calls[0];
    expect(params).toMatchObject({
      command: "pwsh.exe",
      args: ["-NoLogo"],
      cwd: "/tmp/project",
      env: { FOO: "bar" },
      rows: 24,
      cols: 80,
    });
  });

  it("forwards pty output bytes to the streamer", async () => {
    await spawnSession(BASE_OPTIONS);
    const [, onData] = mockTransport.start.mock.calls[0];
    const bytes = new Uint8Array([1, 2, 3]);
    onData(bytes);
    expect(mockStreamerInstance.forward).toHaveBeenCalledWith(bytes);
  });

  it("starts the streamer with the workspace and owner/controller machine ids", async () => {
    await spawnSession(BASE_OPTIONS);
    expect(mockStreamerInstance.start).toHaveBeenCalledWith("workspace-1", "machine-a", "machine-b");
  });

  it("returns the ptySessionId and the streamer's backend sessionId", async () => {
    const result = await spawnSession(BASE_OPTIONS);
    expect(result.ptySessionId).toEqual(expect.any(String));
    expect(result.sessionId).toBe("backend-session-1");
  });

  it("mints a fresh ptySessionId distinct from the streamer's own id", async () => {
    await spawnSession(BASE_OPTIONS);
    const [params] = mockTransport.start.mock.calls[0];
    expect(params.id).not.toBe(mockStreamerInstance.constructedWith);
  });

  it("propagates a rejection from tauriTransport.start", async () => {
    mockTransport.start.mockRejectedValue(new Error("spawn failed"));
    await expect(spawnSession(BASE_OPTIONS)).rejects.toThrow("spawn failed");
    expect(mockStreamerInstance.start).not.toHaveBeenCalled();
  });

  describe("onExit wiring", () => {
    it("registers the exit listener before starting the pty, so a fast-exiting child can't be missed", async () => {
      const order: string[] = [];
      mockTransport.onExit.mockImplementation(() => {
        order.push("onExit");
        return vi.fn();
      });
      mockTransport.start.mockImplementation(async () => {
        order.push("start");
      });

      await spawnSession(BASE_OPTIONS);

      expect(order).toEqual(["onExit", "start"]);
    });

    it("closes the streamer and calls onExit when the pty exits", async () => {
      let exitHandler: ((id: string, code: number | null) => void) | undefined;
      mockTransport.onExit.mockImplementation((handler) => {
        exitHandler = handler;
        return vi.fn();
      });
      const onExit = vi.fn();

      const result = await spawnSession({ ...BASE_OPTIONS, onExit });
      exitHandler?.(result.ptySessionId, 1);

      expect(mockStreamerInstance.close).toHaveBeenCalledWith(1);
      expect(onExit).toHaveBeenCalledWith(1);
    });

    it("ignores an exit event for a different pty id", async () => {
      let exitHandler: ((id: string, code: number | null) => void) | undefined;
      mockTransport.onExit.mockImplementation((handler) => {
        exitHandler = handler;
        return vi.fn();
      });
      const onExit = vi.fn();

      await spawnSession({ ...BASE_OPTIONS, onExit });
      exitHandler?.("some-other-pty-id", 1);

      expect(mockStreamerInstance.close).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
    });
  });

  describe("stop", () => {
    it("unsubscribes from exit, kills the pty, and closes the streamer", async () => {
      const unlisten = vi.fn();
      mockTransport.onExit.mockReturnValue(unlisten);

      const result = await spawnSession(BASE_OPTIONS);
      result.stop();

      expect(unlisten).toHaveBeenCalledTimes(1);
      expect(mockTransport.kill).toHaveBeenCalledWith(result.ptySessionId);
      expect(mockStreamerInstance.close).toHaveBeenCalledWith(null);
    });
  });
});
