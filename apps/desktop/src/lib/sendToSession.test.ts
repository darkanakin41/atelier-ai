import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const writePtyAwaited = vi.hoisted(() => vi.fn());
vi.mock("@/lib/SessionManager", () => ({ writePtyAwaited }));

const layouts = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => ({ layouts: layouts.current }) } }));

import { pasteIntoSession, sendToSession } from "./sendToSession";
import { makeLeaf } from "./paneTree";
import { registerPromptGuard, registerTerminalInput } from "./terminalBufferRegistry";
import type { SessionStatus } from "./sessionStatus";

let unregister: (() => void) | undefined;

beforeEach(() => {
  layouts.current = {};
  writePtyAwaited.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  unregister?.();
  unregister = undefined;
});

describe("sendToSession", () => {
  it("types through the mounted terminal when there is one", async () => {
    const writer = vi.fn();
    unregister = registerTerminalInput("s1", writer);
    await sendToSession({ sessionId: "s1", epoch: 2 }, "\x1b");
    expect(writer).toHaveBeenCalledWith("\x1b");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("writes to the PTY of a session with no mounted terminal", async () => {
    await sendToSession({ sessionId: "s1", epoch: 2 }, "1");
    expect(writePtyAwaited).toHaveBeenCalledWith("s1:2", "1");
  });

  it("rejects when the PTY write fails", async () => {
    writePtyAwaited.mockRejectedValue(new Error("gone"));
    await expect(sendToSession({ sessionId: "s1" }, "1")).rejects.toThrow("gone");
  });
});

describe("pasteIntoSession", () => {
  const setStatus = (status: SessionStatus) => {
    layouts.current = { w1: { root: makeLeaf({ sessionId: "s1", kind: "agent", status }), activeSessionId: "s1" } };
  };

  it("writes one line of plain text", async () => {
    await pasteIntoSession({ sessionId: "s1", epoch: 2 }, "one\n\ntwo\n");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:2", "one two"]]);
  });

  it("writes once through a mounted pane that shows no prompt", async () => {
    unregister = registerPromptGuard("s1", async (write) => {
      await write(false);
      return "sent";
    });
    await pasteIntoSession({ sessionId: "s1" }, "x");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "x"]]);
  });

  it("marks the line as a paste in a pane that asked for bracketed pastes", async () => {
    unregister = registerPromptGuard("s1", async (write) => {
      await write(true);
      return "sent";
    });
    await pasteIntoSession({ sessionId: "s1" }, "one\ntwo");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "\x1b[200~one two\x1b[201~"]]);
  });

  it("sends nothing when the mounted pane shows a prompt that the status does not know yet", async () => {
    setStatus("working");
    unregister = registerPromptGuard("s1", async () => "prompt");
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("waiting for your answer");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("writes straight to the PTY when the pane went away in the meantime", async () => {
    unregister = registerPromptGuard("s1", async () => "unavailable");
    await pasteIntoSession({ sessionId: "s1" }, "x");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "x"]]);
  });

  it("sends nothing when the agent starts to wait before the pane writes", async () => {
    setStatus("working");
    unregister = registerPromptGuard("s1", async (write) => {
      setStatus("blocked");
      await write(false);
      return "sent";
    });
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("waiting for your answer");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("rejects when the write fails", async () => {
    writePtyAwaited.mockRejectedValue(new Error("gone"));
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("gone");
  });

  it("sends nothing to an agent with no mounted pane that is waiting for an answer", async () => {
    setStatus("blocked");
    await expect(pasteIntoSession({ sessionId: "s1" }, "1")).rejects.toThrow("waiting for your answer");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });
});
