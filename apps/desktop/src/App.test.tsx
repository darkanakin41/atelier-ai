import type { ReactNode } from "react";
import type { PaneCommandSpec } from "@/lib/workspaceTypes";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useNotifications } from "@/store/notifications";

// --- Tauri stubs ---
const winApi = vi.hoisted(() => ({
  destroy: vi.fn(),
  onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({
    onFocusChanged: winApi.onFocusChanged,
    setTitle: vi.fn(() => Promise.resolve()),
    destroy: winApi.destroy,
    minimize: vi.fn(() => Promise.resolve()),
    toggleMaximize: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    isMaximized: vi.fn(() => Promise.resolve(false)),
    onResized: vi.fn(() => Promise.resolve(() => {})),
  })),
}));

const eventApi = vi.hoisted(() => {
  const holder = {
    listen: vi.fn(),
    quitRequestedCb: undefined as undefined | (() => void | Promise<void>),
  };
  holder.listen.mockImplementation((eventName: string, cb: () => void | Promise<void>) => {
    if (eventName === "tray://quit-requested") holder.quitRequestedCb = cb;
    return Promise.resolve(() => {});
  });
  return holder;
});
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

// --- @dnd-kit/core partial mock: capture the onDragEnd handler App wires to
// DndContext so drag-end wiring can be exercised without simulating real
// pointer events. Other exports (PointerSensor, closestCenter, useSensor,
// useSensors) pass through to the real implementation unchanged.
const dndApi = vi.hoisted(() => ({
  onDragEnd: undefined as undefined | ((e: unknown) => void),
  sensors: undefined as unknown,
}));
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@dnd-kit/core")>();
  return {
    ...actual,
    DndContext: ({ onDragEnd, sensors, children }: { onDragEnd: (e: unknown) => void; sensors: unknown; children: ReactNode }) => {
      dndApi.onDragEnd = onDragEnd;
      dndApi.sensors = sensors;
      return <>{children}</>;
    },
  };
});

// --- Toast + Toaster stubs (exit-toast branching) ---
const toastApi = vi.hoisted(() => {
  const fn = vi.fn();
  return { toast: Object.assign(fn, { error: vi.fn(), info: vi.fn() }) };
});
vi.mock("sonner", () => ({ toast: toastApi.toast }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => <div /> }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

// --- Store mocks ---
const mockStore = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; type: "workbench" | "board"; name: string; folder: string; agentId: string; homeMachineId?: string | null; board?: unknown; createdAt: number; sessionCount: number }>,
  activeId: null as string | null,
  layouts: {} as Record<string, { activeSessionId?: string; root?: unknown }>,
  loaded: true,
  load: vi.fn(),
  addSession: vi.fn(),
  addTerminalSession: vi.fn(),
  closeSession: vi.fn(),
  focusSession: vi.fn(),
  splitPane: vi.fn(),
  dropSession: vi.fn(),
  stepResize: vi.fn(),
  open: vi.fn(),
  applySessionEvent: vi.fn(),
  renameSession: vi.fn(),
  applyDerivedTitle: vi.fn(),
  updateLiveCwd: vi.fn(),
  markShellReady: vi.fn(),
  resetSession: vi.fn(),
  deactivate: vi.fn(),
  updateLaunchDefaults: vi.fn(),
  probe: vi.fn(() => Promise.resolve()),
  flagSession: vi.fn(),
  muteSession: vi.fn(),
  markClaudeSessionStarted: vi.fn(),
  addWatchSession: vi.fn(),
  runScript: vi.fn(),
  addLogSession: vi.fn(),
  openPreviewPane: vi.fn(),
  focusNextBlockedSession: vi.fn(),
  blockedSessionCount: 0,
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
    { getState: () => mockStore, subscribe: vi.fn(() => vi.fn()) },
  ),
  useActiveWorkspace: () => mockStore.workspaces.find((w) => w.id === mockStore.activeId),
  useActiveLayout: () => (mockStore.activeId ? mockStore.layouts[mockStore.activeId] : undefined),
  useBlockedSessionCount: () => mockStore.blockedSessionCount,
}));

vi.mock("@/store/sessionMru", () => ({
  useSessionMru: Object.assign(
    (sel: (s: { load: ReturnType<typeof vi.fn>; entries: unknown[] }) => unknown) =>
      sel({ load: vi.fn(), entries: [] }),
    { getState: () => ({ load: vi.fn(), entries: [], record: vi.fn() }) },
  ),
}));

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { load: ReturnType<typeof vi.fn>; terminalFontSize: number; terminalTheme: string }) => unknown) =>
    sel({ load: vi.fn(), terminalFontSize: 13, terminalTheme: "default" }),
}));

const mockClaudeAccounts = vi.hoisted(() => ({ hostActiveAccount: {} as Record<string, string> }));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: { load: ReturnType<typeof vi.fn>; hostActiveAccount: Record<string, string> }) => unknown) =>
    sel({ load: vi.fn(), hostActiveAccount: mockClaudeAccounts.hostActiveAccount }),
}));

const mockBackend = vi.hoisted(() => ({
  load: vi.fn(() => Promise.resolve()),
  online: false,
  url: "http://localhost:3000",
  client: { relayLaunch: vi.fn() },
}));
vi.mock("@/store/backend", () => ({
  DEFAULT_URL: "http://localhost:3000",
  useBackend: Object.assign(
    (sel: (s: typeof mockBackend) => unknown) => sel(mockBackend),
    { getState: () => mockBackend },
  ),
}));

const mockMachine = vi.hoisted(() => ({
  machineId: null as string | null,
  loaded: true,
  load: vi.fn(),
  pair: vi.fn(() => Promise.resolve()),
  clearPairing: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/store/machine", () => ({
  useMachine: Object.assign(
    (sel: (s: typeof mockMachine) => unknown) => sel(mockMachine),
    { getState: () => mockMachine },
  ),
}));

const mockMachines = vi.hoisted(() => ({
  machines: [] as Array<{ id: string; name: string; hostname: string; pairedAt: string; online: boolean }>,
  load: vi.fn(),
}));
vi.mock("@/store/machines", () => ({
  useMachines: (sel: (s: typeof mockMachines) => unknown) => sel(mockMachines),
}));

