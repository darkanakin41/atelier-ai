import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, act, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import React from "react";

// ---------------------------------------------------------------------------
// Hoisted mock state
// ---------------------------------------------------------------------------
const {
  mockWorkspaces,
  mockOpenFile,
  mockLayouts,
  mockInvoke,
  mockOpenPreviewPane,
  mockPreviewUrls,
  mockPreviewDetections,
  mockPreviewFocusRequest,
} = vi.hoisted(() => ({
  mockWorkspaces: { current: [] as { id: string; accountId?: string }[] },
  mockOpenFile: vi.fn(),
  mockLayouts: { current: {} as Record<string, { root: unknown; activeSessionId?: string }> },
  mockInvoke: vi.fn().mockResolvedValue([]),
  mockOpenPreviewPane: vi.fn(),
  mockPreviewUrls: { current: {} as Record<string, string | null> },
  mockPreviewDetections: { current: {} as Record<string, string> },
  mockPreviewFocusRequest: { current: {} as Record<string, number> },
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
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: unknown) => unknown) =>
    sel({
      workspaces: mockWorkspaces.current,
      layouts: mockLayouts.current,
      openFile: mockOpenFile,
      previewUrls: mockPreviewUrls.current,
      previewDetections: mockPreviewDetections.current,
      previewFocusRequest: mockPreviewFocusRequest.current,
      openPreviewPane: mockOpenPreviewPane,
    }),
}));

vi.mock("@/store/skills", () => ({
  useSkills: (sel: (s: unknown) => unknown) =>
    sel({
      rows: [],
      status: "idle",
      serverAvailable: false,
      view: vi.fn(),
      refresh: vi.fn(),
      install: vi.fn(),
      update: vi.fn(),
      upload: vi.fn(),
    }),
}));

vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: unknown) => unknown) =>
    sel({ files: {}, add: vi.fn() }),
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
  SkillList: () => <div data-testid="skill-list" />,
}));

vi.mock("@/components/organisms/SkillDetail", () => ({
  SkillDetail: () => <div data-testid="skill-detail" />,
}));

const { capturedPreviewPaneBodyProps } = vi.hoisted(() => ({
  capturedPreviewPaneBodyProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/PreviewPaneBody", () => ({
  PreviewPaneBody: (props: Record<string, unknown>) => {
    capturedPreviewPaneBodyProps.current = props;
    return <input aria-label="Preview URL" defaultValue="" />;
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
  ToolSection: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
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

const { mockReadGitDiff, mockReadRemoteGitDiff } = vi.hoisted(() => ({
  mockReadGitDiff: vi.fn().mockResolvedValue([]),
  mockReadRemoteGitDiff: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/gitDiff", () => ({
  readGitDiff: mockReadGitDiff,
  readRemoteGitDiff: mockReadRemoteGitDiff,
}));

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
  width: 260,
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
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue([]);
  mockReadGitDiff.mockReset();
  mockReadGitDiff.mockResolvedValue([]);
  mockReadRemoteGitDiff.mockReset();
  mockReadRemoteGitDiff.mockResolvedValue([]);
  mockOpenPreviewPane.mockClear();
  mockPreviewUrls.current = {};
  mockPreviewDetections.current = {};
  mockPreviewFocusRequest.current = {};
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

  it("does not render WorkspaceConfigPanel for a remote workspace", () => {
    renderPanel({ remoteHost: "myserver" });
    expect(screen.queryByTestId("atelier-run-panel")).not.toBeInTheDocument();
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
        "bash -il -c \"cd '/home/user/project' && tail -f build.log\"",
      ],
      cwd: undefined,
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
    expect(capturedAccountPickerProps.current!.workspaceId).toBe("ws-1");
    expect(capturedAccountPickerProps.current!.remoteHost).toBeUndefined();
  });

  it("renders AccountPicker for a remote workspace too — this is the fix", () => {
    renderPanel({ remoteHost: "myserver" });
    expect(screen.getByTestId("account-picker")).toBeInTheDocument();
    expect(capturedAccountPickerProps.current!.remoteHost).toBe("myserver");
    // WorkspaceConfigPanel stays local-only; AccountPicker must not.
    expect(screen.queryByTestId("atelier-run-panel")).not.toBeInTheDocument();
  });

  it("passes the current workspace's own accountId, not another workspace's", () => {
    mockWorkspaces.current = [
      { id: "ws-1", accountId: "acc-1" },
      { id: "ws-2", accountId: "acc-2" },
    ];
    renderPanel({ workspaceId: "ws-1" });
    expect(capturedAccountPickerProps.current!.accountId).toBe("acc-1");
  });

  it("passes accountId undefined when the workspace has none set", () => {
    mockWorkspaces.current = [{ id: "ws-1" }];
    renderPanel();
    expect(capturedAccountPickerProps.current!.accountId).toBeUndefined();
  });
});

describe("WorkspacePanel Files tab file open", () => {
  beforeEach(() => {
    mockOpenFile.mockClear();
    mockLayouts.current = {};
  });

  it("calls openFile on the workspaces store when a file is selected", () => {
    renderPanel();
    fireEvent.click(screen.getByText("files"));
    const onFileSelect = capturedFileExplorerProps.current?.onFileSelect as
      | ((file: { name: string; path: string }) => void)
      | undefined;
    onFileSelect?.({ name: "App.tsx", path: "/repo/src/App.tsx" });
    expect(mockOpenFile).toHaveBeenCalledWith("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });
  });

  it("does not render an inline CodeViewer beside the file tree", () => {
    renderPanel();
    fireEvent.click(screen.getByText("files"));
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
    fireEvent.click(screen.getByText("files"));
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
    fireEvent.click(screen.getByText("files"));
    expect(capturedFileExplorerProps.current?.selectedPath).toBeUndefined();
  });

  it("passes selectedPath undefined when the workspace has no layout root", () => {
    mockLayouts.current = { "ws-1": { root: null } };
    renderPanel();
    fireEvent.click(screen.getByText("files"));
    expect(capturedFileExplorerProps.current?.selectedPath).toBeUndefined();
  });
});

describe("WorkspacePanel Files tab navigation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults the file explorer to the root on first open", () => {
    renderPanel();
    expect(capturedFileExplorerProps.current?.currentPath).toEqual([]);
  });

  it("does not jump to a git-status file's directory when switching to the Files tab", async () => {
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

    fireEvent.click(screen.getByText("files"));
    expect(capturedFileExplorerProps.current?.currentPath).toEqual([]);
  });

  it("stays wherever the explorer was on subsequent tab switches", () => {
    renderPanel();
    fireEvent.click(screen.getByText("files"));

    const onNavigate = capturedFileExplorerProps.current?.onNavigate as (path: string[]) => void;
    act(() => {
      onNavigate(["some", "folder"]);
    });
    expect(capturedFileExplorerProps.current?.currentPath).toEqual(["some", "folder"]);

    fireEvent.click(screen.getByRole("button", { name: /preview/i }));
    fireEvent.click(screen.getByText("files"));

    expect(capturedFileExplorerProps.current?.currentPath).toEqual(["some", "folder"]);
  });
});

