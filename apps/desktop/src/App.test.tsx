import type { ReactNode } from "react";
import { KeyboardSensor, PointerSensor, type SensorDescriptor } from "@dnd-kit/core";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useNotifications } from "@/store/notifications";
import { useAnnouncer } from "@/store/announcer";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { useSettings } from "@/store/settings";
import { useAttentionSnooze } from "@/store/attentionSnooze";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import type { FinishedSession } from "@/lib/finishedSessions";
import { makeFinishedSession } from "@/test/finishedSessionFixtures";
import { registerPromptAnswer, registerTerminalBuffer, type AnswerOutcome } from "@/lib/terminalBufferRegistry";

// --- Tauri stubs ---
const winApi = vi.hoisted(() => ({
  destroy: vi.fn(),
  onFocusChanged: vi.fn(() => Promise.resolve(() => {})),
  setTitle: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => ({
    onFocusChanged: winApi.onFocusChanged,
    setTitle: winApi.setTitle,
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
  return { toast: Object.assign(fn, { error: vi.fn(), info: vi.fn(), warning: vi.fn() }) };
});
vi.mock("sonner", () => ({ toast: toastApi.toast }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => <div /> }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

// --- Store mocks ---
const mockStore = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; type: "workbench"; name: string; folder: string; agentId: string; createdAt: number; sessionCount: number }>,
  activeId: null as string | null,
  openRequest: 0,
  layouts: {} as Record<string, { activeSessionId?: string; root?: unknown }>,
  loaded: true,
  load: vi.fn(),
  addSession: vi.fn(),
  create: vi.fn(),
  addTerminalSession: vi.fn(),
  closeSession: vi.fn(),
  focusSession: vi.fn(),
  splitPane: vi.fn(),
  dropSession: vi.fn(),
  stepResize: vi.fn(),
  reorganizeLayout: vi.fn(),
  open: vi.fn(),
  applySessionEvent: vi.fn(),
  renameSession: vi.fn(),
  applyDerivedTitle: vi.fn(),
  updateLiveCwd: vi.fn(),
  markShellReady: vi.fn(),
  resetSession: vi.fn(),
  updateLaunchDefaults: vi.fn(),
  probe: vi.fn(() => Promise.resolve()),
  flagSession: vi.fn(),
  muteSession: vi.fn(),
  markClaudeSessionStarted: vi.fn(),
  openPreviewPane: vi.fn(),
  focusNextBlockedSession: vi.fn(),
  focusPreviousBlockedSession: vi.fn(),
  jumpToSession: vi.fn(),
  clearFinished: vi.fn(),
  restorable: {} as Record<string, unknown>,
  blockedSessionCount: 0,
  blockedQueue: [] as { workspaceId: string; sessionId: string }[],
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
    { getState: () => mockStore, subscribe: vi.fn(() => vi.fn()) },
  ),
  useActiveWorkspace: () => mockStore.workspaces.find((w) => w.id === mockStore.activeId),
  useActiveLayout: () => (mockStore.activeId ? mockStore.layouts[mockStore.activeId] : undefined),
  useBlockedSessionCount: () => mockStore.blockedSessionCount,
  collectBlockedQueue: () => mockStore.blockedQueue,
  // useTraySync's unread scan — no test here exercises unread tray state,
  // so an empty result (no unread sessions) is the correct default.
  collectSessionIds: () => [],
  // #493's derived selectors — no test here exercises them directly, so an
  // empty result (same as an empty mockStore.layouts) is the correct default.
  useSessionStatusMap: () => ({}),
  useSessionUnreadMap: () => ({}),
  useActiveSessionAccountId: () => undefined,
}));

vi.mock("@/store/sessionMru", () => ({
  useSessionMru: Object.assign(
    (sel: (s: { load: ReturnType<typeof vi.fn>; entries: unknown[] }) => unknown) =>
      sel({ load: vi.fn(), entries: [] }),
    { getState: () => ({ load: vi.fn(), entries: [], record: vi.fn() }) },
  ),
}));

// Backed by a real zustand store (rather than a plain selector stub) so that
// App's setSidebarCollapsed/setPanelCollapsed/setMainView — which now go
// through useSettings().updateLayout() instead of a local useState setter —
// actually trigger a re-render when clicked in these tests.
const settingsStoreApi = vi.hoisted(() => {
  const DEFAULT_LAYOUT = {
    sidebarWidth: 320,
    panelWidth: 320,
    sidebarCollapsed: false,
    collapsedSidebarGroups: [] as string[],
    mainView: { kind: "workspace" as const },
    panelCollapsedByWorkspace: {} as Record<string, boolean>,
    panelActiveTabByWorkspace: {} as Record<string, string>,
    lastSettingsTab: "general",
  };
  return { DEFAULT_LAYOUT };
});
vi.mock("@/store/settings", async () => {
  const zustand = await vi.importActual<typeof import("zustand")>("zustand");
  const useSettings = zustand.create<{
    loaded: boolean;
    defaultAgentId: string;
    defaultLaunchOptions: { model?: string; planMode?: boolean; extraArgs?: string } | undefined;
    terminalFontSize: number;
    terminalTheme: string;
    lastSeenVersion: string | undefined;
    load: () => void;
    layout: typeof settingsStoreApi.DEFAULT_LAYOUT;
    updateLayout: (patch: Partial<typeof settingsStoreApi.DEFAULT_LAYOUT>) => Promise<void>;
    flushLayoutPersist: () => Promise<void>;
  }>((set, get) => ({
    loaded: true,
    defaultAgentId: "claude",
    defaultLaunchOptions: undefined,
    terminalFontSize: 13,
    terminalTheme: "default",
    lastSeenVersion: undefined,
    load: () => {},
    layout: settingsStoreApi.DEFAULT_LAYOUT,
    updateLayout: async (patch) => {
      set({ layout: { ...get().layout, ...patch } });
    },
    flushLayoutPersist: async () => {},
  }));
  return { useSettings };
});

const mockClaudeAccounts = vi.hoisted(() => ({
  profiles: [] as { id: string; label: string; configDir: string }[],
  accountDirs: [""],
}));
vi.mock("@/store/claudeAccounts", () => ({
  useClaudeAccounts: (sel: (s: { load: ReturnType<typeof vi.fn> }) => unknown) => sel({ load: vi.fn() }),
  useHostProfiles: () => mockClaudeAccounts.profiles,
  useAccountDirs: () => mockClaudeAccounts.accountDirs,
}));

const mockRecentFiles = vi.hoisted(() => ({
  files: {} as Record<string, unknown>,
  load: vi.fn(),
  add: vi.fn(),
}));
vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: typeof mockRecentFiles) => unknown) => sel(mockRecentFiles),
}));

const mockDiffReviews = vi.hoisted(() => ({ load: vi.fn(), flush: async () => {} }));
vi.mock("@/store/projectChecks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/projectChecks")>();
  actual.useProjectChecks.setState({ load: async () => {} });
  return actual;
});

vi.mock("@/store/diffReviews", () => ({
  useDiffReviews: Object.assign((sel: (s: typeof mockDiffReviews) => unknown) => sel(mockDiffReviews), {
    getState: () => mockDiffReviews,
  }),
}));

const mockSshHosts = vi.hoisted(() => ({ load: vi.fn(), hosts: [] as unknown[] }));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: typeof mockSshHosts) => unknown) => sel(mockSshHosts),
}));

vi.mock("@/store/machineProfiles", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/machineProfiles")>();
  actual.useMachineProfiles.setState({ load: vi.fn(async () => {}) });
  return actual;
});

vi.mock("@/store/snippets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/snippets")>();
  actual.useSnippets.setState({ load: vi.fn(async () => {}) });
  return actual;
});

const mockRemoteBrowsePaths = vi.hoisted(() => ({ load: vi.fn(), paths: {} as Record<string, string[]> }));
vi.mock("@/store/remoteBrowsePaths", () => ({
  useRemoteBrowsePaths: (sel: (s: typeof mockRemoteBrowsePaths) => unknown) => sel(mockRemoteBrowsePaths),
}));

const paneFocusApi = vi.hoisted(() => ({ focusActivePane: vi.fn(), focusPaneOnceUncovered: vi.fn(), setPanesCovered: vi.fn() }));
vi.mock("@/lib/paneFocusRegistry", () => ({
  ...paneFocusApi,
  registerPaneFocus: vi.fn(() => vi.fn()),
}));

vi.mock("@/lib/useNotificationWatcher", () => ({ useNotificationWatcher: vi.fn() }));
vi.mock("@/lib/globalStatusListener", () => ({ useGlobalStatusListener: vi.fn() }));
vi.mock("@/lib/globalExitListener", () => ({ useGlobalExitListener: vi.fn() }));
const mockProjectCheckWatcher = vi.hoisted(() => vi.fn());
vi.mock("@/lib/useProjectCheckWatcher", () => ({ useProjectCheckWatcher: mockProjectCheckWatcher }));
vi.mock("@/lib/useThemeVars", () => ({ useThemeVars: vi.fn() }));
vi.mock("@/lib/highlight", () => ({ getHljs: vi.fn(() => Promise.resolve()) }));