const mockRecentFiles = vi.hoisted(() => ({
  files: {} as Record<string, unknown>,
  load: vi.fn(),
  add: vi.fn(),
}));
vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: typeof mockRecentFiles) => unknown) => sel(mockRecentFiles),
}));

vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: { load: ReturnType<typeof vi.fn>; hosts: unknown[] }) => unknown) =>
    sel({ load: vi.fn(), hosts: [] }),
}));

vi.mock("@/components/organisms/MachinePairingDialog", () => ({
  MachinePairingDialog: ({ open, onSkip }: { open: boolean; onSkip: () => void }) =>
    open ? (
      <div data-testid="pairing-dialog">
        <button onClick={onSkip}>Skip for now</button>
      </div>
    ) : null,
}));

vi.mock("@/lib/useNotificationWatcher", () => ({ useNotificationWatcher: vi.fn() }));
vi.mock("@/lib/globalStatusListener", () => ({ useGlobalStatusListener: vi.fn() }));
vi.mock("@/lib/useThemeVars", () => ({ useThemeVars: vi.fn() }));
vi.mock("@/lib/highlight", () => ({ getHljs: vi.fn(() => Promise.resolve()) }));

const mockControlClient = vi.hoisted(() => ({
  connect: vi.fn(),
  close: vi.fn(),
  onLaunch: undefined as undefined | ((workspace: { name: string }, spawned: { sessionId: string }) => void),
  onNotFound: undefined as undefined | (() => void),
}));
vi.mock("@/lib/MachineControlClient", () => ({ machineControlClient: mockControlClient }));

// --- Heavy child component stubs ---
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
const workspacePanelApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    onRunScript: (spec: PaneCommandSpec) => void;
    onRunLog: (spec: PaneCommandSpec) => void;
  },
}));
vi.mock("@/components/WorkspacePanel", () => ({
  WorkspacePanel: (props: typeof workspacePanelApi.props) => {
    workspacePanelApi.props = props;
    return <div data-testid="workspace-panel" />;
  },
}));
vi.mock("@/components/atoms/ResizeHandle", () => ({ ResizeHandle: () => <div /> }));
// Walk the pane tree the way the real PaneTreeView does and render each leaf so
// SessionPane's onExit prop actually gets wired for the exit-toast tests.
vi.mock("@/components/organisms/PaneTreeView", () => ({
  PaneTreeView: ({ node, renderLeaf }: { node: unknown; renderLeaf: (leaf: unknown) => ReactNode }) => {
    const leaves: unknown[] = [];
    const walk = (n: { type: string; children?: unknown[]; session?: { sessionId: string } } | null) => {
      if (!n) return;
      if (n.type === "leaf") leaves.push(n);
      else n.children?.forEach((c) => walk(c as never));
    };
    walk(node as never);
    return <>{leaves.map((l) => <div key={(l as { session: { sessionId: string } }).session.sessionId}>{renderLeaf(l)}</div>)}</>;
  },
}));
vi.mock("@/components/NewWorkspacePage", () => ({ NewWorkspacePage: () => <div data-testid="new-workspace-page" /> }));
const paneApi = vi.hoisted(() => ({
  onExitById: {} as Record<string, (code: number, elapsedMs: number) => void>,
  onTitleDetectedById: {} as Record<string, ((title: string) => void) | undefined>,
  agentIdById: {} as Record<string, string | undefined>,
  onFirstSubmitById: {} as Record<string, (() => void) | undefined>,
  argsById: {} as Record<string, string[]>,
  commandById: {} as Record<string, string>,
  cwdById: {} as Record<string, string | undefined>,
  onCwdChangeById: {} as Record<string, ((cwd: string) => void) | undefined>,
  onShellReadyById: {} as Record<string, (() => void) | undefined>,
  onSplitById: {} as Record<string, ((direction: string) => void) | undefined>,
}));
vi.mock("@/components/SessionPane", () => ({
  SessionPane: (props: {
    session: { sessionId: string };
    agentId?: string;
    onExit?: (code: number, elapsedMs: number) => void;
    onTitleDetected?: (title: string) => void;
    onFirstSubmit?: () => void;
    onCwdChange?: (cwd: string) => void;
    onShellReady?: () => void;
    onSplit?: (direction: string) => void;
    args: string[];
    command: string;
    cwd?: string;
  }) => {
    if (props.onExit) paneApi.onExitById[props.session.sessionId] = props.onExit;
    paneApi.onTitleDetectedById[props.session.sessionId] = props.onTitleDetected;
    paneApi.agentIdById[props.session.sessionId] = props.agentId;
    paneApi.onFirstSubmitById[props.session.sessionId] = props.onFirstSubmit;
    paneApi.argsById[props.session.sessionId] = props.args;
    paneApi.commandById[props.session.sessionId] = props.command;
    paneApi.cwdById[props.session.sessionId] = props.cwd;
    paneApi.onCwdChangeById[props.session.sessionId] = props.onCwdChange;
    paneApi.onShellReadyById[props.session.sessionId] = props.onShellReady;
    paneApi.onSplitById[props.session.sessionId] = props.onSplit;
    return <div data-testid="session-pane" data-session-id={props.session.sessionId} />;
  },
}));
vi.mock("@/components/organisms/SettingsScreen", () => ({ SettingsScreen: () => <div /> }));
const commandPaletteApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    sessionActionsEnabled: boolean;
    hasFocusedSession: boolean;
    onNewTerminalSession: () => void;
    onNewAgentSession: () => void;
    onSplitHorizontal: () => void;
    onSplitVertical: () => void;
    onCloseFocusedPane: () => void;
  },
}));
vi.mock("@/components/organisms/CommandPalette", () => ({
  CommandPalette: (props: typeof commandPaletteApi.props) => {
    commandPaletteApi.props = props;
    return <div />;
  },
}));
vi.mock("@/components/organisms/BoardView", () => ({ BoardView: () => <div data-testid="board-view" /> }));
vi.mock("@/components/organisms/ShortcutsModal", () => ({ ShortcutsModal: () => <div /> }));
const launchApi = vi.hoisted(() => ({ agentId: undefined as string | undefined }));
vi.mock("@/components/molecules/LaunchPopover", () => ({
  LaunchPopover: (props: { agentId: string }) => {
    launchApi.agentId = props.agentId;
    return <button data-testid="launch-popover" />;
  },
}));

