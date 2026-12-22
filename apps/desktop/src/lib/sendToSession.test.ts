import { describe, it, expect, vi, beforeEach } from "vitest";

const sendTerminalInput = vi.hoisted(() => vi.fn());
const acceptsBracketedPaste = vi.hoisted(() => vi.fn());
const writePtyAwaited = vi.hoisted(() => vi.fn());
vi.mock("@/lib/terminalBufferRegistry", () => ({ sendTerminalInput, acceptsBracketedPaste }));
vi.mock("@/lib/SessionManager", () => ({ writePtyAwaited }));

const layouts = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => ({ layouts: layouts.current }) } }));

import { pasteIntoSession, sendToSession } from "./sendToSession";
import { makeLeaf } from "./paneTree";

beforeEach(() => {
  layouts.current = {};
  sendTerminalInput.mockReset();
  acceptsBracketedPaste.mockReset();
  writePtyAwaited.mockReset();
});

describe("sendToSession", () => {
  it("types through the mounted terminal when there is one", async () => {
    sendTerminalInput.mockReturnValue(true);
    await sendToSession({ sessionId: "s1", epoch: 2 }, "\x1b");
    expect(sendTerminalInput).toHaveBeenCalledWith("s1", "\x1b");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });

  it("writes to the PTY of a session with no mounted terminal", async () => {
    sendTerminalInput.mockReturnValue(false);
    writePtyAwaited.mockResolvedValue(undefined);
    await sendToSession({ sessionId: "s1", epoch: 2 }, "1");
    expect(writePtyAwaited).toHaveBeenCalledWith("s1:2", "1");
  });

  it("rejects when the PTY write fails", async () => {
    sendTerminalInput.mockReturnValue(false);
    writePtyAwaited.mockRejectedValue(new Error("gone"));
    await expect(sendToSession({ sessionId: "s1" }, "1")).rejects.toThrow("gone");
  });
});

describe("pasteIntoSession", () => {
  it("writes one bracketed paste when the pane accepts it", async () => {
    acceptsBracketedPaste.mockReturnValue(true);
    writePtyAwaited.mockResolvedValue(undefined);
    await pasteIntoSession({ sessionId: "s1", epoch: 2 }, "one\ntwo");
    expect(acceptsBracketedPaste).toHaveBeenCalledWith("s1");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:2", "\x1b[200~one\rtwo\x1b[201~"]]);
  });

  it("writes a single line when the pane may be a shell without bracketed paste", async () => {
    acceptsBracketedPaste.mockReturnValue(false);
    writePtyAwaited.mockResolvedValue(undefined);
    await pasteIntoSession({ sessionId: "s1" }, "one\ntwo\n");
    expect(writePtyAwaited.mock.calls).toEqual([["s1:0", "one two"]]);
  });

  it("rejects when the write fails", async () => {
    writePtyAwaited.mockRejectedValue(new Error("gone"));
    await expect(pasteIntoSession({ sessionId: "s1" }, "x")).rejects.toThrow("gone");
  });

  it("sends nothing to an agent that is waiting for an answer", async () => {
    layouts.current = { w1: { root: makeLeaf({ sessionId: "s1", kind: "agent", status: "blocked" }), activeSessionId: "s1" } };
    await expect(pasteIntoSession({ sessionId: "s1" }, "1")).rejects.toThrow("waiting for your answer");
    expect(writePtyAwaited).not.toHaveBeenCalled();
  });
});
