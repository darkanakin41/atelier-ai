import { describe, it, expect, vi, beforeEach } from "vitest";

const sendTerminalInput = vi.hoisted(() => vi.fn());
const writePtyAwaited = vi.hoisted(() => vi.fn());
vi.mock("@/lib/terminalBufferRegistry", () => ({ sendTerminalInput }));
vi.mock("@/lib/SessionManager", () => ({ writePtyAwaited }));

import { sendToSession } from "./sendToSession";

beforeEach(() => {
  sendTerminalInput.mockReset();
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