describe("WorkspacePanel diff tab", () => {
  it("renders a diff tab in the tab bar", () => {
    renderPanel();
    expect(screen.getByText("diff")).toBeInTheDocument();
  });

  it("fetches and renders the diff panel when the diff tab is selected", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") return Promise.resolve({ run_command: "sh", run_args_prefix: [] });
      if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [] });
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project");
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
    fireEvent.click(screen.getByText("diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("myserver", "/home/user/project");
    expect(screen.getByText("b.txt")).toBeInTheDocument();
  });

  it("does not fetch the diff before the diff tab is selected", () => {
    renderPanel();
    expect(mockReadGitDiff).not.toHaveBeenCalled();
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

  it("refetches the diff on a matching git-changed event when the diff tab is active", async () => {
    renderPanel();
    fireEvent.click(screen.getByText("diff"));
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

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project");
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
});

describe("WorkspacePanel preview tab", () => {
  it("renders a preview tab that shows PreviewPaneBody", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));
    expect(screen.getByRole("textbox", { name: /preview url/i })).toBeInTheDocument();
  });

  it("switches to the preview tab when previewFocusRequest increments for this workspace", () => {
    mockLayouts.current = { "ws-1": { root: null, activeSessionId: undefined } };
    const { rerender } = renderPanel();
    // PreviewPaneBody is always mounted (Task 13) so its unmount cleanup never
    // closes the floating preview window on tab switch — assert visibility via
    // the wrapper's `hidden` class rather than presence in the DOM.
    const wrapper = screen.getByRole("textbox", { name: /preview url/i }).parentElement;
    expect(wrapper).toHaveClass("hidden");

    mockPreviewFocusRequest.current = { "ws-1": 1 };
    rerender(<WorkspacePanel {...DEFAULT_PROPS} />);
    expect(wrapper).not.toHaveClass("hidden");
  });

  it("passes the workspace's preview url, detected url and remoteHost to PreviewPaneBody", () => {
    mockPreviewUrls.current = { "ws-1": "http://localhost:3000" };
    mockPreviewDetections.current = { "ws-1": "http://localhost:4000" };
    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));

    expect(capturedPreviewPaneBodyProps.current?.paneId).toBe("ws-1");
    expect(capturedPreviewPaneBodyProps.current?.workspaceId).toBe("ws-1");
    expect(capturedPreviewPaneBodyProps.current?.url).toBe("http://localhost:3000");
    expect(capturedPreviewPaneBodyProps.current?.detectedUrl).toBe("http://localhost:4000");
    expect(capturedPreviewPaneBodyProps.current?.remoteHost).toBe("myserver");
  });

  it("forwards onOpenUrl to openPreviewPane for this workspace", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));

    const onOpenUrl = capturedPreviewPaneBodyProps.current?.onOpenUrl as (url: string) => void;
    onOpenUrl("http://localhost:5000");
    expect(mockOpenPreviewPane).toHaveBeenCalledWith("ws-1", "http://localhost:5000");
  });
});
