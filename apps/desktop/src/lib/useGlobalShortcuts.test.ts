import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";

const mockStore = vi.hoisted(() => ({
  layouts: {} as Record<string, { activeSessionId?: string; root?: unknown }>,
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
    { getState: () => mockStore },
  ),
}));

const mockPaletteStore = vi.hoisted(() => ({ isOpen: false }));
vi.mock("@/store/commandPalette", () => ({
  useCommandPaletteStore: { getState: () => mockPaletteStore },
}));

function makeOptions(overrides: Partial<Parameters<typeof useGlobalShortcuts>[0]> = {}) {
  return {
    activeId: "ws1" as string | undefined,
    isWorkbenchSpace: true,
    canLaunchHere: true,
    isDashboardView: false,
    closeMainView: vi.fn(),
    addSession: vi.fn(),
    addTerminalSession: vi.fn(),
    goToDashboard: vi.fn(),
    splitPane: vi.fn(),
    focusAdjacentPane: vi.fn(),
    closeSession: vi.fn(),
    requestClosePane: vi.fn(),
    focusNextBlockedSession: vi.fn(() => true),
    focusPreviousBlockedSession: vi.fn(() => true),
    setShortcutsOpen: vi.fn(),
    setPaletteOpen: vi.fn(),
    setPaletteInitialQuery: vi.fn(),
    setResizeMode: vi.fn(),
    setFullscreenSessionId: vi.fn(),
    togglePanel: vi.fn(),
    openPanelTab: vi.fn(),
    ...overrides,
  };
}

