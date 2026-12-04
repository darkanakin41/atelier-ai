import { describe, expect, it, vi } from "vitest";
import { readTerminalTranscript, registerTerminalBuffer } from "./terminalBufferRegistry";

describe("terminalBufferRegistry", () => {
  it("reads from a registered buffer and caches it", () => {
    const dispose = registerTerminalBuffer("s1", (max) => ["a", "b"].slice(0, max));
    expect(readTerminalTranscript("s1", 40)).toEqual(["a", "b"]);
    dispose();
    expect(readTerminalTranscript("s1", 40)).toEqual(["a", "b"]);
  });

  it("does not delete a newer reader when an older one unregisters", () => {
    const first = registerTerminalBuffer("s1", () => ["first"]);
    const second = registerTerminalBuffer("s1", () => ["second"]);
    first();
    expect(readTerminalTranscript("s1")).toEqual(["second"]);
    second();
  });

  it("returns undefined for an unknown session", () => {
    expect(readTerminalTranscript("missing")).toBeUndefined();
  });

  it("passes maxLines to the reader", () => {
    const reader = vi.fn(() => ["x"]);
    registerTerminalBuffer("s1", reader);
    readTerminalTranscript("s1", 12);
    expect(reader).toHaveBeenCalledWith(12);
  });
});