import App from "./App";

const WORKBENCH = { id: "ws1", type: "workbench" as const, name: "My WB", folder: "/tmp", agentId: "claude", createdAt: 1, sessionCount: 0 };
const BOARD = { id: "ws2", type: "board" as const, name: "My Board", folder: "", agentId: "claude", createdAt: 2, sessionCount: 0, board: { connectionId: "c", provider: "gitlab", query: {} } };
const OPENCODE_WB = { id: "ws3", type: "workbench" as const, name: "OC WB", folder: "/tmp/oc", agentId: "opencode", createdAt: 3, sessionCount: 0 };
const LAYOUT = { activeSessionId: "s1", root: undefined };

beforeEach(() => {
  mockStore.addSession.mockReset();
  mockStore.addTerminalSession.mockReset();
  mockStore.closeSession.mockReset();
  mockStore.stepResize.mockReset();
  mockStore.dropSession.mockReset();
  mockStore.workspaces = [];
  mockStore.activeId = null;
  mockStore.layouts = {};
  mockStore.blockedSessionCount = 0;
  mockStore.focusNextBlockedSession.mockReset();
  mockClaudeAccounts.hostActiveAccount = {};
  eventApi.quitRequestedCb = undefined;
  eventApi.listen.mockClear();
  winApi.destroy.mockReset();
  winApi.onFocusChanged.mockReset().mockImplementation(() => Promise.resolve(() => {}));
  toastApi.toast.mockReset();
  toastApi.toast.error.mockReset();
  toastApi.toast.info.mockReset();
  mockStore.addWatchSession.mockReset();
  mockStore.openPreviewPane.mockReset();
  mockBackend.client.relayLaunch.mockReset();
  mockStore.applyDerivedTitle.mockReset();
  mockStore.updateLiveCwd.mockReset();
  mockStore.markShellReady.mockReset();
  mockStore.flagSession.mockReset();
  mockStore.muteSession.mockReset();
  mockStore.markClaudeSessionStarted.mockReset();
  mockStore.splitPane.mockReset();
  mockStore.closeSession.mockReset();
  paneApi.onExitById = {};
  paneApi.onTitleDetectedById = {};
  paneApi.agentIdById = {};
  launchApi.agentId = undefined;
  paneApi.onFirstSubmitById = {};
  paneApi.argsById = {};
  paneApi.commandById = {};
  paneApi.cwdById = {};
  paneApi.onCwdChangeById = {};
  workspacePanelApi.props = undefined;
  mockStore.runScript.mockReset();
  mockStore.addLogSession.mockReset();
  paneApi.onShellReadyById = {};
  paneApi.onSplitById = {};
  dndApi.onDragEnd = undefined;
  dndApi.sensors = undefined;
  mockMachine.machineId = null;
  mockMachine.loaded = true;
  mockMachine.load.mockClear();
  mockMachine.pair.mockClear();
  mockMachine.clearPairing.mockClear().mockResolvedValue(undefined);
  mockMachines.machines = [];
  mockMachines.load.mockClear();
  mockRecentFiles.files = {};
  mockRecentFiles.load.mockClear();
  mockRecentFiles.add.mockClear();
  mockControlClient.connect.mockClear();
  mockControlClient.close.mockClear();
});

const leafRoot = (status: string) => ({
  id: "r",
  type: "leaf" as const,
  session: { sessionId: "s1", kind: "agent" as const, status },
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

describe("header — needs-you chip", () => {
  it("does not render the chip when blockedSessionCount is 0", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 0;
    renderApp();
    expect(screen.queryByText(/need/)).not.toBeInTheDocument();
  });

  it("renders '1 needs you' in the singular", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 1;
    renderApp();
    expect(screen.getAllByText("1 needs you").length).toBeGreaterThan(0);
  });

  it("renders '2 need you' in the plural", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 2;
    renderApp();
    expect(screen.getAllByText("2 need you").length).toBeGreaterThan(0);
  });

  it("calls focusNextBlockedSession when clicked", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 1;
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    expect(mockStore.focusNextBlockedSession).toHaveBeenCalledTimes(1);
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

  it("does not leak the window focus listener when unmounted before onFocusChanged resolves", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { ...LAYOUT, activeSessionId: "s1" } };
    const unlisten = vi.fn();
    let resolveFocus!: (fn: () => void) => void;
    winApi.onFocusChanged.mockImplementationOnce(
      () => new Promise<() => void>((resolve) => { resolveFocus = resolve; }),
    );

    const { unmount } = renderApp();
    unmount();
    resolveFocus(unlisten);
    await act(async () => { await Promise.resolve(); });

    expect(unlisten).toHaveBeenCalledOnce();
  });
});

describe("tray quit confirmation", () => {
  it("prompts for confirmation and does not destroy the window until confirmed, when a session is working", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    await Promise.resolve();

    // Don't await this to completion — it's pending on the dialog's own
    // button click, which hasn't happened yet. Just let it run far enough to
    // open the dialog (confirmQuit's setOpen(true) is synchronous).
    act(() => {
      void eventApi.quitRequestedCb?.();
    });

    expect(screen.getByText("Agents are still running")).toBeInTheDocument();
    expect(winApi.destroy).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Quit" }));
      await Promise.resolve();
    });
    expect(winApi.destroy).toHaveBeenCalledTimes(1);
  });

  it("does not destroy the window when the quit confirmation is cancelled", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    await Promise.resolve();

    act(() => {
      void eventApi.quitRequestedCb?.();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await Promise.resolve();
    });

    expect(winApi.destroy).not.toHaveBeenCalled();
  });

  it("destroys the window directly, with no prompt, when no session is busy", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    await Promise.resolve();

    await act(async () => {
      await eventApi.quitRequestedCb?.();
    });

    expect(screen.queryByText("Agents are still running")).not.toBeInTheDocument();
    expect(winApi.destroy).toHaveBeenCalledTimes(1);
  });

  it("registers the tray://quit-requested listener exactly once across a state-change re-render", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(eventApi.listen).toHaveBeenCalledTimes(1);
    // Toggle resize mode → App re-renders. Because useConfirm's `confirm` is now
    // referentially stable, the [confirmQuit] effect must not re-register.
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(eventApi.listen).toHaveBeenCalledTimes(1);
  });
});

