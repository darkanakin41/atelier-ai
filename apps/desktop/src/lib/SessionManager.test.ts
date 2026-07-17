import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, ChannelMock } = vi.hoisted(() => {
  class ChannelMock<T> {
    onmessage: ((message: T) => void) | null = null;
  }
  return { mockInvoke: vi.fn(), ChannelMock };
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke, Channel: ChannelMock }));

const { mockListen } = vi.hoisted(() => ({ mockListen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

const { default: transport } = await import("./SessionManager");

describe("TauriPtyTransport", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockListen.mockReset();
  });

  describe("start", () => {
    const params = { id: "s1", command: "claude", args: [], rows: 24, cols: 80 };

    it("calls invoke(pty_start) with the params and a per-session byte channel", async () => {
      mockInvoke.mockResolvedValue(undefined);
      await transport.start(params, vi.fn());
      const [cmd, payload] = mockInvoke.mock.calls[0];
      expect(cmd).toBe("pty_start");
      expect(payload.args).toEqual(params);
      expect(payload.onData).toBeInstanceOf(ChannelMock);
    });

    it("delivers channel messages to the handler as a Uint8Array", async () => {
      mockInvoke.mockResolvedValue(undefined);
      const handler = vi.fn();
      await transport.start(params, handler);
      const channel = mockInvoke.mock.calls[0][1].onData;
      channel.onmessage(new Uint8Array([0xe2, 0x9d, 0xaf]).buffer);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0]).toBeInstanceOf(Uint8Array);
      expect(Array.from(handler.mock.calls[0][0] as Uint8Array)).toEqual([0xe2, 0x9d, 0xaf]);
    });

    it("forwards a multi-byte sequence split across reads as raw byte chunks (no corruption)", async () => {
      mockInvoke.mockResolvedValue(undefined);
      const handler = vi.fn();
      await transport.start(params, handler);
      const channel = mockInvoke.mock.calls[0][1].onData;
      // ❯ (U+276F) = 0xE2 0x9D 0xAF, split across a read boundary.
      channel.onmessage(new Uint8Array([0xe2]).buffer);
      channel.onmessage(new Uint8Array([0x9d, 0xaf]).buffer);
      expect(Array.from(handler.mock.calls[0][0] as Uint8Array)).toEqual([0xe2]);
      expect(Array.from(handler.mock.calls[1][0] as Uint8Array)).toEqual([0x9d, 0xaf]);
    });
  });

  describe("attach", () => {
    it("calls invoke(pty_attach) with id and a fresh byte channel, returning its result", async () => {
      mockInvoke.mockResolvedValue(true);
      const attached = await transport.attach("s1", vi.fn());
      const [cmd, payload] = mockInvoke.mock.calls[0];
      expect(cmd).toBe("pty_attach");
      expect(payload.id).toBe("s1");
      expect(payload.onData).toBeInstanceOf(ChannelMock);
      expect(attached).toBe(true);
    });

    it("resolves false when no live session exists for the id", async () => {
      mockInvoke.mockResolvedValue(false);
      const attached = await transport.attach("s1", vi.fn());
      expect(attached).toBe(false);
    });

    it("delivers channel messages to the handler as a Uint8Array", async () => {
      mockInvoke.mockResolvedValue(true);
      const handler = vi.fn();
      await transport.attach("s1", handler);
      const channel = mockInvoke.mock.calls[0][1].onData;
      channel.onmessage(new Uint8Array([0xe2, 0x9d, 0xaf]).buffer);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(Array.from(handler.mock.calls[0][0] as Uint8Array)).toEqual([0xe2, 0x9d, 0xaf]);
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

    it("immediately calls fn when unlisten is invoked before listen resolves", async () => {
      const mockUnlisten = vi.fn();
      let resolvePromise!: (fn: () => void) => void;
      mockListen.mockImplementation(() => new Promise((res) => { resolvePromise = res; }));
      const stop = transport.onExit(vi.fn());
      stop();
      resolvePromise(mockUnlisten);
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });

  describe("onCwd", () => {
    it("calls listen with pty-cwd event name", () => {
      mockListen.mockResolvedValue(vi.fn());
      transport.onCwd(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-cwd", expect.any(Function));
    });

    it("invokes the handler with id and cwd from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      transport.onCwd(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", cwd: "/home/user/project" } });
      expect(handler).toHaveBeenCalledWith("s1", "/home/user/project");
    });

    it("calls the listener's unlisten when the returned fn is called", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop = transport.onCwd(vi.fn());
      await Promise.resolve();
      stop();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });

  describe("onReady", () => {
    it("calls listen with pty-ready event name", () => {
      mockListen.mockResolvedValue(vi.fn());
      transport.onReady(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-ready", expect.any(Function));
    });

    it("invokes the handler with id from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      transport.onReady(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1" } });
      expect(handler).toHaveBeenCalledWith("s1");
    });

    it("calls the listener's unlisten when the returned fn is called", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop = transport.onReady(vi.fn());
      await Promise.resolve();
      stop();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });
});
