import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, act, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { useSettings } from "@/store/settings";
import { decodeRemoteScript } from "@/test/decodeRemoteScript";
import React from "react";

// DiffPanel's file/hunk lists are virtualized (@tanstack/react-virtual), which
// renders nothing in jsdom's 0x0 layout — mock it to render every item, same
// as DiffPanel.test.tsx and FileExplorer.test.tsx do.
vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

// ---------------------------------------------------------------------------
// Hoisted mock state
// ---------------------------------------------------------------------------
const {
  mockWorkspaces,
  mockUpdateLaunchDefaults,
  mockOpenFile,
  mockLayouts,
  mockLastFocusedTerminalPane,
  mockInvoke,
  mockOpenPreviewPane,
  mockPreviewUrls,
  mockPreviewDetections,
  mockEnvEditRequest,
  mockViewSkills,
  mockLoadSkillContent,
} = vi.hoisted(() => ({
  mockWorkspaces: {
    current: [] as { id: string; launchDefaults?: { model?: string; accountId?: string }; env?: Record<string, string>; projectId?: string }[],
  },
  mockUpdateLaunchDefaults: vi.fn(),
  mockOpenFile: vi.fn(),
  mockLayouts: { current: {} as Record<string, { root: unknown; activeSessionId?: string }> },
  mockLastFocusedTerminalPane: { current: {} as Record<string, string> },
  mockInvoke: vi.fn().mockResolvedValue([]),
  mockOpenPreviewPane: vi.fn(),
  mockPreviewUrls: { current: {} as Record<string, string | null> },
  mockPreviewDetections: { current: {} as Record<string, string> },
  mockEnvEditRequest: { current: {} as Record<string, number> },
  mockViewSkills: vi.fn(),
  mockLoadSkillContent: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------
const { gitChangedListener } = vi.hoisted(() => ({
  gitChangedListener: { current: null as ((event: { payload: string }) => void) | null },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, cb: (event: { payload: string }) => void) => {
    if (event === "git-changed") gitChangedListener.current = cb;
    return Promise.resolve(() => {});
  }),
}));
const { mockOpenPath, mockRevealItemInDir } = vi.hoisted(() => ({
  mockOpenPath: vi.fn(),
  mockRevealItemInDir: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: mockOpenPath, revealItemInDir: mockRevealItemInDir }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

vi.mock("@/store/workspaces", () => {
  const state = () => ({
    workspaces: mockWorkspaces.current,
    layouts: mockLayouts.current,
    lastFocusedTerminalPane: mockLastFocusedTerminalPane.current,
    openFile: mockOpenFile,
    previewUrls: mockPreviewUrls.current,
    previewDetections: mockPreviewDetections.current,
    envEditRequest: mockEnvEditRequest.current,
    openPreviewPane: mockOpenPreviewPane,
    updateLaunchDefaults: mockUpdateLaunchDefaults,
  });
  return {
    useWorkspaces: Object.assign((sel: (s: ReturnType<typeof state>) => unknown) => sel(state()), {
      getState: state,
    }),
    TERMINAL_PANE_KINDS: new Set(["agent", "terminal", "script"]),
  };
});

const mockSkillRows = [
  { name: "pdf-tools", description: "PDF", user: undefined, project: { present: true, hash: "h2" }, badge: "local" as const },
  { name: "evil\nrm -rf /", description: "Malicious", user: undefined, project: { present: true, hash: "h3" }, badge: "local" as const },
  {
    name: "capture-note",
    description: "Save a note",
    user: undefined,
    project: undefined,
    plugin: { present: true, hash: "h4", plugin: "obsidian-tools", source: "obsidian-tools (dark-tools)" },
    badge: "plugin" as const,
  },
];

vi.mock("@/store/skills", () => ({
  useSkills: (sel: (s: unknown) => unknown) =>
    sel({
      rows: mockSkillRows,
      status: "idle",
      content: {},
      view: mockViewSkills,
      refresh: vi.fn(),
      loadContent: mockLoadSkillContent,
    }),
  skillContentKey: (name: string, scope: string, folder: string, remoteHost: string | null) =>
    `${scope}|${folder}|${remoteHost ?? ""}|${name}`,
}));

const { mockAddRecentFile } = vi.hoisted(() => ({ mockAddRecentFile: vi.fn() }));

vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: unknown) => unknown) =>
    sel({ files: {}, add: mockAddRecentFile }),
}));

const { capturedFileExplorerProps } = vi.hoisted(() => ({
  capturedFileExplorerProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/FileExplorer", () => ({
  FileExplorer: (props: Record<string, unknown>) => {
    capturedFileExplorerProps.current = props;
    return <div data-testid="file-explorer" />;
  },
}));

vi.mock("@/components/organisms/SkillList", () => ({
  SkillList: ({ rows, onSelect }: { rows: { name: string }[]; onSelect: (name: string) => void }) => (
    <>
      {rows.map((r, i) => (
        <button key={r.name} type="button" data-testid={`select-skill-${i}`} onClick={() => onSelect(r.name)} />
      ))}
    </>
  ),
}));

const { capturedSkillDetailProps } = vi.hoisted(() => ({
  capturedSkillDetailProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/SkillDetail", () => ({
  SkillDetail: (props: Record<string, unknown>) => {
    capturedSkillDetailProps.current = props;
    return <div data-testid="skill-detail" />;
  },
}));

const { capturedPreviewPaneBodyProps } = vi.hoisted(() => ({
  capturedPreviewPaneBodyProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/PreviewPaneBody", () => ({
  PreviewPaneBody: (props: Record<string, unknown>) => {
    capturedPreviewPaneBodyProps.current = props;
    return <input aria-label="Browser URL" defaultValue="" />;
  },
}));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { capturedRunPanelProps } = vi.hoisted(() => ({
  capturedRunPanelProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/WorkspaceConfigPanel", () => ({
  WorkspaceConfigPanel: (props: Record<string, unknown>) => {
    capturedRunPanelProps.current = props;
    return <div data-testid="atelier-run-panel" />;
  },
}));

const { capturedAccountPickerProps } = vi.hoisted(() => ({
  capturedAccountPickerProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/molecules/AccountPicker", () => ({
  AccountPicker: (props: Record<string, unknown>) => {
    capturedAccountPickerProps.current = props;
    return <div data-testid="account-picker" />;
  },
}));

vi.mock("@/components/molecules/ToolSection", () => ({
  ToolSection: ({
    label,
    onToggle,
    children,
  }: { label: string; onToggle: () => void; children: React.ReactNode }) => (
    <div>
      <button type="button" onClick={onToggle}>
        {label}
      </button>
      {children}
    </div>
  ),
}));

vi.mock("@/components/atoms/ToolItem", () => ({
  ToolItem: ({ label }: { label: string }) => <div>{label}</div>,
}));

vi.mock("@/components/atoms/JetBrainsIcon", () => ({
  JetBrainsIcon: () => <svg />,
}));

