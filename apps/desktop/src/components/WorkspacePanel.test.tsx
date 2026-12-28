import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, act, fireEvent, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { useSettings } from "@/store/settings";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";
import React from "react";
import { commitDrafts } from "@/lib/commitDrafts";
import { revealWorkspacePanelTab, takeReviewRequest } from "@/lib/workspacePanelTab";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { useSharedChanges } from "@/store/sharedChanges";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects } from "@/store/projects";
import { checkKey } from "@/lib/projectCheck";
import { makeCheckResult } from "@/test/checkFixtures";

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
  mockOpenRequest,
  mockOpenFile,
  mockLayouts,
  mockLastFocusedTerminalPane,
  mockInvoke,
  mockOpenPreviewPane,
  mockPreviewUrls,
  mockPreviewDetections,
} = vi.hoisted(() => ({
  mockWorkspaces: {
    current: [] as { id: string; name?: string; folder?: string; projectId?: string }[],
  },
  mockOpenRequest: { current: 0 },
  mockOpenFile: vi.fn(),
  mockLayouts: { current: {} as Record<string, { root: unknown; activeSessionId?: string }> },
  mockLastFocusedTerminalPane: { current: {} as Record<string, string> },
  mockInvoke: vi.fn().mockResolvedValue([]),
  mockOpenPreviewPane: vi.fn(),
  mockPreviewUrls: { current: {} as Record<string, string | null> },
  mockPreviewDetections: { current: {} as Record<string, string> },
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

vi.mock("@/store/workspaces", async () => {
  const { findAgentTarget } = await import("@/lib/paneTree");
  const state = () => ({
    workspaces: mockWorkspaces.current,
    openRequest: mockOpenRequest.current,
    layouts: mockLayouts.current,
    lastFocusedTerminalPane: mockLastFocusedTerminalPane.current,
    openFile: mockOpenFile,
    previewUrls: mockPreviewUrls.current,
    previewDetections: mockPreviewDetections.current,
    openPreviewPane: mockOpenPreviewPane,
  });
  return {
    useWorkspaces: Object.assign((sel: (s: ReturnType<typeof state>) => unknown) => sel(state()), {
      getState: state,
    }),
    TERMINAL_PANE_KINDS: new Set(["agent", "terminal", "script"]),
    useAgentTarget: (id: string) =>
      findAgentTarget(mockLayouts.current[id] as WorkspaceLayout | undefined, mockLastFocusedTerminalPane.current[id]),
  };
});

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

vi.mock("@/components/atoms/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { mockToastError, mockToastSuccess } = vi.hoisted(() => ({ mockToastError: vi.fn(), mockToastSuccess: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mockToastError, success: mockToastSuccess } }));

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
};

function renderPanel(propsOverride: Partial<React.ComponentProps<typeof WorkspacePanel>> = {}) {
  return render(<WorkspacePanel {...DEFAULT_PROPS} {...propsOverride} />);
}

beforeEach(() => {
  mockWorkspaces.current = [{ id: "ws-1", name: "Billing", folder: "/home/user/project" }];
  mockOpenRequest.current = 0;
  mockToastSuccess.mockClear();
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
  commitDrafts.clear();
  mockToastError.mockClear();
  mockOpenPreviewPane.mockClear();
  mockPreviewUrls.current = {};
  mockPreviewDetections.current = {};
  mockLastFocusedTerminalPane.current = {};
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

describe("WorkspacePanel send review notes", () => {
  const layoutWith = (...sessions: { sessionId: string; kind: string }[]) => ({
    "ws-1": {
      root: {
        id: "split-1",
        type: "split",
        direction: "horizontal",
        sizes: sessions.map(() => 1 / sessions.length),
        children: sessions.map((session) => ({ id: `leaf-${session.sessionId}`, type: "leaf", session: { ...session, status: "done" } })),
      },
      activeSessionId: sessions[0].sessionId,
    },
  });
  const ptyWrites = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === "pty_write");

  async function openDiff() {
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [] }]);
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await screen.findAllByTitle("src/a.rs");
  }

  it("writes to the agent session, not the shell that was focused last", async () => {
    mockLayouts.current = layoutWith({ sessionId: "sh", kind: "terminal" }, { sessionId: "ag", kind: "agent" });
    mockLastFocusedTerminalPane.current = { "ws-1": "sh:0" };
    await openDiff();

    fireEvent.click(screen.getByRole("button", { name: "Send notes to #02" }));

    expect(await screen.findByText("Sent to #02")).toBeInTheDocument();
    expect(ptyWrites()).toHaveLength(1);
    const { id, data } = ptyWrites()[0][1];
    expect(id).toBe("ag:0");
    expect(data).toContain("Review brief");
    expect(data).not.toMatch(/[\r\n]/);
  });

  it("disables sending when the workspace only has a shell", async () => {
    mockLayouts.current = layoutWith({ sessionId: "sh", kind: "terminal" });
    mockLastFocusedTerminalPane.current = { "ws-1": "sh:0" };
    await openDiff();
    expect(screen.getByRole("button", { name: "No agent to send notes to" })).toBeDisabled();
  });
});

describe("WorkspacePanel project check", () => {
  const FOLDER = "/home/user/project";
  const key = checkKey({ folder: FOLDER });
  const openDiff = async () => {
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {});
  };

  beforeEach(() => {
    mockWorkspaces.current = [{ id: "ws-1", name: "Billing", folder: FOLDER, projectId: "p1" }];
    useProjects.setState({
      projects: [{ id: "p1", name: "store", folders: [], defaultAgentId: "claude", createdAt: 0, check: { command: "pnpm check", automatic: false, timeoutMinutes: 10 } }],
    });
    useProjectChecks.setState({ runs: [], results: { [key]: makeCheckResult({ result: "failed", exitCode: 1, output: "boom\n" }) }, workStates: {} });
    mockInvoke.mockImplementation(async (cmd: string) => (cmd === "read_work_state" ? "s2" : null));
  });
  afterEach(() => {
    mockLayouts.current = {};
    useProjects.setState({ projects: [] });
    useProjectChecks.setState({ results: {}, workStates: {} });
  });

  it("puts a failure in the agent's prompt without sending it", async () => {
    mockLayouts.current = {
      "ws-1": { root: { id: "l", type: "leaf", session: { sessionId: "ag", kind: "agent", status: "done", name: "fix" } }, activeSessionId: "ag" },
    };
    renderPanel();
    await openDiff();
    fireEvent.click(screen.getByRole("button", { name: "Put in the agent's prompt" }));
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("Put in the prompt of fix"));
    const { data } = mockInvoke.mock.calls.find(([cmd]) => cmd === "pty_write")![1];
    expect(data).toContain("boom");
    expect(data).not.toMatch(/[\r\n]/);
  });

  it("offers no prompt without an agent", async () => {
    renderPanel();
    await openDiff();
    expect(screen.getByRole("region", { name: "Check" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Put in the agent's prompt" })).not.toBeInTheDocument();
  });

  it("says why the text was refused, and writes nothing to an agent that waits for an answer", async () => {
    mockLayouts.current = {
      "ws-1": { root: { id: "l", type: "leaf", session: { sessionId: "ag", kind: "agent", status: "blocked", name: "fix" } }, activeSessionId: "ag" },
    };
    renderPanel();
    await openDiff();
    fireEvent.click(screen.getByRole("button", { name: "Put in the agent's prompt" }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("This agent needs you. Answer it, then send again."));
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "pty_write")).toEqual([]);
  });

  it("compares the files with the result when the diff is read", async () => {
    renderPanel();
    await openDiff();
    expect(await screen.findByText("Failed, but files changed since")).toBeInTheDocument();
  });

  it("belongs to the first root only", async () => {
    renderPanel({ folders: ["/home/user/other-root"] });
    await openDiff();
    expect(screen.getByRole("region", { name: "Check" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Check" })).not.toBeInTheDocument();
  });
});

describe("WorkspacePanel diff <-> file jump (issue 280)", () => {
  beforeEach(() => {
    mockInvoke.mockResolvedValue(null);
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

    fireEvent.click(screen.getAllByTitle("src/a.rs")[0], { ctrlKey: true });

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

    fireEvent.click(screen.getAllByTitle("README.md")[0], { ctrlKey: true });

    const file = { name: "README.md", path: "/home/user/project/README.md" };
    await waitFor(() => expect(mockOpenFile).toHaveBeenCalledWith("ws-1", file));
    expect(mockAddRecentFile).toHaveBeenCalledWith("ws-1", file);
  });

  describe("in a workspace folder that is a subdirectory of the repo", () => {
    const APP = "/home/user/repo/packages/app";
    const repoInfo = (repoPrefix: string) => ({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [], repoPrefix });
    const mockRepoInfo = (impl: (folder: string) => Promise<unknown>) =>
      mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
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
      fireEvent.click(screen.getAllByTitle(label)[0], { ctrlKey: true });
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

    const summaryInput = screen.getByLabelText("Commit summary");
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

    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug" } });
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

    const summaryInput = screen.getByLabelText("Commit summary") as HTMLInputElement;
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
    expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();

    // The "unstaged" scope forces every row's `staged` flag to false — a naive
    // recompute from this fetch's result would wrongly disable the box even
    // though the staged file from the "all" scope above is still staged.
    mockReadGitDiff.mockResolvedValueOnce([{ path: "src/b.rs", status: "M", hunks: [], staged: false }]);
    fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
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

    expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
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
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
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
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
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
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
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
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
      settleStagedCheck([]);
      await flush();

      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
    });

    it("stages the rest of a partly staged file, then re-checks whether anything is still staged", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "gone.rs", status: "A", hunks: [], staged: true, partlyStaged: true }]);
      await openDiff();
      mockReadGitDiff.mockResolvedValue([{ path: "gone.rs", status: "D", hunks: [], staged: false, partlyStaged: true }]);
      fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
      await flush();
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
      mockReadGitDiff.mockResolvedValue([]);

      fireEvent.click(screen.getByRole("button", { name: "Stage the rest of gone.rs" }));
      await flush();

      expect(mockStageGitFile).toHaveBeenCalledWith("/home/user/project", "gone.rs");
      expect(mockUnstageGitFile).not.toHaveBeenCalled();
      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "staged");
      expect(screen.queryByPlaceholderText(/^summary$/i)).not.toBeInTheDocument();
    });

    it("re-checks the index after Stage all from the 'unstaged' view, as it can undo the only staged change", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "gone.rs", status: "A", hunks: [], staged: true, partlyStaged: true }]);
      await openDiff();
      mockReadGitDiff.mockResolvedValue([{ path: "gone.rs", status: "D", hunks: [], staged: false, partlyStaged: true }]);
      fireEvent.click(screen.getByRole("button", { name: "Unstaged" }));
      await flush();
      expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
      mockReadGitDiff.mockResolvedValue([]);

      fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
      await flush();

      expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "staged");
      expect(screen.queryByPlaceholderText(/^summary$/i)).not.toBeInTheDocument();
    });

    it("unstages a partly staged file from the 'staged' view", async () => {
      mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true, partlyStaged: true }]);
      await openDiff();
      fireEvent.click(screen.getByRole("button", { name: "Staged" }));
      await flush();

      fireEvent.click(screen.getByRole("button", { name: "Unstage src/a.rs" }));
      await flush();

      expect(mockUnstageGitFile).toHaveBeenCalledWith("/home/user/project", "src/a.rs");
      expect(mockStageGitFile).not.toHaveBeenCalled();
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

  it("marks the diff tab's count unknown while the status can't be read, silently, until a diff loads", async () => {
    vi.useFakeTimers();
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    let hostIsUp = false;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_remote_git_status") return hostIsUp ? Promise.resolve({ "a.rs": "M", "b.rs": "M" }) : Promise.reject(new Error("host gone"));
      return Promise.resolve(null);
    });
    mockReadRemoteGitDiff.mockImplementation(() => (hostIsUp ? Promise.resolve([]) : Promise.reject(new Error("host gone"))));
    renderPanel({ remoteHost: "box" });
    await tick(300);
    expect(screen.getByRole("img", { name: "Couldn't read changes" })).toBeInTheDocument();

    fireEvent.click(screen.getByText("Diff"));
    await tick(20000);
    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "read_remote_git_status")).toHaveLength(1);

    hostIsUp = true;
    await tick(5000);
    expect(screen.queryByRole("img", { name: "Couldn't read changes" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("2 changed")).toBeInTheDocument();
  });

  it("reads a failed status again with every poll, rendering nothing until it works", async () => {
    vi.useFakeTimers();
    let statusWorks = false;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_remote_git_status") return statusWorks ? Promise.resolve({ "a.rs": "M" }) : Promise.reject(new Error("busy"));
      return Promise.resolve(null);
    });
    const onRender = vi.fn();
    render(
      <React.Profiler id="panel" onRender={onRender}>
        <WorkspacePanel {...DEFAULT_PROPS} remoteHost="box" />
      </React.Profiler>,
    );
    fireEvent.click(screen.getByText("Diff"));
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(screen.getByRole("img", { name: "Couldn't read changes" })).toBeInTheDocument();
    const reads = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === "read_remote_git_status").length;
    const before = reads();
    onRender.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(10000));
    expect(reads()).toBe(before + 2);
    expect(onRender).not.toHaveBeenCalled();

    statusWorks = true;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByLabelText("1 changed")).toBeInTheDocument();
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
  const withInvokeDefaults = (overrides: (cmd: string) => Promise<unknown> | undefined) =>
    ((cmd: string) => {
      const override = overrides(cmd);
      if (override !== undefined) return override;
      return Promise.resolve([]);
    });

  it("renders a dedicated git tab in the tab bar", () => {
    renderPanel();
    expect(screen.getByRole("tab", { name: "Git" })).toBeInTheDocument();
  });

  it("shows the Git panel in its own tab for a repo workspace", async () => {
    mockInvoke.mockImplementation(
      withInvokeDefaults((cmd) =>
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

  it.each([true, false])("offers to finish the folder from the review and the Git tab when linked is %s", async (isLinked) => {
    mockInvoke.mockImplementation(
      withInvokeDefaults((cmd) =>
        cmd === "read_git_repo_info"
          ? Promise.resolve({ isRepo: true, branch: "feat", dirtyCount: 0, worktrees: [], repoPrefix: "", isLinked })
          : undefined,
      ),
    );
    const onFinishWorktree = vi.fn();
    renderPanel({ onFinishWorktree });
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    const buttons = screen.queryAllByRole("button", { name: "Finish this worktree", hidden: true });
    buttons.forEach((button) => fireEvent.click(button));
    expect(onFinishWorktree.mock.calls).toEqual(isLinked ? [["/home/user/project"], ["/home/user/project"]] : []);
  });

  it("shows a not-a-repo message in the git tab for a non-repo workspace", async () => {
    mockInvoke.mockImplementation(
      withInvokeDefaults((cmd) =>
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
      withInvokeDefaults((cmd) =>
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
      withInvokeDefaults((cmd) =>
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
    // The default active tab is "files", so the Git pane starts hidden.
    const wrapper = screen.getByText("Branches").closest('[role="tabpanel"]');
    expect(wrapper).toHaveClass("hidden");

    fireEvent.click(screen.getByRole("tab", { name: "Git" }));
    expect(wrapper).not.toHaveClass("hidden");

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(wrapper).toHaveClass("hidden");
    expect(screen.getByText("Branches")).toBeInTheDocument();
  });
});

describe("WorkspacePanel diff tab", () => {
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
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });

    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));

    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(780));

    fireEvent.click(screen.getByRole("tab", { name: /^files$/i }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(430));
  });

  it("gives the panel its width back when a workspace on another tab takes the place of a review", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelWidth: 430, panelActiveTabByWorkspace: { "ws-2": "files" } },
    });
    const { rerender } = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    expect(useSettings.getState().layout.panelWidth).toBe(780);

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" />);
    await act(async () => {});
    expect(useSettings.getState().layout.panelWidth).toBe(430);
  });

  it("does not make the panel smaller when little room is left", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1100, configurable: true });
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelWidth: 430 } });
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    expect(screen.getByRole("button", { name: "Exit review" })).toBeInTheDocument();
    await act(async () => {});
    expect(useSettings.getState().layout.panelWidth).toBe(430);
  });

  it("honours an explicit Exit review and does not re-widen on the next visit", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelWidth: 430 } });
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });

    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(780));

    fireEvent.click(screen.getByRole("button", { name: "Exit review" }));
    await waitFor(() => expect(useSettings.getState().layout.panelWidth).toBe(430));

    fireEvent.click(screen.getByRole("tab", { name: /^files$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(useSettings.getState().layout.panelWidth).toBe(430);
  });

  it("fetches and renders the diff panel when the diff tab is selected", async () => {
    mockInvoke.mockResolvedValue(null);
    mockReadGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [] }]);

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadGitDiff).toHaveBeenCalledWith("/home/user/project", "all");
    expect(screen.getAllByTitle("a.txt")[0]).toBeInTheDocument();
  });

  it("fetches via the remote diff reader for a remote workspace", async () => {
    mockInvoke.mockResolvedValue(null);
    mockReadRemoteGitDiff.mockResolvedValue([{ path: "b.txt", status: "A", hunks: [] }]);

    renderPanel({ remoteHost: "myserver" });
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("myserver", "/home/user/project", "all");
    expect(screen.getAllByTitle("b.txt")[0]).toBeInTheDocument();
  });

  it("does not fetch the diff before the diff tab is selected", () => {
    renderPanel();
    expect(mockReadGitDiff).not.toHaveBeenCalled();
  });

  it("shows an error state instead of 'No changes.' when the diff fetch fails", async () => {
    mockInvoke.mockResolvedValue(null);
    mockReadGitDiff.mockRejectedValue(new Error("not a git repository"));

    renderPanel();
    fireEvent.click(screen.getByText("Diff"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows a good diff beside why its untracked files are missing, and never calls it clean", async () => {
    const files = [{ path: "src/a.rs", status: "M", hunks: [], staged: false }];
    mockReadGitDiff.mockResolvedValueOnce(Object.assign(files, { untrackedError: "bash: not found" }));
    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    expect(await screen.findByText("Couldn't load untracked files — bash: not found")).toBeInTheDocument();
    expect(screen.getAllByText(/a\.rs/).length).toBeGreaterThan(0);

    mockReadGitDiff.mockResolvedValueOnce(Object.assign([], { untrackedError: "still not found" }));
    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    expect(await screen.findByText("Couldn't load untracked files — still not found")).toBeInTheDocument();
    expect(screen.queryByText("No changes.")).not.toBeInTheDocument();
  });

  it("drops the workspace's change summary when its diff can no longer be read", async () => {
    mockReadGitDiff.mockResolvedValueOnce([{ path: "a.rs", status: "M", hunks: [], staged: false }]);
    renderPanel();
    fireEvent.click(screen.getByText("Diff"));
    await waitFor(() => expect(useWorkspaceGitSummary.getState().byWorkspace["ws-1"]?.files).toBe(1));

    mockReadGitDiff.mockRejectedValueOnce(new Error("host gone"));
    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    await waitFor(() => expect(useWorkspaceGitSummary.getState().byWorkspace).not.toHaveProperty("ws-1"));
  });

  it("does not flash the loading skeleton on a repeat fetch after an already-known error", async () => {
    mockInvoke.mockResolvedValue(null);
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
    mockInvoke.mockResolvedValue(null);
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
    mockInvoke.mockResolvedValue(null);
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
    mockInvoke.mockResolvedValue(null);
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
    mockInvoke.mockResolvedValue(null);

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
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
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
    expect(screen.getAllByTitle("new.txt")[0]).toBeInTheDocument();
    expect(screen.queryByText("stale.txt")).not.toBeInTheDocument();
  });

  it("ignores a stale fetch that resolves after a newer scope's fetch already landed", async () => {
    mockInvoke.mockResolvedValue(null);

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
    expect(screen.getAllByTitle("staged.txt")[0]).toBeInTheDocument();

    // The stale "all" request finally resolves — it must not clobber the
    // "staged" result already on screen.
    await act(async () => {
      resolveAll!([{ path: "unstaged.txt", status: "M", hunks: [] }]);
      await allPromise;
      await Promise.resolve();
    });

    expect(screen.getAllByTitle("staged.txt")[0]).toBeInTheDocument();
    expect(screen.queryByText("unstaged.txt")).not.toBeInTheDocument();
  });
});