// --- Heavy child component stubs ---
const sidebarApi = vi.hoisted(() => ({
  props: undefined as undefined | { onOpenProject: (projectId: string) => void; onOpenSession?: (workspaceId: string, sessionId: string) => void; onNewWorkspace: () => void; isWorkspaceView: boolean; activeProjectId?: string; collapsed: boolean; width: number },
}));
vi.mock("@/components/Sidebar", () => ({
  Sidebar: (props: typeof sidebarApi.props) => {
    sidebarApi.props = props;
    return (
      <div data-testid="sidebar">
        <button onClick={() => props?.onOpenProject("p1")}>open-project-p1</button>
      </div>
    );
  },
}));
const projectScreenApi = vi.hoisted(() => ({
  props: undefined as undefined | { projectId: string; initialTab?: string; onClose: () => void },
}));
vi.mock("@/components/organisms/ProjectScreen", () => ({
  ProjectScreen: (props: typeof projectScreenApi.props) => {
    projectScreenApi.props = props;
    return <div data-testid="project-screen" data-project-id={props?.projectId} />;
  },
}));
const workspacePanelApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    fullWindowReview: boolean;
    onFullWindowReviewChange: (review: { workspaceId: string; hidesPanel: boolean } | null) => void;
    onHide: () => void;
    onFinishWorktree: (folder: string) => void;
  },
}));
vi.mock("@/components/WorkspacePanel", () => ({
  WorkspacePanel: (props: typeof workspacePanelApi.props) => {
    workspacePanelApi.props = props;
    return <div data-testid="workspace-panel" />;
  },
}));
vi.mock("@/components/atoms/ResizeHandle", () => ({ ResizeHandle: () => <div /> }));
// null = unmeasured, which App treats as a wide window; tests set a number to
// exercise the narrow-window responsive overrides.
const elementWidthApi = vi.hoisted(() => ({ width: null as number | null }));
vi.mock("@/lib/useElementWidth", () => ({
  useElementWidth: () => [() => {}, elementWidthApi.width],
}));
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
const dashboardApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    onClose: () => void;
    onOpenProject: (projectId: string) => void;
    onOpenFolder: () => void;
    onAddSshHost: () => void;
    onAnswerSession: (workspaceId: string, sessionId: string) => void;
    onOpenFinished: (session: FinishedSession) => void;
    onReviewFinished: (session: FinishedSession, root?: string) => void;
    onSetUpCheck: (projectId: string) => void;
    onCompare: (leftWorkspaceId: string, rightWorkspaceId: string, base: string) => void;
  },
}));
vi.mock("@/components/organisms/Dashboard", () => ({
  Dashboard: (props: typeof dashboardApi.props) => {
    dashboardApi.props = props;
    return (
      <div data-testid="dashboard">
        <button onClick={() => props?.onOpenFolder()}>open-folder</button>
        <button onClick={() => props?.onAddSshHost()}>add-ssh-host</button>
      </div>
    );
  },
}));
const usageViewApi = vi.hoisted(() => ({
  props: undefined as undefined | { onClose: () => void },
}));
const finishViewApi = vi.hoisted(() => ({
  props: undefined as undefined | { folder: string; onClose: () => void; onOpenReview: () => void; onFinished: () => void },
}));
vi.mock("@/components/organisms/FinishWorktreeView", () => ({
  FinishWorktreeView: (props: typeof finishViewApi.props) => {
    finishViewApi.props = props;
    return <div data-testid="finish-view" />;
  },
}));
vi.mock("@/components/organisms/UsageView", () => ({
  UsageView: (props: typeof usageViewApi.props) => {
    usageViewApi.props = props;
    return <div data-testid="usage-view" />;
  },
}));
const openFolderWorkspaceApi = vi.hoisted(() => ({ openFolderAsWorkspace: vi.fn() }));
vi.mock("@/lib/openFolderWorkspace", () => ({
  openFolderAsWorkspace: (...args: unknown[]) => openFolderWorkspaceApi.openFolderAsWorkspace(...args),
  NEW_WORKSPACE_ACTION: "New workspace",
  NEW_WORKSPACE_LABEL: "New workspace…",
}));
const newWorkspaceDialogApi = vi.hoisted(() => ({
  props: undefined as undefined | { open: boolean; onLaunch: (id: string, opts: Record<string, unknown>) => void },
}));
vi.mock("@/components/organisms/NewWorkspaceDialog", () => ({
  NewWorkspaceDialog: (props: typeof newWorkspaceDialogApi.props) => {
    newWorkspaceDialogApi.props = props;
    return null;
  },
}));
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
  coveredById: {} as Record<string, boolean>,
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
    covered: boolean;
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
    paneApi.coveredById[props.session.sessionId] = props.covered;
    return <div data-testid="session-pane" data-session-id={props.session.sessionId} />;
  },
}));
const settingsScreenApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    onClose: () => void;
    activeTab: string;
    onTabChange: (tab: string) => void;
  },
}));
vi.mock("@/components/organisms/SettingsScreen", () => ({
  SettingsScreen: (props: { onClose: () => void; activeTab: string; onTabChange: (tab: string) => void }) => {
    settingsScreenApi.props = props;
    return <div data-testid="settings-screen" data-active-tab={props.activeTab} />;
  },
}));
const commandPaletteApi = vi.hoisted(() => ({
  props: undefined as undefined | {
    onClose: () => void;
    sessionActionsEnabled: boolean;
    hasFocusedSession: boolean;
    onNewTerminalSession: () => void;
    onNewAgentSession: (agentId: string) => void;
    onSplitHorizontal: () => void;
    onSplitVertical: () => void;
    onSplitHorizontalTerminal: () => void;
    onSplitVerticalTerminal: () => void;
    onCloseFocusedPane: () => void;
    blockedSessionCount: number;
    onGoToNextBlocked: () => void;
    onOpenSettings: (tab?: string) => void;
    onOpenMachines: () => void;
    onOpenCompare: () => void;
    onFinishWorktree: () => void;
    onOpenUsage: () => void;
  },
}));
vi.mock("@/components/organisms/CommandPalette", () => ({
  CommandPalette: (props: typeof commandPaletteApi.props) => {
    commandPaletteApi.props = props;
    return <div />;
  },
}));
const shortcutsModalApi = vi.hoisted(() => ({
  props: undefined as undefined | { onClose: () => void },
}));
vi.mock("@/components/organisms/ShortcutsModal", () => ({
  ShortcutsModal: (props: typeof shortcutsModalApi.props) => {
    shortcutsModalApi.props = props;
    return <div />;
  },
}));
vi.mock("@/components/organisms/WhatsNewDialog", () => ({ WhatsNewDialog: () => null }));
vi.mock("@/lib/useWhatsNew", () => ({ useWhatsNew: () => ({ open: false, entries: [], close: () => {} }) }));
const launchApi = vi.hoisted(() => ({
  agentId: undefined as string | undefined,
  defaults: undefined as Record<string, unknown> | undefined,
}));
vi.mock("@/components/molecules/LaunchPopover", () => ({
  LaunchPopover: (props: { agentId: string; defaults?: Record<string, unknown> }) => {
    launchApi.agentId = props.agentId;
    launchApi.defaults = props.defaults;
    return <button data-testid="launch-popover" />;
  },
}));

import App from "./App";
import { LIVE_WORKSPACE_LIMIT } from "@/lib/recentWorkspaces";

const WORKBENCH = { id: "ws1", type: "workbench" as const, name: "My WB", folder: "/tmp", agentId: "claude", createdAt: 1, sessionCount: 0 };
const OPENCODE_WB = { id: "ws3", type: "workbench" as const, name: "OC WB", folder: "/tmp/oc", agentId: "opencode", createdAt: 3, sessionCount: 0 };
const LAYOUT = { activeSessionId: "s1", root: undefined };

beforeEach(() => {
  elementWidthApi.width = null;
  useAttentionSnooze.setState({ snoozedUntil: {} });
  useWorkspaceGitSummary.setState({ byWorkspace: {} });
  for (const mock of Object.values(paneFocusApi)) mock.mockReset();
  mockStore.addSession.mockReset();
  mockStore.create.mockReset();
  mockStore.open.mockReset();
  openFolderWorkspaceApi.openFolderAsWorkspace.mockReset();
  mockStore.addTerminalSession.mockReset();
  mockStore.closeSession.mockReset();
  mockStore.stepResize.mockReset();
  mockStore.reorganizeLayout.mockReset();
  mockStore.dropSession.mockReset();
  mockStore.workspaces = [];
  mockStore.activeId = null;
  mockStore.openRequest = 0;
  mockStore.layouts = {};
  mockStore.blockedSessionCount = 0;
  mockStore.blockedQueue = [];
  mockStore.focusNextBlockedSession.mockReset();
  mockStore.focusPreviousBlockedSession.mockReset();
  useSettings.setState({ lastSeenVersion: undefined, defaultLaunchOptions: undefined });
  mockClaudeAccounts.profiles = [];
  eventApi.quitRequestedCb = undefined;
  eventApi.listen.mockClear();
  winApi.destroy.mockReset();
  winApi.onFocusChanged.mockReset().mockImplementation(() => Promise.resolve(() => {}));
  winApi.setTitle.mockReset().mockImplementation(() => Promise.resolve());
  toastApi.toast.mockReset();
  toastApi.toast.error.mockReset();
  toastApi.toast.info.mockReset();
  toastApi.toast.warning.mockReset();
  mockStore.openPreviewPane.mockReset();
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
  launchApi.defaults = undefined;
  paneApi.onFirstSubmitById = {};
  paneApi.argsById = {};
  paneApi.commandById = {};
  paneApi.cwdById = {};
  paneApi.onCwdChangeById = {};
  paneApi.onShellReadyById = {};
  paneApi.onSplitById = {};
  dndApi.onDragEnd = undefined;
  dndApi.sensors = undefined;
  mockRecentFiles.files = {};
  mockRecentFiles.load.mockClear();
  mockRecentFiles.add.mockClear();
  settingsScreenApi.props = undefined;
  useSettings.setState({
    layout: {
      sidebarWidth: 320,
      panelWidth: 320,
      sidebarCollapsed: false,
      collapsedSidebarGroups: [],
      mainView: { kind: "workspace" },
      panelCollapsedByWorkspace: {},
      panelActiveTabByWorkspace: {},
      panelActiveRootByWorkspace: {},
      gitPanelSectionsCollapsedByWorkspace: {},
      recentFilesCollapsed: false,
      lastSettingsTab: "general",
    },
  });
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
    const toolbar = screen.getByTestId("workspace-toolbar");
    expect(within(toolbar).getByRole("button", { name: /New terminal/i })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "New Claude Code session" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Choose the agent for a new session" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /Show panel|Hide panel/i })).toBeInTheDocument();
  });

  it("the toolbar's New workspace button opens the New workspace dialog", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.click(within(screen.getByTestId("workspace-toolbar")).getByRole("button", { name: "New workspace" }));
    expect(newWorkspaceDialogApi.props?.open).toBe(true);
  });

  it("hides panel-toggle button when no workspace is active (launcher screen)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = null;
    renderApp();
    expect(screen.queryByRole("button", { name: /Show panel|Hide panel/i })).not.toBeInTheDocument();
  });
});