vi.mock("@/components/atoms/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mockToastError, success: vi.fn() } }));

const {
  mockReadGitDiff,
  mockReadRemoteGitDiff,
  mockStageGitFile,
  mockUnstageGitFile,
  mockStageRemoteGitFile,
  mockUnstageRemoteGitFile,
  mockCommitGitChanges,
  mockCommitRemoteGitChanges,
  mockStageAllGitChanges,
  mockUnstageAllGitChanges,
  mockDiscardGitFile,
} = vi.hoisted(() => ({
  mockReadGitDiff: vi.fn().mockResolvedValue([]),
  mockReadRemoteGitDiff: vi.fn().mockResolvedValue([]),
  mockStageGitFile: vi.fn().mockResolvedValue(undefined),
  mockUnstageGitFile: vi.fn().mockResolvedValue(undefined),
  mockStageRemoteGitFile: vi.fn().mockResolvedValue(undefined),
  mockUnstageRemoteGitFile: vi.fn().mockResolvedValue(undefined),
  mockCommitGitChanges: vi.fn().mockResolvedValue(undefined),
  mockCommitRemoteGitChanges: vi.fn().mockResolvedValue(undefined),
  mockStageAllGitChanges: vi.fn().mockResolvedValue(undefined),
  mockUnstageAllGitChanges: vi.fn().mockResolvedValue(undefined),
  mockDiscardGitFile: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/gitDiff", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/gitDiff")>();
  return {
    ...actual,
    readGitDiff: mockReadGitDiff,
    readRemoteGitDiff: mockReadRemoteGitDiff,
    stageGitFile: mockStageGitFile,
    unstageGitFile: mockUnstageGitFile,
    stageRemoteGitFile: mockStageRemoteGitFile,
    unstageRemoteGitFile: mockUnstageRemoteGitFile,
    commitGitChanges: mockCommitGitChanges,
    commitRemoteGitChanges: mockCommitRemoteGitChanges,
    stageAllGitChanges: mockStageAllGitChanges,
    unstageAllGitChanges: mockUnstageAllGitChanges,
    discardGitFile: mockDiscardGitFile,
  };
});

// ---------------------------------------------------------------------------
// Component under test (imported after mocks)
// ---------------------------------------------------------------------------
import { WorkspacePanel } from "./WorkspacePanel";

// ---------------------------------------------------------------------------
// Default props and helpers
// ---------------------------------------------------------------------------
const DEFAULT_PROPS = {
  workspaceId: "ws-1",
  folder: "/home/user/project",
  width: 600,
  onRunScript: vi.fn(),
  onRunLog: vi.fn(),
};

function renderPanel(propsOverride: Partial<React.ComponentProps<typeof WorkspacePanel>> = {}) {
  return render(<WorkspacePanel {...DEFAULT_PROPS} {...propsOverride} />);
}

beforeEach(() => {
  mockWorkspaces.current = [{ id: "ws-1" }];
  DEFAULT_PROPS.onRunScript.mockClear();
  DEFAULT_PROPS.onRunLog.mockClear();
  capturedRunPanelProps.current = null;
  capturedAccountPickerProps.current = null;
  capturedPreviewPaneBodyProps.current = null;
  capturedFileExplorerProps.current = null;
  mockOpenFile.mockClear();
  mockAddRecentFile.mockClear();
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue([]);
  mockReadGitDiff.mockReset();
  mockReadGitDiff.mockResolvedValue([]);
  mockReadRemoteGitDiff.mockReset();
  mockReadRemoteGitDiff.mockResolvedValue([]);
  mockStageGitFile.mockReset();
  mockStageGitFile.mockResolvedValue(undefined);
  mockUnstageGitFile.mockReset();
  mockUnstageGitFile.mockResolvedValue(undefined);
  mockStageRemoteGitFile.mockReset();
  mockStageRemoteGitFile.mockResolvedValue(undefined);
  mockUnstageRemoteGitFile.mockReset();
  mockUnstageRemoteGitFile.mockResolvedValue(undefined);
  mockCommitGitChanges.mockReset();
  mockCommitGitChanges.mockResolvedValue(undefined);
  mockCommitRemoteGitChanges.mockReset();
  mockCommitRemoteGitChanges.mockResolvedValue(undefined);
  for (const m of [mockStageAllGitChanges, mockUnstageAllGitChanges, mockDiscardGitFile]) {
    m.mockReset();
    m.mockResolvedValue(undefined);
  }
  mockToastError.mockClear();
  mockOpenPreviewPane.mockClear();
  mockPreviewUrls.current = {};
  mockPreviewDetections.current = {};
  mockEnvEditRequest.current = {};
  mockLastFocusedTerminalPane.current = {};
  mockOpenPath.mockClear();
  mockRevealItemInDir.mockClear();
  capturedSkillDetailProps.current = null;
  useSettings.setState({
    layout: {
      ...useSettings.getState().layout,
      panelActiveTabByWorkspace: {},
      panelActiveRootByWorkspace: {},
    },
  });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("WorkspacePanel landmark", () => {
  it("labels the aside landmark", () => {
    renderPanel();
    expect(screen.getByRole("complementary", { name: "Workspace tools" })).toBeInTheDocument();
  });
});

describe("workspace config panel", () => {
  it("renders WorkspaceConfigPanel with the workspace id and folder for a local workspace", () => {
    renderPanel();
    expect(screen.getByTestId("atelier-run-panel")).toBeInTheDocument();
    expect(capturedRunPanelProps.current!.folder).toBe("/home/user/project");
    expect(capturedRunPanelProps.current!.workspaceId).toBe("ws-1");
  });

  it("renders WorkspaceConfigPanel for a remote workspace too, passing remoteHost (#416)", () => {
    renderPanel({ remoteHost: "myserver" });
    expect(screen.getByTestId("atelier-run-panel")).toBeInTheDocument();
    expect(capturedRunPanelProps.current!.remoteHost).toBe("myserver");
  });

  it("onRun forwards a local invocation to onRunScript once the OS run-config has loaded", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") {
        return Promise.resolve({ run_command: "pwsh.exe", run_args_prefix: ["-NoLogo", "-Command"] });
      }
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    renderPanel();
    await act(async () => {
      await Promise.resolve();
    });

    const onRun = capturedRunPanelProps.current!.onRun as (label: string, command: string) => void;
    onRun("Run", "npm run dev");

    expect(DEFAULT_PROPS.onRunScript).toHaveBeenCalledWith({
      name: "Run",
      command: "pwsh.exe",
      args: ["-NoLogo", "-Command", "npm run dev"],
      cwd: "/home/user/project",
    });
  });

  it("onRun is a no-op when the OS run-config has not loaded yet", () => {
    renderPanel();
    const onRun = capturedRunPanelProps.current!.onRun as (label: string, command: string) => void;
    onRun("Run", "npm run dev");
    expect(DEFAULT_PROPS.onRunScript).not.toHaveBeenCalled();
  });

  it("onRun tunnels through ssh and forwards workspace env for a remote workspace (#416)", () => {
    mockWorkspaces.current = [{ id: "ws-1", env: { FOO: "bar" } }];
    renderPanel({ remoteHost: "myserver" });

    const onRun = capturedRunPanelProps.current!.onRun as (label: string, command: string) => void;
    onRun("Run", "npm run dev");

    expect(DEFAULT_PROPS.onRunScript).toHaveBeenCalledOnce();
    const spec = DEFAULT_PROPS.onRunScript.mock.calls[0][0] as { command: string; args: string[]; stdin?: string };
    expect(spec.command).toBe("ssh");
    const decoded = decodeRemoteScript(spec);
    expect(decoded).toContain("export FOO='bar'; ");
    expect(decoded).toContain("npm run dev");
  });
});

describe("log pane field", () => {
  it("forwards a typed command to onRunLog wrapped with the OS run-config", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") {
        return Promise.resolve({ run_command: "pwsh.exe", run_args_prefix: ["-NoLogo", "-Command"] });
      }
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    renderPanel();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "tail -f build.log" } });
    fireEvent.click(screen.getByText("Add log pane"));

    expect(DEFAULT_PROPS.onRunLog).toHaveBeenCalledWith({
      name: "tail -f build.log",
      command: "pwsh.exe",
      args: ["-NoLogo", "-Command", "tail -f build.log"],
      cwd: "/home/user/project",
    });
  });

  it("does not call onRunLog for a blank command", async () => {
    renderPanel();
    fireEvent.click(screen.getByText("Add log pane"));
    expect(DEFAULT_PROPS.onRunLog).not.toHaveBeenCalled();
  });

  it("tunnels a log command through ssh for a remote workspace", () => {
    renderPanel({ remoteHost: "myserver" });

    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "tail -f build.log" } });
    fireEvent.click(screen.getByText("Add log pane"));

    expect(DEFAULT_PROPS.onRunLog).toHaveBeenCalledWith({
      name: "tail -f build.log",
      command: "ssh",
      args: [
        "-t",
        "-o",
        "ConnectTimeout=30",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "--",
        "myserver",
        "bash -s",
      ],
      cwd: undefined,
      stdin: "cd '/home/user/project' && exec \"$SHELL\" -l -i || exit $?\ntail -f build.log\n",
      invocation: "tail -f build.log",
      folder: "/home/user/project",
    });
  });

  it("hardens the log pane's ssh with host-key auto-accept and a connect timeout", () => {
    renderPanel({ remoteHost: "myserver" });

    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "tail -f build.log" } });
    fireEvent.click(screen.getByText("Add log pane"));

    const args = DEFAULT_PROPS.onRunLog.mock.calls[0][0].args as string[];
    expect(args).toContain("StrictHostKeyChecking=accept-new");
    expect(args).toContain("ConnectTimeout=30");
  });

  it("keeps a flag-like remoteHost strictly after the -- separator", () => {
    renderPanel({ remoteHost: "-oProxyCommand=evil" });

    fireEvent.change(screen.getByLabelText("Log pane command"), { target: { value: "tail -f build.log" } });
    fireEvent.click(screen.getByText("Add log pane"));

    const args = DEFAULT_PROPS.onRunLog.mock.calls[0][0].args as string[];
    expect(args.indexOf("-oProxyCommand=evil")).toBe(args.indexOf("--") + 1);
    expect(args.indexOf("--")).toBeGreaterThan(-1);
  });
});

describe("account picker", () => {
  it("renders AccountPicker for a local workspace", () => {
    renderPanel();
    expect(screen.getByTestId("account-picker")).toBeInTheDocument();
    expect(capturedAccountPickerProps.current!.remoteHost).toBeUndefined();
  });

  it("renders AccountPicker for a remote workspace too — this is the fix", () => {
    renderPanel({ remoteHost: "myserver" });
    expect(screen.getByTestId("account-picker")).toBeInTheDocument();
    expect(capturedAccountPickerProps.current!.remoteHost).toBe("myserver");
  });

  it("shows the current workspace's own default account, not another workspace's", () => {
    mockWorkspaces.current = [
      { id: "ws-1", launchDefaults: { accountId: "p-1" } },
      { id: "ws-2", launchDefaults: { accountId: "p-2" } },
    ];
    renderPanel({ workspaceId: "ws-1" });
    expect(capturedAccountPickerProps.current!.value).toBe("p-1");
  });

  it("shows no account when the workspace has none set", () => {
    mockWorkspaces.current = [{ id: "ws-1" }];
    renderPanel();
    expect(capturedAccountPickerProps.current!.value).toBeUndefined();
  });

  it("saves a pick as the workspace's default account, keeping its other launch defaults", () => {
    mockWorkspaces.current = [{ id: "ws-1", launchDefaults: { model: "opus" } }];
    renderPanel();
    (capturedAccountPickerProps.current!.onChange as (id: string) => void)("p-1");
    expect(mockUpdateLaunchDefaults).toHaveBeenCalledWith("ws-1", { model: "opus", accountId: "p-1" });
  });

  it("clears the workspace default when the host default is picked", () => {
    mockWorkspaces.current = [{ id: "ws-1", launchDefaults: { accountId: "p-1" } }];
    renderPanel();
    (capturedAccountPickerProps.current!.onChange as (id: string) => void)("");
    expect(mockUpdateLaunchDefaults).toHaveBeenCalledWith("ws-1", { accountId: undefined });
  });
});

