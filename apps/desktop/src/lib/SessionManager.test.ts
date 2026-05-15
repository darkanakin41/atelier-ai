import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { mockListen } = vi.hoisted(() => ({ mockListen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

const { default: transport } = await import("./SessionManager");

describe("TauriPtyTransport", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockListen.mockReset();
  });

  describe("start", () => {
    it("calls invoke(pty_start) with args wrapping the full params", async () => {
      mockInvoke.mockResolvedValue(undefined);
      const params = { id: "s1", command: "claude", args: [], rows: 24, cols: 80 };
      await transport.start(params);
      expect(mockInvoke).toHaveBeenCalledWith("pty_start", { args: params });
    });
  });

  describe("write", () => {
    it("calls invoke(pty_write) with id and data", () => {
      mockInvoke.mockResolvedValue(undefined);
      transport.write("s1", "hello");
      expect(mockInvoke).toHaveBeenCalledWith("pty_write", { id: "s1", data: "hello" });
    });

    it("does not throw when invoke rejects", async () => {
      mockInvoke.mockRejectedValue(new Error("fail"));
      expect(() => transport.write("s1", "hello")).not.toThrow();
      await Promise.resolve();
    });
  });

  describe("resize", () => {
    it("calls invoke(pty_resize) with id, rows, and cols", () => {
      mockInvoke.mockResolvedValue(undefined);
      transport.resize("s1", 30, 120);
      expect(mockInvoke).toHaveBeenCalledWith("pty_resize", { id: "s1", rows: 30, cols: 120 });
    });

    it("does not throw when invoke rejects", async () => {
      mockInvoke.mockRejectedValue(new Error("fail"));
      expect(() => transport.resize("s1", 30, 120)).not.toThrow();
      await Promise.resolve();
    });
  });

  describe("kill", () => {
    it("calls invoke(pty_kill) with id", () => {
      mockInvoke.mockResolvedValue(undefined);
      transport.kill("s1");
      expect(mockInvoke).toHaveBeenCalledWith("pty_kill", { id: "s1" });
    });

    it("does not throw when invoke rejects", async () => {
      mockInvoke.mockRejectedValue(new Error("fail"));
      expect(() => transport.kill("s1")).not.toThrow();
      await Promise.resolve();
    });
  });

  describe("onData", () => {
    it("calls listen with pty-data event name", () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      transport.onData(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-data", expect.any(Function));
    });

    it("invokes the handler with id and data from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const handler = vi.fn();
      transport.onData(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", data: "hi" } });
      expect(handler).toHaveBeenCalledWith("s1", "hi");
    });

    it("passes events for any session id through to the handler", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const handler = vi.fn();
      transport.onData(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "other-session", data: "world" } });
      expect(handler).toHaveBeenCalledWith("other-session", "world");
    });

    it("calls the listener's unlisten when returned fn is called after listen resolves", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const stop = transport.onData(vi.fn());
      await Promise.resolve();
      stop();
      expect(mockUnlisten).toHaveBeenCalled();
      void capturedCb;
    });

    it("immediately calls fn when unlisten is invoked before listen resolves", async () => {
      const mockUnlisten = vi.fn();
      let resolvePromise!: (fn: () => void) => void;
      mockListen.mockImplementation(() => new Promise((res) => { resolvePromise = res; }));
      const stop = transport.onData(vi.fn());
      stop();
      resolvePromise(mockUnlisten);
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });

  describe("onExit", () => {
    it("calls listen with pty-exit event name", () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      transport.onExit(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-exit", expect.any(Function));
    });

    it("invokes the handler with id and exit_code from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const handler = vi.fn();
      transport.onExit(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", exit_code: 0 } });
      expect(handler).toHaveBeenCalledWith("s1", 0);
    });

    it("calls the listener's unlisten when returned fn is called after listen resolves", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const stop = transport.onExit(vi.fn());
      await Promise.resolve();
      stop();
      expect(mockUnlisten).toHaveBeenCalled();
      void capturedCb;
    });
  });
});
