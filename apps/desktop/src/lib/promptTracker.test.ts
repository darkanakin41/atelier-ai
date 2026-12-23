import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractAttention, type PromptCapture } from "./extractAttention";
import { createPromptTracker } from "./promptTracker";

function capture(overrides: Partial<PromptCapture> = {}): PromptCapture {
  return {
    tool: "Bash",
    command: "rm -rf build",
    options: ["Yes", "No"],
    summary: "Claude wants to run a Bash command",
    detail: "Do you want to proceed?",
    complete: true,
    ...overrides,
  };
}

const see = (c: PromptCapture | null, cols = 80) => ({ capture: c, cols });

describe("createPromptTracker", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the id and the time while the same prompt is redrawn", () => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture()));
    vi.advanceTimersByTime(5000);
    tracker.noteOutput();
    expect(tracker.observe(see(capture()))).toEqual(first);
  });

  it("keeps the id and shows the new folding when only the width changed", () => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture()));
    const second = tracker.observe(see(capture({ command: "rm -rf\nbuild" }), 40));
    expect(second).toMatchObject({ id: first?.id, command: "rm -rf\nbuild" });
  });

  it("does not take a difference in whitespace for a redraw at the same width", () => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture({ command: "rm -rf ./a" })));
    expect(tracker.observe(see(capture({ command: "rm -rf . /a" })))?.id).not.toBe(first?.id);
  });

  it.each([
    ["command", { command: "rm -rf /" }],
    ["question", { detail: "Do you want to allow this?" }],
    ["options", { options: ["Yes", "Yes, always", "No"] }],
    ["tool", { tool: "Edit" }],
  ])("gives a new id when the %s changes", (_name, change) => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture()));
    expect(tracker.observe(see(capture(change)))?.id).not.toBe(first?.id);
    expect(tracker.canAnswer(first!.id)).toBe(false);
  });

  it("gives a new id when only the text next to the tool heading changes", () => {
    const screen = (heading: string) =>
      ["─".repeat(20), ` ${heading}`, " npm test", " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n");
    const tracker = createPromptTracker();
    const first = tracker.observe(see(extractAttention(screen("Bash command"))));
    const second = tracker.observe(see(extractAttention(screen("Bash command (unsandboxed)"))));
    expect(first?.complete).toBe(true);
    expect(second?.id).not.toBe(first?.id);
  });

  it("gives an identical prompt a new id once the screen showed something else", () => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture()));
    expect(tracker.observe(see(null))).toBeUndefined();
    expect(tracker.observe(see(capture()))?.id).not.toBe(first?.id);
  });

  it("gives an identical prompt a new id when it is drawn after an answer", () => {
    const tracker = createPromptTracker();
    const first = tracker.observe(see(capture()));
    tracker.noteInput("1\r");
    expect(tracker.observe(see(capture()))?.id).toBe(first?.id);
    tracker.noteOutput();
    expect(tracker.observe(see(capture()))?.id).not.toBe(first?.id);
  });

  it.each(["1\r", "\r", "2", "\x1b", "\x03"])("refuses a second answer after %j", (input) => {
    const tracker = createPromptTracker();
    const { id } = tracker.observe(see(capture()))!;
    expect(tracker.canAnswer(id)).toBe(true);
    tracker.noteInput(input);
    expect(tracker.canAnswer(id)).toBe(false);
  });

  it.each(["0", "3"])("does not take %j for an answer to a prompt with two options", (input) => {
    const tracker = createPromptTracker();
    const { id } = tracker.observe(see(capture()))!;
    tracker.noteInput(input);
    expect(tracker.canAnswer(id)).toBe(true);
  });

  it("does not take a cursor key for an answer", () => {
    const tracker = createPromptTracker();
    const { id } = tracker.observe(see(capture()))!;
    tracker.noteInput("\x1b[B");
    expect(tracker.canAnswer(id)).toBe(true);
  });

  it("refuses to answer a prompt that was not fully read", () => {
    const tracker = createPromptTracker();
    const { id } = tracker.observe(see(capture({ complete: false })))!;
    expect(tracker.canAnswer(id)).toBe(false);
  });

  it("ignores a prompt restored from scrollback until the screen moves on", () => {
    const tracker = createPromptTracker();
    tracker.ignoreReplayed(capture());
    expect(tracker.observe(see(capture()))).toBeUndefined();
    tracker.observe(see(null));
    expect(tracker.observe(see(capture()))).toBeDefined();
  });

  it("keeps the waiting time, not the id, of the prompt known before a remount", () => {
    const known = { ...capture(), id: "old", capturedAt: 42, stale: true };
    const same = createPromptTracker(known).observe(see(capture()));
    expect(same).toMatchObject({ capturedAt: 42 });
    expect(same?.id).not.toBe("old");
    expect(same?.stale).toBeUndefined();
    expect(createPromptTracker(known).observe(see(capture({ command: "ls" })))?.capturedAt).not.toBe(42);
  });
});