describe("WorkspacePanel Files tab file open", () => {
  beforeEach(() => {
    mockOpenFile.mockClear();
    mockLayouts.current = {};
  });

  it("calls openFile on the workspaces store when a file is selected", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onFileSelect = capturedFileExplorerProps.current?.onFileSelect as
      | ((file: { name: string; path: string }) => void)
      | undefined;
    onFileSelect?.({ name: "App.tsx", path: "/repo/src/App.tsx" });
    expect(mockOpenFile).toHaveBeenCalledWith("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });
  });

  it("does not render an inline CodeViewer beside the file tree", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.queryByTestId("code-viewer")).not.toBeInTheDocument();
  });

  it("passes the open file leaf's filePath to FileExplorer as selectedPath", () => {
    mockLayouts.current = {
      "ws-1": {
        root: {
          id: "leaf-1",
          type: "leaf",
          session: { kind: "file", filePath: "/repo/src/App.tsx" },
        },
      },
    };
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.selectedPath).toBe("/repo/src/App.tsx");
  });

  it("passes selectedPath undefined when no file-kind leaf is open", () => {
    mockLayouts.current = {
      "ws-1": {
        root: {
          id: "leaf-1",
          type: "leaf",
          session: { kind: "agent", agentId: "claude" },
        },
      },
    };
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.selectedPath).toBeUndefined();
  });

  it("passes selectedPath undefined when the workspace has no layout root", () => {
    mockLayouts.current = { "ws-1": { root: null } };
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.selectedPath).toBeUndefined();
  });

  it("passes onOpenInJetBrains, which invokes open_in_jetbrains with the given file path", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onOpenInJetBrains = capturedFileExplorerProps.current?.onOpenInJetBrains as (path: string) => Promise<void>;

    await onOpenInJetBrains("/home/user/project/src/App.tsx");

    expect(mockInvoke).toHaveBeenCalledWith("open_in_jetbrains", {
      target: "/home/user/project/src/App.tsx",
      remoteHost: null,
    });
  });

  it("the toolbar JetBrains button invokes open_in_jetbrains with the workspace root, not an event object", async () => {
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));

    await Promise.resolve();
    expect(mockInvoke).toHaveBeenCalledWith("open_in_jetbrains", {
      target: "/home/user/project",
      remoteHost: null,
    });
  });

  it("shows the full launch error message, not truncated or a generic placeholder, when open_in_jetbrains fails (#488)", async () => {
    const longMessage =
      "JetBrains Toolbox is not installed at the configured path — checked C:\\Program Files\\JetBrains\\Toolbox\\bin\\jetbrains-toolbox.exe";
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return Promise.reject(new Error(longMessage));
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    renderPanel();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
      await Promise.resolve();
    });

    const alert = screen.getByText(longMessage);
    expect(alert).toBeInTheDocument();
    expect(alert.className).not.toMatch(/\btruncate\b/);
  });

  it("keeps the JetBrains launch error visible until dismissed, rather than auto-clearing", async () => {
    vi.useFakeTimers();
    try {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "open_in_jetbrains") return Promise.reject(new Error("boom"));
        if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
        return Promise.resolve([]);
      });
      renderPanel();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
        await Promise.resolve();
      });
      expect(screen.getByText("boom")).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(screen.getByText("boom")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
      expect(screen.queryByText("boom")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears a previous launch error once a retry succeeds", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return Promise.reject(new Error("boom"));
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    renderPanel();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
      await Promise.resolve();
    });
    expect(screen.getByText("boom")).toBeInTheDocument();

    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return Promise.resolve(undefined);
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
      await Promise.resolve();
    });

    expect(screen.queryByText("boom")).not.toBeInTheDocument();
  });

  it("clears a stale launch error from a previous workspace on workspace switch (#488)", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return Promise.reject(new Error("boom"));
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const { rerender } = renderPanel();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
      await Promise.resolve();
    });
    expect(screen.getByText("boom")).toBeInTheDocument();

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" />);

    expect(screen.queryByText("boom")).not.toBeInTheDocument();
  });

  it("does not paint a still in-flight launch's error onto a workspace switched to after it was kicked off (#488)", async () => {
    let rejectLaunch: (e: Error) => void = () => {};
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return new Promise((_resolve, reject) => { rejectLaunch = reject; });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const { rerender } = renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
    expect(mockInvoke).toHaveBeenCalledWith("open_in_jetbrains", expect.anything());
    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" />);

    await act(async () => {
      rejectLaunch(new Error("boom"));
      await Promise.resolve();
    });

    expect(screen.queryByText("boom")).not.toBeInTheDocument();
  });

  it("does not paint a still in-flight remote launch's success hint onto a workspace switched to after it was kicked off (#488)", async () => {
    let resolveLaunch: () => void = () => {};
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return new Promise<void>((resolve) => { resolveLaunch = resolve; });
      if (cmd === "read_remote_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const { rerender } = renderPanel({ remoteHost: "myserver" });

    fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
    expect(mockInvoke).toHaveBeenCalledWith("open_in_jetbrains", expect.anything());
    rerender(<WorkspacePanel {...DEFAULT_PROPS} remoteHost="myserver" workspaceId="ws-2" />);

    await act(async () => {
      resolveLaunch();
      await Promise.resolve();
    });

    expect(screen.queryByText(/Gateway opened/)).not.toBeInTheDocument();
  });

  it("clears a stale success hint from a previous workspace on workspace switch", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "open_in_jetbrains") return Promise.resolve(undefined);
      if (cmd === "read_remote_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const { rerender } = renderPanel({ remoteHost: "myserver" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
      await Promise.resolve();
    });
    expect(screen.getByText(/Gateway opened/)).toBeInTheDocument();

    rerender(<WorkspacePanel {...DEFAULT_PROPS} remoteHost="myserver" workspaceId="ws-2" />);

    expect(screen.queryByText(/Gateway opened/)).not.toBeInTheDocument();
  });

  it("does not let a previous launch's stale hint timer clear a newer launch's hint early", async () => {
    vi.useFakeTimers();
    try {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "open_in_jetbrains") return Promise.resolve(undefined);
        if (cmd === "read_remote_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
        return Promise.resolve([]);
      });
      renderPanel({ remoteHost: "myserver" });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
        await Promise.resolve();
      });
      expect(screen.getByText(/Gateway opened/)).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(4000);
        fireEvent.click(screen.getByRole("button", { name: "Open in JetBrains" }));
        await Promise.resolve();
      });
      expect(screen.getByText(/Gateway opened/)).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(2000); // first launch's original 6s timer would fire here
      });
      expect(screen.getByText(/Gateway opened/)).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(4000); // second launch's own 6s timer
      });
      expect(screen.queryByText(/Gateway opened/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes onInsertIntoTerminal, which dispatches an insert-text event for the workspace's last-focused terminal pane", () => {
    mockLayouts.current = {
      "ws-1": {
        root: { id: "leaf-1", type: "leaf", session: { sessionId: "s1", kind: "terminal" } },
        activeSessionId: "s1",
      },
    };
    mockLastFocusedTerminalPane.current = { "ws-1": "s1:0" };
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onInsertIntoTerminal = capturedFileExplorerProps.current?.onInsertIntoTerminal as (path: string) => void;

    const spy = vi.fn();
    window.addEventListener("insert-text:s1", spy);
    onInsertIntoTerminal("/home/user/project/src/App.tsx");
    window.removeEventListener("insert-text:s1", spy);

    expect(spy).toHaveBeenCalledTimes(1);
    const event = spy.mock.calls[0][0] as CustomEvent<string>;
    expect(event.detail).toBe("'/home/user/project/src/App.tsx'");
  });

  it("onInsertIntoTerminal falls back to any terminal-kind leaf in the layout when the tracker is empty", () => {
    // lastFocusedTerminalPane is in-memory only and isn't re-seeded for a
    // terminal pane restored alongside a non-terminal active one — a
    // workspace reopened with a file pane focused must still be able to
    // insert into the terminal pane sitting right next to it.
    mockLayouts.current = {
      "ws-1": {
        root: {
          id: "split-1",
          type: "split",
          direction: "horizontal",
          sizes: [0.5, 0.5],
          children: [
            { id: "leaf-file", type: "leaf", session: { sessionId: "f1", kind: "file", filePath: "/repo/a.ts" } },
            { id: "leaf-term", type: "leaf", session: { sessionId: "s1", kind: "terminal" } },
          ],
        },
        activeSessionId: "f1",
      },
    };
    mockLastFocusedTerminalPane.current = {};
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onInsertIntoTerminal = capturedFileExplorerProps.current?.onInsertIntoTerminal as (path: string) => void;

    const spy = vi.fn();
    window.addEventListener("insert-text:s1", spy);
    onInsertIntoTerminal("/home/user/project/src/App.tsx");
    window.removeEventListener("insert-text:s1", spy);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("onInsertIntoTerminal shows an error toast when there is no terminal pane at all", () => {
    mockLayouts.current = { "ws-1": { root: null, activeSessionId: undefined } };
    mockLastFocusedTerminalPane.current = {};
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onInsertIntoTerminal = capturedFileExplorerProps.current?.onInsertIntoTerminal as (path: string) => void;

    onInsertIntoTerminal("/home/user/project/src/App.tsx");

    expect(mockToastError).toHaveBeenCalledWith("No terminal to insert into");
  });

  it("onInsertIntoTerminal shows an error toast when the active pane is a file viewer, not a terminal", () => {
    // activeSessionId can point at a file/log pane with no PTY at all —
    // lastFocusedTerminalPane is the store's own answer to which pane would
    // actually receive typed input, and here it's empty (no terminal pane
    // has ever been focused in this workspace).
    mockLayouts.current = {
      "ws-1": {
        root: { id: "leaf-1", type: "leaf", session: { sessionId: "f1", kind: "file", filePath: "/repo/a.ts" } },
        activeSessionId: "f1",
      },
    };
    mockLastFocusedTerminalPane.current = {};
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onInsertIntoTerminal = capturedFileExplorerProps.current?.onInsertIntoTerminal as (path: string) => void;

    onInsertIntoTerminal("/home/user/project/src/App.tsx");

    expect(mockToastError).toHaveBeenCalledWith("No terminal to insert into");
  });
});