describe("responsive narrow-window layout", () => {
  const WORKBENCH_2 = { ...WORKBENCH, id: "ws2", name: "Other WB" };
  const setPanelPref = (collapsed: boolean) =>
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelCollapsedByWorkspace: { [WORKBENCH.id]: collapsed } } });
  const renderWorkbench = () => {
    mockStore.workspaces = [WORKBENCH, WORKBENCH_2];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT, [WORKBENCH_2.id]: LAYOUT };
    return renderApp();
  };
  const resizeTo = (width: number, rerender: (ui: ReactNode) => void) => {
    elementWidthApi.width = width;
    rerender(<App />);
  };

  it("auto-collapses the sidebar below the breakpoint and peeks it without touching the saved preference", () => {
    elementWidthApi.width = 800;
    useSettings.setState({ layout: { ...useSettings.getState().layout, sidebarCollapsed: true } });
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    expect(sidebarApi.props).toMatchObject({ collapsed: true, width: 48 });

    fireEvent.click(within(header).getByRole("button", { name: "Expand sidebar" }));

    expect(within(header).getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
    expect(sidebarApi.props).toMatchObject({ collapsed: false });
    expect(useSettings.getState().layout.sidebarCollapsed).toBe(true);
  });

  it("collapses at 899px but not at 900px", () => {
    elementWidthApi.width = 899;
    const { rerender } = renderApp();
    expect(sidebarApi.props).toMatchObject({ collapsed: true });
    resizeTo(900, rerender);
    expect(sidebarApi.props).toMatchObject({ collapsed: false });
  });

  it("ends a sidebar peek once the window is wide again", () => {
    elementWidthApi.width = 800;
    useSettings.setState({ layout: { ...useSettings.getState().layout, sidebarCollapsed: true } });
    const { rerender } = renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(sidebarApi.props).toMatchObject({ collapsed: false });

    resizeTo(1280, rerender);
    expect(sidebarApi.props).toMatchObject({ collapsed: true });

    resizeTo(800, rerender);
    expect(sidebarApi.props).toMatchObject({ collapsed: true });
  });

  it("docks the panel when it fits beside the minimum pane area", () => {
    elementWidthApi.width = 880;
    setPanelPref(false);
    renderWorkbench();
    expect(screen.getByTestId("workspace-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("hides a panel that doesn't fit and reveals it as an overlay without changing the saved preference", () => {
    elementWidthApi.width = 600;
    setPanelPref(false);
    renderWorkbench();
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    expect(within(screen.getByTestId("panel-overlay")).getByTestId("workspace-panel")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide panel" }));
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
    expect(useSettings.getState().layout.panelCollapsedByWorkspace[WORKBENCH.id]).toBe(false);
  });

  it("moves focus into the overlay when it opens", () => {
    elementWidthApi.width = 600;
    renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    expect(screen.getByTestId("panel-overlay")).toHaveFocus();
  });

  it("closes the overlay on Escape from inside it", () => {
    elementWidthApi.width = 600;
    renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    fireEvent.keyDown(screen.getByTestId("workspace-panel"), { key: "Escape" });
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("keeps the overlay open on Escape from outside it", () => {
    elementWidthApi.width = 600;
    renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();
  });

  it("closes the overlay on a pointer-down on the panes beside it, but not inside it", () => {
    elementWidthApi.width = 600;
    renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));

    fireEvent.pointerDown(screen.getByTestId("workspace-panel"));
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId("pane-tree-container"));
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  const pressReviewShortcut = () => fireEvent.keyDown(window, { key: "D", ctrlKey: true, shiftKey: true });

  it("reveals the overlay on Ctrl+Shift+D and hides it on a second press", () => {
    elementWidthApi.width = 600;
    renderWorkbench();

    pressReviewShortcut();
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("diff");

    pressReviewShortcut();
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("says in the toolbar and the status bar when some added lines were not counted", () => {
    elementWidthApi.width = 1280;
    useWorkspaceGitSummary.setState({
      byWorkspace: { [WORKBENCH.id]: { files: 1, added: 4000, removed: 0, atLeast: true, entries: [] } },
    });
    renderWorkbench();
    expect(screen.getAllByText("+4000 or more")).toHaveLength(2);
  });

  it("hides the overlay on a second press of the status bar's changes chip", () => {
    elementWidthApi.width = 600;
    useWorkspaceGitSummary.setState({ byWorkspace: { [WORKBENCH.id]: { files: 2, added: 12, removed: 3, entries: [] } } });
    renderWorkbench();
    const chip = screen.getByTitle(/^2 .*\+12/);
    const press = () => { fireEvent.pointerDown(chip); fireEvent.click(chip); };

    press();
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();
    press();
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("hides a docked panel on a second press too, since entering review can dock the overlay", () => {
    elementWidthApi.width = 1280;
    renderWorkbench();

    pressReviewShortcut();
    expect(screen.getByTestId("workspace-panel")).toBeInTheDocument();
    pressReviewShortcut();
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();
  });

  it("switches an overlay on another tab to the changes instead of hiding it", () => {
    elementWidthApi.width = 600;
    renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));

    pressReviewShortcut();
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("diff");
  });

  it("does not leave an overlay behind when the panel was revealed docked", () => {
    elementWidthApi.width = 1280;
    const { rerender } = renderWorkbench();
    pressReviewShortcut();
    expect(screen.getByTestId("workspace-panel")).toBeInTheDocument();

    resizeTo(600, rerender);
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("reveals the overlay of a workspace that is opened right after", () => {
    elementWidthApi.width = 600;
    const { rerender } = renderWorkbench();
    act(() => revealWorkspacePanelTab(WORKBENCH_2.id, "git"));
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();

    mockStore.activeId = WORKBENCH_2.id;
    rerender(<App />);
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();
  });

  it("closes the overlay when the active workspace changes", () => {
    elementWidthApi.width = 600;
    const { rerender } = renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();

    mockStore.activeId = WORKBENCH_2.id;
    rerender(<App />);
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("swaps the overlay for the docked panel once it fits, if the saved preference is expanded", () => {
    elementWidthApi.width = 600;
    setPanelPref(false);
    const { rerender } = renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();

    resizeTo(1280, rerender);
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
    expect(screen.getByTestId("workspace-panel")).toBeInTheDocument();
  });

  it("drops the overlay once it fits without docking, if the saved preference is collapsed", () => {
    elementWidthApi.width = 600;
    setPanelPref(true);
    const { rerender } = renderWorkbench();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    expect(screen.getByTestId("panel-overlay")).toBeInTheDocument();

    resizeTo(1280, rerender);
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();

    resizeTo(600, rerender);
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });
});

describe("review over the whole window", () => {
  const renderReview = (width: number, hidesPanel = false) => {
    elementWidthApi.width = width;
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelCollapsedByWorkspace: { [WORKBENCH.id]: false } } });
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    const view = renderApp();
    act(() => workspacePanelApi.props!.onFullWindowReviewChange({ workspaceId: WORKBENCH.id, hidesPanel }));
    return view;
  };
  const paneArea = () => screen.getByTestId("pane-tree-container").closest("section")!;

  it("is asked for below 1500px only", () => {
    const { rerender } = renderReview(1499);
    expect(workspacePanelApi.props!.fullWindowReview).toBe(true);
    elementWidthApi.width = 1500;
    rerender(<App />);
    expect(workspacePanelApi.props!.fullWindowReview).toBe(false);
  });

  it("tells the panes when a review or a page covers them", () => {
    renderReview(1440);
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("blocked") } };
    act(() => workspacePanelApi.props!.onFullWindowReviewChange(null));
    expect(paneApi.coveredById.s1).toBe(false);
    act(() => workspacePanelApi.props!.onFullWindowReviewChange({ workspaceId: WORKBENCH.id, hidesPanel: false }));
    expect(paneApi.coveredById.s1).toBe(true);
    act(() => workspacePanelApi.props!.onFullWindowReviewChange(null));
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Home" }));
    expect(paneApi.coveredById.s1).toBe(true);
    act(() => { dashboardApi.props?.onClose(); });
    expect(paneApi.coveredById.s1).toBe(false);
  });

  it("keeps the panes mounted at their width, out of reach, and reduces the sidebar to its rail", () => {
    renderReview(1440);
    expect(paneArea()).toHaveAttribute("inert");
    expect(paneArea().style.width).toBe(`${1440 - 320 - 12 - 320 - 12}px`);
    expect(sidebarApi.props).toMatchObject({ collapsed: true, width: 48 });
    expect(useSettings.getState().layout.sidebarCollapsed).toBe(false);

    act(() => workspacePanelApi.props!.onFullWindowReviewChange(null));
    expect(paneArea()).not.toHaveAttribute("inert");
    expect(paneArea().style.width).toBe("");
    expect(sidebarApi.props).toMatchObject({ collapsed: false, width: 320 });
  });

  it("ends resize mode, whose keys would move panes that nobody sees", () => {
    const { rerender } = renderReview(1440);
    act(() => workspacePanelApi.props!.onFullWindowReviewChange(null));
    fireEvent.keyDown(window, { key: "R", ctrlKey: true, shiftKey: true });
    expect(screen.getByText(/RESIZE MODE/i)).toBeInTheDocument();
    act(() => workspacePanelApi.props!.onFullWindowReviewChange({ workspaceId: WORKBENCH.id, hidesPanel: false }));
    rerender(<App />);
    expect(screen.queryByText(/RESIZE MODE/i)).not.toBeInTheDocument();
  });

  it("does not take the panel's room from the panes when the panel goes with the review", () => {
    renderReview(1440, true);
    expect(paneArea().style.width).toBe(`${1440 - 320 - 12}px`);
    act(() => workspacePanelApi.props!.onHide());
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();
    expect(paneArea()).not.toHaveAttribute("inert");
  });

  it("gives the focus to the terminal once Ctrl+Shift+D has uncovered it", () => {
    renderReview(1440);
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { [WORKBENCH.id]: "diff" } } });
    expect(paneFocusApi.setPanesCovered).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: "D", ctrlKey: true, shiftKey: true });
    expect(paneFocusApi.focusPaneOnceUncovered).toHaveBeenCalledWith("s1");
    expect(paneFocusApi.setPanesCovered).toHaveBeenLastCalledWith(false);
    expect(paneArea()).not.toHaveAttribute("inert");
  });

  it.each([
    ["still below the limit", 1300, true],
    ["past the limit", 1600, true],
    ["still below the limit", 1300, false],
    ["past the limit", 1600, false],
  ])("keeps the panel of a review that was opened over the panes when the window grows (%s, %i, collapsed: %s)", (_name, width, collapsed) => {
    elementWidthApi.width = 700;
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelCollapsedByWorkspace: { [WORKBENCH.id]: collapsed } } });
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    const { rerender } = renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Show panel" }));
    act(() => workspacePanelApi.props!.onFullWindowReviewChange({ workspaceId: WORKBENCH.id, hidesPanel: false }));
    const panel = screen.getByTestId("workspace-panel");

    elementWidthApi.width = width;
    rerender(<App />);
    if (width >= 1500) act(() => workspacePanelApi.props!.onFullWindowReviewChange(null));
    expect(screen.getByTestId("workspace-panel")).toBe(panel);
    expect(screen.queryByTestId("panel-overlay")).not.toBeInTheDocument();
  });

  it("hides on Ctrl+Shift+D in a window where the panel has no room of its own", () => {
    renderReview(1440);
    elementWidthApi.width = 700;
    fireEvent.keyDown(window, { key: "D", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "D", ctrlKey: true, shiftKey: true });
    expect(screen.queryByTestId("workspace-panel")).not.toBeInTheDocument();
    expect(paneArea()).not.toHaveAttribute("inert");
  });
});

