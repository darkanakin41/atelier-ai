import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { createRef } from "react";
import { Terminal, type TerminalHandle } from "./Terminal";

const h = vi.hoisted(() => ({
  write: vi.fn(),
  writeln: vi.fn(),
  dispose: vi.fn(),
  fit: vi.fn(),
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    write = h.write;
    writeln = h.writeln;
    dispose = h.dispose;
    loadAddon() {}
    open() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {
      h.fit();
    }
  },
}));

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

describe("Terminal", () => {
  it("fits the terminal on mount", () => {
    render(<Terminal />);
    expect(h.fit).toHaveBeenCalled();
  });

  it("forwards write() through the ref to the underlying xterm instance", () => {
    const ref = createRef<TerminalHandle>();
    render(<Terminal ref={ref} />);
    const bytes = new Uint8Array([1, 2, 3]);
    ref.current?.write(bytes);
    expect(h.write).toHaveBeenCalledWith(bytes);
  });

  it("forwards writeln() through the ref", () => {
    const ref = createRef<TerminalHandle>();
    render(<Terminal ref={ref} />);
    ref.current?.writeln("[session ended]");
    expect(h.writeln).toHaveBeenCalledWith("[session ended]");
  });

  it("disposes the terminal on unmount", () => {
    const { unmount } = render(<Terminal />);
    unmount();
    expect(h.dispose).toHaveBeenCalled();
  });
});