describe("WorkspacePanel skills panel actions", () => {
  function selectSkill(rowIndex = 0) {
    renderPanel();
    fireEvent.click(screen.getByText("Skills"));
    fireEvent.click(screen.getByTestId(`select-skill-${rowIndex}`));
    return capturedSkillDetailProps.current as {
      onOpenInEditor: () => void;
      onRevealInFolder: () => void;
      onInsertIntoTerminal: () => void;
      canOpenLocally: boolean;
      scope: string;
    };
  }

  it("passes scope 'project' and canOpenLocally true for a local workspace", () => {
    const props = selectSkill();
    expect(props.scope).toBe("project");
    expect(props.canOpenLocally).toBe(true);
  });

  it("canOpenLocally is false for a remote workspace", () => {
    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Skills"));
    fireEvent.click(screen.getByTestId("select-skill-0"));
    expect(capturedSkillDetailProps.current?.canOpenLocally).toBe(false);
  });

  it("calls loadContent with the derived scope, folder and remoteHost when a skill is selected", () => {
    selectSkill();
    expect(mockLoadSkillContent).toHaveBeenCalledWith("pdf-tools", "project", "/home/user/project", null);
  });

  it("passes scope 'plugin' and calls loadContent with 'plugin' for a plugin-only skill", () => {
    const props = selectSkill(2); // the "capture-note" plugin row
    expect(props.scope).toBe("plugin");
    expect(mockLoadSkillContent).toHaveBeenCalledWith("capture-note", "plugin", "/home/user/project", null);
  });

  it("onOpenInEditor and onRevealInFolder resolve skill_path with scope 'plugin' for a plugin skill", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "skill_path") return Promise.resolve("/home/user/.claude/plugins/cache/dark-tools/obsidian-tools/skills/capture-note");
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const props = selectSkill(2);

    props.onOpenInEditor();

    await waitFor(() => expect(mockOpenPath).toHaveBeenCalledWith("/home/user/.claude/plugins/cache/dark-tools/obsidian-tools/skills/capture-note/SKILL.md"));
    expect(mockInvoke).toHaveBeenCalledWith("skill_path", { folder: "/home/user/project", scope: "plugin", name: "capture-note" });

    props.onRevealInFolder();
    await waitFor(() => expect(mockRevealItemInDir).toHaveBeenCalledWith("/home/user/.claude/plugins/cache/dark-tools/obsidian-tools/skills/capture-note"));
  });

  it("onOpenInEditor resolves the skill path then opens SKILL.md", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "skill_path") return Promise.resolve("/home/user/project/.claude/skills/pdf-tools");
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const props = selectSkill();

    props.onOpenInEditor();

    await waitFor(() => expect(mockOpenPath).toHaveBeenCalledWith("/home/user/project/.claude/skills/pdf-tools/SKILL.md"));
    expect(mockInvoke).toHaveBeenCalledWith("skill_path", { folder: "/home/user/project", scope: "project", name: "pdf-tools" });
  });

  it("onOpenInEditor shows an error toast when the skill path can't be resolved", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "skill_path") return Promise.reject(new Error("not found"));
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const props = selectSkill();

    props.onOpenInEditor();

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't open skill"));
    expect(mockOpenPath).not.toHaveBeenCalled();
  });

  it("onRevealInFolder resolves the skill path then reveals it", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "skill_path") return Promise.resolve("/home/user/project/.claude/skills/pdf-tools");
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const props = selectSkill();

    props.onRevealInFolder();

    await waitFor(() => expect(mockRevealItemInDir).toHaveBeenCalledWith("/home/user/project/.claude/skills/pdf-tools"));
  });

  it("onRevealInFolder shows an error toast when the skill path can't be resolved", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "skill_path") return Promise.reject(new Error("not found"));
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve([]);
    });
    const props = selectSkill();

    props.onRevealInFolder();

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't reveal skill"));
    expect(mockRevealItemInDir).not.toHaveBeenCalled();
  });

  it("onInsertIntoTerminal dispatches the /skill-name text into the focused terminal pane", () => {
    mockLayouts.current = {
      "ws-1": {
        root: { id: "leaf-1", type: "leaf", session: { sessionId: "s1", kind: "terminal" } },
        activeSessionId: "s1",
      },
    };
    mockLastFocusedTerminalPane.current = { "ws-1": "s1:0" };
    const props = selectSkill();

    const spy = vi.fn();
    window.addEventListener("insert-text:s1", spy);
    props.onInsertIntoTerminal();
    window.removeEventListener("insert-text:s1", spy);

    expect(spy).toHaveBeenCalledTimes(1);
    const event = spy.mock.calls[0][0] as CustomEvent<string>;
    expect(event.detail).toBe("/pdf-tools");
  });

  it("onInsertIntoTerminal strips control characters from an untrusted skill name before it reaches the PTY", () => {
    mockLayouts.current = {
      "ws-1": {
        root: { id: "leaf-1", type: "leaf", session: { sessionId: "s1", kind: "terminal" } },
        activeSessionId: "s1",
      },
    };
    mockLastFocusedTerminalPane.current = { "ws-1": "s1:0" };
    const props = selectSkill(1); // the "evil\nrm -rf /" row

    const spy = vi.fn();
    window.addEventListener("insert-text:s1", spy);
    props.onInsertIntoTerminal();
    window.removeEventListener("insert-text:s1", spy);

    const event = spy.mock.calls[0][0] as CustomEvent<string>;
    expect(event.detail).toBe("/evilrm -rf /");
    expect(event.detail).not.toContain("\n");
  });

  it("onInsertIntoTerminal namespaces a plugin skill as /<plugin>:<name>", () => {
    mockLayouts.current = {
      "ws-1": {
        root: { id: "leaf-1", type: "leaf", session: { sessionId: "s1", kind: "terminal" } },
        activeSessionId: "s1",
      },
    };
    mockLastFocusedTerminalPane.current = { "ws-1": "s1:0" };
    const props = selectSkill(2); // the "capture-note" plugin row

    const spy = vi.fn();
    window.addEventListener("insert-text:s1", spy);
    props.onInsertIntoTerminal();
    window.removeEventListener("insert-text:s1", spy);

    const event = spy.mock.calls[0][0] as CustomEvent<string>;
    expect(event.detail).toBe("/obsidian-tools:capture-note");
  });
});