describe("document landmarks", () => {
  it("exposes a skip link, banner, workspaces navigation and one main landmark", () => {
    renderApp();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main-content");
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main-content");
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

  it("opens the Attention Queue when clicked", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 1;
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "attention" });
    expect(screen.getByTestId("attention-queue")).toBeInTheDocument();
  });

  it("shows the terminal transcript and changed files in the Attention Queue", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("blocked") } };
    mockStore.blockedSessionCount = 1;
    useWorkspaceGitSummary.setState({
      byWorkspace: {
        [WORKBENCH.id]: {
          files: 1,
          added: 8,
          removed: 2,
          entries: [{ path: "src/auth.ts", status: "M", added: 8, removed: 2 }],
        },
      },
    });
    const unregister = registerTerminalBuffer("s1", () => ["line from transcript"]);
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    const queue = screen.getByTestId("attention-queue");
    expect(within(queue).getByText("line from transcript")).toBeInTheDocument();
    expect(within(queue).getAllByText("src/auth.ts").length).toBeGreaterThan(0);
    unregister();
  });

  it("snoozes a session and shows the all-clear-for-now state", () => {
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
            kind: "agent" as const,
            status: "blocked",
            name: "Claude",
            attention: {
              id: "prompt-1",
              complete: true,
              tool: "Bash",
              command: "pnpm test:e2e",
              options: ["Yes", "No"],
              summary: "Claude wants to run a Bash command",
              capturedAt: Date.now(),
            },
          },
        },
      },
    };
    mockStore.blockedSessionCount = 1;
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    const queue = screen.getByTestId("attention-queue");
    fireEvent.click(within(queue).getByRole("button", { name: /^Snooze/ }));
    expect(useAttentionSnooze.getState().snoozedCount()).toBe(1);
    expect(screen.getAllByText(/1 needs you · snoozed/).length).toBeGreaterThan(0);
  });

  it("hands a blocked session off to a new pane with a brief", () => {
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
            kind: "agent" as const,
            status: "blocked",
            name: "Claude",
            attention: {
              id: "prompt-1",
              complete: true,
              tool: "Bash",
              command: "pnpm test:e2e",
              options: ["Yes", "No"],
              summary: "Claude wants to run a Bash command",
              capturedAt: Date.now(),
            },
          },
        },
      },
    };
    mockStore.blockedSessionCount = 1;
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    const queue = screen.getByTestId("attention-queue");
    fireEvent.click(within(queue).getByRole("button", { name: /^Handoff/ }));
    expect(mockStore.addSession).toHaveBeenCalledWith(
      WORKBENCH.id,
      undefined,
      expect.stringContaining("taking over a session"),
    );
  });

  it.each([
    ["changed", "warning"],
    ["unavailable", "error"],
  ] as const)("keeps the row and reports no success when the answer is refused as %s", async (outcome, level) => {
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
            kind: "agent" as const,
            status: "blocked",
            name: "Claude",
            attention: {
              id: "prompt-1",
              complete: true,
              tool: "Bash",
              command: "pnpm test:e2e",
              options: ["Yes", "No"],
              summary: "Claude wants to run a Bash command",
              capturedAt: Date.now(),
            },
          },
        },
      },
    };
    mockStore.blockedSessionCount = 1;
    const answer = vi.fn(async (): Promise<AnswerOutcome> => outcome);
    const unregister = registerPromptAnswer("s1", answer);
    try {
      renderApp();
      fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
      const queue = screen.getByTestId("attention-queue");
      await act(async () => {
        fireEvent.click(within(queue).getByRole("button", { name: /^No/ }));
      });
      expect(answer).toHaveBeenCalledExactlyOnceWith("prompt-1", "2\r");
      expect(toastApi.toast[level]).toHaveBeenCalledOnce();
      expect(toastApi.toast).not.toHaveBeenCalled();
      expect(within(queue).getByRole("button", { name: /Needs you.*Claude/ })).toBeInTheDocument();
      expect(within(queue).getByText("1 of 1")).toBeInTheDocument();
    } finally {
      unregister();
    }
  });

  it("shows the captured prompt context in the Attention Queue", () => {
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
            kind: "agent" as const,
            status: "blocked",
            name: "Claude",
            attention: {
              id: "prompt-1",
              complete: true,
              tool: "Bash",
              command: "pnpm test:e2e",
              options: ["Yes", "No"],
              summary: "Claude wants to run a Bash command",
              capturedAt: Date.now(),
            },
          },
        },
      },
    };
    mockStore.blockedSessionCount = 1;
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    const queue = screen.getByTestId("attention-queue");
    expect(within(queue).getAllByText("Claude wants to run a Bash command").length).toBeGreaterThan(0);
    expect(within(queue).getAllByText("pnpm test:e2e").length).toBeGreaterThan(0);
  });

  it.each([
    ["Review", "diff", "/other"],
    ["Open", undefined, undefined],
  ] as const)("%s on a finished agent takes it off the list and shows its pane", (action, tab, root) => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
        activeSessionId: "s1",
        root: { id: "r", type: "leaf", session: { sessionId: "s1", kind: "agent", status: "idle", scrollbackId: "sb1" } },
      },
    };
    renderApp();
    fireEvent.click(screen.getAllByRole("button", { name: "Home" })[0]);
    const session = makeFinishedSession({ workspaceId: WORKBENCH.id, scrollbackId: "sb1" });
    act(() => {
      if (action === "Review") dashboardApi.props!.onReviewFinished(session, root);
      else dashboardApi.props!.onOpenFinished(session);
    });

    expect(mockStore.clearFinished).toHaveBeenCalledWith([{ workspaceId: WORKBENCH.id, scrollbackId: "sb1" }]);
    expect(mockStore.jumpToSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
    expect(paneFocusApi.focusPaneOnceUncovered).toHaveBeenCalledWith("s1");
    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
    const { layout } = useSettings.getState();
    expect(layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe(tab);
    expect(layout.panelActiveRootByWorkspace[WORKBENCH.id]).toBe(root);
  });

  it("watches the turns for the project checks", () => {
    mockProjectCheckWatcher.mockClear();
    renderApp();
    expect(mockProjectCheckWatcher).toHaveBeenCalled();
  });

  it("opens the defaults of a project to set up its check", () => {
    renderApp();
    fireEvent.click(screen.getAllByRole("button", { name: "Home" })[0]);
    act(() => dashboardApi.props!.onSetUpCheck("p1"));
    expect(projectScreenApi.props).toMatchObject({ projectId: "p1", initialTab: "settings" });
  });

  it("stays on Home when the pane of a finished agent is gone", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.click(screen.getAllByRole("button", { name: "Home" })[0]);
    mockStore.jumpToSession.mockClear();
    const gone = makeFinishedSession({ workspaceId: WORKBENCH.id, scrollbackId: "gone" });
    act(() => dashboardApi.props!.onOpenFinished(gone));
    act(() => dashboardApi.props!.onReviewFinished(gone));
    expect(mockStore.jumpToSession).not.toHaveBeenCalled();
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
  });

  it("returns from the Dashboard overlay to the workspace view when the jump succeeds", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockStore.blockedSessionCount = 1;
    mockStore.focusNextBlockedSession.mockReturnValue(true);
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();

    fireEvent.keyDown(window, { ctrlKey: true, key: "Enter" });

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("also returns to the workspace view when the single blocked session is already the active one (jump is a no-op)", () => {
    // stepBlockedQueue returns false here — the queue pointer didn't move —
    // but there IS a blocked session to show, so the overlay should still
    // dismiss rather than leave the chip looking like a dead click.
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockStore.blockedSessionCount = 1;
    mockStore.focusNextBlockedSession.mockReturnValue(false);
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));

    fireEvent.keyDown(window, { ctrlKey: true, key: "Enter" });

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("keeps the Dashboard overlay up on Ctrl+Enter when there is no blocked session at all", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockStore.blockedSessionCount = 0;
    mockStore.focusNextBlockedSession.mockReturnValue(false);
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();

    fireEvent.keyDown(window, { ctrlKey: true, key: "Enter" });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
  });

  it("returns from the Dashboard overlay to the workspace view on Ctrl+Shift+Enter (previous blocked session) when the jump succeeds", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockStore.focusPreviousBlockedSession.mockReturnValue(true);
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();

    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "Enter" });

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });
});

describe("header — needs-you pill queue position", () => {
  it("shows the count, not a position, when the active session isn't in the blocked queue", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: undefined } };
    mockStore.blockedSessionCount = 2;
    mockStore.blockedQueue = [
      { workspaceId: "other-ws", sessionId: "s0" },
      { workspaceId: "other-ws", sessionId: "s2" },
    ];
    renderApp();
    expect(screen.getByRole("button", { name: "2 need you" })).toBeInTheDocument();
  });

  it("shows i/n on the header pill when the active session is in the queue, and no separate toolbar pill", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: undefined } };
    mockStore.blockedSessionCount = 4;
    mockStore.blockedQueue = [
      { workspaceId: "other-ws", sessionId: "s0" },
      { workspaceId: WORKBENCH.id, sessionId: "s1" },
      { workspaceId: "other-ws", sessionId: "s2" },
      { workspaceId: "other-ws", sessionId: "s3" },
    ];
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Needs you · 2/4" }));
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "attention" });
    expect(screen.getByTestId("attention-queue")).toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar")).not.toBeInTheDocument();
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

  it("hides RESIZE MODE banner on second Ctrl+Shift+R (toggle off)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(screen.queryByText(/RESIZE MODE/i)).not.toBeInTheDocument();
  });

  it("clears resize mode when navigating to the Dashboard, so it no longer intercepts h/j/k/l", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(screen.getByText(/RESIZE MODE/i)).toBeInTheDocument();

    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });

    expect(screen.queryByText(/RESIZE MODE/i)).not.toBeInTheDocument();
  });

  it("blurs the focused element when navigating to the Dashboard, so keystrokes stop reaching the hidden terminal", () => {
    // The pane tree stays mounted behind the overlay (that's the whole point
    // of this fix) — unlike before, when losing activeId unmounted it and
    // took focus with it. If DOM focus is left sitting in xterm's hidden
    // textarea, typed keystrokes (and Escape, as a PTY interrupt) go to the
    // invisible terminal instead of the Dashboard in front of it.
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const hiddenTerminalInput = document.createElement("textarea");
    document.body.appendChild(hiddenTerminalInput);
    hiddenTerminalInput.focus();
    expect(document.activeElement).toBe(hiddenTerminalInput);

    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));

    expect(document.activeElement).not.toBe(hiddenTerminalInput);
    hiddenTerminalInput.remove();
  });

  it("makes the pane tree inert while the Dashboard overlay is up, so it can't be tabbed or focused back into", () => {
    // A one-shot blur on the transition isn't enough by itself: the pane tree
    // stays mounted and fully tabbable behind the overlay, and anything that
    // calls .focus() on it later (background PTY status events, Tab
    // navigation) would silently hand keyboard focus back to the hidden
    // terminal. inert removes it from the tab order and blocks focus() calls
    // for as long as the overlay is up, not just for the instant it opens.
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByTestId("pane-tree-container")).not.toHaveAttribute("inert");

    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));

    expect(screen.getByTestId("pane-tree-container")).toHaveAttribute("inert");
  });

  it("removes inert from the pane tree when returning from the Dashboard overlay to the workspace view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    expect(screen.getByTestId("pane-tree-container")).toHaveAttribute("inert");

    act(() => { dashboardApi.props?.onClose(); });

    expect(screen.getByTestId("pane-tree-container")).not.toHaveAttribute("inert");
  });

  it("focuses the active pane on Escape while in resize mode", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { ...LAYOUT, activeSessionId: "s1" } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");
  });

  it("focuses the active pane once on launch and not again when the window regains focus", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { ...LAYOUT, activeSessionId: "s1" } };
    renderApp();
    await waitFor(() => expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1"));

    paneFocusApi.focusActivePane.mockClear();
    for (const [callback] of winApi.onFocusChanged.mock.calls as unknown as Array<
      [(event: { payload: boolean }) => void]
    >) {
      act(() => callback({ payload: true }));
    }

    expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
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
    const callsAfterMount = eventApi.listen.mock.calls.length;
    expect(callsAfterMount).toBeGreaterThan(0);
    // Toggle resize mode → App re-renders. Because useConfirm's `confirm` is now
    // referentially stable, the [confirmQuit] effect must not re-register — nor
    // should any other mounted listener (e.g. useUsageWarning's pty-exit
    // subscription via SessionManager's fanout listen).
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "R" });
    expect(eventApi.listen).toHaveBeenCalledTimes(callsAfterMount);
  });
});

describe("app-level aria-live announcer", () => {
  beforeEach(() => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    useAnnouncer.setState({ message: "" });
  });

  it("renders an aria-live=polite region reflecting the announcer store's message", () => {
    renderApp();
    act(() => { useAnnouncer.getState().announce("Session finished"); });
    const region = document.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(region).toHaveTextContent("Session finished");
  });
});

