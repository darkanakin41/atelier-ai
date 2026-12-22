import { describe, expect, it, vi } from "vitest";
import { acceptsBracketedPaste, answerPrompt, readTerminalTranscript, registerPromptAnswer, registerTerminalBuffer, registerTerminalInput, sendTerminalInput } from "./terminalBufferRegistry";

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

describe("terminal input registry", () => {
  it("sends to a registered writer and reports delivery", () => {
    const writer = vi.fn();
    const dispose = registerTerminalInput("s1", writer);
    expect(acceptsBracketedPaste("s1")).toBe(false);
    expect(sendTerminalInput("s1", "1\r")).toBe(true);
    expect(writer).toHaveBeenCalledWith("1\r");
    dispose();
    expect(sendTerminalInput("s1", "1\r")).toBe(false);
  });

  it("does not delete a newer writer when an older one unregisters", () => {
    const first = registerTerminalInput("s1", vi.fn());
    const second = vi.fn();
    const disposeSecond = registerTerminalInput("s1", second);
    first();
    expect(sendTerminalInput("s1", "x")).toBe(true);
    expect(second).toHaveBeenCalledWith("x");
    disposeSecond();
  });

  it("reports whether the mounted terminal is in bracketed paste mode", () => {
    let pasteMode = false;
    const dispose = registerTerminalInput("s1", vi.fn(), () => pasteMode);
    expect(acceptsBracketedPaste("s1")).toBe(false);
    pasteMode = true;
    expect(acceptsBracketedPaste("s1")).toBe(true);
    dispose();
    expect(acceptsBracketedPaste("s1")).toBe(false);
  });
});

describe("prompt answer registry", () => {
  it("passes the prompt and the keystroke to the pane that shows it", async () => {
    const answerer = vi.fn(async () => "changed" as const);
    const dispose = registerPromptAnswer("s1", answerer);
    expect(await answerPrompt("s1", "prompt-1", "1\r")).toBe("changed");
    expect(answerer).toHaveBeenCalledWith("prompt-1", "1\r");
    dispose();
    expect(await answerPrompt("s1", "prompt-1", "1\r")).toBe("unavailable");
  });
});
