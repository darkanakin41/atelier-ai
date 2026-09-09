import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { mockListen } = vi.hoisted(() => ({ mockListen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

const { default: transport } = await import("./ChatSessionManager");

describe("TauriChatTransport", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockListen.mockReset();
  });

  describe("start", () => {
    it("calls invoke(chat_start) with the params", async () => {
      mockInvoke.mockResolvedValue(undefined);
      const params = { id: "s1", command: "pwsh.exe", args: ["-Command", "claude -p"] };
      await transport.start(params);
      expect(mockInvoke).toHaveBeenCalledWith("chat_start", { args: params });
    });
  });

  describe("readTranscript", () => {
    it("calls invoke(read_session_transcript) with sessionId and returns the parsed lines", async () => {
      mockInvoke.mockResolvedValue([{ type: "assistant" }, { type: "result" }]);
      const lines = await transport.readTranscript("s1");
      expect(mockInvoke).toHaveBeenCalledWith("read_session_transcript", { sessionId: "s1" });
      expect(lines).toEqual([{ type: "assistant" }, { type: "result" }]);
    });
  });

  describe("kill", () => {
    it("calls invoke(chat_kill) with id", () => {
      mockInvoke.mockResolvedValue(undefined);
      transport.kill("s1");
      expect(mockInvoke).toHaveBeenCalledWith("chat_kill", { id: "s1" });
    });

    it("does not throw when invoke rejects", async () => {
      mockInvoke.mockRejectedValue(new Error("fail"));
      expect(() => transport.kill("s1")).not.toThrow();
      await Promise.resolve();
    });
  });

  describe("onEvent", () => {
    it("listens on chat-event and delivers id + parsed event to the handler", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      const stop = transport.onEvent(handler);
      expect(mockListen).toHaveBeenCalledWith("chat-event", expect.any(Function));
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", event: { type: "assistant" } } });
      expect(handler).toHaveBeenCalledWith("s1", { type: "assistant" });
      stop();
    });
  });

  describe("onStderr", () => {
    it("listens on chat-stderr and delivers id + line to the handler", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      const stop = transport.onStderr(handler);
      expect(mockListen).toHaveBeenCalledWith("chat-stderr", expect.any(Function));
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", line: "auth error" } });
      expect(handler).toHaveBeenCalledWith("s1", "auth error");
      stop();
    });
  });

  describe("onExit", () => {
    it("listens on chat-exit and delivers id + exit_code to the handler", async () => {
      let capturedCb: ((e: { payload: unknown }) => void) | undefined;
      mockListen.mockImplementation((_name, cb) => {
        capturedCb = cb;
        return Promise.resolve(vi.fn());
      });
      const handler = vi.fn();
      const stop = transport.onExit(handler);
      expect(mockListen).toHaveBeenCalledWith("chat-exit", expect.any(Function));
      await Promise.resolve();
      capturedCb?.({ payload: { id: "s1", exit_code: 0 } });
      expect(handler).toHaveBeenCalledWith("s1", 0);
      stop();
    });

    it("fans a single event out to every currently-registered handler (shared createFanoutSubscriber — full race coverage lives in SessionManager.test.ts)", async () => {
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
      capturedCb?.({ payload: { id: "s1", exit_code: 1 } });
      expect(handlerA).toHaveBeenCalledWith("s1", 1);
      expect(handlerB).toHaveBeenCalledWith("s1", 1);
      stopA();
      stopB();
    });
  });
});
