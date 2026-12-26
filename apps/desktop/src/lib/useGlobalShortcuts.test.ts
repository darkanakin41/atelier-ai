import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { PROJECTS_LANDMARK_LABEL } from "@/lib/projectsLandmark";

type MockWorkspace = { id: string; name: string; projectId: string; folder: string; pinned?: boolean; lastOpenedAt?: number };

const mockStore = vi.hoisted(() => ({
  layouts: {} as Record<string, { activeSessionId?: string; root?: unknown }>,
  workspaces: [] as MockWorkspace[],
  focusSession: vi.fn(),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
    { getState: () => mockStore },
  ),
}));

const mockProjects = vi.hoisted(() => ({ projects: [] as { id: string; name: string }[] }));
vi.mock("@/store/projects", () => ({ useProjects: { getState: () => mockProjects } }));

const mockSettings = vi.hoisted(() => ({ layout: { collapsedSidebarGroups: [] as string[] } }));
vi.mock("@/store/settings", () => ({ useSettings: { getState: () => mockSettings } }));

const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));

const mockPaletteStore = vi.hoisted(() => ({ isOpen: false }));
vi.mock("@/store/commandPalette", () => ({
  useCommandPaletteStore: { getState: () => mockPaletteStore },
}));

const paneFocusApi = vi.hoisted(() => ({ focusActivePane: vi.fn() }));
vi.mock("@/lib/paneFocusRegistry", () => ({
  focusActivePane: paneFocusApi.focusActivePane,
  registerPaneFocus: vi.fn(() => vi.fn()),
}));

const reopenLastClosedPane = vi.hoisted(() => vi.fn(() => true));
vi.mock("@/lib/closePane", () => ({ reopenLastClosedPane }));

