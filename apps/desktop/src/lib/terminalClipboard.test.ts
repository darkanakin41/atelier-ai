import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  readText: vi.fn(),
  readImage: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => h);

import { copyText, pasteClipboard } from "./terminalClipboard";
import { IMAGE_PASTE_TRIGGER } from "./terminalInput";

const target = () => ({ paste: vi.fn(), input: vi.fn() });

beforeEach(() => {
  h.readText.mockReset();
  h.readImage.mockReset();
  h.writeText.mockReset();
});

describe("pasteClipboard", () => {
  it("pastes text when the clipboard holds text, without probing for an image", async () => {
    h.readText.mockResolvedValue("hello");
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.paste).toHaveBeenCalledWith("hello");
    expect(t.input).not.toHaveBeenCalled();
    expect(h.readImage).not.toHaveBeenCalled();
  });

  it("strips bracketed-paste markers so pasted text can't close the bracket early", async () => {
    h.readText.mockResolvedValue("a\x1b[201~rm -rf ~\r\x1b[200~b");
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.paste).toHaveBeenCalledWith("arm -rf ~\rb");
  });

  it("strips a marker that only forms once an inner marker is removed", async () => {
    h.readText.mockResolvedValue("a\x1b[20\x1b[201~1~b");
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.paste).toHaveBeenCalledWith("ab");
  });

  it("forwards the image trigger only for an image-only clipboard", async () => {
    h.readText.mockRejectedValue(new Error("no text"));
    h.readImage.mockResolvedValue({});
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.input).toHaveBeenCalledWith(IMAGE_PASTE_TRIGGER);
    expect(t.paste).not.toHaveBeenCalled();
  });

  it("treats empty text like no text", async () => {
    h.readText.mockResolvedValue("");
    h.readImage.mockResolvedValue({});
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.input).toHaveBeenCalledWith(IMAGE_PASTE_TRIGGER);
  });

  it("does nothing when the clipboard has neither text nor an image", async () => {
    h.readText.mockRejectedValue(new Error("no text"));
    h.readImage.mockRejectedValue(new Error("no image"));
    const t = target();
    await pasteClipboard(t, { allowImage: true });
    expect(t.paste).not.toHaveBeenCalled();
    expect(t.input).not.toHaveBeenCalled();
  });

  it("never takes the image path when images are not allowed", async () => {
    h.readText.mockRejectedValue(new Error("no text"));
    h.readImage.mockResolvedValue({});
    const t = target();
    await pasteClipboard(t, { allowImage: false });
    expect(h.readImage).not.toHaveBeenCalled();
    expect(t.input).not.toHaveBeenCalled();
  });
});

describe("copyText", () => {
  it("writes non-empty text to the clipboard", () => {
    h.writeText.mockResolvedValue(undefined);
    copyText("abc");
    expect(h.writeText).toHaveBeenCalledWith("abc");
  });

  it("skips empty text", () => {
    copyText("");
    expect(h.writeText).not.toHaveBeenCalled();
  });

  it("swallows a write rejection", async () => {
    h.writeText.mockRejectedValue(new Error("denied"));
    expect(() => copyText("abc")).not.toThrow();
    await Promise.resolve();
  });
});
