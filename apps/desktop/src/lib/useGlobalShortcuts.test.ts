import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";

function makeOptions(overrides: Partial<Parameters<typeof useGlobalShortcuts>[0]> = {}) {
  return {
    activeId: "ws1",
    activeLayout: undefined,
    isWorkbenchSpace: true,
    canLaunchHere: true,
    addSession: vi.fn(),
    addTerminalSession: vi.fn(),
    deactivate: vi.fn(),
    splitPane: vi.fn(),
    focusAdjacentPane: vi.fn(),
    closeSession: vi.fn(),
    requestClosePane: vi.fn(),
    setShortcutsOpen: vi.fn(),
    setPaletteOpen: vi.fn(),
    setResizeMode: vi.fn(),
    setFullscreenSessionId: vi.fn(),
    ...overrides,
  };
}

describe("useGlobalShortcuts", () => {
  let options: ReturnType<typeof makeOptions>;

  beforeEach(() => {
    options = makeOptions();
  });

  function render() {
    return renderHook(() => useGlobalShortcuts(options));
  }

  it("opens the shortcuts modal on ? alone", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "?" }));
    expect(handled).toBe(true);
    expect(options.setShortcutsOpen).toHaveBeenCalledWith(true);
  });

  it("opens the command palette on Ctrl+K", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));
    expect(handled).toBe(true);
    expect(options.setPaletteOpen).toHaveBeenCalledWith(true);
  });

  it("deactivates on Ctrl+Shift+N", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.deactivate).toHaveBeenCalledOnce();
  });

  it.each([
    ["h", "left"],
    ["l", "right"],
    ["j", "down"],
  ] as const)("focuses %s pane direction on Ctrl+Alt+%s", (key, direction) => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key, ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(options.focusAdjacentPane).toHaveBeenCalledWith(direction);
  });

  // The Ctrl+Alt+k "focus up" branch is unreachable: the earlier
  // `ctrlKey && !shiftKey && key === "k"` palette branch matches first
  // (altKey is not excluded), so Ctrl+Alt+k opens the palette instead.
  it("Ctrl+Alt+k opens the palette (shadows focusAdjacentPane up)", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(options.setPaletteOpen).toHaveBeenCalledWith(true);
    expect(options.focusAdjacentPane).not.toHaveBeenCalledWith("up");
  });

  it("skips handleShortcut when focus is in an xterm helper textarea", () => {
    const textarea = document.createElement("textarea");
    textarea.className = "xterm-helper-textarea";
    document.body.appendChild(textarea);
    textarea.focus();

    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    });

    expect(options.setPaletteOpen).not.toHaveBeenCalled();

    textarea.remove();
  });
});