describe("WorkspacePanel diff <-> file jump (issue 280)", () => {
  beforeEach(() => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
  });

  it("FileExplorer's onShowDiff switches to the Diff tab and selects that file, even though the diff was never fetched before", async () => {
    mockReadGitDiff.mockResolvedValue([
      { path: "src/a.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "AAA", oldLineno: null, newLineno: 1 }] }] },
      { path: "src/b.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "BBB", oldLineno: null, newLineno: 1 }] }] },
    ]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));

    const onShowDiff = capturedFileExplorerProps.current?.onShowDiff as (path: string) => void;
    act(() => {
      onShowDiff("src/b.rs");
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(useSettings.getState().layout.panelActiveTabByWorkspace?.["ws-1"]).toBe("diff");
    expect(screen.getByText("BBB")).toBeInTheDocument();
    expect(screen.queryByText("AAA")).not.toBeInTheDocument();
  });

  it("ctrl-clicking a diff row calls openFile with an absolute path under the workspace folder and switches to the Files tab", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [] }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByText("src/a.rs"), { ctrlKey: true });

    const file = { name: "a.rs", path: "/home/user/project/src/a.rs" };
    await waitFor(() => expect(mockOpenFile).toHaveBeenCalledWith("ws-1", file));
    expect(mockAddRecentFile).toHaveBeenCalledWith("ws-1", file);
    expect(useSettings.getState().layout.panelActiveTabByWorkspace?.["ws-1"]).toBe("files");
  });

  it("ctrl-clicking a diff row for a top-level file (no '/' in its path) uses the whole path as the file name", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "README.md", status: "M", hunks: [] }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByText("README.md"), { ctrlKey: true });

    const file = { name: "README.md", path: "/home/user/project/README.md" };
    await waitFor(() => expect(mockOpenFile).toHaveBeenCalledWith("ws-1", file));
    expect(mockAddRecentFile).toHaveBeenCalledWith("ws-1", file);
  });

  describe("in a workspace folder that is a subdirectory of the repo", () => {
    const APP = "/home/user/repo/packages/app";
    const repoInfo = (repoPrefix: string) => ({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [], repoPrefix });
    const mockRepoInfo = (impl: (folder: string) => Promise<unknown>) =>
      mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
        if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
        if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
        if (cmd === "read_git_repo_info" || cmd === "read_remote_git_repo_info") return impl(args?.folder ?? "");
        return Promise.resolve(null);
      });

    beforeEach(() => {
      mockRepoInfo(() => Promise.resolve(repoInfo("packages/app/")));
    });

    async function ctrlClickDiffRow(label: string) {
      fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getByText(label), { ctrlKey: true });
    }

    it("ctrl-clicking a repo-root-relative diff row opens the file under the workspace folder", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "packages/app/src/a.rs", status: "M", hunks: [] }]);
      renderPanel({ folder: APP });
      await ctrlClickDiffRow("packages/app/src/a.rs");

      const file = { name: "a.rs", path: `${APP}/src/a.rs` };
      await waitFor(() => expect(mockOpenFile).toHaveBeenCalledWith("ws-1", file));
      expect(mockAddRecentFile).toHaveBeenCalledWith("ws-1", file);
    });

    it("asks the remote host for the prefix in a remote workspace", async () => {
      renderPanel({ folder: APP, remoteHost: "myserver" });
      await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_repo_info", { host: "myserver", folder: APP }));
    });

    it("falls back to folder-relative paths and warns when the prefix can't be read", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      mockRepoInfo(() => Promise.reject(new Error("boom")));
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [] }]);
      renderPanel({ folder: APP });
      await ctrlClickDiffRow("src/a.rs");

      await waitFor(() => expect(mockOpenFile).toHaveBeenCalledWith("ws-1", { name: "a.rs", path: `${APP}/src/a.rs` }));
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it("drops a mapping still waiting on the previous root's prefix once the root changes", async () => {
      let resolveStale: (info: unknown) => void = () => {};
      mockRepoInfo((folder) =>
        folder === APP ? new Promise((resolve) => { resolveStale = resolve; }) : Promise.resolve(repoInfo("")),
      );
      mockReadGitDiff.mockResolvedValue([{ path: "packages/app/src/a.rs", status: "M", hunks: [] }]);
      const { rerender } = renderPanel({ folder: APP });
      await ctrlClickDiffRow("packages/app/src/a.rs");

      rerender(<WorkspacePanel {...DEFAULT_PROPS} folder="/home/user/other" />);
      await act(async () => {
        resolveStale(repoInfo("packages/app/"));
        await Promise.resolve();
      });

      expect(mockOpenFile).not.toHaveBeenCalled();
    });

    it("hands the file explorer a status map keyed by folder-relative paths", async () => {
      mockRepoInfo(() => Promise.resolve(repoInfo("packages/app/")));
      const base = mockInvoke.getMockImplementation()!;
      mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) =>
        cmd === "read_git_status"
          ? Promise.resolve({ "packages/app/src/a.rs": "M", "README.md": "M" })
          : base(cmd, args),
      );
      renderPanel({ folder: APP });

      await waitFor(() => expect(capturedFileExplorerProps.current?.gitStatus).toEqual({ "src/a.rs": "M" }));
      expect(screen.getByTestId("pane-tab-badge")).toHaveTextContent("1");
    });

    it.each([
      ["succeeds", (settle: { resolve: (s: object) => void }) => settle.resolve({ "packages/app/src/a.rs": "M" })],
      ["fails", (settle: { reject: (e: Error) => void }) => settle.reject(new Error("boom"))],
    ] as const)("ignores a git status read that %s after the root changed", async (_label, settleStale) => {
      const OTHER = "/home/user/other";
      const stale = { resolve: (_s: object) => {}, reject: (_e: Error) => {} };
      mockRepoInfo((folder) => Promise.resolve(repoInfo(folder === APP ? "packages/app/" : "")));
      const base = mockInvoke.getMockImplementation()!;
      mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
        if (cmd !== "read_git_status") return base(cmd, args);
        if (args?.folder !== APP) return Promise.resolve({ "src/b.rs": "M" });
        return new Promise((resolve, reject) => Object.assign(stale, { resolve, reject }));
      });
      const { rerender } = renderPanel({ folder: APP });
      await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("read_git_status", { folder: APP }));

      rerender(<WorkspacePanel {...DEFAULT_PROPS} folder={OTHER} />);
      await waitFor(() => expect(capturedFileExplorerProps.current?.gitStatus).toEqual({ "src/b.rs": "M" }));
      await act(async () => {
        settleStale(stale);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(capturedFileExplorerProps.current?.gitStatus).toEqual({ "src/b.rs": "M" });
    });

    it("Show-diff maps a folder-relative path onto the repo-root-relative diff row", async () => {
      mockReadGitDiff.mockResolvedValue([
        { path: "packages/app/src/a.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "AAA", oldLineno: null, newLineno: 1 }] }] },
        { path: "packages/app/src/b.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "BBB", oldLineno: null, newLineno: 1 }] }] },
      ]);
      renderPanel({ folder: APP });
      fireEvent.click(screen.getByRole("tab", { name: "Files" }));

      const onShowDiff = capturedFileExplorerProps.current?.onShowDiff as (path: string) => void;
      act(() => {
        onShowDiff("src/b.rs");
      });

      await waitFor(() => expect(screen.getByText("BBB")).toBeInTheDocument());
      expect(screen.queryByText("AAA")).not.toBeInTheDocument();
    });
  });

  it("resets the diff scope to 'all' on a Show-diff jump, so a file left out by a prior staged/unstaged filter is still found", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [] }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/project", "staged");

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onShowDiff = capturedFileExplorerProps.current?.onShowDiff as (path: string) => void;
    mockReadGitDiff.mockClear();
    act(() => {
      onShowDiff("src/a.rs");
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
  });

  it("stages an unstaged file via the toggle, then refetches the diff and git status", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    mockReadGitDiff.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Stage src/a.rs" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockStageGitFile).toHaveBeenCalledWith("/home/user/project", "src/a.rs");
    expect(mockUnstageGitFile).not.toHaveBeenCalled();
    expect(mockReadGitDiff).toHaveBeenCalled();
  });

  it("unstages a staged file via the toggle", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Unstage src/a.rs" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockUnstageGitFile).toHaveBeenCalledWith("/home/user/project", "src/a.rs");
    expect(mockStageGitFile).not.toHaveBeenCalled();
  });

  it("stages a file on a remote workspace via stage_remote_git_file", async () => {
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Stage src/a.rs" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockStageRemoteGitFile).toHaveBeenCalledWith("myserver", "/home/user/project", "src/a.rs");
    expect(mockStageGitFile).not.toHaveBeenCalled();
  });

  it("shows a toast and does not refetch when staging fails", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
    mockStageGitFile.mockRejectedValue(new Error("boom"));
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "Stage src/a.rs" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockToastError).toHaveBeenCalled();
  });

  it("enables the commit box once a staged file is in the 'all' scope list, and commits via commit_git_changes", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    const summaryInput = screen.getByPlaceholderText(/^summary$/i);
    expect(summaryInput).not.toBeDisabled();
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /^commit$/i }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCommitGitChanges).toHaveBeenCalledWith("/home/user/project", "Fix bug", undefined);
    expect(mockCommitRemoteGitChanges).not.toHaveBeenCalled();
    expect(mockReadGitDiff).toHaveBeenCalled();
  });

  it("disables the commit box when there are no staged changes", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
  });

  it("commits via commit_remote_git_changes on a remote workspace", async () => {
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByPlaceholderText(/^summary$/i), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /^commit$/i }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockCommitRemoteGitChanges).toHaveBeenCalledWith("myserver", "/home/user/project", "Fix bug", undefined);
    expect(mockCommitGitChanges).not.toHaveBeenCalled();
  });

  it("shows a toast and keeps the commit box's fields when committing fails", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    mockCommitGitChanges.mockRejectedValue(new Error("nothing to commit"));
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    const summaryInput = screen.getByPlaceholderText(/^summary$/i) as HTMLInputElement;
    fireEvent.change(summaryInput, { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: /^commit$/i }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockToastError).toHaveBeenCalled();
    expect(summaryInput.value).toBe("Fix bug");
  });

  it("keeps the commit box enabled when switching to the 'unstaged' scope while staged changes exist elsewhere", async () => {
    mockReadGitDiff.mockResolvedValueOnce([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();

    // The "unstaged" scope forces every row's `staged` flag to false — a naive
    // recompute from this fetch's result would wrongly disable the box even
    // though the staged file from the "all" scope above is still staged.
    mockReadGitDiff.mockResolvedValueOnce([{ path: "src/b.rs", status: "M", hunks: [], staged: false }]);
    fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
  });

  it("enables the commit box immediately after staging a file from the 'unstaged' scope", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Stage src/a.rs" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
  });

  describe("working-tree actions", () => {
    const flush = () =>
      act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

    async function openDiff(propsOverride: Partial<React.ComponentProps<typeof WorkspacePanel>> = {}) {
      renderPanel(propsOverride);
      fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
      await flush();
    }

    async function confirmDiscard(path: string) {
      fireEvent.click(screen.getByRole("button", { name: `Discard changes to ${path}` }));
      fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
      await flush();
    }

    it("stages everything via Stage all, enables the commit box, and refreshes status and diff", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      await openDiff();
      fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
      await flush();
      expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
      mockReadGitDiff.mockClear();
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
      await flush();

      expect(mockStageAllGitChanges).toHaveBeenCalledWith("/home/user/project", undefined);
      expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "unstaged");
      expect(mockInvoke).toHaveBeenCalledWith("read_git_status", { folder: "/home/user/project" });
    });

    it("forwards remoteHost to Stage all on a remote workspace", async () => {
      mockReadRemoteGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      await openDiff({ remoteHost: "myserver" });

      fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
      await flush();

      expect(mockStageAllGitChanges).toHaveBeenCalledWith("/home/user/project", "myserver");
    });

    it("unstages everything via Unstage all and disables the commit box", async () => {
      mockReadGitDiff.mockResolvedValueOnce([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
      await openDiff();
      expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
      mockReadGitDiff.mockClear();
      mockReadGitDiff.mockReturnValue(new Promise(() => {}));

      fireEvent.click(screen.getByRole("button", { name: "Unstage all" }));
      await flush();

      expect(mockUnstageAllGitChanges).toHaveBeenCalledWith("/home/user/project", undefined);
      expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
    });

    it("forwards remoteHost to Unstage all on a remote workspace", async () => {
      mockReadRemoteGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
      await openDiff({ remoteHost: "myserver" });

      fireEvent.click(screen.getByRole("button", { name: "Unstage all" }));
      await flush();

      expect(mockUnstageAllGitChanges).toHaveBeenCalledWith("/home/user/project", "myserver");
    });

    it("discards a confirmed file and refreshes status and diff", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      await openDiff();
      mockReadGitDiff.mockClear();
      mockInvoke.mockClear();

      await confirmDiscard("src/a.rs");

      expect(mockDiscardGitFile).toHaveBeenCalledWith("/home/user/project", "src/a.rs", undefined);
      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
      expect(mockInvoke).toHaveBeenCalledWith("read_git_status", { folder: "/home/user/project" });
    });

    it("forwards remoteHost to Discard on a remote workspace", async () => {
      mockReadRemoteGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      await openDiff({ remoteHost: "myserver" });

      await confirmDiscard("src/a.rs");

      expect(mockDiscardGitFile).toHaveBeenCalledWith("/home/user/project", "src/a.rs", "myserver");
    });

    it("re-checks the index after a discard from the 'unstaged' view, disabling the commit box once nothing is staged", async () => {
      mockReadGitDiff.mockResolvedValueOnce([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
      await openDiff();
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
      await flush();
      expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
      mockReadGitDiff.mockImplementation((_folder: string, scope: string) =>
        Promise.resolve(scope === "staged" ? [] : [{ path: "src/a.rs", status: "M", hunks: [], staged: false }]),
      );

      await confirmDiscard("src/a.rs");

      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "staged");
      expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
    });

    it("ignores a stale staged re-check that settles after a later stage", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      await openDiff();
      fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
      await flush();
      let settleStagedCheck: (files: unknown[]) => void = () => {};
      mockReadGitDiff.mockImplementation((_folder: string, scope: string) =>
        scope === "staged"
          ? new Promise((resolve) => (settleStagedCheck = resolve))
          : Promise.resolve([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]),
      );

      await confirmDiscard("src/a.rs");
      fireEvent.click(screen.getByRole("button", { name: "Stage src/a.rs" }));
      await flush();
      expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
      settleStagedCheck([]);
      await flush();

      expect(screen.getByPlaceholderText(/^summary$/i)).not.toBeDisabled();
    });

    it("shows a toast and does not refresh when a working-tree action fails", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: false }]);
      mockDiscardGitFile.mockRejectedValue({ code: "git_error", message: "src/a.rs has no changes to discard" });
      await openDiff();
      mockReadGitDiff.mockClear();

      await confirmDiscard("src/a.rs");

      expect(mockToastError).toHaveBeenCalledWith("src/a.rs has no changes to discard");
      expect(mockReadGitDiff).not.toHaveBeenCalled();
    });
  });

  it("selects the newly requested file even when Show-diff is invoked twice in quick succession", async () => {
    mockReadGitDiff.mockResolvedValue([
      { path: "src/a.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "AAA", oldLineno: null, newLineno: 1 }] }] },
      { path: "src/b.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "BBB", oldLineno: null, newLineno: 1 }] }] },
    ]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onShowDiff = capturedFileExplorerProps.current?.onShowDiff as (path: string) => void;

    act(() => {
      onShowDiff("src/a.rs");
      onShowDiff("src/b.rs");
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("BBB")).toBeInTheDocument();
    expect(screen.queryByText("AAA")).not.toBeInTheDocument();
  });

  it("clears a pending selectRequest on a workspace switch, so a stale jump can't hijack the new workspace's selection", async () => {
    mockWorkspaces.current = [{ id: "ws-1" }, { id: "ws-2" }];
    mockReadGitDiff.mockImplementation((folder: string) => {
      if (folder === "/home/user/other") {
        return Promise.resolve([
          { path: "src/zzz.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "ZZZ", oldLineno: null, newLineno: 1 }] }] },
          { path: "src/a.rs", status: "M", hunks: [{ header: "@@", lines: [{ origin: "+", content: "STOLEN", oldLineno: null, newLineno: 1 }] }] },
        ]);
      }
      return Promise.resolve([{ path: "src/a.rs", status: "M", hunks: [] }]);
    });

    const { rerender } = renderPanel({ workspaceId: "ws-1" });
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const onShowDiff = capturedFileExplorerProps.current?.onShowDiff as (path: string) => void;
    act(() => {
      onShowDiff("src/a.rs");
    });
    await act(async () => {
      await Promise.resolve();
    });

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" folder="/home/user/other" />);
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("ZZZ")).toBeInTheDocument();
    expect(screen.queryByText("STOLEN")).not.toBeInTheDocument();
  });
});

describe("WorkspacePanel Files tab navigation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes the git status down to the file explorer regardless of the active tab", async () => {
    vi.useFakeTimers();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_status") {
        return Promise.resolve({ "src/nested/deep/App.tsx": "M" });
      }
      return Promise.resolve(null);
    });
    renderPanel();

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(capturedFileExplorerProps.current?.gitStatus).toEqual({ "src/nested/deep/App.tsx": "M" });

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.gitStatus).toEqual({ "src/nested/deep/App.tsx": "M" });
  });

  it("shows the changed-file count as a badge on the diff tab", async () => {
    vi.useFakeTimers();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_status") {
        return Promise.resolve({ "src/a.tsx": "M", "src/b.tsx": "A" });
      }
      return Promise.resolve(null);
    });
    renderPanel();

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId("pane-tab-badge")).toHaveTextContent("2");
  });

  it("shows no badge on the diff tab when there are no changed files", async () => {
    vi.useFakeTimers();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });
    renderPanel();

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId("pane-tab-badge")).not.toBeInTheDocument();
  });

});

