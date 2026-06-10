import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// --- Tauri stubs ---
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({
    onCloseRequested: vi.fn(() => Promise.resolve({ unsubscribe: vi.fn() })),
    onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
    setTitle: vi.fn(() => Promise.resolve()),
    listen: vi.fn(() => Promise.resolve(() => {})),
  })),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

// --- Store mocks ---
const mockStore = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; type: "workbench" | "board"; name: string; folder: string; agentId: string; board?: unknown; createdAt: number; sessionCount: number }>,
  activeId: null as string | null,
  layouts: {} as Record<string, { activeSessionId?: string; root?: unknown }>,
  loaded: true,
  load: vi.fn(),
  addSession: vi.fn(),
  addTerminalSession: vi.fn(),
  closeSession: vi.fn(),
  focusSession: vi.fn(),
  splitPane: vi.fn(),
  reorderSessions: vi.fn(),
  stepResize: vi.fn(),
  open: vi.fn(),
  applySessionEvent: vi.fn(),
  renameSession: vi.fn(),
  resetSession: vi.fn(),
  deactivate: vi.fn(),
  updateLaunchDefaults: vi.fn(),
  probe: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
  useActiveWorkspace: () => mockStore.workspaces.find((w) => w.id === mockStore.activeId),
  useActiveLayout: () => (mockStore.activeId ? mockStore.layouts[mockStore.activeId] : undefined),
}));

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { load: ReturnType<typeof vi.fn>; terminalFontSize: number; deterministicStatus: boolean; statusHooks: unknown[]; terminalTheme: string }) => unknown) =>
    sel({ load: vi.fn(), terminalFontSize: 13, deterministicStatus: false, statusHooks: [], terminalTheme: "default" }),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { load: ReturnType<typeof vi.fn> }) => unknown) => sel({ load: vi.fn(() => Promise.resolve()) }),
}));

vi.mock("@/lib/useNotificationWatcher", () => ({ useNotificationWatcher: vi.fn() }));
vi.mock("@/lib/useThemeVars", () => ({ useThemeVars: vi.fn() }));
vi.mock("@/lib/highlight", () => ({ getHljs: vi.fn(() => Promise.resolve()) }));

// --- Heavy child component stubs ---
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock("@/components/WorkspacePanel", () => ({ WorkspacePanel: () => <div data-testid="workspace-panel" /> }));
vi.mock("@/components/atoms/ResizeHandle", () => ({ ResizeHandle: () => <div /> }));
vi.mock("@/components/organisms/PaneTreeView", () => ({ PaneTreeView: () => <div /> }));
vi.mock("@/components/ScriptDrawer", () => ({ ScriptDrawer: () => <div /> }));
vi.mock("@/components/NewWorkspacePage", () => ({ NewWorkspacePage: () => <div data-testid="new-workspace-page" /> }));
vi.mock("@/components/SessionPane", () => ({ SessionPane: () => <div /> }));
vi.mock("@/components/organisms/SettingsScreen", () => ({ SettingsScreen: () => <div /> }));
vi.mock("@/components/organisms/CommandPalette", () => ({ CommandPalette: () => <div /> }));
vi.mock("@/components/organisms/BoardView", () => ({ BoardView: () => <div data-testid="board-view" /> }));
vi.mock("@/components/organisms/ShortcutsModal", () => ({ ShortcutsModal: () => <div /> }));
vi.mock("@/components/molecules/LaunchPopover", () => ({ LaunchPopover: () => <button data-testid="launch-popover" /> }));

import App from "./App";

const WORKBENCH = { id: "ws1", type: "workbench" as const, name: "My WB", folder: "/tmp", agentId: "claude", createdAt: 1, sessionCount: 0 };
const BOARD = { id: "ws2", type: "board" as const, name: "My Board", folder: "", agentId: "claude", createdAt: 2, sessionCount: 0, board: { connectionId: "c", provider: "gitlab", query: {} } };
const LAYOUT = { activeSessionId: "s1", root: undefined };

beforeEach(() => {
  mockStore.addSession.mockReset();
  mockStore.addTerminalSession.mockReset();
  mockStore.stepResize.mockReset();
  mockStore.workspaces = [];
  mockStore.activeId = null;
  mockStore.layouts = {};
});

function renderApp() {
  return render(<App />);
}

describe("isWorkbenchSpace — header controls visibility", () => {
  it("shows new-terminal, new-session, and panel-toggle buttons for a workbench space", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle(/New terminal/i)).toBeInTheDocument();
    expect(screen.getByTitle(/New session/i)).toBeInTheDocument();
    expect(screen.getByTitle(/Show panel|Hide panel/i)).toBeInTheDocument();
  });

  it("hides new-terminal, new-session, and panel-toggle buttons for a board space", () => {
    mockStore.workspaces = [BOARD];
    mockStore.activeId = BOARD.id;
    mockStore.layouts = { [BOARD.id]: LAYOUT };
    renderApp();
    expect(screen.queryByTitle(/New terminal/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/New session/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Show panel|Hide panel/i)).not.toBeInTheDocument();
  });

  it("hides panel-toggle button when no workspace is active (launcher screen)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = null;
    renderApp();
    expect(screen.queryByTitle(/Show panel|Hide panel/i)).not.toBeInTheDocument();
  });
});

describe("isWorkbenchSpace — side panel", () => {
  it("does not render the side panel for a board space even when not collapsed", () => {
    mockStore.workspaces = [BOARD];
    mockStore.activeId = BOARD.id;
    mockStore.layouts = { [BOARD.id]: LAYOUT };
    renderApp();
    // Click the panel toggle would do nothing since the button isn't there,
    // so panel should never appear.
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();
  });
});

describe("resize mode", () => {
  it("shows RESIZE MODE banner after Ctrl+Shift+R on a workbench space", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(screen.getByText(/RESIZE MODE/i)).toBeInTheDocument();
  });

  it("does not show RESIZE MODE banner for a board space", () => {
    mockStore.workspaces = [BOARD];
    mockStore.activeId = BOARD.id;
    mockStore.layouts = { [BOARD.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(screen.queryByText(/RESIZE MODE/i)).not.toBeInTheDocument();
  });

  it("hides RESIZE MODE banner on second Ctrl+Shift+R (toggle off)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(screen.queryByText(/RESIZE MODE/i)).not.toBeInTheDocument();
  });

  it("dispatches focus-terminal event for active session on Escape while in resize mode", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { ...LAYOUT, activeSessionId: "s1" } };
    const spy = vi.fn();
    window.addEventListener("focus-terminal:s1", spy);
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(spy).toHaveBeenCalled();
    window.removeEventListener("focus-terminal:s1", spy);
  });
});

describe("isWorkbenchSpace — keyboard shortcuts", () => {
  it("does not call addSession on Ctrl+Shift+T when a board space is active", () => {
    mockStore.workspaces = [BOARD];
    mockStore.activeId = BOARD.id;
    mockStore.layouts = { [BOARD.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    expect(mockStore.addSession).not.toHaveBeenCalled();
  });

  it("calls addSession on Ctrl+Shift+T when a workbench space is active", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    expect(mockStore.addSession).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("does not call addTerminalSession on Ctrl+Shift+S when a board space is active", () => {
    mockStore.workspaces = [BOARD];
    mockStore.activeId = BOARD.id;
    mockStore.layouts = { [BOARD.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "S" });
    expect(mockStore.addTerminalSession).not.toHaveBeenCalled();
  });

  it("calls addTerminalSession on Ctrl+Shift+S when a workbench space is active", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "S" });
    expect(mockStore.addTerminalSession).toHaveBeenCalledWith(WORKBENCH.id);
  });
});
