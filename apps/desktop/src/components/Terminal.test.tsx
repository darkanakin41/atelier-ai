import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import { Terminal } from "./Terminal";

const h = vi.hoisted(() => ({
  oscCallback: null as null | ((data: string) => boolean),
  oscDispose: vi.fn(),
  writeText: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    parser = {
      registerOscHandler: (_code: number, cb: (data: string) => boolean) => {
        h.oscCallback = cb;
        return { dispose: h.oscDispose };
      },
    };
    unicode = { activeVersion: "" };
    buffer = { active: { length: 0, baseY: 0, getLine: () => null } };
    options = {} as Record<string, unknown>;
    rows = 24;
    cols = 80;
    loadAddon() {}
    open() {}
    focus() {}
    select() {}
    clearSelection() {}
    getSelection() { return ""; }
    attachCustomKeyEventHandler() {}
    input() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class { clearDecorations() {} findNext() {} findPrevious() {} },
}));
vi.mock("@xterm/addon-unicode-graphemes", () => ({ UnicodeGraphemesAddon: class {} }));
vi.mock("@/lib/webglRenderer", () => ({ attachWebglRenderer: () => null }));
vi.mock("@/lib/usePtySession", () => ({ usePtySession: () => {} }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: h.writeText,
  readImage: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: h.toast }));

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

const baseProps = {
  sessionId: "s1",
  ptyId: "s1:0",
  command: "claude",
  args: [] as string[],
  visible: true,
};

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.oscCallback = null;
  h.oscDispose.mockReset();
  h.writeText.mockReset();
  h.toast.mockReset();
});

describe("Terminal OSC 52 handler wiring", () => {
  it("writes to the clipboard and toasts after the write resolves", async () => {
    let resolveWrite!: () => void;
    h.writeText.mockReturnValue(new Promise<void>((r) => { resolveWrite = r; }));

    render(<Terminal {...baseProps} />);
    expect(h.oscCallback).not.toBeNull();

    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    expect(h.writeText).toHaveBeenCalledWith("hello");
    expect(h.toast).not.toHaveBeenCalled();

    resolveWrite();
    await flush();
    expect(h.toast).toHaveBeenCalledWith("Copied 5 characters to clipboard: hello");
  });

  it("does not write or toast for a query or malformed payload", async () => {
    h.writeText.mockResolvedValue(undefined);
    render(<Terminal {...baseProps} />);

    expect(h.oscCallback!("c;?")).toBe(true);
    expect(h.oscCallback!("c;not-valid-base64!!!")).toBe(true);
    await flush();

    expect(h.writeText).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("swallows a clipboard write rejection without toasting", async () => {
    h.writeText.mockRejectedValue(new Error("clipboard unavailable"));
    render(<Terminal {...baseProps} />);

    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    expect(h.writeText).toHaveBeenCalledWith("hello");

    await flush();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("disposes the OSC handler on unmount", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    unmount();
    expect(h.oscDispose).toHaveBeenCalled();
  });
});