function makeOptions(overrides: Partial<Parameters<typeof useGlobalShortcuts>[0]> = {}) {
  return {
    activeId: "ws1" as string | undefined,
    isWorkbenchSpace: true,
    canLaunchHere: true,
    panesCovered: false,
    sidebarRail: false,
    addSession: vi.fn(),
    addTerminalSession: vi.fn(),
    goToDashboard: vi.fn(),
    openAttentionQueue: vi.fn(),
    openSettings: vi.fn(),
    openWorkspace: vi.fn(),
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

const keydown = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("useGlobalShortcuts", () => {
  let options: ReturnType<typeof makeOptions>;

  beforeEach(() => {
    options = makeOptions();
    mockStore.layouts = {};
    mockStore.workspaces = [];
    mockProjects.projects = [];
    mockSettings.layout.collapsedSidebarGroups = [];
    mockPaletteStore.isOpen = false;
    paneFocusApi.focusActivePane.mockClear();
    mockStore.focusSession.mockClear();
    toastMock.mockClear();
  });

  function render() {
    return renderHook(() => useGlobalShortcuts(options));
  }

  it("opens the shortcuts modal on ? alone", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "?" }));
    expect(handled).toBe(true);
    expect(options.setShortcutsOpen).toHaveBeenCalledWith(true);
  });

  it("runs the latest callbacks through a handler a memoized pane still holds", () => {
    const { result, rerender } = render();
    const held = result.current;
    options = makeOptions();
    rerender();
    expect(held(keydown({ key: "D", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(options.openPanelTab).toHaveBeenCalledWith("diff");
  });

  it("moves focus to the workspace list with F6 from outside the terminal", () => {
    const { result } = render();
    const listener = vi.fn();
    window.addEventListener("focus-sidebar", listener);
    try {
      expect(result.current(keydown({ key: "F6" }))).toBe(true);
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("focus-sidebar", listener);
    }
  });

  it("returns focus to the active terminal with F6 from the workspace list", () => {
    mockStore.layouts = { ws1: { activeSessionId: "s1", root: undefined } };
    const nav = document.createElement("nav");
    nav.setAttribute("aria-label", PROJECTS_LANDMARK_LABEL);
    const button = document.createElement("button");
    nav.appendChild(button);
    document.body.appendChild(nav);
    button.focus();
    try {
      const { result } = render();
      expect(result.current(keydown({ key: "F6" }))).toBe(true);
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");

      // The terminal's own F6 already moved focus here before the event got to us.
      paneFocusApi.focusActivePane.mockClear();
      const handledByTerminal = new KeyboardEvent("keydown", { key: "F6", cancelable: true });
      handledByTerminal.preventDefault();
      expect(result.current(handledByTerminal)).toBe(false);
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
    } finally {
      nav.remove();
    }
  });

  it.each([
    ["Ctrl+Shift+P", { key: "P", ctrlKey: true, shiftKey: true }],
    ["Ctrl+K", { key: "k", ctrlKey: true }],
  ])("opens the command palette on %s", (_name, init) => {
    const { result } = render();
    const handled = result.current(keydown(init));
    expect(handled).toBe(true);
    expect(options.setPaletteOpen).toHaveBeenCalledWith(true);
    expect(options.setPaletteInitialQuery).toHaveBeenCalledWith(undefined);
  });

  it.each([
    ["Ctrl+Shift+O", { key: "O", ctrlKey: true, shiftKey: true }],
    ["Ctrl+P", { key: "p", ctrlKey: true }],
  ])("opens the command palette straight into files mode on %s", (_name, init) => {
    const { result } = render();
    const handled = result.current(keydown(init));
    expect(handled).toBe(true);
    expect(options.setPaletteInitialQuery).toHaveBeenCalledWith("/");
    expect(options.setPaletteOpen).toHaveBeenCalledWith(true);
  });

  it("opens Settings on Ctrl+,", () => {
    const { result } = render();
    expect(result.current(keydown({ key: ",", ctrlKey: true }))).toBe(true);
    expect(options.openSettings).toHaveBeenCalledOnce();
  });

  it("opens the attention queue on Ctrl+Shift+A", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "A", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.openAttentionQueue).toHaveBeenCalledOnce();
  });

  it("jumps to the Nth pane on Ctrl+Alt+digit", () => {
    mockStore.layouts = {
      ws1: {
        activeSessionId: "s1",
        root: {
          id: "root",
          type: "split",
          direction: "horizontal",
          sizes: [0.5, 0.5],
          children: [
            { id: "l1", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "idle" } },
            { id: "l2", type: "leaf", session: { sessionId: "s2", kind: "agent", status: "idle" } },
          ],
        },
      },
    };
    const { result } = render();
    const handled = result.current(keydown({ key: "2", code: "Digit2", ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(mockStore.focusSession).toHaveBeenCalledWith("ws1", "s2");
  });

  it("navigates to the dashboard on Ctrl+Shift+N", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.goToDashboard).toHaveBeenCalledOnce();
  });

  it("dispatches a focus-sidebar event on Ctrl+Shift+E", () => {
    const { result } = render();
    const listener = vi.fn();
    window.addEventListener("focus-sidebar", listener);
    const handled = result.current(keydown({ key: "E", ctrlKey: true, shiftKey: true }));
    window.removeEventListener("focus-sidebar", listener);
    expect(handled).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("toggles the panel on Ctrl+Shift+B", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "B", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.togglePanel).toHaveBeenCalledOnce();
  });

  it("opens the panel on the Diff tab on Ctrl+Shift+D", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "D", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.openPanelTab).toHaveBeenCalledWith("diff");
  });

  it("opens the panel on the Files tab on Ctrl+Shift+X", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "X", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.openPanelTab).toHaveBeenCalledWith("files");
  });

  it("leaves Ctrl+Shift+F to the terminal's own search", () => {
    const { result } = render();
    expect(result.current(keydown({ key: "F", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(options.openPanelTab).not.toHaveBeenCalled();
  });

  it("jumps to the next blocked session on Ctrl+Enter", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "Enter", ctrlKey: true }));
    expect(handled).toBe(true);
    expect(options.focusNextBlockedSession).toHaveBeenCalledOnce();
    expect(options.focusPreviousBlockedSession).not.toHaveBeenCalled();
  });

  it("jumps to the previous blocked session on Ctrl+Shift+Enter", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "Enter", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.focusPreviousBlockedSession).toHaveBeenCalledOnce();
    expect(options.focusNextBlockedSession).not.toHaveBeenCalled();
  });

  it("lets Ctrl+Enter fall through when there is no blocked session to jump to", () => {
    options.focusNextBlockedSession = vi.fn(() => false);
    const { result } = render();
    expect(result.current(keydown({ key: "Enter", ctrlKey: true }))).toBe(false);
  });

  it("lets Ctrl+Shift+Enter fall through when there is no blocked session to jump to", () => {
    options.focusPreviousBlockedSession = vi.fn(() => false);
    const { result } = render();
    expect(result.current(keydown({ key: "Enter", ctrlKey: true, shiftKey: true }))).toBe(false);
  });

  it("does not treat Ctrl+Alt+Enter as the blocked-session shortcut", () => {
    const { result } = render();
    const handled = result.current(keydown({ key: "Enter", ctrlKey: true, altKey: true }));
    expect(handled).toBe(false);
    expect(options.focusNextBlockedSession).not.toHaveBeenCalled();
  });

  it.each([
    ["ArrowLeft", "left"],
    ["ArrowRight", "right"],
    ["ArrowDown", "down"],
    ["ArrowUp", "up"],
  ] as const)("focuses the pane in direction of Ctrl+Alt+%s", (key, direction) => {
    const { result } = render();
    const handled = result.current(keydown({ key, ctrlKey: true, altKey: true }));
    expect(handled).toBe(true);
    expect(options.focusAdjacentPane).toHaveBeenCalledWith(direction);
  });

  it("leaves plain Alt+Arrow to the shell (word jumps)", () => {
    const { result } = render();
    expect(result.current(keydown({ key: "ArrowLeft", altKey: true }))).toBe(false);
    expect(options.focusAdjacentPane).not.toHaveBeenCalled();
  });

  it.each(["h", "j", "k", "l", "w", "q", "e", "@", "€", "{"])(
    "never treats Ctrl+Alt+%s (AltGr on non-US layouts) as a shortcut",
    (key) => {
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();
      expect(result.current(keydown({ key, ctrlKey: true, altKey: true }))).toBe(false);
      expect(options.focusAdjacentPane).not.toHaveBeenCalled();
      expect(options.splitPane).not.toHaveBeenCalled();
      expect(options.setPaletteOpen).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["ArrowRight", "horizontal"],
    ["ArrowDown", "vertical"],
  ] as const)("splits the focused pane on Ctrl+Alt+Shift+%s", (key, direction) => {
    mockStore.layouts = { ws1: { activeSessionId: "s1" } };
    const { result } = render();
    expect(result.current(keydown({ key, ctrlKey: true, altKey: true, shiftKey: true }))).toBe(true);
    expect(options.splitPane).toHaveBeenCalledWith("ws1", "s1", direction, "agent");
  });

  it("toggles the focused pane fullscreen on Ctrl+Shift+M", () => {
    mockStore.layouts = { ws1: { activeSessionId: "s1" } };
    const { result } = render();
    expect(result.current(keydown({ key: "M", ctrlKey: true, shiftKey: true }))).toBe(true);
    const updater = vi.mocked(options.setFullscreenSessionId).mock.calls[0][0] as (cur: string | undefined) => string | undefined;
    expect(updater(undefined)).toBe("s1");
    expect(updater("s1")).toBeUndefined();
  });

  it("requests closing the focused pane on Ctrl+Shift+W", () => {
    mockStore.layouts = {
      ws1: { activeSessionId: "s1", root: { type: "leaf", session: { sessionId: "s1", status: "idle" } } },
    };
    const { result } = render();
    expect(result.current(keydown({ key: "W", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(options.requestClosePane).toHaveBeenCalledWith("idle", expect.any(Function));
    vi.mocked(options.requestClosePane).mock.calls[0][1]();
    expect(options.closeSession).toHaveBeenCalledWith("ws1", "s1");
  });

  describe("Ctrl+Shift+Z", () => {
    const press = (init: KeyboardEventInit = {}) => {
      const { result } = render();
      return result.current(keydown({ key: "Z", ctrlKey: true, shiftKey: true, ...init }));
    };
    beforeEach(() => reopenLastClosedPane.mockClear());

    it("reopens the last closed pane, also from Home", () => {
      options.canLaunchHere = false;
      expect(press()).toBe(true);
      expect(reopenLastClosedPane).toHaveBeenCalledOnce();
      expect(toastMock).not.toHaveBeenCalled();
    });

    it("reopens one pane for a held key", () => {
      expect(press({ repeat: true })).toBe(true);
      expect(reopenLastClosedPane).not.toHaveBeenCalled();
    });

    it("explains itself when there is nothing to reopen", () => {
      reopenLastClosedPane.mockReturnValueOnce(false);
      expect(press()).toBe(true);
      expect(toastMock).toHaveBeenCalledWith("No closed pane to reopen", { id: "shortcut-unavailable" });
    });

    it("does not reopen behind a review", () => {
      options.panesCovered = true;
      expect(press()).toBe(true);
      expect(reopenLastClosedPane).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("Go back to the panes first", { id: "shortcut-unavailable" });
    });

    it("leaves redo to a text field", () => {
      render();
      const input = document.createElement("input");
      document.body.append(input);
      input.focus();
      const event = new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
      input.dispatchEvent(event);
      input.remove();
      expect(event.defaultPrevented).toBe(false);
      expect(reopenLastClosedPane).not.toHaveBeenCalled();
    });
  });

  it("gives feedback instead of silently swallowing a pane shortcut with no focused pane", () => {
    mockStore.layouts = { ws1: {} };
    const { result } = render();
    expect(result.current(keydown({ key: "ArrowRight", ctrlKey: true, altKey: true, shiftKey: true }))).toBe(true);
    expect(options.splitPane).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith("No focused pane", expect.anything());
  });

  it("gives feedback for a new session with no workspace open", () => {
    options.activeId = undefined;
    options.isWorkbenchSpace = false;
    const { result } = render();
    expect(result.current(keydown({ key: "T", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(options.addSession).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith("Open a workspace first", expect.anything());
  });

  describe("Ctrl+1…9", () => {
    beforeEach(() => {
      mockProjects.projects = [{ id: "pa", name: "Alpha" }, { id: "pb", name: "Beta" }];
      mockStore.workspaces = [
        { id: "b1", name: "b1", projectId: "pb", folder: "/b" },
        { id: "a1", name: "a1", projectId: "pa", folder: "/a" },
        { id: "p1", name: "p1", projectId: "pb", folder: "/p", pinned: true },
      ];
    });

    it("opens the Nth workspace in sidebar order (pinned first, then by project)", () => {
      const { result } = render();
      result.current(keydown({ key: "1", code: "Digit1", ctrlKey: true }));
      result.current(keydown({ key: "2", code: "Digit2", ctrlKey: true }));
      result.current(keydown({ key: "3", code: "Digit3", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["p1", "a1", "b1"]);
    });

    it("matches the physical digit key on layouts that need Shift for digits (AZERTY)", () => {
      const { result } = render();
      expect(result.current(keydown({ key: "&", code: "Digit1", ctrlKey: true }))).toBe(true);
      expect(options.openWorkspace).toHaveBeenCalledWith("p1");
    });

    it("skips workspaces in collapsed sidebar groups", () => {
      mockSettings.layout.collapsedSidebarGroups = ["pa"];
      const { result } = render();
      result.current(keydown({ key: "2", code: "Digit2", ctrlKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("b1");
    });

    it("includes collapsed groups in rail mode, matching what the rail shows", () => {
      mockSettings.layout.collapsedSidebarGroups = ["pa"];
      options.sidebarRail = true;
      const { result } = render();
      result.current(keydown({ key: "2", code: "Digit2", ctrlKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("a1");
    });

    it("wins over the AZERTY '-' on Digit6 (workspace switch, not zoom)", () => {
      mockStore.workspaces = ["w1", "w2", "w3", "w4", "w5", "w6"].map((id) => ({ id, name: id, projectId: "pa", folder: `/${id}` }));
      const { result } = render();
      expect(result.current(keydown({ key: "-", code: "Digit6", ctrlKey: true }))).toBe(true);
      expect(options.openWorkspace).toHaveBeenCalledWith("w6");
    });

    it("gives feedback when there is no Nth workspace", () => {
      const { result } = render();
      expect(result.current(keydown({ key: "9", code: "Digit9", ctrlKey: true }))).toBe(true);
      expect(options.openWorkspace).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("No workspace #9 in the sidebar", expect.anything());
    });
  });

  describe("Ctrl+Tab", () => {
    beforeEach(() => {
      mockStore.workspaces = [
        { id: "ws1", name: "1", projectId: "p", folder: "/1", lastOpenedAt: 300 },
        { id: "ws2", name: "2", projectId: "p", folder: "/2", lastOpenedAt: 200 },
        { id: "ws3", name: "3", projectId: "p", folder: "/3", lastOpenedAt: 100 },
      ];
    });

    it("walks further back through recent workspaces while Ctrl stays held", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      // Opening a workspace bumps its lastOpenedAt — the cycle must not reshuffle.
      mockStore.workspaces[1].lastOpenedAt = 400;
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws3"]);
    });

    it("starts a fresh cycle once Ctrl is released", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" })); });
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws2"]);
    });

    it("keeps walking forward past the second entry and wraps around", () => {
      const { result } = render();
      for (let i = 0; i < 3; i++) result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws3", "ws1"]);
    });

    it("starts a fresh cycle when the window loses focus", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      act(() => { window.dispatchEvent(new Event("blur")); });
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws2"]);
    });

    it("opens the most recent workspace first when none is active", () => {
      options.activeId = undefined;
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("ws1");
    });

    it("cycles backwards to the least recent when none is active", () => {
      options.activeId = undefined;
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true, shiftKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("ws3");
    });

    it("skips a workspace deleted mid-cycle", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      mockStore.workspaces = mockStore.workspaces.filter((w) => w.id !== "ws3");
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws1"]);
    });

    it("continues from the old slot when the current entry is deleted", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      mockStore.workspaces = mockStore.workspaces.filter((w) => w.id !== "ws2");
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(vi.mocked(options.openWorkspace).mock.calls.map((c) => c[0])).toEqual(["ws2", "ws3"]);
    });

    it("gives feedback with no active workspace and no workspaces", () => {
      options.activeId = undefined;
      mockStore.workspaces = [];
      const { result } = render();
      expect(result.current(keydown({ key: "Tab", ctrlKey: true }))).toBe(true);
      expect(options.openWorkspace).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("No other workspace to switch to", expect.anything());
    });

    it("opens the only workspace when none is active", () => {
      options.activeId = undefined;
      mockStore.workspaces = [mockStore.workspaces[0]];
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("ws1");
    });

    it("cycles backwards on Ctrl+Shift+Tab", () => {
      const { result } = render();
      result.current(keydown({ key: "Tab", ctrlKey: true, shiftKey: true }));
      expect(options.openWorkspace).toHaveBeenCalledWith("ws3");
    });

    it("gives feedback when there is no other workspace", () => {
      mockStore.workspaces = [mockStore.workspaces[0]];
      const { result } = render();
      expect(result.current(keydown({ key: "Tab", ctrlKey: true }))).toBe(true);
      expect(options.openWorkspace).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("No other workspace to switch to", expect.anything());
    });
  });

  describe("pane-targeting shortcuts are inert while off the workspace view (canLaunchHere: false)", () => {
    // e.g. the Dashboard/Settings/Project overlay is up — the active
    // workspace's pane tree stays mounted behind it, so these must not reach
    // into it, even though activeId/activeLayout are still set.
    beforeEach(() => {
      options.canLaunchHere = false;
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
    });

    it.each([
      ["Ctrl+Alt+ArrowLeft", { key: "ArrowLeft", ctrlKey: true, altKey: true }, "focusAdjacentPane"],
      ["Ctrl+Shift+W", { key: "W", ctrlKey: true, shiftKey: true }, "requestClosePane"],
      ["Ctrl+Shift+R", { key: "R", ctrlKey: true, shiftKey: true }, "setResizeMode"],
      ["Ctrl+Shift+T", { key: "T", ctrlKey: true, shiftKey: true }, "addSession"],
      ["Ctrl+Shift+S", { key: "S", ctrlKey: true, shiftKey: true }, "addTerminalSession"],
      ["Ctrl+Alt+Shift+ArrowRight", { key: "ArrowRight", ctrlKey: true, altKey: true, shiftKey: true }, "splitPane"],
      ["Ctrl+Shift+B", { key: "B", ctrlKey: true, shiftKey: true }, "togglePanel"],
      ["Ctrl+Shift+D", { key: "D", ctrlKey: true, shiftKey: true }, "openPanelTab"],
      ["Ctrl+Shift+M", { key: "M", ctrlKey: true, shiftKey: true }, "setFullscreenSessionId"],
    ] as const)("%s does nothing but explains why", (_name, init, callback) => {
      const { result } = render();
      expect(result.current(keydown(init))).toBe(true);
      expect(options[callback]).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("Switch back to the workspace view first", { id: "shortcut-unavailable" });
    });

    it("does not focus the active session's terminal on Escape", () => {
      const { result } = render();
      const handled = result.current(keydown({ key: "Escape" }));
      expect(handled).toBe(false);
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
    });
  });

  describe("while a review covers the panes (panesCovered)", () => {
    beforeEach(() => {
      options.panesCovered = true;
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
    });

    it.each([
      ["Ctrl+Alt+ArrowLeft", { key: "ArrowLeft", ctrlKey: true, altKey: true }, "focusAdjacentPane"],
      ["Ctrl+Shift+W", { key: "W", ctrlKey: true, shiftKey: true }, "requestClosePane"],
      ["Ctrl+Shift+R", { key: "R", ctrlKey: true, shiftKey: true }, "setResizeMode"],
      ["Ctrl+Shift+T", { key: "T", ctrlKey: true, shiftKey: true }, "addSession"],
      ["Ctrl+Alt+Shift+ArrowRight", { key: "ArrowRight", ctrlKey: true, altKey: true, shiftKey: true }, "splitPane"],
      ["Ctrl+Shift+M", { key: "M", ctrlKey: true, shiftKey: true }, "setFullscreenSessionId"],
    ] as const)("%s leaves the hidden panes alone and says why", (_name, init, callback) => {
      const { result } = render();
      expect(result.current(keydown(init))).toBe(true);
      expect(options[callback]).not.toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith("Go back to the panes first", { id: "shortcut-unavailable" });
    });

    it("never gives a hidden terminal the focus", () => {
      const root = { type: "leaf", session: { sessionId: "s1" } };
      mockStore.layouts = { ws1: { activeSessionId: "s1", root } };
      const { result, rerender } = render();
      const sidebar = document.createElement("nav");
      sidebar.setAttribute("aria-label", PROJECTS_LANDMARK_LABEL);
      const row = document.createElement("button");
      sidebar.append(row);
      document.body.append(sidebar);
      row.focus();
      const keys = [
        { key: "1", code: "Digit1", ctrlKey: true, altKey: true },
        { key: "Escape" },
        { key: "F6" },
      ];
      for (const init of keys) result.current(keydown(init));
      expect(mockStore.focusSession).not.toHaveBeenCalled();
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();

      options = makeOptions();
      rerender();
      for (const init of keys) result.current(keydown(init));
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledTimes(keys.length);
      sidebar.remove();
    });

    it.each([
      ["Ctrl+Shift+B", { key: "B", ctrlKey: true, shiftKey: true }, "togglePanel"],
      ["Ctrl+Shift+D", { key: "D", ctrlKey: true, shiftKey: true }, "openPanelTab"],
    ] as const)("%s still works on the panel", (_name, init, callback) => {
      const { result } = render();
      expect(result.current(keydown(init))).toBe(true);
      expect(options[callback]).toHaveBeenCalled();
    });

    it("does not focus the hidden terminal on Escape", () => {
      const { result } = render();
      expect(result.current(keydown({ key: "Escape" }))).toBe(false);
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
    });
  });

  describe("Escape focuses the active session's terminal", () => {
    it("focuses the active layout's session", () => {
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();
      const handled = result.current(keydown({ key: "Escape" }));
      expect(handled).toBe(true);
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");
    });

    it("is a no-op when the active layout has no active session", () => {
      mockStore.layouts = { ws1: {} };
      const { result } = render();
      const handled = result.current(keydown({ key: "Escape" }));
      expect(handled).toBe(false);
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
    });

    it("reads the active layout fresh, using a session added after the hook was set up", () => {
      // Regression guard: handleShortcut must read layouts via
      // useWorkspaces.getState() at call time, not close over a reactive value.
      // We swap layouts for a NEW object with a different activeSessionId
      // *without* re-rendering; a stale closed-over reference would miss it.
      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();

      mockStore.layouts = { ws1: { activeSessionId: "s2" } };

      result.current(keydown({ key: "Escape" }));
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s2");
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalledWith("s1");
    });
  });

  it("no-ops when the command palette is open", () => {
    mockPaletteStore.isOpen = true;
    const { result } = render();
    const handled = result.current(keydown({ key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(false);
    expect(options.goToDashboard).not.toHaveBeenCalled();
  });

  it("handles shortcuts again once the palette closes", () => {
    mockPaletteStore.isOpen = true;
    const { result } = render();
    result.current(keydown({ key: "N", ctrlKey: true, shiftKey: true }));
    expect(options.goToDashboard).not.toHaveBeenCalled();

    mockPaletteStore.isOpen = false;
    const handled = result.current(keydown({ key: "N", ctrlKey: true, shiftKey: true }));
    expect(handled).toBe(true);
    expect(options.goToDashboard).toHaveBeenCalledOnce();
  });

  it("prevents the browser default for a shortcut handled by the window listener", () => {
    render();
    const e = new KeyboardEvent("keydown", { key: "ArrowLeft", ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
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
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(false);
      expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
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
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(true);
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");
    });

    it("Escape and '?' behave normally once the overlay closes", () => {
      overlay = document.createElement("div");
      overlay.setAttribute("role", "dialog");
      document.body.appendChild(overlay);
      overlay.remove();
      overlay = undefined;

      mockStore.layouts = { ws1: { activeSessionId: "s1" } };
      const { result } = render();
      const handled = result.current(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(handled).toBe(true);
      expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");

      const handledQuestionMark = result.current(new KeyboardEvent("keydown", { key: "?" }));
      expect(handledQuestionMark).toBe(true);
      expect(options.setShortcutsOpen).toHaveBeenCalledWith(true);
    });
  });
});