describe("exit toast branching", () => {
  beforeEach(() => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    useNotifications.setState({ events: [] });
  });

  it("pushes a notification-center event with the workspace name and exit code", () => {
    renderApp();
    act(() => { paneApi.onExitById["s1"]?.(1, 15_000); });
    expect(useNotifications.getState().events[0]).toMatchObject({
      type: "exited",
      workspaceId: WORKBENCH.id,
      paneId: "s1",
      message: expect.stringContaining(WORKBENCH.name),
    });
    expect(useNotifications.getState().events[0].message).toContain("Exited (code 1)");
  });

  it("shows no toast on a clean exit (code 0)", () => {
    renderApp();
    act(() => { paneApi.onExitById["s1"]?.(0, 20_000); });
    expect(toastApi.toast).not.toHaveBeenCalled();
    expect(toastApi.toast.error).not.toHaveBeenCalled();
  });

  it("shows the PATH error toast on a non-zero exit under 10s", () => {
    renderApp();
    act(() => { paneApi.onExitById["s1"]?.(1, 5_000); });
    expect(toastApi.toast.error).toHaveBeenCalledTimes(1);
    expect(toastApi.toast.error.mock.calls[0][0]).toMatch(/exited immediately/i);
    expect(toastApi.toast.error.mock.calls[0][1]).toMatchObject({
      description: expect.stringMatching(/PATH/i),
    });
  });

  it("shows the normal exit toast on a non-zero exit at or after 10s", () => {
    renderApp();
    act(() => { paneApi.onExitById["s1"]?.(1, 15_000); });
    expect(toastApi.toast.error).not.toHaveBeenCalled();
    expect(toastApi.toast).toHaveBeenCalledTimes(1);
    expect(toastApi.toast.mock.calls[0][0]).toMatch(/exited \(code 1\)/i);
    expect(toastApi.toast.mock.calls[0][1]).toMatchObject({ description: WORKBENCH.name });
  });
});

describe("App drag end wiring", () => {
  const dragLayout = {
    activeSessionId: "s1",
    root: {
      id: "root",
      type: "split" as const,
      direction: "horizontal" as const,
      children: [
        { id: "l1", type: "leaf" as const, session: { sessionId: "s1", kind: "agent" as const, status: "idle" } },
        { id: "l2", type: "leaf" as const, session: { sessionId: "s2", kind: "agent" as const, status: "idle" } },
      ],
      sizes: [0.5, 0.5],
    },
  };

  beforeEach(() => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: dragLayout };
  });

  it("calls dropSession with the zone computed from the translated drag rect", () => {
    renderApp();
    expect(dndApi.onDragEnd).toBeTypeOf("function");
    dndApi.onDragEnd?.({
      active: {
        id: "s1",
        rect: { current: { translated: { left: 5, top: 40, width: 10, height: 10 } } },
      },
      over: { id: "s2", rect: { left: 0, top: 0, width: 100, height: 100 } },
      delta: { x: 0, y: 0 },
      collisions: null,
      activatorEvent: new Event("pointerdown"),
    });
    expect(mockStore.dropSession).toHaveBeenCalledWith(WORKBENCH.id, "s1", "s2", "left");
  });

  it("does not call dropSession when the active rect has no translated position yet", () => {
    renderApp();
    dndApi.onDragEnd?.({
      active: { id: "s1", rect: { current: { translated: null } } },
      over: { id: "s2", rect: { left: 0, top: 0, width: 100, height: 100 } },
      delta: { x: 0, y: 0 },
      collisions: null,
      activatorEvent: new Event("pointerdown"),
    });
    expect(mockStore.dropSession).not.toHaveBeenCalled();
  });
});