describe("exit toast branching", () => {
  beforeEach(() => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    useNotifications.setState({ events: [] });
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

  it("configures a KeyboardSensor alongside PointerSensor, so a keyboard-only user can operate the pane drag handle (#409)", () => {
    renderApp();
    const sensors = dndApi.sensors as SensorDescriptor<object>[];
    expect(sensors.map((s) => s.sensor)).toEqual(expect.arrayContaining([PointerSensor, KeyboardSensor]));
  });
});

describe("isWorkbenchSpace — keyboard shortcuts", () => {
  it("calls addSession on Ctrl+Shift+T when a workbench space is active", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    await act(async () => {
      fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "T" });
    });
    expect(mockStore.addSession).toHaveBeenCalledWith(WORKBENCH.id, undefined, undefined, undefined);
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

  it("passes the global default launch options to LaunchPopover when the workspace sets none (#407)", () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus", planMode: true } });
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(launchApi.defaults).toEqual({ model: "opus", planMode: true });
  });

  it("lets the workspace's own launch defaults override the global default field-by-field (#407)", () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus", planMode: true } });
    const withDefaultModel = { ...WORKBENCH, launchDefaults: { model: "sonnet" } };
    mockStore.workspaces = [withDefaultModel];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(launchApi.defaults).toEqual({ model: "sonnet", planMode: true });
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

describe("app bootstrap", () => {
  it("calls loadRecentFiles on mount", () => {
    renderApp();
    expect(mockRecentFiles.load).toHaveBeenCalled();
  });
});

describe("workspace pane actions", () => {
  it("shows New terminal/New session/LaunchPopover for the active workspace", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const toolbar = screen.getByTestId("workspace-toolbar");
    expect(within(toolbar).getByRole("button", { name: /New terminal/i })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "New Claude Code session" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Choose the agent for a new session" })).toBeInTheDocument();
    expect(screen.getByTestId("launch-popover")).toBeInTheDocument();
  });

  it("shows the preview pane button", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: "Open browser pane" })).toBeInTheDocument();
  });

  it("clicking the preview pane button opens a preview pane for the active workspace", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: "Open browser pane" }));

    expect(mockStore.openPreviewPane).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("clicking the preview pane button reveals the panel on the preview tab for the active workspace (#403)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: "Open browser pane" }));

    expect(useSettings.getState().layout.panelCollapsedByWorkspace[WORKBENCH.id]).toBe(false);
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("preview");
  });

  it("hides the reorganize panes button when the layout has a single pane", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
        activeSessionId: "s1",
        root: { id: "l1", type: "leaf" as const, session: { sessionId: "s1", kind: "agent" as const, status: "idle" } },
      },
    };
    renderApp();
    expect(screen.queryByRole("button", { name: "Reorganize panes" })).not.toBeInTheDocument();
  });

  it("clicking the reorganize panes button reorganizes the active workspace layout", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = {
      [WORKBENCH.id]: {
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
      },
    };
    renderApp();

    fireEvent.click(screen.getByRole("button", { name: "Reorganize panes" }));

    expect(mockStore.reorganizeLayout).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("shows a workspace settings entry point that opens the workspace context menu (#339)", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    const user = userEvent.setup();
    renderApp();

    await user.click(screen.getByRole("button", { name: "Workspace actions" }));

    expect(await screen.findByText("Rename")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(screen.getByText("Launch defaults…")).toBeInTheDocument();
    expect(screen.getByText("Move to project…")).toBeInTheDocument();
  });

  it("toggles the panel on Ctrl+Shift+B", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: "Show panel" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "B", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("button", { name: "Hide panel" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "B", ctrlKey: true, shiftKey: true });
    expect(screen.getByRole("button", { name: "Show panel" })).toBeInTheDocument();
  });

  it("opens the panel on the Diff tab on Ctrl+Shift+D", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: "Show panel" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "D", ctrlKey: true, shiftKey: true });

    expect(screen.getByRole("button", { name: "Hide panel" })).toBeInTheDocument();
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("diff");
  });

  it("opens the panel on the Files tab on Ctrl+Shift+X", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    expect(screen.getByRole("button", { name: "Show panel" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "X", ctrlKey: true, shiftKey: true });

    expect(screen.getByRole("button", { name: "Hide panel" })).toBeInTheDocument();
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("files");
  });

  it("shows Start agent/New terminal session in the empty-pane-tree CTA", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: undefined, root: null } };
    renderApp();
    expect(screen.getByText("Start agent")).toBeInTheDocument();
    expect(screen.getByText("New terminal")).toBeInTheDocument();
  });

  it("calls splitPane via a pane's onSplit", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    paneApi.onSplitById["s1"]?.("horizontal");
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
  });

  it("splits via Ctrl+Alt+Shift+ArrowRight", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, altKey: true, shiftKey: true, key: "ArrowRight" });
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
  });

  it("enables CommandPalette session actions when a workspace is active and has a focused session", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    expect(commandPaletteApi.props?.sessionActionsEnabled).toBe(true);
    expect(commandPaletteApi.props?.hasFocusedSession).toBe(true);
  });

  it("wires CommandPalette session actions to the same store actions as the header buttons", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    commandPaletteApi.props?.onNewTerminalSession();
    expect(mockStore.addTerminalSession).toHaveBeenCalledWith(WORKBENCH.id);
    act(() => {
      commandPaletteApi.props?.onNewAgentSession("opencode");
    });
    await waitFor(() => expect(mockStore.addSession).toHaveBeenCalledWith(WORKBENCH.id, undefined, undefined, "opencode"));
    commandPaletteApi.props?.onSplitHorizontal();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "agent");
    commandPaletteApi.props?.onSplitVertical();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "vertical", "agent");
    commandPaletteApi.props?.onSplitHorizontalTerminal();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "horizontal", "terminal");
    commandPaletteApi.props?.onSplitVerticalTerminal();
    expect(mockStore.splitPane).toHaveBeenCalledWith(WORKBENCH.id, "s1", "vertical", "terminal");
    commandPaletteApi.props?.onCloseFocusedPane();
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
  });

  it("wires CommandPalette's blocked-queue props to the store", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    mockStore.blockedSessionCount = 3;
    renderApp();
    expect(commandPaletteApi.props?.blockedSessionCount).toBe(3);
    commandPaletteApi.props?.onGoToNextBlocked();
    expect(mockStore.focusNextBlockedSession).toHaveBeenCalledTimes(1);
    expect(mockStore.focusPreviousBlockedSession).not.toHaveBeenCalled();
  });

  it("surfaces the changed-file summary and opens the diff panel", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    useWorkspaceGitSummary.setState({ byWorkspace: { [WORKBENCH.id]: { files: 2, added: 12, removed: 3, entries: [] } } });
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: /2 changes/i }));
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("diff");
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

describe("close-focused-pane shortcut (Ctrl+Shift+W)", () => {
  it("closes the focused pane immediately when idle, no dialog", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "W" });
    expect(mockStore.closeSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("prompts for confirmation and does not close until confirmed, when the focused session is working", async () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "W" });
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
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "W" });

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
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "W" });
    expect(mockStore.closeSession).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("only recent workspaces' pane trees are mounted", () => {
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

  const openInTurn = (count: number) => {
    const all = Array.from({ length: count }, (_, i) => ({ ...WORKBENCH, id: `ws-${i}`, name: `WB ${i}` }));
    mockStore.workspaces = all;
    mockStore.layouts = Object.fromEntries(
      all.map((ws, i) => [
        ws.id,
        { activeSessionId: `s${i}`, root: { id: `r${i}`, type: "leaf" as const, session: { sessionId: `s${i}`, kind: "agent" as const, status: "idle" } } },
      ]),
    );
    mockStore.activeId = all[0].id;
    const view = renderApp();
    const open = (id: string) => {
      mockStore.activeId = id;
      view.rerender(<App />);
    };
    for (const ws of all.slice(1)) open(ws.id);
    return { open, rerender: () => view.rerender(<App />) };
  };
  const pane = (sessionId: string) => document.querySelector(`[data-session-id="${sessionId}"]`);

  it("keeps the same pane mounted, out of reach, while another workspace is active", () => {
    const { open } = openInTurn(1);
    const wsBLayout = { activeSessionId: "sb", root: { id: "rb", type: "leaf" as const, session: { sessionId: "sb", kind: "agent" as const, status: "idle" } } };
    mockStore.workspaces = [...mockStore.workspaces, wsB];
    mockStore.layouts = { ...mockStore.layouts, [wsB.id]: wsBLayout };
    const first = pane("s0");

    open(wsB.id);
    expect(pane("s0")).toBe(first);
    expect(first!.closest("[aria-hidden]")).toHaveAttribute("aria-hidden", "true");
    expect(pane("sb")!.closest("[aria-hidden]")).toHaveAttribute("aria-hidden", "false");

    open("ws-0");
    expect(pane("s0")).toBe(first);
    expect(first!.closest("[aria-hidden]")).toHaveAttribute("aria-hidden", "false");
  });

  it("unmounts the workspace that was active longest ago beyond the limit", () => {
    openInTurn(LIVE_WORKSPACE_LIMIT + 1);
    expect(screen.getAllByTestId("session-pane")).toHaveLength(LIVE_WORKSPACE_LIMIT);
    expect(pane("s0")).toBeNull();
    expect(pane(`s${LIVE_WORKSPACE_LIMIT}`)).not.toBeNull();
  });

  it("unmounts a kept workspace once it is removed", () => {
    const { rerender } = openInTurn(2);
    mockStore.workspaces = mockStore.workspaces.filter((w) => w.id !== "ws-0");
    mockStore.layouts = { "ws-1": mockStore.layouts["ws-1"] };
    rerender();
    expect(pane("s0")).toBeNull();
    expect(pane("s1")).not.toBeNull();
  });

  it("gives the place of a removed workspace to one that is still open", () => {
    const { open } = openInTurn(LIVE_WORKSPACE_LIMIT);
    delete mockStore.layouts["ws-1"];
    mockStore.workspaces = [...mockStore.workspaces.filter((w) => w.id !== "ws-1"), wsB];
    mockStore.layouts[wsB.id] = { activeSessionId: "sb", root: { id: "rb", type: "leaf" as const, session: { sessionId: "sb", kind: "agent" as const, status: "idle" } } };
    open(wsB.id);
    expect(pane("s0")).not.toBeNull();
  });

  it("does not move the kept panes in the document on a switch, which would reset their scroll", () => {
    const { open } = openInTurn(LIVE_WORKSPACE_LIMIT);
    const order = () => screen.getAllByTestId("session-pane").map((el) => el.dataset.sessionId);
    const before = order();
    open("ws-0");
    expect(order()).toEqual(before);
    open("ws-1");
    expect(order()).toEqual(before);
  });

  it("cancels the close question of a workspace that is left", async () => {
    const { open } = openInTurn(2);
    mockStore.layouts["ws-1"] = { activeSessionId: "s1", root: leafRoot("working") };
    open("ws-1");
    act(() => { commandPaletteApi.props?.onCloseFocusedPane(); });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    open("ws-0");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    open("ws-1");
    await act(async () => {});
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockStore.closeSession).not.toHaveBeenCalled();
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
    expect(header?.querySelector('button[aria-label="Minimize"]')).not.toBeNull();
    expect(header?.querySelector('button[aria-label="Maximize"]')).not.toBeNull();
    expect(header?.querySelector('button[aria-label="Close"]')).not.toBeNull();
  });

  it("places WindowControls after the keyboard-shortcuts help button in DOM order", () => {
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const buttonLabels = Array.from(header.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"));
    const helpIdx = buttonLabels.indexOf("Keyboard shortcuts");
    const minimizeIdx = buttonLabels.indexOf("Minimize");
    expect(helpIdx).toBeGreaterThanOrEqual(0);
    expect(minimizeIdx).toBeGreaterThan(helpIdx);
  });

  it("orders the right cluster: blocked chip > notifications > settings > help > window controls (#275)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.blockedSessionCount = 2;
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const buttons = Array.from(header.querySelectorAll("button"));
    const blockedIdx = buttons.findIndex((b) => (b.textContent ?? "").includes("need"));
    const labels = buttons.map((b) => b.getAttribute("aria-label"));
    const notificationsIdx = labels.indexOf("Notifications");
    const settingsIdx = labels.indexOf("Settings");
    const helpIdx = labels.indexOf("Keyboard shortcuts");
    const minimizeIdx = labels.indexOf("Minimize");
    expect(blockedIdx).toBeGreaterThanOrEqual(0);
    expect(notificationsIdx).toBeGreaterThan(blockedIdx);
    expect(settingsIdx).toBeGreaterThan(notificationsIdx);
    expect(helpIdx).toBeGreaterThan(settingsIdx);
    expect(minimizeIdx).toBeGreaterThan(helpIdx);
  });

  it("no longer renders ImportWorkspaceButton or a standalone version chip in the header", () => {
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    expect(within(header).queryByRole("button", { name: "Import workspace" })).not.toBeInTheDocument();
    expect(within(header).queryByRole("button", { name: /^v\d/ })).not.toBeInTheDocument();
  });
});