describe("WorkspacePanel Git panel", () => {
  const withNpmDefaults = (overrides: (cmd: string) => Promise<unknown> | undefined) =>
    ((cmd: string) => {
      const override = overrides(cmd);
      if (override !== undefined) return override;
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts" || cmd === "read_remote_npm_scripts") {
        return Promise.resolve({ package_manager: "npm", scripts: [] });
      }
      return Promise.resolve([]);
    });

  it("renders a dedicated git tab in the tab bar", () => {
    renderPanel();
    expect(screen.getByRole("tab", { name: "Git" })).toBeInTheDocument();
  });

  it("shows the Git panel in its own tab for a repo workspace", async () => {
    mockInvoke.mockImplementation(
      withNpmDefaults((cmd) =>
        cmd === "read_git_repo_info"
          ? Promise.resolve({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
          : undefined,
      ),
    );
    renderPanel();

    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText("Worktrees")).toBeInTheDocument();
  });

  it("shows a not-a-repo message in the git tab for a non-repo workspace", async () => {
    mockInvoke.mockImplementation(
      withNpmDefaults((cmd) =>
        cmd === "read_git_repo_info"
          ? Promise.resolve({ isRepo: false, branch: null, dirtyCount: 0, worktrees: [] })
          : undefined,
      ),
    );
    renderPanel();

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }));
    await waitFor(() => expect(screen.getByText("Not a git repository.")).toBeInTheDocument());
    expect(screen.queryByText("Branches")).not.toBeInTheDocument();
  });

  it("does not show git branches for a remote workspace when the remote probe isn't mocked", async () => {
    mockInvoke.mockImplementation(
      withNpmDefaults((cmd) =>
        cmd === "read_git_repo_info"
          ? Promise.resolve({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
          : undefined,
      ),
    );
    renderPanel({ remoteHost: "myserver" });

    await waitFor(() => expect(screen.getByTestId("file-explorer")).toBeInTheDocument());
    expect(mockInvoke).not.toHaveBeenCalledWith("read_git_repo_info", expect.anything());
    expect(screen.queryByText("Branches")).not.toBeInTheDocument();
  });

  it("hides the git tab pane via the wrapper's hidden class when another tab is active", async () => {
    mockInvoke.mockImplementation(
      withNpmDefaults((cmd) =>
        cmd === "read_git_repo_info"
          ? Promise.resolve({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
          : undefined,
      ),
    );
    renderPanel();
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    // Git tab content is kept mounted across tab switches (same convention
    // PreviewPaneBody uses, see the preview tab tests below), so visibility
    // is asserted via the wrapper's `hidden` class, not DOM presence/absence.
    // The default active tab is "tools", so the Git pane starts hidden.
    const wrapper = screen.getByText("Branches").closest('[role="tabpanel"]');
    expect(wrapper).toHaveClass("hidden");

    fireEvent.click(screen.getByRole("tab", { name: "Git" }));
    expect(wrapper).not.toHaveClass("hidden");

    fireEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(wrapper).toHaveClass("hidden");
    expect(screen.getByText("Branches")).toBeInTheDocument();
  });
});

describe("WorkspacePanel diff tab", () => {
  // The file-level default resolves every invoke to [], which is not a valid
  // read_npm_scripts payload: the panel would crash once it resolves.
  beforeEach(() => {
    mockInvoke.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === "read_npm_scripts" ? { package_manager: "npm", scripts: [] } : []),
    );
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
    window.localStorage.clear();
  });

  it("renders a diff tab in the tab bar", () => {
    renderPanel();
    expect(screen.getByText("Diff")).toBeInTheDocument();
  });

  it("widens the panel when the diff tab opens and restores the previous width on leaving", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelWidth: 430 } });
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });

    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));

    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(780));

    fireEvent.click(screen.getByRole("tab", { name: /^run$/i }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(430));
  });

  it("honours an explicit Exit review and does not re-widen on the next visit", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelWidth: 430 } });
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });

    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(780));

    fireEvent.click(screen.getByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(430));

    fireEvent.click(screen.getByRole("tab", { name: /^run$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(useSettings.getState().layout.panelWidth).toBe(430);
  });

  it("fetches and renders the diff panel when the diff tab is selected", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
    expect(screen.getByText("a.txt")).toBeInTheDocument();
  });

  it("fetches via the remote diff reader for a remote workspace", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "b.txt", status: "A", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("myserver", "/home/user/project", "all");
    expect(screen.getByText("b.txt")).toBeInTheDocument();
  });

  it("does not fetch the diff before the diff tab is selected", () => {
    renderPanel();
    expect(mockReadGitDiff).not.toHaveBeenCalled();
  });

  it("shows an error state instead of 'No changes.' when the diff fetch fails", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockRejectedValue(new Error("not a git repository"));

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("does not flash the loading skeleton on a repeat fetch after an already-known error", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockRejectedValue(new Error("not a git repository"));

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    // The error message stays on screen through the repeat fetch instead of
    // being replaced by the loading skeleton first, but the fetch is still
    // marked in flight (button disabled) so a slow/failing retry gives feedback
    // and can't be click-spammed into more overlapping SSH round-trips.
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh diff/i })).toBeDisabled();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh diff/i })).not.toBeDisabled();
  });

  it("keeps the last 'updated' time once a subsequent refresh fails", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValueOnce([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(/updated/i)).toBeInTheDocument();

    mockReadGitDiff.mockRejectedValueOnce(new Error("not a git repository"));
    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.getByText(/updated/i)).toBeInTheDocument();
  });

  it("refetches with the new scope when a scope control option is clicked", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/project", "all");

    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/project", "staged");
  });

  it("resets the scope back to 'all' when the workspace folder changes", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    const { rerender } = renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/project", "staged");

    mockReadGitDiff.mockClear();
    rerender(<WorkspacePanel {...DEFAULT_PROPS} folder="/home/user/other-project" />);
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/other-project", "all");
  });

  it("ignores a stale fetch from the previous folder that resolves after the workspace reset", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });

    let resolveOldFolder: (files: { path: string; status: string; hunks: never[] }[]) => void;
    const oldFolderPromise = new Promise<{ path: string; status: string; hunks: never[] }[]>((resolve) => {
      resolveOldFolder = resolve;
    });
    mockReadGitDiff.mockImplementation((folder: string) =>
      folder === "/home/user/project" ? oldFolderPromise : Promise.resolve([{ path: "new.txt", status: "M", hunks: [] }]),
    );

    const { rerender } = renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });

    // Switch away from the diff tab (so the still-pending old-folder request
    // is never re-issued via the tab effect, which would otherwise bump the
    // request id on its own) before switching workspaces — isolating the
    // reset effect's own invalidation of the stale in-flight request.
    fireEvent.click(screen.getByText("Run"));
    rerender(<WorkspacePanel {...DEFAULT_PROPS} folder="/home/user/other-project" />);
    await act(async () => {
      await Promise.resolve();
    });

    // The stale request lands while the diff tab is still inactive — it must
    // not silently repopulate diffSection for the new workspace.
    await act(async () => {
      resolveOldFolder!([{ path: "stale.txt", status: "M", hunks: [] }]);
      await oldFolderPromise;
      await Promise.resolve();
    });
    expect(screen.queryByText("stale.txt")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("new.txt")).toBeInTheDocument();
    expect(screen.queryByText("stale.txt")).not.toBeInTheDocument();
  });

  it("ignores a stale fetch that resolves after a newer scope's fetch already landed", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });

    // Every "all"-scoped call shares this single still-pending promise, and
    // every "staged"-scoped call resolves to the same fixed result — so the
    // assertions hold regardless of how many render passes each fetch fires
    // across (a pre-existing harness characteristic unrelated to this fix).
    let resolveAll: (files: { path: string; status: string; hunks: never[] }[]) => void;
    const allPromise = new Promise<{ path: string; status: string; hunks: never[] }[]>((resolve) => {
      resolveAll = resolve;
    });
    const stagedFiles = [{ path: "staged.txt", status: "A", hunks: [] }];
    mockReadGitDiff.mockImplementation((_folder: string, scope: string) =>
      scope === "staged" ? Promise.resolve(stagedFiles) : allPromise,
    );

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });

    // Switch scope before the first ("all") request resolves — its result
    // supersedes the still-pending one.
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("staged.txt")).toBeInTheDocument();

    // The stale "all" request finally resolves — it must not clobber the
    // "staged" result already on screen.
    await act(async () => {
      resolveAll!([{ path: "unstaged.txt", status: "M", hunks: [] }]);
      await allPromise;
      await Promise.resolve();
    });

    expect(screen.getByText("staged.txt")).toBeInTheDocument();
    expect(screen.queryByText("unstaged.txt")).not.toBeInTheDocument();
  });
});