describe("App stable prop references for WorkspacePaneLayer", () => {
  beforeEach(() => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: undefined } };
  });

  it("keeps sensors and handleDragEnd referentially stable across an unrelated App re-render", () => {
    renderApp();
    const sensorsFirst = dndApi.sensors;
    const handleDragEndFirst = dndApi.onDragEnd;
    expect(sensorsFirst).toBeDefined();
    expect(handleDragEndFirst).toBeTypeOf("function");

    // Swap layouts to a fresh reference — orthogonal to handleDragEnd's
    // [activeId, dropSession] deps — so the memoized WorkspacePaneLayer actually
    // re-renders and re-receives these props, then toggle resize mode to force
    // App itself to re-render. A regression (inline SENSOR_OPTIONS or a
    // non-useCallback handleDragEnd) would hand down fresh references here.
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: undefined } };
    act(() => {
      fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    });

    expect(dndApi.onDragEnd).toBe(handleDragEndFirst);
    expect(dndApi.sensors).toBe(sensorsFirst);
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

  it("calls addSession on Ctrl+Shift+T when a workbench space is active", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    await act(async () => {
      fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    });
    expect(mockStore.addSession).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("warns before launching when another live session on the same host is under a different account", async () => {
    const user = userEvent.setup();
    const other = { ...WORKBENCH, id: "ws-other" };
    const target = { ...WORKBENCH, accountId: "acc-2" };
    mockStore.workspaces = [target, other];
    mockStore.activeId = target.id;
    mockStore.layouts = { [target.id]: LAYOUT, [other.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    mockClaudeAccounts.hostActiveAccount = { local: "acc-1" };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockStore.addSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Switch anyway" }));
    expect(mockStore.addSession).toHaveBeenCalledWith(target.id);
  });

  it("does not launch when the account-switch confirmation is dismissed", async () => {
    const user = userEvent.setup();
    const other = { ...WORKBENCH, id: "ws-other" };
    const target = { ...WORKBENCH, accountId: "acc-2" };
    mockStore.workspaces = [target, other];
    mockStore.activeId = target.id;
    mockStore.layouts = { [target.id]: LAYOUT, [other.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    mockClaudeAccounts.hostActiveAccount = { local: "acc-1" };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockStore.addSession).not.toHaveBeenCalled();
  });

  it("does not warn when re-selecting the host's already-active account", async () => {
    const other = { ...WORKBENCH, id: "ws-other" };
    const target = { ...WORKBENCH, accountId: "acc-1" };
    mockStore.workspaces = [target, other];
    mockStore.activeId = target.id;
    mockStore.layouts = { [target.id]: LAYOUT, [other.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    mockClaudeAccounts.hostActiveAccount = { local: "acc-1" };
    renderApp();
    await act(async () => {
      fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockStore.addSession).toHaveBeenCalledWith(target.id);
  });

  it("reads layouts fresh at launch time, warning on a live session added after the last render", async () => {
    // Regression guard: launchAgentSession must read layouts via
    // useWorkspaces.getState() at call time, not close over the reactive
    // `layouts` from a selector. We mutate layouts to a NEW object with a live
    // session on the same host *without* re-rendering; a stale closed-over
    // reference would miss it and skip the warning.
    const other = { ...WORKBENCH, id: "ws-other" };
    const target = { ...WORKBENCH, accountId: "acc-2" };
    mockStore.workspaces = [target, other];
    mockStore.activeId = target.id;
    mockStore.layouts = { [target.id]: LAYOUT, [other.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockClaudeAccounts.hostActiveAccount = { local: "acc-1" };
    renderApp();

    mockStore.layouts = { [target.id]: LAYOUT, [other.id]: { activeSessionId: "s1", root: leafRoot("working") } };

    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockStore.addSession).not.toHaveBeenCalled();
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

describe("onTitleDetected gating", () => {
  const titleRoot = (session: { sessionId: string; kind: string; status: string; name?: string }) => ({
    id: "r",
    type: "leaf" as const,
    session,
  });

  const renderWithSession = (session: { sessionId: string; kind: string; status: string; name?: string }) => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: titleRoot(session) } };
    renderApp();
  };

  it("passes a function for an unnamed agent session and applies the derived title", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "idle" });
    const cb = paneApi.onTitleDetectedById["s1"];
    expect(cb).toBeTypeOf("function");
    cb!("Fix the login bug");
    expect(mockStore.applyDerivedTitle).toHaveBeenCalledWith(WORKBENCH.id, "s1", "Fix the login bug");
  });

  it("applies the cleaned/truncated title, not the raw string", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "idle" });
    paneApi.onTitleDetectedById["s1"]!("  Fix   the   login   bug  ");
    expect(mockStore.applyDerivedTitle).toHaveBeenCalledWith(WORKBENCH.id, "s1", "Fix the login bug");
  });

  it("does not apply a title when the raw string derives to nothing", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "idle" });
    paneApi.onTitleDetectedById["s1"]!("   \n\t  ");
    expect(mockStore.applyDerivedTitle).not.toHaveBeenCalled();
  });

  it("passes undefined for a terminal session", () => {
    renderWithSession({ sessionId: "s1", kind: "terminal", status: "idle" });
    expect(paneApi.onTitleDetectedById["s1"]).toBeUndefined();
  });

  it("passes undefined for an agent session that already has a name", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "idle", name: "Existing" });
    expect(paneApi.onTitleDetectedById["s1"]).toBeUndefined();
  });
});

describe("onCwdChange wiring", () => {
  it("calls updateLiveCwd with the workspace, session, and reported cwd", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    const cb = paneApi.onCwdChangeById["s1"];
    expect(cb).toBeTypeOf("function");
    cb!("/home/user/other");
    expect(mockStore.updateLiveCwd).toHaveBeenCalledWith(WORKBENCH.id, "s1", "/home/user/other");
  });
});

describe("onShellReady wiring", () => {
  it("calls markShellReady with the workspace and session id", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    const cb = paneApi.onShellReadyById["s1"];
    expect(cb).toBeTypeOf("function");
    cb!();
    expect(mockStore.markShellReady).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });
});

describe("agentId wiring", () => {
  it("passes the active workspace's agentId to LaunchPopover (claude)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(launchApi.agentId).toBe("claude");
  });

  it("passes a non-default agentId to LaunchPopover (opencode)", () => {
    mockStore.workspaces = [OPENCODE_WB];
    mockStore.activeId = OPENCODE_WB.id;
    mockStore.layouts = { [OPENCODE_WB.id]: LAYOUT };
    renderApp();
    expect(launchApi.agentId).toBe("opencode");
  });

  it("passes the workspace's agentId to each SessionPane", () => {
    mockStore.workspaces = [OPENCODE_WB];
    mockStore.activeId = OPENCODE_WB.id;
    mockStore.layouts = { [OPENCODE_WB.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    expect(paneApi.agentIdById["s1"]).toBe("opencode");
  });

  it("does not render LaunchPopover when no workspace is active", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = null;
    renderApp();
    expect(screen.queryByTestId("launch-popover")).not.toBeInTheDocument();
    expect(launchApi.agentId).toBeUndefined();
  });
});