describe("navbar — Settings and version buttons", () => {
  it("clicking the Settings button opens Settings on the general tab", () => {
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("general");
  });

  it("shows a dot on the Settings gear when the current version hasn't been seen yet", () => {
    useSettings.setState({ lastSeenVersion: "0.0.0-not-current" });
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const settingsButton = within(header).getByRole("button", { name: "Settings" });
    expect(settingsButton.querySelector('span[aria-hidden="true"]')).not.toBeNull();
  });

  it("hides the dot on the Settings gear once the current version has been seen", () => {
    useSettings.setState({ lastSeenVersion: CHANGELOG_ENTRIES[0]?.version });
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const settingsButton = within(header).getByRole("button", { name: "Settings" });
    expect(settingsButton.querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it("clicking the sidebar-collapse toggle in the navbar flips the sidebar between expanded and collapsed", () => {
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    expect(within(header).getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
    fireEvent.click(within(header).getByRole("button", { name: "Collapse sidebar" }));
    expect(within(header).getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("clicking the Dashboard button shows the Dashboard overlay without tearing down the active workspace", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("session-pane")).toHaveAttribute("data-session-id", "s1");
  });

  it("clicking the ATELIER wordmark opens the Dashboard", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
  });

  it("closing the Dashboard returns to the active workspace and focuses its terminal", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    paneFocusApi.focusPaneOnceUncovered.mockClear();

    act(() => { dashboardApi.props?.onClose(); });

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
    expect(paneFocusApi.focusPaneOnceUncovered).toHaveBeenCalledWith("s1");
  });

  it("closing the no-active-workspace Dashboard fallback is a no-op", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    render(<App />);

    act(() => { dashboardApi.props?.onClose(); });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "workspace" });
  });

  it("Back on a Project opened from the Dashboard returns to the Dashboard", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    act(() => { dashboardApi.props?.onOpenProject("p1"); });
    paneFocusApi.focusActivePane.mockClear();

    act(() => { projectScreenApi.props?.onClose(); });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    expect(screen.queryByTestId("project-screen")).not.toBeInTheDocument();
    expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
  });

  it("Back walks the screen history stack", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    act(() => { dashboardApi.props?.onOpenProject("p1"); });
    act(() => { commandPaletteApi.props?.onOpenUsage(); });
    act(() => { usageViewApi.props?.onClose(); });
    expect(screen.getByTestId("project-screen")).toBeInTheDocument();

    act(() => { projectScreenApi.props?.onClose(); });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    act(() => { dashboardApi.props?.onClose(); });
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "workspace" });
  });

  it("Back on a Project opened from the workspace returns to the workspace", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    fireEvent.click(screen.getByText("open-project-p1"));

    act(() => { projectScreenApi.props?.onClose(); });

    expect(useSettings.getState().layout.mainView).toEqual({ kind: "workspace" });
  });

  it("Back on Usage opened from the workspace returns to the workspace and focuses its terminal", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    act(() => { commandPaletteApi.props?.onOpenUsage(); });
    expect(screen.getByTestId("usage-view")).toBeInTheDocument();
    paneFocusApi.focusPaneOnceUncovered.mockClear();

    act(() => { usageViewApi.props?.onClose(); });

    expect(screen.queryByTestId("usage-view")).not.toBeInTheDocument();
    expect(paneFocusApi.focusPaneOnceUncovered).toHaveBeenCalledWith("s1");
  });

  it("finishes the folder shown in the panel, and goes back to its review to commit", () => {
    const workspace = { ...WORKBENCH, folders: [WORKBENCH.folder, "/wt"] };
    mockStore.workspaces = [workspace];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    const { layout } = useSettings.getState();
    useSettings.setState({ layout: { ...layout, panelActiveRootByWorkspace: { [WORKBENCH.id]: "/wt" } } });
    render(<App />);
    act(() => { commandPaletteApi.props?.onFinishWorktree(); });
    expect(screen.getByTestId("finish-view")).toBeInTheDocument();
    expect(finishViewApi.props?.folder).toBe("/wt");

    act(() => { finishViewApi.props?.onOpenReview(); });
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "workspace" });
    expect(useSettings.getState().layout.panelActiveTabByWorkspace[WORKBENCH.id]).toBe("diff");
    expect(useSettings.getState().layout.panelActiveRootByWorkspace[WORKBENCH.id]).toBe("/wt");
  });

  it("Ctrl+Shift+N shows the Dashboard overlay without tearing down the active workspace", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("session-pane")).toHaveAttribute("data-session-id", "s1");
  });

  it("sets the window title to Atelier while the Dashboard overlay is shown", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    winApi.setTitle.mockClear();
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });

    expect(winApi.setTitle).toHaveBeenCalledWith("Home — Atelier");
  });

  it("does not focus the hidden terminal when the command palette closes over the Dashboard overlay", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    paneFocusApi.focusActivePane.mockClear();

    commandPaletteApi.props?.onClose();

    expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
  });

  it("focuses the active terminal when the command palette closes over the workspace view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    paneFocusApi.focusActivePane.mockClear();

    commandPaletteApi.props?.onClose();

    expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");
  });

  it("does not focus the hidden terminal when the shortcuts modal closes over the Dashboard overlay", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    paneFocusApi.focusActivePane.mockClear();

    shortcutsModalApi.props?.onClose();

    expect(paneFocusApi.focusActivePane).not.toHaveBeenCalled();
  });

  it("focuses the active terminal when the shortcuts modal closes over the workspace view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    paneFocusApi.focusActivePane.mockClear();

    shortcutsModalApi.props?.onClose();

    expect(paneFocusApi.focusActivePane).toHaveBeenCalledWith("s1");
  });

  it("dismisses the Dashboard overlay when a workspace is opened via a path that bypasses App (e.g. NotificationCenter's jump-to)", () => {
    // NotificationCenter, CommandPalette's MRU/ghost rows, and
    // ImportWorkspaceButton all call the workspaces store's open() directly
    // rather than through handleOpenWorkspace, so App can't call
    // closeMainView from those call sites — it has to notice open() itself,
    // via the openRequest counter it bumps.
    mockStore.workspaces = [];
    mockStore.activeId = null;
    const { rerender } = render(<App />);
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();

    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.openRequest += 1;
    rerender(<App />);

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("also dismisses the Dashboard overlay when the bypassing open() targets the workspace that's already active", () => {
    // open() bumps openRequest even when its target is already activeId (the
    // common case for a CommandPalette MRU row or a notification about the
    // workspace the user was just in) — activeId itself wouldn't change, so
    // a naive activeId-watching effect would miss exactly this case.
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    const { rerender } = render(<App />);
    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "N" });
    expect(screen.getByTestId("dashboard")).toBeInTheDocument();

    mockStore.openRequest += 1;
    rerender(<App />);

    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("does not show the Dashboard overlay on top of Settings when no workspace is active", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));

    expect(screen.getByTestId("settings-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("does not show the Dashboard overlay on top of Project when no workspace is active", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    render(<App />);
    act(() => { dashboardApi.props?.onOpenProject("proj1"); });

    expect(screen.getByTestId("project-screen")).toHaveAttribute("data-project-id", "proj1");
    expect(screen.queryByTestId("dashboard")).not.toBeInTheDocument();
  });

  it("cold-start: opening a folder from the Dashboard opens the new workspace and adds a session to it", async () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    openFolderWorkspaceApi.openFolderAsWorkspace.mockResolvedValue("new-ws-id");
    render(<App />);

    await act(async () => { dashboardApi.props?.onOpenFolder(); });

    // Regression: the handler must add the session via the addSession store
    // action (which reads fresh state), not a callback that closes over the
    // workspaces array from the render before the workspace was created —
    // that stale closure would silently no-op instead of starting a session.
    expect(mockStore.open).toHaveBeenCalledWith("new-ws-id");
    expect(mockStore.addSession).toHaveBeenCalledWith("new-ws-id", undefined);
    expect(mockStore.open.mock.invocationCallOrder[0]).toBeLessThan(
      mockStore.addSession.mock.invocationCallOrder[0],
    );
  });

  it("the sidebar's New workspace opens the dialog, whose launch opens the workspace and starts a session with its options", () => {
    render(<App />);
    expect(newWorkspaceDialogApi.props?.open).toBe(false);
    act(() => { sidebarApi.props?.onNewWorkspace(); });
    expect(newWorkspaceDialogApi.props?.open).toBe(true);

    act(() => { newWorkspaceDialogApi.props?.onLaunch("new-ws-id", { planMode: true }); });
    expect(mockStore.open).toHaveBeenCalledWith("new-ws-id");
    expect(mockStore.addSession).toHaveBeenCalledWith("new-ws-id", { planMode: true });
  });

  it("cold-start: a cancelled folder picker opens nothing and adds no session", async () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    openFolderWorkspaceApi.openFolderAsWorkspace.mockResolvedValue(undefined);
    render(<App />);

    await act(async () => { dashboardApi.props?.onOpenFolder(); });

    expect(mockStore.open).not.toHaveBeenCalled();
    expect(mockStore.addSession).not.toHaveBeenCalled();
  });

  it("cold-start: shows an error toast and adds no session when the folder-open flow throws", async () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    openFolderWorkspaceApi.openFolderAsWorkspace.mockRejectedValue(new Error("boom"));
    render(<App />);

    await act(async () => { dashboardApi.props?.onOpenFolder(); });

    expect(toastApi.toast.error).toHaveBeenCalledWith("Couldn't open folder");
    expect(mockStore.open).not.toHaveBeenCalled();
    expect(mockStore.addSession).not.toHaveBeenCalled();
  });

  it("cold-start: the Dashboard's Add an SSH host link opens Machines with the Add machine dialog", async () => {
    render(<App />);
    act(() => { dashboardApi.props?.onAddSshHost(); });
    expect(screen.getByTestId("machines-screen")).toBeInTheDocument();
    expect(await screen.findByRole("dialog", { name: "Add machine" })).toBeInTheDocument();
  });

  it("re-clicking the Settings gear while Settings is already open preserves the current tab", () => {
    render(<App />);
    act(() => { commandPaletteApi.props?.onOpenSettings("usage"); });
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("usage");

    // By label, not role+name: the breadcrumb's own "Settings" segment button
    // shares the merged top bar while Settings is open.
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByLabelText("Settings"));

    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("usage");
  });

  it("reopening Settings after closing it returns to the last tab viewed, not General", () => {
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("general");

    act(() => settingsScreenApi.props?.onTabChange("sshHosts"));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("sshHosts");

    act(() => settingsScreenApi.props?.onClose());
    expect(screen.queryByTestId("settings-screen")).not.toBeInTheDocument();

    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("sshHosts");
  });

  it("hides the StatusBar while Settings is open, so it doesn't keep reporting the hidden workspace's session count", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const statusBar = () => screen.getByText("1 session").parentElement!;
    expect(statusBar()).toHaveAttribute("aria-hidden", "false");

    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(statusBar()).toHaveAttribute("aria-hidden", "true");

    act(() => settingsScreenApi.props?.onClose());
    expect(statusBar()).toHaveAttribute("aria-hidden", "false");
  });

  it("hides the StatusBar in the no-active-workspace Dashboard fallback, so it isn't rendered under the Dashboard overlay too", () => {
    render(<App />);
    expect(screen.getByText("0 sessions").parentElement).toHaveAttribute("aria-hidden", "true");
  });

  it("hides the StatusBar while the Dashboard overlay is open via the header button", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    expect(screen.getByText("1 session").parentElement).toHaveAttribute("aria-hidden", "true");
  });

  it("hides the StatusBar while the Project overlay is open", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    fireEvent.click(screen.getByText("open-project-p1"));
    expect(screen.getByText("1 session").parentElement).toHaveAttribute("aria-hidden", "true");
  });

  it("opens the Usage view via the command palette's Usage action", () => {
    render(<App />);
    act(() => { commandPaletteApi.props?.onOpenUsage(); });
    expect(screen.getByTestId("usage-view")).toBeInTheDocument();
  });

  it("marks the Settings header button current only while Settings is open", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const settingsButton = within(header).getByRole("button", { name: "Settings" });
    expect(settingsButton).not.toHaveAttribute("aria-current");

    fireEvent.click(settingsButton);
    expect(settingsButton).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByText("open-project-p1"));
    expect(settingsButton).not.toHaveAttribute("aria-current");
  });

  it("marks the Dashboard header button current only while the Dashboard overlay is open", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const dashboardButton = within(header).getByRole("button", { name: "Home" });
    expect(dashboardButton).not.toHaveAttribute("aria-current");

    fireEvent.click(dashboardButton);
    expect(dashboardButton).toHaveAttribute("aria-current", "true");

    fireEvent.click(screen.getByText("open-project-p1"));
    expect(dashboardButton).not.toHaveAttribute("aria-current");
  });

  it("marks the Dashboard header button current for the no-active-workspace fallback, not just the explicit Dashboard view", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    render(<App />);
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const dashboardButton = within(header).getByRole("button", { name: "Home" });

    expect(screen.getByTestId("dashboard")).toBeInTheDocument();
    expect(dashboardButton).toHaveAttribute("aria-current", "true");
  });

  it("passes isWorkspaceView=true to the Sidebar in the workspace view, false once Settings/Dashboard/a Project screen is open", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("idle") } };
    render(<App />);
    expect(sidebarApi.props?.isWorkspaceView).toBe(true);

    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(sidebarApi.props?.isWorkspaceView).toBe(false);

    fireEvent.click(screen.getByText("open-project-p1"));
    expect(sidebarApi.props?.isWorkspaceView).toBe(false);

    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    expect(sidebarApi.props?.isWorkspaceView).toBe(false);
  });

  it("opens the workspace comparison view from the command palette", () => {
    mockStore.workspaces = [WORKBENCH, { ...WORKBENCH, id: "ws2", name: "Other" }];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT, ws2: LAYOUT };
    renderApp();
    act(() => { commandPaletteApi.props?.onOpenCompare(); });
    expect(useSettings.getState().layout.mainView.kind).toBe("compare");
    expect(screen.getByTestId("workspace-compare")).toBeInTheDocument();
  });

  it("compares the two workspaces that Home names", () => {
    mockStore.workspaces = [WORKBENCH, { ...WORKBENCH, id: "ws2", name: "Two" }, { ...WORKBENCH, id: "ws3", name: "Three" }];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Home" }));
    act(() => dashboardApi.props?.onCompare("ws2", "ws3", "abc"));
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "compare", leftWorkspaceId: "ws2", rightWorkspaceId: "ws3", base: "abc" });
    expect(screen.getByText("Changes since the commit both branches share")).toBeInTheDocument();
  });

  it.each(["Left", "Right"])("drops the shared commit of the pair, and stays on Branch, when another %s workspace is picked", (side) => {
    mockStore.workspaces = [WORKBENCH, { ...WORKBENCH, id: "ws2", name: "Two" }, { ...WORKBENCH, id: "ws3", name: "Three" }];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Home" }));
    act(() => dashboardApi.props?.onCompare("ws2", "ws3", "abc"));
    fireEvent.change(screen.getByRole("combobox", { name: `${side} workspace` }), { target: { value: WORKBENCH.id } });
    expect(useSettings.getState().layout.mainView).toMatchObject({ kind: "compare", base: undefined });
    expect(screen.getByText("Changes since the commit both branches share")).toBeInTheDocument();
  });

  it("sends a confirmed approval keystroke to the blocked pane", async () => {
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
            kind: "agent" as const,
            status: "blocked",
            name: "Claude",
            attention: {
              id: "prompt-1",
              complete: true,
              tool: "Bash",
              command: "pnpm test",
              options: ["Yes", "No"],
              summary: "Run tests?",
              capturedAt: Date.now(),
            },
          },
        },
      },
    };
    mockStore.blockedSessionCount = 1;
    const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
    const unregister = registerPromptAnswer("s1", answer);
    renderApp();
    fireEvent.click(screen.getByRole("button", { name: "1 needs you" }));
    const queue = screen.getByTestId("attention-queue");
    fireEvent.click(within(queue).getByRole("button", { name: /^Yes/ }));
    fireEvent.click(within(queue).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith("prompt-1", "1\r"));
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "attention" });
    unregister();
  });

  describe("Attention Queue selection", () => {
    const setBlocked = (...ids: string[]) => {
      mockStore.layouts = Object.fromEntries(
        ids.map((id) => [
          id,
          {
            activeSessionId: id,
            root: {
              id: `leaf-${id}`,
              type: "leaf" as const,
              session: {
                sessionId: id,
                kind: "agent" as const,
                status: "blocked",
                name: id,
                attention: {
                  id: `prompt-${id}`, complete: true, tool: id.startsWith("e") ? "Edit" : "Bash", command: `run ${id}`, options: ["Yes", "No"],
                  summary: `Run ${id}?`, capturedAt: { a: 1000, b: 2000, e: 2500, c: 3000 }[id],
                },
              },
            },
          },
        ]),
      );
    };

    const watchAnswers = (...ids: string[]) => {
      const answers = Object.fromEntries(ids.map((id) => [id, vi.fn(async (): Promise<AnswerOutcome> => "sent")]));
      const stops = ids.map((id) => registerPromptAnswer(id, answers[id]));
      return { answers, stop: () => stops.forEach((run) => run()) };
    };

    beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
    afterEach(() => void vi.useRealTimers());

    it("stays on the agent shown when a filter is on and an older request arrives", async () => {
      mockStore.workspaces = ["a", "b", "e", "c"].map((id) => ({ ...WORKBENCH, id, name: id }));
      mockStore.activeId = "b";
      mockStore.blockedSessionCount = 3;
      setBlocked("b", "e", "c");
      const { answers, stop } = watchAnswers("a", "b", "e", "c");
      const { rerender } = renderApp();
      fireEvent.click(screen.getByRole("button", { name: "3 need you" }));
      fireEvent.click(within(screen.getByTestId("attention-queue")).getByRole("button", { name: /^Bash/ }));
      answers.b.mockImplementation(async () => {
        setBlocked("e", "c");
        return "sent";
      });
      await act(async () => void fireEvent.keyDown(document.body, { key: "d" }));
      expect(answers.b).toHaveBeenCalledOnce();
      rerender(<App />);

      setBlocked("a", "e", "c");
      rerender(<App />);
      vi.advanceTimersByTime(500);
      await act(async () => void fireEvent.keyDown(document.body, { key: "d" }));
      expect(answers.c).toHaveBeenCalledOnce();
      expect(answers.a).not.toHaveBeenCalled();
      expect(answers.e).not.toHaveBeenCalled();
      stop();
    });

    const openQueue = (...ids: string[]) => {
      mockStore.workspaces = ["a", "b", "c"].map((id) => ({ ...WORKBENCH, id, name: id }));
      mockStore.activeId = "a";
      mockStore.blockedSessionCount = ids.length;
      setBlocked(...ids);
      const { rerender } = renderApp();
      fireEvent.click(screen.getByRole("button", { name: `${ids.length} need you` }));
      return (...next: string[]) => {
        setBlocked(...next);
        rerender(<App />);
        vi.advanceTimersByTime(500);
      };
    };
    const press = (key: string) => act(async () => void fireEvent.keyDown(document.body, { key }));

    it("stays on the row it moved to when the selected session leaves by itself", async () => {
      const { answers, stop } = watchAnswers("a", "c");
      const show = openQueue("b", "c");
      show("c");
      show("a", "c");
      await press("d");
      expect(answers.c).toHaveBeenCalledOnce();
      expect(answers.a).not.toHaveBeenCalled();
      stop();
    });

    it("opens on the oldest request when its snooze ran out since the last tick", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      try {
        const { answers, stop } = watchAnswers("a", "b");
        useAttentionSnooze.setState({ snoozedUntil: { "a:a": 1_001_000 }, snoozedCapturedAt: { "a:a": 1000 } });
        mockStore.workspaces = ["a", "b"].map((id) => ({ ...WORKBENCH, id, name: id }));
        mockStore.activeId = "a";
        mockStore.blockedSessionCount = 2;
        setBlocked("a", "b");
        renderApp();
        now.mockReturnValue(1_002_000);
        fireEvent.click(screen.getByRole("button", { name: "2 need you" }));
        await press("d");
        expect(answers.a).toHaveBeenCalledOnce();
        expect(answers.b).not.toHaveBeenCalled();
        stop();
      } finally {
        now.mockRestore();
      }
    });

    it.each([
      ["is snoozed", 9_000_000],
      ["came back from a snooze since the last tick", 1_001_000],
    ])("opens on the agent answered from Home when it %s", async (_, until) => {
      const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const { answers, stop } = watchAnswers("a", "b");
      try {
        useAttentionSnooze.setState({
          snoozedUntil: { "a:a": 1_001_000, "b:b": until },
          snoozedCapturedAt: { "a:a": 1000, "b:b": 2000 },
        });
        mockStore.workspaces = ["a", "b"].map((id) => ({ ...WORKBENCH, id, name: id }));
        mockStore.activeId = "a";
        setBlocked("a", "b");
        renderApp();
        fireEvent.click(screen.getAllByRole("button", { name: "Home" })[0]);
        now.mockReturnValue(1_002_000);
        act(() => dashboardApi.props!.onAnswerSession("b", "b"));
        await press("d");
        expect(answers.b).toHaveBeenCalledOnce();
        expect(answers.a).not.toHaveBeenCalled();
        vi.advanceTimersByTime(500);
        await press("d");
        expect(answers.a).toHaveBeenCalledOnce();
      } finally {
        stop();
        now.mockRestore();
      }
    });

    it("goes back to the row above after the last one is answered", async () => {
      const { answers, stop } = watchAnswers("a", "b", "c");
      const show = openQueue("a", "b", "c");
      await press("k");
      vi.advanceTimersByTime(500);
      await press("d");
      expect(answers.c).toHaveBeenCalledOnce();
      show("a", "b");
      await press("d");
      expect(answers.b).toHaveBeenCalledOnce();
      expect(answers.a).not.toHaveBeenCalled();
      stop();
    });

    it("keeps a row picked while an answer is on its way", async () => {
      const { answers, stop } = watchAnswers("a", "b", "c");
      let settle = (_: AnswerOutcome) => {};
      answers.a.mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
      const show = openQueue("a", "b", "c");
      await press("d");
      await press("k");
      await act(async () => settle("sent"));
      show("b", "c");
      await press("d");
      expect(answers.c).toHaveBeenCalledOnce();
      expect(answers.b).not.toHaveBeenCalled();
      stop();
    });

    it("follows its session when the list changes, and moves on by one after an answer", async () => {
      mockStore.workspaces = ["a", "b", "c"].map((id) => ({ ...WORKBENCH, id, name: id }));
      mockStore.activeId = "a";
      mockStore.blockedSessionCount = 3;
      setBlocked("a", "b", "c");
      const { answers, stop } = watchAnswers("a", "b", "c");
      const { rerender } = renderApp();
      fireEvent.click(screen.getByRole("button", { name: "3 need you" }));
      fireEvent.keyDown(document.body, { key: "j" });

      setBlocked("b", "c");
      rerender(<App />);
      vi.advanceTimersByTime(500);
      answers.b.mockImplementation(async () => {
        setBlocked("c");
        return "sent";
      });
      await act(async () => void fireEvent.keyDown(document.body, { key: "d" }));
      expect(answers.b).toHaveBeenCalledWith("prompt-b", "2\r");
      expect(answers.c).not.toHaveBeenCalled();

      setBlocked("a", "c");
      rerender(<App />);
      await act(async () => void fireEvent.keyDown(document.body, { key: "d" }));
      expect(answers.c).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      await act(async () => void fireEvent.keyDown(document.body, { key: "d" }));
      expect(answers.c).toHaveBeenCalledWith("prompt-c", "2\r");
      expect(answers.a).not.toHaveBeenCalled();
      stop();
    });
  });

  it("opens the Machines view from the command palette", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    act(() => { commandPaletteApi.props?.onOpenMachines(); });
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "machines" });
    expect(screen.getByTestId("machines-screen")).toBeInTheDocument();
  });

  it("opens a sidebar session in the workspace view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    act(() => {
      sidebarApi.props?.onOpenSession?.(WORKBENCH.id, "s1");
    });
    expect(mockStore.jumpToSession).toHaveBeenCalledWith(WORKBENCH.id, "s1");
    expect(useSettings.getState().layout.mainView).toEqual({ kind: "workspace" });
  });

  it("passes the open project's id to the Sidebar only while its screen is showing", () => {
    render(<App />);
    expect(sidebarApi.props?.activeProjectId).toBeUndefined();

    fireEvent.click(screen.getByText("open-project-p1"));
    expect(sidebarApi.props?.activeProjectId).toBe("p1");

    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    expect(sidebarApi.props?.activeProjectId).toBeUndefined();
  });
});

