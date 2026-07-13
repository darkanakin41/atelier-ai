import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import React from "react";

// ---------------------------------------------------------------------------
// Hoisted mock state
// ---------------------------------------------------------------------------
const {
  mockWorkspaces,
  mockPreviewDetections,
  mockOpenPreview,
  mockClosePreview,
  mockOpenFile,
  mockLayouts,
  mockInvoke,
} = vi.hoisted(() => ({
  mockWorkspaces: { current: [] as { id: string; preview?: { url: string } }[] },
  mockPreviewDetections: { current: {} as Record<string, string> },
  mockOpenPreview: vi.fn(),
  mockClosePreview: vi.fn(),
  mockOpenFile: vi.fn(),
  mockLayouts: { current: {} as Record<string, { root: unknown }> },
  mockInvoke: vi.fn().mockResolvedValue(null),
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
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
      previewDetections: mockPreviewDetections.current,
      openPreview: mockOpenPreview,
      closePreview: mockClosePreview,
      layouts: mockLayouts.current,
      openFile: mockOpenFile,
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

const { capturedPreviewProps } = vi.hoisted(() => ({
  capturedPreviewProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/PreviewTabBody", () => ({
  PreviewTabBody: (props: Record<string, unknown>) => {
    capturedPreviewProps.current = props;
    return <div data-testid="preview-tab-body" />;
  },
}));

const { capturedRunPanelProps } = vi.hoisted(() => ({
  capturedRunPanelProps: { current: null as Record<string, unknown> | null },
}));

vi.mock("@/components/organisms/AtelierRunPanel", () => ({
  AtelierRunPanel: (props: Record<string, unknown>) => {
    capturedRunPanelProps.current = props;
    return <div data-testid="atelier-run-panel" />;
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
};

function renderPanel(propsOverride: Partial<React.ComponentProps<typeof WorkspacePanel>> = {}) {
  return render(<WorkspacePanel {...DEFAULT_PROPS} {...propsOverride} />);
}

beforeEach(() => {
  mockWorkspaces.current = [{ id: "ws-1" }];
  mockPreviewDetections.current = {};
  mockOpenPreview.mockClear();
  mockClosePreview.mockClear();
  DEFAULT_PROPS.onRunScript.mockClear();
  capturedPreviewProps.current = null;
  capturedRunPanelProps.current = null;
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("preview tab", () => {
  it("renders the preview tab button in the tab bar", () => {
    renderPanel();
    expect(screen.getByRole("button", { name: /preview/i })).toBeInTheDocument();
  });

  it("badge is visible when detectedUrl differs from previewUrl", () => {
    mockWorkspaces.current = [{ id: "ws-1", preview: { url: "http://localhost:3000" } }];
    mockPreviewDetections.current = { "ws-1": "http://localhost:5173" };
    const { container } = renderPanel();
    const badge = container.querySelector(".bg-green-400");
    expect(badge).toBeInTheDocument();
  });

  it("badge is hidden when detectedUrl equals previewUrl", () => {
    mockWorkspaces.current = [{ id: "ws-1", preview: { url: "http://localhost:5173" } }];
    mockPreviewDetections.current = { "ws-1": "http://localhost:5173" };
    const { container } = renderPanel();
    expect(container.querySelector(".bg-green-400")).not.toBeInTheDocument();
  });

  it("badge is hidden when there is no detectedUrl for the workspace", () => {
    mockWorkspaces.current = [{ id: "ws-1", preview: { url: "http://localhost:5173" } }];
    mockPreviewDetections.current = {};
    const { container } = renderPanel();
    expect(container.querySelector(".bg-green-400")).not.toBeInTheDocument();
  });

  it("clicking the preview tab renders PreviewTabBody", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));
    expect(screen.getByTestId("preview-tab-body")).toBeInTheDocument();
  });

  it("PreviewTabBody is not rendered when another tab is active", () => {
    renderPanel();
    // Default active tab is "tools" — preview tab body should not be mounted.
    expect(screen.queryByTestId("preview-tab-body")).not.toBeInTheDocument();
  });

  it("auto-switches to the preview tab when previewUrl becomes non-null", () => {
    const { rerender } = renderPanel();
    expect(screen.queryByTestId("preview-tab-body")).not.toBeInTheDocument();

    mockWorkspaces.current = [{ id: "ws-1", preview: { url: "http://localhost:5173" } }];
    act(() => {
      rerender(<WorkspacePanel {...DEFAULT_PROPS} />);
    });

    expect(screen.getByTestId("preview-tab-body")).toBeInTheDocument();
  });

  it("onOpenUrl and onClose props delegate to the correct store actions", () => {
    mockWorkspaces.current = [{ id: "ws-1", preview: { url: "http://localhost:5173" } }];
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /preview/i }));
    expect(screen.getByTestId("preview-tab-body")).toBeInTheDocument();

    const props = capturedPreviewProps.current!;
    (props.onOpenUrl as (url: string) => void)("http://localhost:5173");
    expect(mockOpenPreview).toHaveBeenCalledWith("ws-1", "http://localhost:5173");

    (props.onClose as () => void)();
    expect(mockClosePreview).toHaveBeenCalledWith("ws-1");
  });
});

describe("atelier run panel", () => {
  it("renders AtelierRunPanel with the workspace folder for a local workspace", () => {
    renderPanel();
    expect(screen.getByTestId("atelier-run-panel")).toBeInTheDocument();
    expect(capturedRunPanelProps.current!.folder).toBe("/home/user/project");
  });

  it("does not render AtelierRunPanel for a remote workspace", () => {
    renderPanel({ remoteHost: "myserver" });
    expect(screen.queryByTestId("atelier-run-panel")).not.toBeInTheDocument();
  });

  it("onRun forwards a local invocation to onRunScript once the OS run-config has loaded", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_run_config") {
        return Promise.resolve({ run_command: "pwsh.exe", run_args_prefix: ["-NoLogo", "-Command"] });
      }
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