describe("claudeSession wiring", () => {
  const claudeRoot = (session: {
    sessionId: string;
    kind: string;
    status: string;
    claudeSessionId?: string;
    claudeSessionStarted?: boolean;
  }) => ({ id: "r", type: "leaf" as const, session });

  const renderWithSession = (session: {
    sessionId: string;
    kind: string;
    status: string;
    claudeSessionId?: string;
    claudeSessionStarted?: boolean;
  }) => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: claudeRoot(session) } };
    renderApp();
  };

  it("passes --session-id and wires onFirstSubmit for a fresh, not-yet-started agent session", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId: "id-1", claudeSessionStarted: undefined });

    expect(paneApi.argsById["s1"].join(" ")).toContain("--session-id id-1");
    expect(paneApi.argsById["s1"].join(" ")).not.toContain("--resume");

    const cb = paneApi.onFirstSubmitById["s1"];
    expect(cb).toBeTypeOf("function");
    cb!();
    expect(mockStore.markClaudeSessionStarted).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });

  it("passes --resume and does not wire onFirstSubmit for an already-started agent session", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId: "id-1", claudeSessionStarted: true });

    expect(paneApi.argsById["s1"].join(" ")).toContain("--resume id-1");
    expect(paneApi.argsById["s1"].join(" ")).not.toContain("--session-id");
    expect(paneApi.onFirstSubmitById["s1"]).toBeUndefined();
  });

  it("passes neither flag and does not wire onFirstSubmit for an agent session with no claudeSessionId", () => {
    renderWithSession({ sessionId: "s1", kind: "agent", status: "working", claudeSessionId: undefined });

    expect(paneApi.argsById["s1"].join(" ")).not.toContain("--session-id");
    expect(paneApi.argsById["s1"].join(" ")).not.toContain("--resume");
    expect(paneApi.onFirstSubmitById["s1"]).toBeUndefined();
  });

  it("does not wire onFirstSubmit for a terminal-kind session", () => {
    renderWithSession({ sessionId: "s1", kind: "terminal", status: "working" });
    expect(paneApi.onFirstSubmitById["s1"]).toBeUndefined();
  });
});

describe("machine pairing", () => {
  // The pairing dialog only makes sense once the user has pointed Atelier at
  // a real backend — gate its visibility tests on a non-default backend URL.
  beforeEach(() => {
    mockBackend.url = "http://myserver:4000";
  });

  afterEach(() => {
    mockBackend.url = "http://localhost:3000";
  });

  it("shows the pairing dialog when unpaired", () => {
    mockMachine.machineId = null;
    renderApp();
    expect(screen.getByTestId("pairing-dialog")).toBeInTheDocument();
  });

  it("does not show the pairing dialog once paired", () => {
    mockMachine.machineId = "machine-1";
    renderApp();
    expect(screen.queryByTestId("pairing-dialog")).not.toBeInTheDocument();
  });

  it("does not show the pairing dialog before the machine store has loaded", () => {
    mockMachine.loaded = false;
    renderApp();
    expect(screen.queryByTestId("pairing-dialog")).not.toBeInTheDocument();
  });

  it("dismisses the dialog via Skip for now without pairing", async () => {
    const user = userEvent.setup();
    mockMachine.machineId = null;
    renderApp();
    await user.click(screen.getByRole("button", { name: /skip for now/i }));
    expect(screen.queryByTestId("pairing-dialog")).not.toBeInTheDocument();
    expect(mockMachine.pair).not.toHaveBeenCalled();
  });

  it("calls loadMachine on mount", () => {
    renderApp();
    expect(mockMachine.load).toHaveBeenCalled();
  });

  it("calls loadRecentFiles on mount", () => {
    renderApp();
    expect(mockRecentFiles.load).toHaveBeenCalled();
  });

  it("does not show the pairing dialog when the backend is unconfigured (default URL), even if unpaired", () => {
    mockBackend.url = "http://localhost:3000";
    mockMachine.machineId = null;
    renderApp();
    expect(screen.queryByTestId("pairing-dialog")).not.toBeInTheDocument();
  });
});

describe("machine control socket", () => {
  it("connects once paired against a configured backend", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = "machine-1";
    renderApp();
    expect(mockControlClient.connect).toHaveBeenCalledWith("machine-1");
  });

  it("does not connect when unpaired", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = null;
    renderApp();
    expect(mockControlClient.connect).not.toHaveBeenCalled();
  });

  it("does not connect when the backend is unconfigured, even if paired", () => {
    mockBackend.url = "http://localhost:3000";
    mockMachine.machineId = "machine-1";
    renderApp();
    expect(mockControlClient.connect).not.toHaveBeenCalled();
  });

  it("closes the control socket on unmount", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = "machine-1";
    const { unmount } = renderApp();
    unmount();
    expect(mockControlClient.close).toHaveBeenCalledTimes(1);
  });

  it("shows a passive-indicator toast when the control client reports a relay launch", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = "machine-1";
    renderApp();

    mockControlClient.onLaunch?.({ name: "My WB" }, { sessionId: "session-1" });

    expect(toastApi.toast.info).toHaveBeenCalledWith(
      "Hosting a remote session",
      expect.objectContaining({ description: expect.stringContaining("My WB") }),
    );
  });

  it("clears the stale pairing when the control client reports the machine not found", () => {
    mockBackend.url = "http://myserver:4000";
    mockMachine.machineId = "machine-1";
    renderApp();

    mockControlClient.onNotFound?.();

    expect(mockMachine.clearPairing).toHaveBeenCalledTimes(1);
  });
});