describe("useGlobalShortcuts", () => {
  let options: ReturnType<typeof makeOptions>;

  beforeEach(() => {
    options = makeOptions();
    mockStore.layouts = {};
    mockPaletteStore.isOpen = false;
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
    expect(options.setPaletteInitialQuery).toHaveBeenCalledWith(undefined);
  });

  it("opens the command palette straight into files mode on Ctrl+P", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "p", ctrlKey: true }));
    expect(handled).toBe(true);
    expect(options.setPaletteInitialQuery).toHaveBeenCalledWith("/");
    expect(options.setPaletteOpen).toHaveBeenCalledWith(true);
  });

  it("does not treat Ctrl+Shift+P as the fuzzy file-open shortcut", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "P", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(false);
    expect(options.setPaletteOpen).not.toHaveBeenCalled();
  });

  it("still excludes shift even when a lowercase 'p' key is reported alongside it (the shiftKey guard itself, not just the key-case mismatch)", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "p", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(false);
    expect(options.setPaletteOpen).not.toHaveBeenCalled();
  });

  it("navigates to the dashboard on Ctrl+Shift+N", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.goToDashboard).toHaveBeenCalledOnce();
  });

  it("dispatches a focus-sidebar event on Ctrl+Shift+E", () => {
    const { result } = render();
    const listener = vi.fn();
    window.addEventListener("focus-sidebar", listener);
    const handled = result.current(new KeyboardEvent("keydown", { key: "E", ctrlKey: true, shiftKey: true }));
    window.removeEventListener("focus-sidebar", listener);
    expect(handled).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("toggles the panel on Ctrl+Shift+B", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "B", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.togglePanel).toHaveBeenCalledOnce();
  });

  it("opens the panel on the Diff tab on Ctrl+Shift+D", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "D", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.openPanelTab).toHaveBeenCalledWith("diff");
  });

  it("opens the panel on the Files tab on Ctrl+Shift+F", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.openPanelTab).toHaveBeenCalledWith("files");
  });

  it("jumps to the next blocked session on Ctrl+Enter", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    expect(handled).toBe(true);
    expect(options.focusNextBlockedSession).toHaveBeenCalledOnce();
    expect(options.focusPreviousBlockedSession).not.toHaveBeenCalled();
  });

  it("jumps to the previous blocked session on Ctrl+Shift+Enter", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.focusPreviousBlockedSession).toHaveBeenCalledOnce();
    expect(options.focusNextBlockedSession).not.toHaveBeenCalled();
  });

  it("lets Ctrl+Enter fall through when there is no blocked session to jump to", () => {
    options.focusNextBlockedSession = vi.fn(() => false);
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    expect(handled).toBe(false);
  });

  it("lets Ctrl+Shift+Enter fall through when there is no blocked session to jump to", () => {
    options.focusPreviousBlockedSession = vi.fn(() => false);
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(false);
  });

  it("does not treat Ctrl+Alt+Enter as the blocked-session shortcut", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, altKey: true }));
    expect(handled).toBe(false);
    expect(options.focusNextBlockedSession).not.toHaveBeenCalled();
  });

  it.each([
    ["h", "left"],
    ["l", "right"],
    ["j", "down"],
    ["k", "up"],
  ] as const)("focuses %s pane direction on Ctrl+Alt+%s", (key, direction) => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key, ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(options.focusAdjacentPane).toHaveBeenCalledWith(direction);
  });

  it("Ctrl+Alt+k focuses the pane above without opening the palette", () => {
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(options.focusAdjacentPane).toHaveBeenCalledWith("up");
    expect(options.setPaletteOpen).not.toHaveBeenCalled();
  });

  describe("pane-targeting shortcuts are inert while off the workspace view (canLaunchHere: false)", () => {
    // e.g. the Dashboard/Settings/Project overlay is up — the active
    // workspace's pane tree stays mounted behind it, so these must not reach
    // into it, even though activeId/activeLayout are still set.
    beforeEach(() => {
      options.canLaunchHere = false;
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
    });

    it("does not focus an adjacent pane on Ctrl+Alt+h/j/k/l", () => {
      const { result } = render();
      for (const key of ["h", "j", "k", "l"]) {
        const handled = result.current(new KeyboardEvent("keydown", { key, ctrlKey: true, altKey: true }));
        expect(handled).toBe(true);
      }
      expect(options.focusAdjacentPane).not.toHaveBeenCalled();
    });

    it("does not close the focused pane on Ctrl+Alt+w", () => {
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "w", ctrlKey: true, altKey: true }));
      expect(handled).toBe(true);
      expect(options.requestClosePane).not.toHaveBeenCalled();
    });

    it("does not toggle resize mode on Ctrl+Shift+R", () => {
      // Matches the pre-existing isWorkbenchSpace-gated fallthrough: unhandled
      // when the guard fails, same as it already behaved for isWorkbenchSpace.
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "R", ctrlKey: true, shiftKey: true }));
      expect(handled).toBe(false);
      expect(options.setResizeMode).not.toHaveBeenCalled();
    });

    it("does not focus the active session's terminal on Escape", () => {
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(handled).toBe(false);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched.some((t: string) => t.startsWith("focus-terminal:"))).toBe(false);
      dispatchSpy.mockRestore();
    });

    it("does not add a new session on Ctrl+Shift+T", () => {
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "T", ctrlKey: true, shiftKey: true }));
      expect(handled).toBe(true);
      expect(options.addSession).not.toHaveBeenCalled();
    });

    it("does not add a new terminal session on Ctrl+Shift+S", () => {
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "S", ctrlKey: true, shiftKey: true }));
      expect(handled).toBe(true);
      expect(options.addTerminalSession).not.toHaveBeenCalled();
    });

    it("does not split the pane on Ctrl+Alt+ArrowRight/ArrowDown", () => {
      const { result } = render();
      result.current(new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, altKey: true }));
      result.current(new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true, altKey: true }));
      expect(options.splitPane).not.toHaveBeenCalled();
    });

    it("does not toggle the panel on Ctrl+Shift+B", () => {
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "B", ctrlKey: true, shiftKey: true }));
      expect(handled).toBe(false);
      expect(options.togglePanel).not.toHaveBeenCalled();
    });

    it("does not open the panel on Ctrl+Shift+D/F", () => {
      const { result } = render();
      const handledD = result.current(new KeyboardEvent("keydown", { key: "D", ctrlKey: true, shiftKey: true }));
      const handledF = result.current(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true }));
      expect(handledD).toBe(false);
      expect(handledF).toBe(false);
      expect(options.openPanelTab).not.toHaveBeenCalled();
    });
  });

  describe("Escape on the Dashboard overlay", () => {
    it("returns to the workspace view instead of focusing the hidden terminal", () => {
      options.isDashboardView = true;
      options.canLaunchHere = false;
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(handled).toBe(true);
      expect(options.closeMainView).toHaveBeenCalledOnce();
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched.some((t: string) => t.startsWith("focus-terminal:"))).toBe(false);
      dispatchSpy.mockRestore();
    });

    it("is a no-op when there is no active workspace to return to", () => {
      options.isDashboardView = true;
      options.canLaunchHere = false;
      options.activeId = undefined;
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(handled).toBe(false);
      expect(options.closeMainView).not.toHaveBeenCalled();
    });
  });

  describe("Escape focuses the active session's terminal", () => {
    let dispatchSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      dispatchSpy = vi.spyOn(window, "dispatchEvent");
    });

    afterEach(() => {
      dispatchSpy.mockRestore();
    });

    it("dispatches focus-terminal for the active layout's session", () => {
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(handled).toBe(true);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched).toContain("focus-terminal:s1");
    });

    it("is a no-op when the active layout has no active session", () => {
      mockStore.layouts = { ws1: {} };
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(handled).toBe(false);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched.some((t: string) => t.startsWith("focus-terminal:"))).toBe(false);
    });

    it("reads the active layout fresh, using a session added after the hook was set up", () => {
      // Regression guard: handleShortcut must read layouts via
      // useWorkspaces.getState() at call time, not close over a reactive value.
      // We swap layouts for a NEW object with a different activeSessionId
      // *without* re-rendering; a stale closed-over reference would miss it.
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();

      mockStore.layouts = { ws1: { activeSessionId: "s2" } };

      result.current(new KeyboardEvent("keydown", { key: "Escape" }));
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched).toContain("focus-terminal:s2");
      expect(dispatched).not.toContain("focus-terminal:s1");
    });
  });

  it("no-ops when the command palette is open", () => {
    mockPaletteStore.isOpen = true;
    const { result } = render();
    const handled = result.current(new KeyboardEvent("keydown", { key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(false);
    expect(options.goToDashboard).not.toHaveBeenCalled();
  });

  it("handles shortcuts again once the palette closes", () => {
    mockPaletteStore.isOpen = true;
    const { result } = render();
    result.current(new KeyboardEvent("keydown", { key: "N", ctrlKey: true, shiftKey: true }));
    expect(options.goToDashboard).not.toHaveBeenCalled();

    mockPaletteStore.isOpen = false;
    const handled = result.current(new KeyboardEvent("keydown", { key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.goToDashboard).toHaveBeenCalledOnce();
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

  it("does not open the shortcuts modal on '?' while focus is in an ordinary textarea (e.g. a form field)", () => {
    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    textarea.focus();

    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });

    expect(options.setShortcutsOpen).not.toHaveBeenCalled();

    textarea.remove();
  });

  it("does not open the shortcuts modal on '?' while focus is in a plain text input", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });

    expect(options.setShortcutsOpen).not.toHaveBeenCalled();

    input.remove();
  });

  it("still opens the shortcuts modal on '?' when focus is outside any form field", () => {
    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });

    expect(options.setShortcutsOpen).toHaveBeenCalledWith(true);
  });

  it("does not open the shortcuts modal on '?' while focus is in a contentEditable element", () => {
    const div = document.createElement("div");
    // jsdom doesn't implement contentEditable/isContentEditable at all (setting the
    // contentEditable property, or the attribute, never affects isContentEditable —
    // it stays undefined), so the property is stubbed directly to exercise this branch.
    Object.defineProperty(div, "isContentEditable", { value: true });
    div.tabIndex = 0;
    document.body.appendChild(div);
    div.focus();

    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });

    expect(options.setShortcutsOpen).not.toHaveBeenCalled();

    div.remove();
  });

  it("does not open the shortcuts modal on '?' while focus is in a <select>", () => {
    const select = document.createElement("select");
    document.body.appendChild(select);
    select.focus();

    render();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    });

    expect(options.setShortcutsOpen).not.toHaveBeenCalled();

    select.remove();
  });

  describe("overlay-owned keyboard", () => {
    const overlayRoles = ["dialog", "alertdialog", "menu", "listbox"] as const;
    let overlay: HTMLDivElement | undefined;

    afterEach(() => {
      overlay?.remove();
      overlay = undefined;
    });

    it.each(overlayRoles)("Escape is a no-op while a %s is open", (role) => {
      overlay = document.createElement("div");
      overlay.setAttribute("role", role);
      document.body.appendChild(overlay);

      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(false);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched.some((t: string) => t.startsWith("focus-terminal:"))).toBe(false);

      dispatchSpy.mockRestore();
    });

    it.each(overlayRoles)("'?' does not open the shortcuts modal while a %s is open", (role) => {
      overlay = document.createElement("div");
      overlay.setAttribute("role", role);
      document.body.appendChild(overlay);

      render();
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
      });

      expect(options.setShortcutsOpen).not.toHaveBeenCalled();
    });

    it("does not gate the keyboard for an overlay that's mid-close (data-state=closed)", () => {
      overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("data-state", "closed");
      document.body.appendChild(overlay);

      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(true);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched).toContain("focus-terminal:s1");

      dispatchSpy.mockRestore();
    });

    it("Escape and '?' behave normally once the overlay closes", () => {
      overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      document.body.appendChild(overlay);
      overlay.remove();
      overlay = undefined;

      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(true);
      const dispatched = dispatchSpy.mock.calls.map((c: unknown[]) => (c[0] as Event).type);
      expect(dispatched).toContain("focus-terminal:s1");
      dispatchSpy.mockRestore();

      const handledQuestionMark = result.current(new KeyboardEvent("keydown", { key: "?" }));
      expect(handledQuestionMark).toBe(true);
      expect(options.setShortcutsOpen).toHaveBeenCalledWith(true);
    });
  });
});
