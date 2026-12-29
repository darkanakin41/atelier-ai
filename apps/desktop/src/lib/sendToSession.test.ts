import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const writePtyAwaited = vi.hoisted(() => vi.fn());
vi.mock("@/lib/SessionManager", () => ({ writePtyAwaited }));

const layouts = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => ({ layouts: layouts.current }) } }));

import { interruptSession, pasteIntoSession, sendToSession } from "./sendToSession";
import { makeLeaf } from "./paneTree";
import { useChats } from "@/store/chat";
import { registerPromptGuard, registerTerminalInput } from "./terminalBufferRegistry";
import type { SessionStatus } from "./sessionStatus";

const invoke = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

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

describe("a chat session", () => {
  const chat = { sessionId: "s1", kind: "agent" as const, launchOptions: { chat: true } };

  it("gets pasted text as a draft, also while it asks something", async () => {
    layouts.current = { w1: { root: makeLeaf({ ...chat, status: "blocked" }), activeSessionId: "s1" } };
    await pasteIntoSession(chat, "one\n\u200btwo");
    expect(useChats.getState().drafts["s1:0"]).toBe("one\ntwo");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("is interrupted through its protocol, a terminal with Escape", async () => {
    await interruptSession(chat);
    expect(invoke).toHaveBeenCalledWith("chat_interrupt", { id: "s1:0" });
    await interruptSession({ ...chat, launchOptions: {} });
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "\x1b"]]);
  });
});

describe("pasteIntoSession", () => {
  const setStatus = (status: SessionStatus) => {
    layouts.current = { w1: { root: makeLeaf({ sessionId: "s1", kind: "agent", status }), activeSessionId: "s1" } };
  };

  it("writes one line, marked as a paste", async () => {
    await pasteIntoSession({ sessionId: "s1", epoch: 2 }, "one\n\ntwo\n");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:2", "\x1b[200~one two\x1b[201~"]]);
  });

  it("writes once through a mounted pane that shows no prompt", async () => {
    unregister = registerPromptGuard("s1", async (write) => {
      await write();
      return "sent";
    });
    await pasteIntoSession({ sessionId: "s1" }, "x");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "\x1b[200~x\x1b[201~"]]);
  });

  it("sends nothing when the mounted pane shows a prompt that the status does not know yet", async () => {
    setStatus("working");
    unregister = registerPromptGuard("s1", async () => "prompt");
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("This agent needs you");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("writes straight to the PTY when the pane went away in the meantime", async () => {
    unregister = registerPromptGuard("s1", async () => "unavailable");
    await pasteIntoSession({ sessionId: "s1" }, "x");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "\x1b[200~x\x1b[201~"]]);
  });

  it("sends nothing when the agent starts to wait before the pane writes", async () => {
    setStatus("working");
    unregister = registerPromptGuard("s1", async (write) => {
      setStatus("blocked");
      await write();
      return "sent";
    });
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("This agent needs you");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("rejects when the write fails", async () => {
    writePtyAwaited.mockRejectedValue(new Error("gone"));
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("gone");
  });

  it("sends nothing to an agent with no mounted pane that is waiting for an answer", async () => {
    setStatus("blocked");
    await expect(pasteIntoSession({ sessionId: "s1" }, "1")).rejects.toThrow("This agent needs you");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });
});