describe("workspace-machine launch gating", () => {
  const HOMED_ELSEWHERE = { ...WORKBENCH, homeMachineId: "other-machine" };

  it("shows New terminal/New session/LaunchPopover when the workspace has no home machine", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle(/New terminal/i)).toBeInTheDocument();
    expect(screen.getByTitle(/New session/i)).toBeInTheDocument();
    expect(screen.getByTestId("launch-popover")).toBeInTheDocument();
  });

  it("shows New terminal/New session/LaunchPopover when the workspace is homed on this machine", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [{ ...WORKBENCH, homeMachineId: "this-machine" }];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle(/New terminal/i)).toBeInTheDocument();
    expect(screen.getByTitle(/New session/i)).toBeInTheDocument();
    expect(screen.getByTestId("launch-popover")).toBeInTheDocument();
  });

  it("hides New terminal/New session/LaunchPopover and shows a 'Homed on' message when homed elsewhere", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.queryByTitle(/New terminal/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/New session/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("launch-popover")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Homed on/).length).toBeGreaterThan(0);
  });

  it("names the home machine in the message when it resolves from the machines list", () => {
    mockMachine.machineId = "this-machine";
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getAllByText(/Homed on Homelab/).length).toBeGreaterThan(0);
  });

  it("still shows WatchPopover when launching from this machine is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle("Watch a live session")).toBeInTheDocument();
  });

  it("still shows the preview pane button when launching from this machine is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle("Open preview pane")).toBeInTheDocument();
  });

  it("clicking the preview pane button opens a preview pane for the active workspace", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();

    fireEvent.click(screen.getByTitle("Open preview pane"));

    expect(mockStore.openPreviewPane).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("uncollapses the side panel when the preview pane button is clicked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle("Show panel")).toBeInTheDocument();

    fireEvent.click(screen.getByTitle("Open preview pane"));

    expect(screen.getByTitle("Hide panel")).toBeInTheDocument();
  });

  it("shows a 'Request remote launch' button in the header when the home machine is online", () => {
    mockMachine.machineId = "this-machine";
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ })).toBeInTheDocument();
  });

  it("disables 'Request remote launch' when this machine isn't paired", () => {
    mockMachine.machineId = null;
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ })).toBeDisabled();
  });

  it("triggers relayLaunch and watches the returned session when 'Request remote launch' is clicked", async () => {
    mockMachine.machineId = "this-machine";
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockBackend.client.relayLaunch.mockResolvedValue({ id: "session-1" });
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ }));

    expect(mockBackend.client.relayLaunch).toHaveBeenCalledWith(WORKBENCH.id, "this-machine");
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockStore.addWatchSession).toHaveBeenCalledWith(WORKBENCH.id, "session-1");
  });

  it("does not call relayLaunch when this machine isn't paired", () => {
    mockMachine.machineId = null;
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ }));

    expect(mockBackend.client.relayLaunch).not.toHaveBeenCalled();
  });

  it("disables the button and shows 'Requesting…' while the relay launch is in flight", async () => {
    mockMachine.machineId = "this-machine";
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    let resolveRelayLaunch: (session: { id: string }) => void = () => {};
    mockBackend.client.relayLaunch.mockReturnValue(
      new Promise((resolve) => {
        resolveRelayLaunch = resolve;
      }),
    );
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ }));

    const pendingButton = await screen.findByRole("button", { name: /Requesting…/ });
    expect(pendingButton).toBeDisabled();

    await act(async () => {
      resolveRelayLaunch({ id: "session-1" });
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ })).not.toBeDisabled();
  });

  it("shows an error toast when relayLaunch fails", async () => {
    mockMachine.machineId = "this-machine";
    mockMachines.machines = [
      { id: "other-machine", name: "Homelab", hostname: "homelab", pairedAt: "2024-01-01", online: true },
    ];
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockBackend.client.relayLaunch.mockRejectedValue(new Error("home machine is offline"));
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: /Request remote launch \(Homelab\)/ }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(toastApi.toast.error).toHaveBeenCalledWith(
      "Remote launch failed",
      expect.objectContaining({ description: "home machine is offline" }),
    );
    expect(mockStore.addWatchSession).not.toHaveBeenCalled();
  });

  it("does not call addSession/addTerminalSession on their shortcuts when launching is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "S" });
    expect(mockStore.addSession).not.toHaveBeenCalled();
    expect(mockStore.addTerminalSession).not.toHaveBeenCalled();
  });

  it("hides New session/New terminal session in the empty-pane-tree CTA when homed elsewhere", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: undefined, root: null } };
    renderApp();
    expect(screen.queryByText("New session")).not.toBeInTheDocument();
    expect(screen.queryByText("New terminal session")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Homed on/).length).toBeGreaterThan(0);
  });

  it("shows New session/New terminal session in the empty-pane-tree CTA when launchable", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: undefined, root: null } };
    renderApp();
    expect(screen.getByText("New session")).toBeInTheDocument();
    expect(screen.getByText("New terminal session")).toBeInTheDocument();
  });

  it("treats a workspace as launchable before the machine store has loaded, even if homed elsewhere", () => {
    mockMachine.loaded = false;
    mockMachine.machineId = null;
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTitle(/New terminal/i)).toBeInTheDocument();
    expect(screen.getByTitle(/New session/i)).toBeInTheDocument();
    expect(screen.getByTestId("launch-popover")).toBeInTheDocument();
  });

  it("calls splitPane via a pane's onSplit when launching is allowed", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    paneApi.onSplitById["s1"]?.("horizontal");
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
  });

  it("does not call splitPane via a pane's onSplit when launching is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    paneApi.onSplitById["s1"]?.("horizontal");
    expect(mockStore.splitPane).not.toHaveBeenCalled();
  });

  it("does not split via Ctrl+Alt+ArrowRight when launching is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "ArrowRight" });
    expect(mockStore.splitPane).not.toHaveBeenCalled();
  });

  it("splits via Ctrl+Alt+ArrowRight when launching is allowed", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "ArrowRight" });
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
  });

  it("enables CommandPalette session actions when a workspace is active, launchable, and has a focused session", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    expect(commandPaletteApi.props?.sessionActionsEnabled).toBe(true);
    expect(commandPaletteApi.props?.hasFocusedSession).toBe(true);
  });

  it("disables CommandPalette session actions when launching is blocked", () => {
    mockMachine.machineId = "this-machine";
    mockStore.workspaces = [HOMED_ELSEWHERE];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    expect(commandPaletteApi.props?.sessionActionsEnabled).toBe(false);
  });

  it("wires CommandPalette session actions to the same store actions as the header buttons", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    commandPaletteApi.props?.onNewTerminalSession();
    expect(mockStore.addTerminalSession).toHaveBeenCalledWith(WORKBENCH.id);
    commandPaletteApi.props?.onNewAgentSession();
    expect(mockStore.addSession).toHaveBeenCalledWith(WORKBENCH.id);
    commandPaletteApi.props?.onSplitHorizontal();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
    commandPaletteApi.props?.onSplitVertical();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "vertical", "agent");
    commandPaletteApi.props?.onCloseFocusedPane();
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });

  it("does not invoke CommandPalette split/close actions when there is no focused session", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: undefined, root: null } };
    renderApp();
    commandPaletteApi.props?.onSplitHorizontal();
    commandPaletteApi.props?.onCloseFocusedPane();
    expect(mockStore.splitPane).not.toHaveBeenCalled();
    expect(mockStore.closeSession).not.toHaveBeenCalled();
  });

  it("gates CommandPalette's close-focused-pane action on session status, same as the header/keyboard close paths", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    act(() => {
      commandPaletteApi.props?.onCloseFocusedPane();
    });
    expect(mockStore.closeSession).not.toHaveBeenCalled();
    expect(screen.getByText("Close running session?")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await Promise.resolve();
    });
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });

  it("closes the focused pane immediately via CommandPalette when idle, no dialog", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    commandPaletteApi.props?.onCloseFocusedPane();
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("script session cmd resolution", () => {
  it("resolves command/args/cwd from a script-kind session's script fields", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
        activeSessionId: "s1",
        root: {
          id: "r",
          type: "leaf" as const,
          session: {
            sessionId: "s1",
            kind: "script" as const,
            status: "working",
            scriptCommand: "pnpm",
            scriptArgs: ["run", "dev"],
            scriptCwd: "/repo",
          },
        },
      },
    };
    renderApp();
    expect(paneApi.commandById["s1"]).toBe("pnpm");
    expect(paneApi.argsById["s1"]).toEqual(["run", "dev"]);
    expect(paneApi.cwdById["s1"]).toBe("/repo");
  });
});

