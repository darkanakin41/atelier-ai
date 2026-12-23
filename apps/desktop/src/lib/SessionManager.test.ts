import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke, ChannelMock } = vi.hoisted(() => {
  let nextChannelId = 0;
  class ChannelMock<T> {
    id = nextChannelId++;
    onmessage: ((message: T) => void) | null = null;
  }
  return { mockInvoke: vi.fn(), ChannelMock };
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke, Channel: ChannelMock }));

const { mockListen } = vi.hoisted(() => ({ mockListen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

const { default: transport } = await import("./SessionManager");
const { ACK_EVERY_BYTES } = await import("./outputAck");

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
      mockInvoke.mockResolvedValue(3);
      const attached = await transport.attach("s1", vi.fn());
      const [cmd, payload] = mockInvoke.mock.calls[0];
      expect(cmd).toBe("pty_attach");
      expect(payload.id).toBe("s1");
      expect(payload.onData).toBeInstanceOf(ChannelMock);
      expect(attached).toBe(3);
    });

    it("attach resolves the scrollback mark pty_attach returned", async () => {
      mockInvoke.mockResolvedValue(3);
      const mark: number | null = await transport.attach("s1", vi.fn());
      expect(mark).toBe(3);

      mockInvoke.mockResolvedValue(null);
      await expect(transport.attach("s1", vi.fn())).resolves.toBeNull();
    });

    it("resolves null when no live session exists for the id", async () => {
      mockInvoke.mockResolvedValue(null);
      const attached = await transport.attach("s1", vi.fn());
      expect(attached).toBeNull();
    });

    it("delivers channel messages to the handler as a Uint8Array", async () => {
      mockInvoke.mockResolvedValue(3);
      const handler = vi.fn();
      await transport.attach("s1", handler);
      const channel = mockInvoke.mock.calls[0][1].onData;
      channel.onmessage(new Uint8Array([0xe2, 0x9d, 0xaf]).buffer);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(Array.from(handler.mock.calls[0][0] as Uint8Array)).toEqual([0xe2, 0x9d, 0xaf]);
    });
  });

  describe("acknowledging output", () => {
    it("names the channel it counts, and counts from zero on each one", async () => {
      mockInvoke.mockResolvedValue(3);
      const parse = (_bytes: Uint8Array, onParsed: () => void) => onParsed();
      await transport.attach("s1", parse);
      await transport.attach("s1", parse);
      const channels = mockInvoke.mock.calls.map(([, payload]) => payload.onData);
      for (const channel of channels) {
        channel.onmessage(new ArrayBuffer(ACK_EVERY_BYTES));
        const totals = { received: ACK_EVERY_BYTES, parsed: ACK_EVERY_BYTES };
        expect(mockInvoke).toHaveBeenLastCalledWith("pty_ack", { id: "s1", channelId: channel.id, ...totals });
      }
    });

    it("answers an empty message without passing it on", async () => {
      mockInvoke.mockResolvedValue(3);
      const handler = vi.fn();
      await transport.attach("s1", handler);
      const channel = mockInvoke.mock.calls[0][1].onData;
      channel.onmessage(new Uint8Array([1, 2]).buffer);
      channel.onmessage(new ArrayBuffer(0));
      expect(handler).toHaveBeenCalledTimes(1);
      expect(mockInvoke).toHaveBeenLastCalledWith("pty_ack", { id: "s1", channelId: channel.id, received: 2, parsed: 0 });
    });
  });

  describe("detach", () => {
    it("names the channel opened last, so a late call can't cut off a newer pane", async () => {
      mockInvoke.mockResolvedValue(3);
      await transport.attach("s1", vi.fn());
      await transport.attach("s1", vi.fn());
      const channelId = mockInvoke.mock.calls[1][1].onData.id;
      transport.detach("s1");
      expect(mockInvoke).toHaveBeenLastCalledWith("pty_detach", { id: "s1", channelId });
    });

    it("covers the channel of a started session", async () => {
      mockInvoke.mockResolvedValue(undefined);
      await transport.start({ id: "s2", command: "claude", args: [], rows: 24, cols: 80 }, vi.fn());
      const channelId = mockInvoke.mock.calls[0][1].onData.id;
      transport.detach("s2");
      expect(mockInvoke).toHaveBeenLastCalledWith("pty_detach", { id: "s2", channelId });
    });

    it("does nothing without an open channel", async () => {
      mockInvoke.mockResolvedValue(3);
      await transport.attach("s3", vi.fn());
      transport.kill("s3");
      mockInvoke.mockClear();
      transport.detach("s3");
      expect(mockInvoke).not.toHaveBeenCalled();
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
      const stop = transport.onExit(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-exit", expect.any(Function));
      stop();
    });

    it("invokes the handler with id and exit_code from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      const mockUnlisten = vi.fn();
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(mockUnlisten);
      });
      const handler = vi.fn();
      const stop = transport.onExit(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", exit_code: 0 } });
      expect(handler).toHaveBeenCalledWith("s1", 0);
      stop();
    });

    it("reuses a single native listener across multiple subscribers instead of registering one each", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stopA = transport.onExit(vi.fn());
      const stopB = transport.onExit(vi.fn());
      await Promise.resolve();
      expect(mockListen).toHaveBeenCalledTimes(1);
      stopA();
      stopB();
    });

    it("fans a single event out to every currently-registered handler", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handlerA = vi.fn();
      const handlerB = vi.fn();
      const stopA = transport.onExit(handlerA);
      const stopB = transport.onExit(handlerB);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", exit_code: 0 } });
      expect(handlerA).toHaveBeenCalledWith("s1", 0);
      expect(handlerB).toHaveBeenCalledWith("s1", 0);
      stopA();
      stopB();
    });

    it("calls the native unlisten only once the last subscriber is gone", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stopA = transport.onExit(vi.fn());
      const stopB = transport.onExit(vi.fn());
      await Promise.resolve();
      stopA();
      expect(mockUnlisten).not.toHaveBeenCalled();
      stopB();
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalled();
    });

    it("re-registers a fresh native listener after every subscriber has unsubscribed", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop1 = transport.onExit(vi.fn());
      await Promise.resolve();
      stop1();
      await Promise.resolve();
      mockListen.mockClear();
      const stop2 = transport.onExit(vi.fn());
      expect(mockListen).toHaveBeenCalledTimes(1);
      stop2();
    });

    it("never delivers to an unsubscribed handler even when a new subscriber races in before the outgoing teardown settles", async () => {
      // One pane closing and another opening on the same tick: the last
      // handler's unsubscribe empties the Set and schedules the native
      // listener's teardown, but a new subscriber can arrive before that
      // teardown promise resolves, transiently registering a second native
      // listener alongside the dying one. Regardless of how many native
      // listeners are momentarily live, in-process dispatch must only ever
      // reach handlers still in the Set.
      const callbacks: Array<(e: { payload: unknown }) => void> = [];
      const unlistens = [vi.fn(), vi.fn()];
      let call = 0;
      mockListen.mockImplementation((_name, cb) => {
        callbacks.push(cb);
        return Promise.resolve(unlistens[call++]);
      });
      const handlerA = vi.fn();
      const stopA = transport.onExit(handlerA);
      await Promise.resolve();

      stopA();
      const handlerB = vi.fn();
      const stopB = transport.onExit(handlerB);
      await Promise.resolve();

      for (const cb of callbacks) cb({ payload: { id: "s1", exit_code: 1 } });
      expect(handlerB).toHaveBeenCalledWith("s1", 1);
      expect(handlerA).not.toHaveBeenCalled();

      stopB();
    });

    it("stop() is idempotent — calling it a second time is a no-op", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop = transport.onExit(vi.fn());
      await Promise.resolve();
      stop();
      stop();
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalledTimes(1);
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
      const stop = transport.onCwd(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-cwd", expect.any(Function));
      stop();
    });

    it("invokes the handler with id and cwd from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      const stop = transport.onCwd(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", cwd: "/home/user/project" } });
      expect(handler).toHaveBeenCalledWith("s1", "/home/user/project");
      stop();
    });

    it("calls the listener's unlisten when the returned fn is called", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop = transport.onCwd(vi.fn());
      await Promise.resolve();
      stop();
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });

  describe("onReady", () => {
    it("calls listen with pty-ready event name", () => {
      mockListen.mockResolvedValue(vi.fn());
      const stop = transport.onReady(vi.fn());
      expect(mockListen).toHaveBeenCalledWith("pty-ready", expect.any(Function));
      stop();
    });

    it("invokes the handler with id from the event payload", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      const stop = transport.onReady(handler);
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1" } });
      expect(handler).toHaveBeenCalledWith("s1");
      stop();
    });

    it("calls the listener's unlisten when the returned fn is called", async () => {
      const mockUnlisten = vi.fn();
      mockListen.mockResolvedValue(mockUnlisten);
      const stop = transport.onReady(vi.fn());
      await Promise.resolve();
      stop();
      await Promise.resolve();
      expect(mockUnlisten).toHaveBeenCalled();
    });
  });
});
