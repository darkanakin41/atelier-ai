import { describe, it, expect } from "vitest";
import { SOFT_NEWLINE, IMAGE_PASTE_TRIGGER, isSoftNewline, isPasteShortcut } from "./terminalInput";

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