describe("WorkspacePanel git-changed watch", () => {
  beforeEach(() => {
    gitChangedListener.current = null;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("invalidates the cached workspace file index on a matching git-changed event", async () => {
    const { useWorkspaceFileIndex } = await import("@/store/workspaceFileIndex");
    useWorkspaceFileIndex.setState({ entries: { "ws-1": { status: "done", files: ["a.ts"] } } });

    renderPanel();
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      gitChangedListener.current!({ payload: "/home/user/project" });
      vi.advanceTimersByTime(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(useWorkspaceFileIndex.getState().entries).not.toHaveProperty("ws-1");
  });

  it("refetches the diff on a matching git-changed event when the diff tab is active", async () => {
    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadGitDiff.mockClear();

    act(() => {
      gitChangedListener.current!({ payload: "/home/user/project" });
      vi.advanceTimersByTime(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
  });

  it("does not refetch the diff on a git-changed event while the diff tab is inactive", async () => {
    renderPanel();
    await act(async () => {
      await Promise.resolve();
    });
    mockReadGitDiff.mockClear();

    act(() => {
      gitChangedListener.current!({ payload: "/home/user/project" });
      vi.advanceTimersByTime(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).not.toHaveBeenCalled();
  });

  it("does not tear down and recreate the git watcher when the scope changes", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });

    const watchCallsBeforeScopeSwitch = mockInvoke.mock.calls.filter(
      ([cmd]) => cmd === "start_git_watch" || cmd === "stop_git_watch",
    ).length;

    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });

    // The ref-based indirection means the scope switch itself never tears
    // down and recreates start_git_watch/stop_git_watch.
    const watchCallsAfterScopeSwitch = mockInvoke.mock.calls.filter(
      ([cmd]) => cmd === "start_git_watch" || cmd === "stop_git_watch",
    ).length;
    expect(watchCallsAfterScopeSwitch).toBe(watchCallsBeforeScopeSwitch);
  });

  it("polls the remote diff every 5s while the diff tab is active, repeatedly", async () => {
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadRemoteGitDiff.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(2);

    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("myserver", "/home/user/project", "all");
  });

  it("does not stack overlapping poll requests when a fetch outlives the 5s interval", async () => {
    let resolveFetch: (files: { path: string; status: string; hunks: never[] }[]) => void;
    const slowFetch = new Promise<{ path: string; status: string; hunks: never[] }[]>((resolve) => {
      resolveFetch = resolve;
    });
    mockReadRemoteGitDiff.mockReturnValueOnce(Promise.resolve([{ path: "a.txt", status: "M", hunks: [] }]));

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadRemoteGitDiff.mockClear();
    mockReadRemoteGitDiff.mockImplementation(() => slowFetch);

    // Two full interval periods elapse while the poll's fetch is still pending —
    // a fixed-tick setInterval would have fired twice by now.
    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch!([{ path: "b.txt", status: "M", hunks: [] }]);
      await slowFetch;
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(1);
  });

  it("keeps re-arming the poll after a failing fetch instead of stopping", async () => {
    mockReadRemoteGitDiff.mockResolvedValueOnce([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadRemoteGitDiff.mockClear();
    mockReadRemoteGitDiff.mockRejectedValue(new Error("connection refused"));

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledTimes(2);
  });

  it("stops polling the remote diff once the diff tab is no longer active", async () => {
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByText("Run"));
    mockReadRemoteGitDiff.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });

    expect(mockReadRemoteGitDiff).not.toHaveBeenCalled();
  });

  it("does not poll a local (non-remote) diff", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadGitDiff.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });

    expect(mockReadGitDiff).not.toHaveBeenCalled();
  });

  it("refetches with the updated scope on a git-changed event after a scope switch", async () => {
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadGitDiff.mockClear();

    act(() => {
      gitChangedListener.current!({ payload: "/home/user/project" });
      vi.advanceTimersByTime(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "staged");
  });

  it("does not disable the diff refresh button while the background remote poll is loading (#408)", async () => {
    let resolvePoll: (files: { path: string; status: string; hunks: never[] }[]) => void;
    const pollPromise = new Promise<{ path: string; status: string; hunks: never[] }[]>((resolve) => {
      resolvePoll = resolve;
    });
    mockReadRemoteGitDiff.mockResolvedValueOnce([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });
    mockReadRemoteGitDiff.mockImplementation(() => pollPromise);

    // The 5s poll tick is now in flight (status: "loading") without the user
    // having touched the refresh button.
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole("button", { name: "Refresh diff" })).not.toBeDisabled();

    await act(async () => {
      resolvePoll!([{ path: "a.txt", status: "M", hunks: [] }]);
      await pollPromise;
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Refresh diff" })).not.toBeDisabled();
  });

  it("disables the diff refresh button while a manual refresh is in flight, and re-enables once it resolves", async () => {
    mockReadGitDiff.mockResolvedValueOnce([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await act(async () => {
      await Promise.resolve();
    });

    let resolveManual: (files: { path: string; status: string; hunks: never[] }[]) => void;
    const manualPromise = new Promise<{ path: string; status: string; hunks: never[] }[]>((resolve) => {
      resolveManual = resolve;
    });
    mockReadGitDiff.mockReturnValueOnce(manualPromise);

    const refreshButton = screen.getByRole("button", { name: "Refresh diff" });
    fireEvent.click(refreshButton);
    expect(refreshButton).toBeDisabled();

    await act(async () => {
      resolveManual!([{ path: "a.txt", status: "M", hunks: [] }]);
      await manualPromise;
      await Promise.resolve();
    });
    expect(refreshButton).not.toBeDisabled();
  });
});

describe("WorkspacePanel preview tab", () => {
  it("renders a preview tab that shows PreviewPaneBody", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /browser/i }));
    expect(screen.getByRole("textbox", { name: /browser url/i })).toBeInTheDocument();
  });

  it("shows the preview tab when panelActiveTabByWorkspace is set directly to 'preview' (#403)", () => {
    mockLayouts.current = { "ws-1": { root: null, activeSessionId: undefined } };
    const { rerender } = renderPanel();
    // PreviewPaneBody is always mounted (Task 13) so its unmount cleanup never
    // closes the floating preview window on tab switch — assert visibility via
    // the wrapper's `hidden` class rather than presence in the DOM.
    const wrapper = screen.getByRole("textbox", { name: /browser url/i }).parentElement;
    expect(wrapper).toHaveClass("hidden");

    // Mirrors what revealWorkspacePanelTab (Globe button, dev-server-detected
    // toast, command palette) does: writes panelActiveTabByWorkspace
    // directly, rather than bumping a counter this component has to diff —
    // avoids the mount-timing race #403 was filed for, since activeTab reads
    // this setting reactively on every render, including the very first one.
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-1": "preview" } },
    });
    rerender(<WorkspacePanel {...DEFAULT_PROPS} />);
    expect(wrapper).not.toHaveClass("hidden");
  });

  it("switches to the config tab when envEditRequest increments for this workspace (#334)", () => {
    const { rerender } = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /browser/i }));
    expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute("aria-selected", "false");

    mockEnvEditRequest.current = { "ws-1": 1 };
    rerender(<WorkspacePanel {...DEFAULT_PROPS} />);
    expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not false-trigger a switch to config when switching to a workspace whose own envEditRequest counter happens to differ (#334)", () => {
    mockWorkspaces.current = [{ id: "ws-1" }, { id: "ws-2" }];
    mockEnvEditRequest.current = { "ws-1": 0, "ws-2": 3 };
    // ws-2's own stored tab is "diff" — distinct from the "tools" fallback —
    // so a false trigger (forcing "tools" purely because envEditRequest's
    // value changed on switching workspaces) is observable.
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-2": "diff" } },
    });
    const { rerender } = renderPanel({ workspaceId: "ws-1" });
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" folder="/home/user/other" />);
    expect(screen.getByRole("tab", { name: "Diff" })).toHaveAttribute("aria-selected", "true");
  });

  it("passes the workspace's preview url, detected url and remoteHost to PreviewPaneBody", () => {
    mockPreviewUrls.current = { "ws-1": "http://localhost:3000" };
    mockPreviewDetections.current = { "ws-1": "http://localhost:4000" };
    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByRole("tab", { name: /browser/i }));

    expect(capturedPreviewPaneBodyProps.current?.paneId).toBe("ws-1");
    expect(capturedPreviewPaneBodyProps.current?.workspaceId).toBe("ws-1");
    expect(capturedPreviewPaneBodyProps.current?.url).toBe("http://localhost:3000");
    expect(capturedPreviewPaneBodyProps.current?.detectedUrl).toBe("http://localhost:4000");
    expect(capturedPreviewPaneBodyProps.current?.remoteHost).toBe("myserver");
  });

  it("forwards onOpenUrl to openPreviewPane for this workspace", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /browser/i }));

    const onOpenUrl = capturedPreviewPaneBodyProps.current?.onOpenUrl as (url: string) => void;
    onOpenUrl("http://localhost:5000");
    expect(mockOpenPreviewPane).toHaveBeenCalledWith("ws-1", "http://localhost:5000");
  });

  it("passes isActive=false to PreviewPaneBody while another tab is showing, true once the browser tab is selected (#336)", () => {
    renderPanel();
    expect(capturedPreviewPaneBodyProps.current?.isActive).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: /browser/i }));
    expect(capturedPreviewPaneBodyProps.current?.isActive).toBe(true);

    fireEvent.click(screen.getByRole("tab", { name: "Run" }));
    expect(capturedPreviewPaneBodyProps.current?.isActive).toBe(false);
  });
});