describe("toolbar breadcrumb", () => {
  it("shows Dashboard while the Dashboard overlay is up, not the workspace behind it", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Home" }));
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("Home")).toBeInTheDocument();
    expect(within(breadcrumb).queryByText("My WB")).not.toBeInTheDocument();
  });

  it("shows Dashboard for the no-active-workspace fallback too, so the header Dashboard button changes nothing there", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    renderApp();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("Home")).toBeInTheDocument();
  });

  it("renders the breadcrumb and workspace toolbar inside the single title bar, centred in its own drag region (#528)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    expect(within(header).getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(within(header).getByTestId("workspace-toolbar")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).closest("[data-tauri-drag-region]")).not.toBe(header);
  });

  it("renders the title bar with no workspace toolbar, and just the Dashboard crumb, when no workspace is active (#528)", () => {
    mockStore.workspaces = [];
    mockStore.activeId = null;
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    expect(within(header).queryByTestId("workspace-toolbar")).not.toBeInTheDocument();
    const breadcrumb = within(header).getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb).toHaveTextContent(/^Home$/);
    expect(within(header).getByRole("button", { name: "Settings" })).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("makes the whole breadcrumb area a deep drag region (#528)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb.closest("[data-tauri-drag-region]")?.getAttribute("data-tauri-drag-region")).toBe("deep");
  });

  it("renders Settings in the main-view overlay with the window controls still visible (#528)", () => {
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByLabelText("Settings"));
    expect(screen.getByTestId("settings-screen").parentElement).toHaveClass("absolute", "inset-0");
    expect(within(header).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("folds the workspace toolbar buttons into Workspace actions in a narrow window, keeping the pill and window controls (#528)", async () => {
    elementWidthApi.width = 700;
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    mockStore.blockedSessionCount = 2;
    const user = userEvent.setup();
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    const toolbar = within(header).getByTestId("workspace-toolbar");
    expect(within(toolbar).queryByRole("button", { name: "New terminal" })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole("button", { name: "Open browser pane" })).not.toBeInTheDocument();
    expect(within(header).getByText(/need/i)).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Close" })).toBeInTheDocument();

    await user.click(within(toolbar).getByRole("button", { name: "Workspace actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "New terminal" }));
    expect(mockStore.addTerminalSession).toHaveBeenCalledWith(WORKBENCH.id);
  });

  it("folds New workspace into Workspace actions in a narrow window", async () => {
    elementWidthApi.width = 700;
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    const user = userEvent.setup();
    renderApp();
    const toolbar = screen.getByTestId("workspace-toolbar");
    expect(within(toolbar).queryByRole("button", { name: "New workspace" })).not.toBeInTheDocument();
    await user.click(within(toolbar).getByRole("button", { name: "Workspace actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "New workspace" }));
    expect(newWorkspaceDialogApi.props?.open).toBe(true);
  });

  it("shows the workspace toolbar buttons inline when the window is wide (#528)", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const toolbar = screen.getByTestId("workspace-toolbar");
    expect(within(toolbar).getByRole("button", { name: "New terminal" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Open browser pane" })).toBeInTheDocument();
  });

  it("shows Workspace > Session and the host chip in workspace view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("My WB")).toBeInTheDocument();
    expect(within(breadcrumb).getByText("#01")).toBeInTheDocument();
    expect(screen.getByText("local")).toBeInTheDocument();
    expect(screen.getByTestId("workspace-toolbar")).toBeInTheDocument();
  });

  it("hides the workspace toolbar and host chip, and shows Settings > General, once Settings is open", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: LAYOUT };
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(screen.queryByTestId("workspace-toolbar")).not.toBeInTheDocument();
    expect(screen.queryByText("local")).not.toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    // A short project > Settings > General trail stays fully visible.
    expect(within(breadcrumb).getByText("My WB")).toBeInTheDocument();
    expect(within(breadcrumb).getByText("Settings")).toBeInTheDocument();
    expect(within(breadcrumb).getByText("General")).toBeInTheDocument();
  });

  it("clicking the Settings breadcrumb segment resets to the General tab and persists it as the last-viewed tab", () => {
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    act(() => settingsScreenApi.props?.onTabChange("sshHosts"));

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    fireEvent.click(within(breadcrumb).getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("general");

    act(() => settingsScreenApi.props?.onClose());
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    expect(screen.getByTestId("settings-screen").getAttribute("data-active-tab")).toBe("general");
  });

  it("shows just Settings > General with no leading segment when no workspace was ever active", () => {
    renderApp();
    const header = document.querySelector<HTMLElement>("header[data-tauri-drag-region]")!;
    fireEvent.click(within(header).getByRole("button", { name: "Settings" }));
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("Settings")).toBeInTheDocument();
    expect(within(breadcrumb).getByText("General")).toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar")).not.toBeInTheDocument();
  });

  it("shows the project breadcrumb with the workspace toolbar and host chip hidden, in project view", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    fireEvent.click(screen.getByText("open-project-p1"));
    expect(screen.getByTestId("project-screen").getAttribute("data-project-id")).toBe("p1");
    expect(screen.queryByTestId("workspace-toolbar")).not.toBeInTheDocument();
    expect(screen.queryByText("local")).not.toBeInTheDocument();
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getByText("Project")).toBeInTheDocument();
  });

  it("focuses the active terminal when the project screen closes", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    fireEvent.click(screen.getByText("open-project-p1"));
    paneFocusApi.focusPaneOnceUncovered.mockClear();

    act(() => {
      projectScreenApi.props?.onClose();
    });

    expect(paneFocusApi.focusPaneOnceUncovered).toHaveBeenCalledWith("s1");
    expect(screen.queryByTestId("project-screen")).not.toBeInTheDocument();
  });
});

describe("status bar — active account and model", () => {
  it("shows no identity chip and no model when nothing is set", () => {
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    expect(screen.queryByText(/@local/)).not.toBeInTheDocument();
    expect(screen.queryByText(/model:/)).not.toBeInTheDocument();
  });

  it("shows the workspace's launch default model when the focused pane has no override", async () => {
    const withDefaultModel = { ...WORKBENCH, launchDefaults: { model: "opus" } };
    mockStore.workspaces = [withDefaultModel];
    mockStore.activeId = withDefaultModel.id;
    mockStore.layouts = { [withDefaultModel.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    expect(await screen.findByText("model: opus")).toBeInTheDocument();
  });

  it("shows the global default model when neither the workspace nor the pane sets one (#407)", async () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus" } });
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    expect(await screen.findByText("model: opus")).toBeInTheDocument();
  });

  it("lets the workspace's launch default override the global default (#407)", async () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus" } });
    const withDefaultModel = { ...WORKBENCH, launchDefaults: { model: "sonnet" } };
    mockStore.workspaces = [withDefaultModel];
    mockStore.activeId = withDefaultModel.id;
    mockStore.layouts = { [withDefaultModel.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    expect(await screen.findByText("model: sonnet")).toBeInTheDocument();
  });

  it("prefers the focused pane's own resolved model over the workspace default", async () => {
    const withDefaultModel = { ...WORKBENCH, launchDefaults: { model: "opus" } };
    const overriddenLeaf = {
      id: "r",
      type: "leaf" as const,
      session: { sessionId: "s1", kind: "agent" as const, status: "working", launchOptions: { model: "sonnet" } },
    };
    mockStore.workspaces = [withDefaultModel];
    mockStore.activeId = withDefaultModel.id;
    mockStore.layouts = { [withDefaultModel.id]: { activeSessionId: "s1", root: overriddenLeaf } };
    renderApp();
    expect(await screen.findByText("model: sonnet")).toBeInTheDocument();
  });

  it("shows the focused pane's Claude account as an account@host identity chip", async () => {
    mockClaudeAccounts.profiles = [{ id: "p-1", label: "Work", configDir: "C:\\claude-work" }];
    const root = { ...leafRoot("working"), session: { ...leafRoot("working").session, claudeSessionId: "cs-1", launchOptions: { accountId: "p-1" } } };
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root } };
    renderApp();
    expect(await screen.findByText("Work@local")).toBeInTheDocument();
  });

  it("shows no identity chip for a pane on the host default account", () => {
    mockClaudeAccounts.profiles = [{ id: "p-1", label: "Work", configDir: "C:\\claude-work" }];
    mockStore.workspaces = [WORKBENCH];
    mockStore.activeId = WORKBENCH.id;
    mockStore.layouts = { [WORKBENCH.id]: { activeSessionId: "s1", root: leafRoot("working") } };
    renderApp();
    expect(screen.queryByText("Work@local")).not.toBeInTheDocument();
  });
});