describe("file session cmd resolution", () => {
  it("resolves an empty command for a file-kind session, same shape as watch", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
        activeSessionId: "s1",
        root: {
          id: "r",
          type: "leaf" as const,
          session: {
            sessionId: "s1",
            kind: "file" as const,
            status: "idle",
            name: "App.tsx",
            filePath: "/repo/src/App.tsx",
          },
        },
      },
    };
    renderApp();
    expect(paneApi.commandById["s1"]).toBe("");
    expect(paneApi.argsById["s1"]).toEqual([]);
    expect(paneApi.cwdById["s1"]).toBeUndefined();
  });
});

describe("WorkspacePanel onRunScript wiring", () => {
  it("calls runScript with the active workspace id and the spec", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.click(screen.getByTitle("Show panel"));
    const spec = { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" };
    workspacePanelApi.props?.onRunScript(spec);
    expect(mockStore.runScript).toHaveBeenCalledWith(WORKBENCH.id, spec);
  });
});

describe("WorkspacePanel onRunLog wiring", () => {
  it("calls addLogSession with the active workspace id and the spec", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.click(screen.getByTitle("Show panel"));
    const spec = { name: "tail -f build.log", command: "pwsh.exe", args: ["-Command", "tail -f build.log"], cwd: "/repo" };
    workspacePanelApi.props?.onRunLog(spec);
    expect(mockStore.addLogSession).toHaveBeenCalledWith(WORKBENCH.id, spec);
  });
});

describe("close-focused-pane shortcut (Ctrl+Alt+W)", () => {
  it("closes the focused pane immediately when idle, no dialog", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "w" });
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("prompts for confirmation and does not close until confirmed, when the focused session is working", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "w" });
    expect(mockStore.closeSession).not.toHaveBeenCalled();
    expect(screen.getByText("Close running session?")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await Promise.resolve();
    });
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });

  it("does not close when the confirmation is cancelled", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("blocked") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "w" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await Promise.resolve();
    });
    expect(mockStore.closeSession).not.toHaveBeenCalled();
  });

  it("is a no-op when there is no focused session", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: undefined, root: null } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, key: "w" });
    expect(mockStore.closeSession).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("only the active workspace's pane tree is mounted", () => {
  const wsB = { ...WORKBENCH, id: "ws-b", name: "WB B" };

  it("renders exactly one SessionPane even when another workspace's layout also has sessions", () => {
    mockStore.workspaces = [WORKBENCH, wsB];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") },
      [wsB.id]: { activeSessionId: "s2", root: { id: "r2", type: "leaf" as const, session: { sessionId: "s2", kind: "agent" as const, status: "idle" } } },
    };
    renderApp();
    const panes = screen.getAllByTestId("session-pane");
    expect(panes).toHaveLength(1);
    expect(panes[0]).toHaveAttribute("data-session-id", "s1");
  });

  it("unmounts the previous workspace's pane and mounts the new one's when activeId switches", () => {
    mockStore.workspaces = [WORKBENCH, wsB];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") },
      [wsB.id]: { activeSessionId: "s2", root: { id: "r2", type: "leaf" as const, session: { sessionId: "s2", kind: "agent" as const, status: "idle" } } },
    };
    const { rerender } = renderApp();
    expect(screen.getByTestId("session-pane")).toHaveAttribute("data-session-id", "s1");

    mockStore.activeId = wsB.id;
    rerender(<App />);

    const panes = screen.getAllByTestId("session-pane");
    expect(panes).toHaveLength(1);
    expect(panes[0]).toHaveAttribute("data-session-id", "s2");
  });

  it("renders no SessionPane when no workspace is active, even if layouts hold sessions", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = null;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    expect(screen.queryByTestId("session-pane")).not.toBeInTheDocument();
  });
});

describe("custom title bar", () => {
  it("renders the workspace header as the drag region, with WindowControls inside it", () => {
    render(<App />);
    const header = document.querySelector("header[data-tauri-drag-region]");
    expect(header).not.toBeNull();
    expect(header?.querySelector('button[title="Minimize"]')).not.toBeNull();
    expect(header?.querySelector('button[title="Maximize"]')).not.toBeNull();
    expect(header?.querySelector('button[title="Close"]')).not.toBeNull();
  });

  it("places WindowControls after the keyboard-shortcuts help button in DOM order", () => {
    render(<App />);
    const header = document.querySelector("header[data-tauri-drag-region]")!;
    const buttonTitles = Array.from(header.querySelectorAll("button")).map((b) => b.getAttribute("title"));
    const helpIdx = buttonTitles.indexOf("Keyboard shortcuts (?)");
    const minimizeIdx = buttonTitles.indexOf("Minimize");
    expect(helpIdx).toBeGreaterThanOrEqual(0);
    expect(minimizeIdx).toBeGreaterThan(helpIdx);
  });
});