describe("active tab scoped per workspace (#274)", () => {
  it("defaults to the Run tab", () => {
    renderPanel();
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("aria-selected", "true");
  });

  it("remembers the tab selected for this workspace across re-renders", () => {
    const { rerender } = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} width={300} />);
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not leak the active tab from one workspace into another", () => {
    const { rerender } = renderPanel({ workspaceId: "ws-1" });
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" folder="/home/user/other" />);
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-1" />);
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the Run tab when the stored value isn't a known tab id (stale/hand-edited settings.json)", () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        panelActiveTabByWorkspace: { "ws-1": "removed-tab" },
      },
    });
    renderPanel();
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Run/Config split (#525)", () => {
  it("maps a persisted legacy 'tools' tab to Run", () => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-1": "tools" } },
    });
    renderPanel();
    expect(screen.getByRole("tab", { name: "Run" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the account picker and workspace config in Config, not Run", () => {
    renderPanel();
    const run = screen.getByRole("tabpanel", { name: "Run" });
    expect(within(run).queryByTestId("account-picker")).not.toBeInTheDocument();
    expect(within(run).getByLabelText("Log pane command")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Config" }));
    const config = screen.getByRole("tabpanel", { name: "Config" });
    expect(within(config).getByTestId("account-picker")).toBeInTheDocument();
    expect(within(config).getByTestId("atelier-run-panel")).toBeInTheDocument();
  });

  it("shows the script filter even before any scripts have loaded", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    renderPanel();
    expect(screen.getByLabelText("Filter scripts")).toBeInTheDocument();
  });

  it("collapses tabs to icons with labelled tooltips below the collapse width", () => {
    renderPanel({ width: 300 });
    expect(screen.queryByText("Browser")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();
  });
});

describe("multi-root workspace panel (#288)", () => {
  it("does not render a root switcher for a single-root workspace", () => {
    renderPanel();
    expect(screen.queryByRole("navigation", { name: "Workspace root" })).not.toBeInTheDocument();
  });

  it("renders a root switcher with the primary root active when the workspace has secondary roots", () => {
    renderPanel({ folders: ["/home/user/other-root"] });
    expect(screen.getByRole("navigation", { name: "Workspace root" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "project" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "other-root" })).not.toHaveAttribute("aria-current");
  });

  it("scopes git status, git diff and npm scripts to the selected secondary root", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([]);
    renderPanel({ folders: ["/home/user/other-root"] });

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(capturedFileExplorerProps.current?.folder).toBe("/home/user/other-root");

    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/other-root", "all");
  });

  it("scopes FileExplorer to the primary folder while a secondary root exists but isn't selected", () => {
    renderPanel({ folders: ["/home/user/other-root"] });
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.folder).toBe("/home/user/project");
  });

  it("falls back to the primary folder when the stored root isn't among the workspace's current roots", () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        panelActiveRootByWorkspace: { "ws-1": "/no/longer/a/root" },
      },
    });
    renderPanel({ folders: ["/home/user/other-root"] });
    expect(screen.getByRole("button", { name: "project" })).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedFileExplorerProps.current?.folder).toBe("/home/user/project");
  });

  it("deduplicates a secondary root that repeats the primary folder", () => {
    renderPanel({ folders: ["/home/user/project", "/home/user/other-root"] });
    expect(screen.getAllByRole("button", { name: "project" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "other-root" })).toBeInTheDocument();
  });

  it("fetches git status and npm scripts against the selected secondary root", async () => {
    vi.useFakeTimers();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });
    renderPanel({ folders: ["/home/user/other-root"] });

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("read_npm_scripts", { folder: "/home/user/other-root" });
    expect(mockInvoke).toHaveBeenCalledWith("read_git_status", { folder: "/home/user/other-root" });
    vi.useRealTimers();
  });

  it("fetches make targets against the selected secondary root once the make section is expanded", async () => {
    mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      if (cmd === "read_make_targets") {
        return Promise.resolve(args?.folder === "/home/user/other-root" ? ["build"] : ["default-root-target"]);
      }
      return Promise.resolve(null);
    });
    renderPanel({ folders: ["/home/user/other-root"] });

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "make targets" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("read_make_targets", { folder: "/home/user/other-root" });
    expect(screen.getByText("build")).toBeInTheDocument();
  });

  it("resets the Files/Diff tab state on a root switch, the same as on a workspace switch", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);
    renderPanel({ folders: ["/home/user/other-root"] });

    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockReadGitDiff).toHaveBeenLastCalledWith("/home/user/project", "staged");

    mockReadGitDiff.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/other-root", "all");
  });

  it("still runs the workspace's Setup/Run command in the primary folder when a secondary root is selected", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") {
        return Promise.resolve({ run_command: "pwsh.exe", run_args_prefix: ["-NoLogo", "-Command"] });
      }
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    renderPanel({ folders: ["/home/user/other-root"] });
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      await Promise.resolve();
    });

    const onRun = capturedRunPanelProps.current!.onRun as (label: string, command: string) => void;
    onRun("Run", "npm run dev");

    expect(DEFAULT_PROPS.onRunScript).toHaveBeenCalledWith({
      name: "Run",
      command: "pwsh.exe",
      args: ["-NoLogo", "-Command", "npm run dev"],
      cwd: "/home/user/project",
    });
  });
});