describe("WorkspacePanel git-changed watch", () => {
  beforeEach(() => {
    gitChangedListener.current = null;
    mockInvoke.mockResolvedValue(null);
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
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    mockReadRemoteGitDiff.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });

    expect(mockReadRemoteGitDiff).not.toHaveBeenCalled();
  });

  it("renders nothing when a poll finds no change, and still shows a change of stage state alone", async () => {
    const poll = async (file: object) => {
      mockReadRemoteGitDiff.mockResolvedValue([{ path: "a.txt", status: "M", hunks: [], staged: false, ...file }]);
      await act(() => vi.advanceTimersByTimeAsync(5000));
    };
    const onRender = vi.fn();
    render(
      <React.Profiler id="panel" onRender={onRender}>
        <WorkspacePanel {...DEFAULT_PROPS} remoteHost="myserver" />
      </React.Profiler>,
    );
    fireEvent.click(screen.getByText("Diff"));
    await poll({ version: "v1" });
    onRender.mockClear();

    await poll({ version: "v1" });
    await poll({ version: "v1" });
    expect(onRender).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Stage a.txt" })).toBeInTheDocument();

    await poll({ version: "v2", staged: true });
    expect(screen.getByRole("button", { name: "Unstage a.txt" })).toBeInTheDocument();

    for (let i = 0; i < 20; i += 1) await poll({ version: "v2", staged: true });
    expect(screen.getByText("Updated just now")).toBeInTheDocument();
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

describe("WorkspacePanel review over the whole window", () => {
  const onHide = vi.fn();
  const onFullWindowReviewChange = vi.fn();
  const full = { fullWindowReview: true, onHide, onFullWindowReviewChange };
  const width = () => useSettings.getState().layout.panelWidth;
  const setLayout = (patch: Partial<ReturnType<typeof useSettings.getState>["layout"]>) =>
    useSettings.setState({ layout: { ...useSettings.getState().layout, ...patch } });
  const backButton = () => screen.queryByRole("button", { name: "Back to panes" });
  const openDiffTab = () => fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
  const pressEscape = (init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", ...init });

  beforeEach(() => {
    window.localStorage.clear();
    onHide.mockClear();
    onFullWindowReviewChange.mockClear();
    mockReadGitDiff.mockResolvedValue([{ path: "src/a.rs", status: "M", hunks: [], staged: true }]);
    mockLayouts.current = { "ws-1": { root: null, activeSessionId: "s1" } };
    setLayout({ panelWidth: 430, panelCollapsedByWorkspace: {} });
  });
  afterEach(() => {
    window.localStorage.clear();
    takeReviewRequest("ws-1");
  });

  it("covers the panes without touching the panel's width, and goes back to the docked panel", async () => {
    renderPanel(full);
    openDiffTab();
    const panel = screen.getByRole("complementary", { name: "Workspace tools" });
    expect(panel).toHaveClass("absolute", "inset-0");
    expect(onFullWindowReviewChange).toHaveBeenLastCalledWith({ workspaceId: "ws-1", hidesPanel: false });
    expect(width()).toBe(430);

    fireEvent.click(backButton()!);
    expect(panel).not.toHaveClass("absolute");
    expect(panel.style.width).toBe("600px");
    expect(onFullWindowReviewChange).toHaveBeenLastCalledWith(null);
    expect(width()).toBe(430);
    expect(onHide).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
  });

  it("shows the tab names, whatever the width of the docked panel", () => {
    renderPanel({ ...full, width: 300 });
    expect(screen.queryByText("Browser")).not.toBeInTheDocument();
    openDiffTab();
    expect(screen.getByText("Browser")).toBeInTheDocument();
  });

  it("hides the panel again when the review had opened it", async () => {
    revealWorkspacePanelTab("ws-1", "diff");
    renderPanel(full);
    expect(onFullWindowReviewChange).toHaveBeenLastCalledWith({ workspaceId: "ws-1", hidesPanel: true });
    fireEvent.click(backButton()!);
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("closes a panel that lies over the panes", async () => {
    renderPanel({ ...full, overlay: true });
    openDiffTab();
    fireEvent.click(backButton()!);
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("does not cover a workspace that is merely opened on its Diff tab", async () => {
    setLayout({ panelActiveTabByWorkspace: { "ws-1": "diff", "ws-2": "diff" } });
    const { rerender } = renderPanel(full);
    expect(backButton()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(backButton()).toBeInTheDocument();

    rerender(<WorkspacePanel {...DEFAULT_PROPS} {...full} workspaceId="ws-2" />);
    expect(backButton()).not.toBeInTheDocument();
  });

  it("goes back to the panes when another session is shown", async () => {
    const { rerender } = renderPanel(full);
    openDiffTab();
    expect(backButton()).toBeInTheDocument();
    mockLayouts.current = { "ws-1": { root: null, activeSessionId: "s2" } };
    rerender(<WorkspacePanel {...DEFAULT_PROPS} {...full} width={601} />);
    expect(backButton()).not.toBeInTheDocument();
  });

  it.each([false, true])("shows the pane of the session that was already the active one when it is opened (overlay: %s)", async (overlay) => {
    const props = { ...full, overlay };
    const { rerender } = renderPanel(props);
    openDiffTab();
    expect(backButton()).toBeInTheDocument();
    mockOpenRequest.current = 1;
    rerender(<WorkspacePanel {...DEFAULT_PROPS} {...props} width={601} />);
    if (overlay) expect(onHide).toHaveBeenCalledTimes(1);
    else expect(backButton()).not.toBeInTheDocument();
  });

  it("takes the focus, so that no key reaches a hidden terminal", async () => {
    renderPanel(full);
    const terminal = document.createElement("textarea");
    document.body.append(terminal);
    terminal.focus();
    openDiffTab();
    expect(screen.getByRole("complementary", { name: "Workspace tools" })).toHaveFocus();
    terminal.remove();
  });

  it("leaves on Escape, which nothing else sees", async () => {
    const onWindowKeyDown = vi.fn();
    window.addEventListener("keydown", onWindowKeyDown);
    renderPanel(full);
    openDiffTab();
    pressEscape();
    window.removeEventListener("keydown", onWindowKeyDown);
    expect(backButton()).not.toBeInTheDocument();
    expect(onWindowKeyDown).not.toHaveBeenCalled();
  });

  it("leaves a field first, and only leaves the review on the next press", async () => {
    renderPanel(full);
    openDiffTab();
    const summary = await screen.findByLabelText("Commit summary");
    fireEvent.change(summary, { target: { value: "Fix bug" } });
    summary.focus();

    pressEscape();
    expect(summary).not.toHaveFocus();
    expect(summary).toHaveValue("Fix bug");
    pressEscape({ repeat: true });
    expect(backButton()).toBeInTheDocument();
    pressEscape();
    expect(backButton()).not.toBeInTheDocument();
  });

  it("leaves Escape to an open dialog", async () => {
    renderPanel(full);
    openDiffTab();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    pressEscape();
    dialog.remove();
    expect(backButton()).toBeInTheDocument();
  });

  it("follows a window that crosses the limit during a review, then restores the width", async () => {
    Object.defineProperty(window, "innerWidth", { value: 1600, configurable: true });
    const { rerender } = renderPanel({ ...full, fullWindowReview: false });
    openDiffTab();
    expect(width()).toBe(780);

    rerender(<WorkspacePanel {...DEFAULT_PROPS} {...full} />);
    expect(backButton()).toBeInTheDocument();
    expect(width()).toBe(430);

    rerender(<WorkspacePanel {...DEFAULT_PROPS} {...full} fullWindowReview={false} />);
    expect(width()).toBe(780);
    fireEvent.click(screen.getByRole("button", { name: "Exit review" }));
    expect(width()).toBe(430);
    Object.defineProperty(window, "innerWidth", { value: 1024, configurable: true });
  });
});

describe("WorkspacePanel push from the Diff tab", () => {
  let sync: { hasUpstream: boolean; ahead: number; behind: number };
  let pushError: Error | null;
  let branch: string | null;
  const pushCalls = () => mockInvoke.mock.calls.filter(([cmd]) => /push/.test(cmd as string));

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sync = { hasUpstream: true, ahead: 0, behind: 0 };
    pushError = null;
    branch = "main";
    gitChangedListener.current = null;
    mockInvoke.mockImplementation((cmd: string) => {
      if (/read_(remote_)?git_sync_status/.test(cmd)) return Promise.resolve({ ...sync });
      if (/list_(remote_)?git_branches/.test(cmd)) return Promise.resolve(branch ? [{ name: branch, isRemote: false, isCurrent: true }] : []);
      if (/push/.test(cmd)) {
        if (pushError) return Promise.reject(pushError);
        sync = { hasUpstream: true, ahead: 0, behind: 0 };
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  async function commit(remoteHost?: string) {
    const staged = [{ path: "src/a.rs", status: "M", hunks: [], staged: true }];
    const [read, write] = remoteHost
      ? [mockReadRemoteGitDiff, mockCommitRemoteGitChanges]
      : [mockReadGitDiff, mockCommitGitChanges];
    read.mockResolvedValue(staged);
    write.mockImplementation(async () => {
      read.mockResolvedValue([]);
      if (sync.hasUpstream) sync = { ...sync, ahead: sync.ahead + 1 };
    });
    renderPanel({ remoteHost });
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    fireEvent.change(await screen.findByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  }

  const STAGED = [{ path: "src/a.rs", status: "M", hunks: [], staged: true }];
  const syncReads = () => mockInvoke.mock.calls.filter(([cmd]) => /sync_status/.test(cmd as string)).length;
  const openDiffTab = () => fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));

  async function clickPush(name: string) {
    const push = await screen.findByRole("button", { name });
    await waitFor(() => expect(push).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(push);
  }

  async function changeGitOutside() {
    act(() => gitChangedListener.current!({ payload: "/home/user/project" }));
    await act(() => vi.advanceTimersByTimeAsync(500));
  }

  it.each([
    [undefined, "push_git_branch", { folder: "/home/user/project" }],
    ["myserver", "push_remote_git_branch", { host: "myserver", folder: "/home/user/project" }],
  ])("offers the push after a commit and runs it on a click only (host: %s)", async (host, command, args) => {
    await commit(host);
    const push = await screen.findByRole("button", { name: "Push 1 commit" });
    expect(pushCalls()).toHaveLength(0);
    await waitFor(() => expect(push).toBeEnabled(), { timeout: 3000 });

    fireEvent.click(push);
    await waitFor(() => expect(screen.queryByRole("button", { name: /^push/i })).not.toBeInTheDocument());
    expect(pushCalls()).toEqual([[command, args]]);
  });

  it("offers an uncounted push after a commit on a branch without an upstream", async () => {
    sync = { hasUpstream: false, ahead: 0, behind: 0 };
    await commit();
    expect(await screen.findByRole("button", { name: "Push" })).toBeInTheDocument();
  });

  it("says why a push failed and keeps offering it", async () => {
    pushError = new Error("rejected");
    sync = { hasUpstream: true, ahead: 2, behind: 0 };
    renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: /^diff$/i }));
    await clickPush("Push 2 commits");
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("rejected", { description: "Billing" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Push 2 commits" })).toBeEnabled());
  });

  it("names the workspace that was pushed", async () => {
    await commit();
    await clickPush("Push 1 commit");
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("Pushed", { description: "Billing" }));
  });

  it("updates the offer after a git change made elsewhere, disabled at first when it takes Commit's place", async () => {
    mockReadGitDiff.mockResolvedValue(STAGED);
    renderPanel();
    openDiffTab();
    expect(await screen.findByRole("button", { name: "Commit" })).toBeInTheDocument();

    mockReadGitDiff.mockResolvedValue([]);
    sync = { ...sync, ahead: 1 };
    await changeGitOutside();
    const push = screen.getByRole("button", { name: "Push 1 commit" });
    expect(push).toBeDisabled();
    fireEvent.click(push);
    expect(pushCalls()).toHaveLength(0);
    await waitFor(() => expect(push).toBeEnabled(), { timeout: 3000 });
  });

  it("updates the offer on a manual refresh", async () => {
    sync = { ...sync, ahead: 1 };
    renderPanel();
    openDiffTab();
    expect(await screen.findByRole("button", { name: "Push 1 commit" })).toBeInTheDocument();
    sync = { ...sync, ahead: 3 };
    fireEvent.click(screen.getByRole("button", { name: "Refresh diff" }));
    expect(await screen.findByRole("button", { name: "Push 3 commits" })).toBeInTheDocument();
  });

  it("offers nothing before the diff of this root is known, or when it cannot be read", async () => {
    sync = { ...sync, ahead: 2 };
    let fail = (_: Error) => {};
    mockReadGitDiff.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    renderPanel();
    openDiffTab();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: /^push/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing staged to commit.")).not.toBeInTheDocument();

    await act(async () => fail(new Error("no repo")));
    expect(screen.queryByRole("button", { name: /^push/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh diff" }));
    expect(await screen.findByRole("button", { name: "Push 2 commits" })).toBeInTheDocument();
  });

  it("drops the offer and the message of a commit once another branch is checked out", async () => {
    sync = { hasUpstream: false, ahead: 0, behind: 0 };
    await commit();
    expect(await screen.findByRole("button", { name: "Push" })).toBeInTheDocument();
    expect(screen.getByText("Committed: Fix bug")).toBeInTheDocument();

    branch = "feature";
    await changeGitOutside();
    expect(screen.queryByRole("button", { name: /^push/i })).not.toBeInTheDocument();

    sync = { hasUpstream: true, ahead: 1, behind: 0 };
    await changeGitOutside();
    expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeInTheDocument();
    expect(screen.queryByText("Committed: Fix bug")).not.toBeInTheDocument();
  });

  it("disables an offer that is already there for a moment when the branch changes under it", async () => {
    sync = { ...sync, ahead: 1 };
    renderPanel();
    openDiffTab();
    const push = await screen.findByRole("button", { name: "Push 1 commit" });
    await waitFor(() => expect(push).toBeEnabled(), { timeout: 3000 });
    branch = "feature";
    await changeGitOutside();
    expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeDisabled();
  });

  it("does not push another branch than the one the offer was for", async () => {
    sync = { ...sync, ahead: 2 };
    renderPanel({ remoteHost: "myserver" });
    openDiffTab();
    await screen.findByRole("button", { name: "Push 2 commits" });
    branch = "feature";
    await clickPush("Push 2 commits");
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Nothing was pushed: the branch is now feature.", { description: "Billing" }));
    expect(pushCalls()).toHaveLength(0);
  });

  it("says that the branch was not known, not that it changed, when it could not be read before", async () => {
    sync = { ...sync, ahead: 2 };
    branch = null;
    renderPanel();
    openDiffTab();
    await screen.findByRole("button", { name: "Push 2 commits" });
    branch = "main";
    await clickPush("Push 2 commits");
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("Nothing was pushed: the branch was not known. It is main: push again to go on.", { description: "Billing" }),
    );
    expect(pushCalls()).toHaveLength(0);
  });

  it("forgets a commit that was pushed from elsewhere", async () => {
    sync = { ...sync, ahead: 1 };
    await commit();
    expect(await screen.findByText("Committed: Fix bug")).toBeInTheDocument();
    sync = { ...sync, ahead: 0 };
    await changeGitOutside();
    sync = { ...sync, ahead: 1 };
    await changeGitOutside();
    expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeInTheDocument();
    expect(screen.queryByText("Committed: Fix bug")).not.toBeInTheDocument();
  });

  it("reads the counts of a remote workspace again when a poll finds another diff, and only then", async () => {
    mockReadRemoteGitDiff.mockResolvedValue(STAGED);
    renderPanel({ remoteHost: "myserver" });
    openDiffTab();
    await screen.findByRole("button", { name: "Commit" });
    const before = syncReads();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(syncReads()).toBe(before);

    mockReadRemoteGitDiff.mockResolvedValue([]);
    sync = { ...sync, ahead: 1 };
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(syncReads()).toBe(before + 1);
    expect(screen.getByRole("button", { name: "Push 1 commit" })).toBeInTheDocument();
  });

  it("does not poll a slow remote again before its counts have come back", async () => {
    mockReadRemoteGitDiff.mockResolvedValue(STAGED);
    renderPanel({ remoteHost: "myserver" });
    openDiffTab();
    await screen.findByRole("button", { name: "Commit" });
    mockReadRemoteGitDiff.mockResolvedValue([]);
    mockInvoke.mockImplementation(() => new Promise(() => {}));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const polls = mockReadRemoteGitDiff.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(mockReadRemoteGitDiff.mock.calls.length).toBe(polls);
  });

  it("reads the counts once when it opens on the Diff tab, and again when that tab is opened later", async () => {
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-1": "diff" } } });
    renderPanel();
    await act(async () => {});
    expect(syncReads()).toBe(1);
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    openDiffTab();
    await act(async () => {});
    expect(syncReads()).toBe(2);
  });

  it("leaves the other root alone when a slow commit ends after a root switch", async () => {
    mockReadGitDiff.mockResolvedValue(STAGED);
    let finish = () => {};
    mockCommitGitChanges.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    renderPanel({ folders: ["/home/user/other-root"] });
    openDiffTab();
    fireEvent.change(await screen.findByLabelText("Commit summary"), { target: { value: "Fix bug" } });
    fireEvent.click(screen.getByRole("button", { name: "Commit" }));

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    fireEvent.change(await screen.findByLabelText("Commit summary"), { target: { value: "Other work" } });
    sync = { hasUpstream: false, ahead: 0, behind: 0 };
    mockReadGitDiff.mockClear();
    await act(async () => finish());

    expect(screen.getByLabelText("Commit summary")).toHaveValue("Other work");
    expect(screen.getByRole("button", { name: "Commit" })).toBeEnabled();
    expect(screen.queryByText("Committed: Fix bug")).not.toBeInTheDocument();
    expect(mockReadGitDiff).not.toHaveBeenCalled();
  });

  it("keeps the drafts of two workspaces on the same root apart", async () => {
    mockReadGitDiff.mockResolvedValue(STAGED);
    useSettings.setState({ layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-1": "diff", "ws-2": "diff" } } });
    const { rerender } = renderPanel();
    fireEvent.change(await screen.findByLabelText("Commit summary"), { target: { value: "Fix bug" } });

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" />);
    expect(await screen.findByLabelText("Commit summary")).toHaveValue("");
    rerender(<WorkspacePanel {...DEFAULT_PROPS} />);
    expect(await screen.findByLabelText("Commit summary")).toHaveValue("Fix bug");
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

    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    expect(capturedPreviewPaneBodyProps.current?.isActive).toBe(false);
  });
});

describe("active tab scoped per workspace (#274)", () => {
  it("defaults to the Files tab", () => {
    renderPanel();
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("remembers the tab selected for this workspace across re-renders", () => {
    const { rerender } = renderPanel();
    fireEvent.click(screen.getByRole("tab", { name: "Git" }));
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} width={300} />);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not leak the active tab from one workspace into another", () => {
    const { rerender } = renderPanel({ workspaceId: "ws-1" });
    fireEvent.click(screen.getByRole("tab", { name: "Git" }));
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-2" folder="/home/user/other" />);
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");

    rerender(<WorkspacePanel {...DEFAULT_PROPS} workspaceId="ws-1" />);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the Files tab when the stored value isn't a known tab id (stale/hand-edited settings.json)", () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        panelActiveTabByWorkspace: { "ws-1": "removed-tab" },
      },
    });
    renderPanel();
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("panel tabs", () => {
  it("offers only the Files, Git, Diff and Browser tabs", () => {
    renderPanel();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Files", "Git", "Diff", "Browser"]);
  });

  it.each(["tools", "run", "config", "skills"])("maps a persisted '%s' tab to Files", (stored) => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, panelActiveTabByWorkspace: { "ws-1": stored } },
    });
    renderPanel();
    expect(screen.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not render an Open in JetBrains action", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: /jetbrains/i })).not.toBeInTheDocument();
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

  it("scopes git status and git diff to the selected secondary root", async () => {
    mockInvoke.mockResolvedValue(null);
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

  it("fetches git status against the selected secondary root", async () => {
    vi.useFakeTimers();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_status") return Promise.resolve({});
      return Promise.resolve(null);
    });
    renderPanel({ folders: ["/home/user/other-root"] });

    fireEvent.click(screen.getByRole("button", { name: "other-root" }));
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(mockInvoke).toHaveBeenCalledWith("read_git_status", { folder: "/home/user/other-root" });
    vi.useRealTimers();
  });

  it("resets the Files/Diff tab state on a root switch, the same as on a workspace switch", async () => {
    mockInvoke.mockResolvedValue(null);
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
});

describe("files shared with an agent in another worktree", () => {
  it("checks when the review opens, and marks the shared file", async () => {
    const agent = { root: { id: "l", type: "leaf", session: { sessionId: "s", kind: "agent", status: "working" } }, activeSessionId: "s" };
    mockWorkspaces.current = [
      { id: "ws-1", name: "Billing", folder: "/home/user/project" },
      { id: "ws-2", name: "Search", folder: "/home/user/search" },
    ];
    mockLayouts.current = { "ws-1": agent, "ws-2": agent };
    useSharedChanges.setState({ byPair: {}, ignored: {} });
    mockReadGitDiff.mockResolvedValue([{ path: "sub/a.ts", status: "M", staged: false, hunks: [] }]);
    const answer = { base: "0", leftBranch: "main", rightBranch: "feat/search", files: [{ leftPath: "sub/a.ts", rightPath: "sub/a.ts", overlaps: true }] };
    mockInvoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "read_shared_changes" ? answer : []));

    renderPanel();
    expect(mockInvoke).not.toHaveBeenCalledWith("read_shared_changes", expect.anything());
    fireEvent.click(screen.getByRole("tab", { name: /Diff/ }));

    expect(await screen.findByText("Search is changing this file too")).toBeInTheDocument();
    expect(screen.getByText("2 agents")).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith("read_shared_changes", { left: "/home/user/project", right: "/home/user/search" });
  });
});

describe("WorkspacePanel Branch scope", () => {
  const COMMIT = "a".repeat(40);
  const COMMITTED = [{ path: "app/a.ts", status: "M", staged: false, hunks: [] }, { path: "app/b.ts", status: "M", staged: false, hunks: [] }];
  const UNCOMMITTED = [{ path: "app/b.ts", status: "M", staged: true, hunks: [] }];
  let base: { branch: string | null; base: string | null; commit: string | null; commits: number };
  let all: unknown[];
  let baseError: Error | null;
  let branchList: { name: string; isRemote: boolean; isCurrent: boolean }[];

  const calls = (cmd: RegExp) => mockInvoke.mock.calls.filter(([name]) => cmd.test(name as string)).length;
  const baseReads = () => calls(/read_(remote_)?branch_base/);
  const pressed = () => ["Branch", "All", "Staged", "Unstaged"].filter((name) => screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true");
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const openDiff = async () => {
    fireEvent.click(screen.getByRole("tab", { name: /^diff/i }));
    await settle();
  };
  const chooseScope = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    await settle();
  };
  const changeGit = async () => {
    act(() => gitChangedListener.current!({ payload: "/home/user/project" }));
    await act(() => vi.advanceTimersByTimeAsync(500));
  };
  const summary = () => useWorkspaceGitSummary.getState().byWorkspace["ws-1"];

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    useWorkspaceGitSummary.setState({ byWorkspace: {} });
    base = { branch: "feat/a", base: "origin/main", commit: COMMIT, commits: 2 };
    baseError = null;
    all = [];
    branchList = [];
    mockInvoke.mockImplementation((cmd: string) => {
      if (/read_(remote_)?branch_base/.test(cmd)) return baseError ? Promise.reject(baseError) : Promise.resolve({ ...base });
      if (/read_(remote_)?git_status/.test(cmd)) return Promise.resolve({ "app/b.ts": "M", "elsewhere/c.ts": "M" });
      if (/read_(remote_)?git_repo_info/.test(cmd)) return Promise.resolve({ isRepo: true, repoPrefix: "app/", worktrees: [], branch: "feat/a", dirtyCount: 0 });
      if (/list_(remote_)?git_branches/.test(cmd)) return Promise.resolve(branchList);
      return Promise.resolve(null);
    });
    mockReadGitDiff.mockImplementation(async (_folder, _scope, from) => (from ? [...COMMITTED] : [...all]));
    mockReadRemoteGitDiff.mockImplementation(async (_host, _folder, _scope, from) => (from ? [...COMMITTED] : [...all]));
  });
  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it.each([undefined, "buildbox"])("opens on Branch when everything is committed, with one read of the base (host: %s)", async (remoteHost) => {
    renderPanel({ remoteHost });
    expect(baseReads()).toBe(0);
    await openDiff();
    expect(pressed()).toEqual(["Branch"]);
    expect(screen.getAllByTitle("app/a.ts").length).toBeGreaterThan(0);
    const reads = remoteHost ? mockReadRemoteGitDiff.mock.calls.map((args) => args.slice(1)) : mockReadGitDiff.mock.calls;
    expect(reads).toEqual([["/home/user/project", "all"], ["/home/user/project", "all", COMMIT]]);
    expect(baseReads()).toBe(1);
  });

  it("does not say that nothing changed while the base is being read", async () => {
    let answer!: (value: unknown) => void;
    const plain = mockInvoke.getMockImplementation()!;
    mockInvoke.mockImplementation((cmd: string) => (cmd === "read_branch_base" ? new Promise((resolve) => { answer = resolve; }) : plain(cmd)));
    renderPanel();
    await openDiff();
    expect(screen.getByRole("status", { name: "Loading diff" })).toBeInTheDocument();
    await act(async () => answer({ ...base, commits: 0 }));
    expect(screen.getByText("No changes.")).toBeInTheDocument();
    expect(pressed()).toEqual(["All"]);
  });

  it("opens on All with uncommitted work, and stays there once it is committed", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    expect(pressed()).toEqual(["All"]);
    all = [];
    await changeGit();
    expect(pressed()).toEqual(["All"]);
    expect(screen.getByText("No changes.")).toBeInTheDocument();
    expect(baseReads()).toBe(1);
  });

  it("does not take the user off the scope they picked", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    await chooseScope("Staged");
    all = [];
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    await openDiff();
    expect(pressed()).toEqual(["Staged"]);
  });

  it("looks again when the tab is opened later, or the review is asked for", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    all = [];
    await openDiff();
    expect(pressed()).toEqual(["Branch"]);

    await chooseScope("All");
    act(() => revealWorkspacePanelTab("ws-other", "diff"));
    await settle();
    expect(pressed()).toEqual(["All"]);
    act(() => revealWorkspacePanelTab("ws-1", "diff"));
    await settle();
    expect(pressed()).toEqual(["Branch"]);
  });

  it("stays on Branch when the tab is left and opened again", async () => {
    renderPanel();
    await openDiff();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    all = UNCOMMITTED;
    await openDiff();
    expect(pressed()).toEqual(["Branch"]);
    expect(baseReads()).toBe(2);
  });

  it("reads the base again when a picked Branch scope comes back on screen", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    await chooseScope("Branch");
    expect(baseReads()).toBe(2);
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    await openDiff();
    expect(baseReads()).toBe(3);
  });

  it("marks the uncommitted files of a folder inside the repository", async () => {
    renderPanel();
    await act(() => vi.advanceTimersByTimeAsync(300));
    await openDiff();
    expect(screen.getByText("2 commits, 1 file not committed")).toBeInTheDocument();
    expect(screen.getByText("not committed").closest("button")).toHaveTextContent("b.ts");
  });

  it("keeps the change summary and the staged state about uncommitted work", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    await chooseScope("Branch");
    expect(summary()?.entries.map((entry) => entry.path)).toEqual(["app/b.ts"]);
    await chooseScope("Unstaged");
    expect(screen.getByLabelText("Commit summary")).toBeEnabled();
    await chooseScope("Branch");
    all = [];
    await changeGit();
    expect(summary()?.files).toBe(0);
    await chooseScope("Unstaged");
    expect(screen.queryByLabelText("Commit summary")).not.toBeInTheDocument();
  });

  it("reads the uncommitted work on its own when Branch is picked before the first diff is there", async () => {
    all = UNCOMMITTED;
    const plain = mockReadGitDiff.getMockImplementation()!;
    mockReadGitDiff.mockImplementationOnce(() => new Promise(() => {}));
    mockReadGitDiff.mockImplementation(plain);
    renderPanel();
    await openDiff();
    await chooseScope("Branch");
    expect(summary()?.entries.map((entry) => entry.path)).toEqual(["app/b.ts"]);
    mockReadGitDiff.mockImplementation(() => new Promise(() => {}));
    await chooseScope("Unstaged");
    mockReadGitDiff.mockImplementation(async () => [...COMMITTED]);
    await changeGit();
    expect(screen.getByLabelText("Commit summary")).toBeEnabled();
  });

  it("does not read the uncommitted work twice when its diff was there before Branch was picked", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    await chooseScope("Branch");
    expect(mockReadGitDiff.mock.calls).toEqual([["/home/user/project", "all"], ["/home/user/project", "all", COMMIT]]);
  });

  it("shows nothing of one scope under the name of another", async () => {
    all = UNCOMMITTED;
    renderPanel();
    await openDiff();
    await chooseScope("Branch");
    mockReadGitDiff.mockImplementation(() => new Promise(() => {}));
    await chooseScope("All");
    expect(screen.getByRole("status", { name: "Loading diff" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /discard/i })).not.toBeInTheDocument();
  });

  it("reads from the new shared commit after a git change moved it", async () => {
    renderPanel();
    await openDiff();
    base = { ...base, commit: "b".repeat(40), commits: 5 };
    await changeGit();
    await settle();
    expect(mockReadGitDiff.mock.lastCall).toEqual(["/home/user/project", "all", "b".repeat(40)]);
    expect(screen.getByText(/^5 commits/)).toBeInTheDocument();
  });

  it("reads the base of a remote again when a poll finds another diff, and only then", async () => {
    renderPanel({ remoteHost: "buildbox" });
    await openDiff();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    const commandsBefore = mockInvoke.mock.calls.length;
    mockReadRemoteGitDiff.mockClear();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(mockReadRemoteGitDiff.mock.calls).toEqual([["buildbox", "/home/user/project", "all", COMMIT]]);
    expect(mockInvoke.mock.calls.length).toBe(commandsBefore);

    mockReadRemoteGitDiff.mockImplementation(async (_host, _folder, _scope, from) => (from ? [COMMITTED[0]] : UNCOMMITTED));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(baseReads()).toBe(2);
    expect(summary()?.files).toBe(1);
  });

  it("asks for a base instead of guessing, and reads the diff once one is chosen", async () => {
    base = { ...base, base: null, commit: null, commits: 0 };
    branchList = [{ name: "feat/a", isRemote: false, isCurrent: true }, { name: "develop", isRemote: false, isCurrent: false }];
    renderPanel();
    await openDiff();
    expect(pressed()).toEqual(["All"]);
    await chooseScope("Branch");
    expect(screen.getByText("Choose the branch this work started from.")).toBeInTheDocument();
    expect(mockReadGitDiff.mock.calls.filter(([, , from]) => from)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Choose a base" }));
    await settle();
    base = { ...base, base: "develop", commit: COMMIT, commits: 1 };
    fireEvent.click(screen.getByRole("option", { name: "develop" }));
    await settle();
    expect(mockInvoke).toHaveBeenCalledWith("set_branch_base", { folder: "/home/user/project", branch: "feat/a", base: "develop" });
    expect(screen.getByRole("button", { name: "Base: develop" })).toBeInTheDocument();
    expect(screen.getAllByTitle("app/a.ts").length).toBeGreaterThan(0);
  });

  it("keeps reading the base of the folder now shown when a push of the previous one ends", async () => {
    const plain = mockInvoke.getMockImplementation()!;
    let pushed!: () => void;
    let answerSecond!: (value: unknown) => void;
    mockInvoke.mockImplementation((cmd: string, args?: { folder: string }) => {
      if (cmd === "read_git_sync_status") return Promise.resolve({ hasUpstream: true, ahead: 1, behind: 0 });
      if (cmd === "list_git_branches") return Promise.resolve([{ name: "feat/a", isRemote: false, isCurrent: true }]);
      if (cmd === "push_git_branch") return new Promise<void>((resolve) => { pushed = resolve; });
      if (cmd === "read_branch_base" && args?.folder === "/second") return new Promise((resolve) => { answerSecond = resolve; });
      return plain(cmd, args);
    });
    renderPanel({ folders: ["/second"] });
    await openDiff();
    await act(() => vi.advanceTimersByTimeAsync(1100));
    fireEvent.click(screen.getByRole("button", { name: "Push 1 commit" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /second/ }));
    await settle();
    await chooseScope("Branch");
    await act(async () => pushed());
    await settle();
    await act(async () => answerSecond({ ...base }));
    await settle();
    expect(mockToastSuccess).toHaveBeenCalledWith("Pushed", expect.anything());
    expect(screen.getByText(/^Everything on/)).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading diff" })).not.toBeInTheDocument();
  });

  it("says why the base could not be read, and tries a remote again with the poll", async () => {
    renderPanel({ remoteHost: "buildbox" });
    all = UNCOMMITTED;
    await openDiff();
    baseError = new Error("host is down");
    await chooseScope("Branch");
    expect(screen.getByText(/host is down/)).toBeInTheDocument();
    baseError = null;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await settle();
    expect(screen.getAllByTitle("app/a.ts").length).toBeGreaterThan(0);
  });

  it("goes to All for a file shown from the explorer", async () => {
    renderPanel();
    await openDiff();
    expect(pressed()).toEqual(["Branch"]);
    all = UNCOMMITTED;
    act(() => (capturedFileExplorerProps.current?.onShowDiff as (path: string) => void)("b.ts"));
    await settle();
    expect(pressed()).toEqual(["All"]);
    expect(screen.getByTestId("diff-file-list").querySelector("[aria-current]")).toHaveTextContent("b.ts");
  });
});
