import { describe, it, expect, vi } from "vitest";
import { SOFT_NEWLINE, IMAGE_PASTE_TRIGGER, isSoftNewline, isPasteShortcut, consumeAppShortcut } from "./terminalInput";

describe("terminalInput constants", () => {
  it("SOFT_NEWLINE is ESC + CR", () => {
    expect(SOFT_NEWLINE).toBe("\x1b\r");
  });

  it("IMAGE_PASTE_TRIGGER is the Ctrl+V control byte (0x16)", () => {
    expect(IMAGE_PASTE_TRIGGER).toBe("\x16");
    expect(IMAGE_PASTE_TRIGGER.charCodeAt(0)).toBe(0x16);
  });
});

describe("isSoftNewline", () => {
  const key = (over: Partial<KeyboardEvent>): KeyboardEvent =>
    ({ key: "Enter", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...over }) as KeyboardEvent;

  it("matches Shift+Enter", () => {
    expect(isSoftNewline(key({ shiftKey: true }))).toBe(true);
  });

  it("rejects plain Enter", () => {
    expect(isSoftNewline(key({}))).toBe(false);
  });

  it("rejects Ctrl+Shift+Enter", () => {
    expect(isSoftNewline(key({ shiftKey: true, ctrlKey: true }))).toBe(false);
  });

  it("rejects Alt+Shift+Enter", () => {
    expect(isSoftNewline(key({ shiftKey: true, altKey: true }))).toBe(false);
  });

  it("rejects Meta+Shift+Enter", () => {
    expect(isSoftNewline(key({ shiftKey: true, metaKey: true }))).toBe(false);
  });

  it("rejects Shift + a non-Enter key", () => {
    expect(isSoftNewline(key({ key: "a", shiftKey: true }))).toBe(false);
  });
});

describe("isPasteShortcut", () => {
  const key = (over: Partial<KeyboardEvent>): KeyboardEvent =>
    ({ key: "v", shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...over }) as KeyboardEvent;

  it("matches Ctrl+V", () => {
    expect(isPasteShortcut(key({ ctrlKey: true }))).toBe(true);
  });

  it("matches Ctrl+V with uppercase key", () => {
    expect(isPasteShortcut(key({ ctrlKey: true, key: "V" }))).toBe(true);
  });

  it("rejects plain V", () => {
    expect(isPasteShortcut(key({}))).toBe(false);
  });

  it("rejects Ctrl+Shift+V", () => {
    expect(isPasteShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
  });

  it("rejects Ctrl+Alt+V", () => {
    expect(isPasteShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
  });

  it("rejects Ctrl + a non-V key", () => {
    expect(isPasteShortcut(key({ ctrlKey: true, key: "c" }))).toBe(false);
  });
});

describe("consumeAppShortcut", () => {
  const makeEvent = (over: Partial<KeyboardEvent>): KeyboardEvent =>
    ({
      ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
      ...over,
    }) as unknown as KeyboardEvent;

  it("consumes and stops the event when a modifier shortcut is handled", () => {
    const onShortcut = vi.fn(() => true);
    const e = makeEvent({ ctrlKey: true, shiftKey: true, key: "T" });
    expect(consumeAppShortcut(e, onShortcut)).toBe(true);
    expect(onShortcut).toHaveBeenCalledOnce();
    // Stopping propagation is what prevents the window listener from running the
    // shortcut a SECOND time after focus shifts to the newly-created pane.
    expect(e.stopPropagation).toHaveBeenCalledOnce();
    expect(e.preventDefault).toHaveBeenCalledOnce();
  });

  it("consumes an Alt-modified shortcut (e.g. Ctrl+Alt+ArrowRight split)", () => {
    const onShortcut = vi.fn(() => true);
    const e = makeEvent({ ctrlKey: true, altKey: true, key: "ArrowRight" });
    expect(consumeAppShortcut(e, onShortcut)).toBe(true);
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it("does not stop the event when the shortcut is not handled (passes through to PTY)", () => {
    const onShortcut = vi.fn(() => false); // e.g. Ctrl+C — let xterm send it
    const e = makeEvent({ ctrlKey: true, key: "c" });
    expect(consumeAppShortcut(e, onShortcut)).toBe(false);
    expect(onShortcut).toHaveBeenCalledOnce();
    expect(e.stopPropagation).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it("ignores keys without a Ctrl/Alt/Meta modifier and never calls onShortcut", () => {
    const onShortcut = vi.fn(() => true);
    const e = makeEvent({ key: "a" });
    expect(consumeAppShortcut(e, onShortcut)).toBe(false);
    expect(onShortcut).not.toHaveBeenCalled();
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });

  it("is safe when onShortcut is undefined", () => {
    const e = makeEvent({ ctrlKey: true, key: "k" });
    expect(consumeAppShortcut(e, undefined)).toBe(false);
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });
});
