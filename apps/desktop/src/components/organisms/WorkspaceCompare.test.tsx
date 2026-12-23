import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { DiffLine, FileDiff } from "@/lib/gitDiff";
import type { Workspace } from "@/store/workspaces";

const { mockReadGitDiff, mockReadRemoteGitDiff } = vi.hoisted(() => ({
  mockReadGitDiff: vi.fn(),
  mockReadRemoteGitDiff: vi.fn(),
}));

vi.mock("@/lib/gitDiff", async () => {
  const actual = await vi.importActual<typeof import("@/lib/gitDiff")>("@/lib/gitDiff");
  return { ...actual, readGitDiff: mockReadGitDiff, readRemoteGitDiff: mockReadRemoteGitDiff };
});

const mockStore = vi.hoisted(() => ({
  workspaces: [] as Array<{ id: string; name: string; folder: string; projectId: string; remoteHost?: string }>,
  projects: [] as Array<{ id: string; name: string }>,
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}));

vi.mock("@/store/projects", () => ({
  useProjects: (selector: (state: typeof mockStore) => unknown) => selector(mockStore),
}));

import { WorkspaceCompare } from "./WorkspaceCompare";

function workspace(id: string, name: string, folder: string, remoteHost?: string): Workspace {
  return { id, name, folder, remoteHost, projectId: "p1", agentId: "claude", type: "workbench", createdAt: 0, sessionCount: 0 };
}

function file(path: string, status: string, added: number, removed: number): FileDiff {
  const lines: DiffLine[] = [
    ...Array.from({ length: added }, (_, i) => ({
      origin: "+" as const,
      content: `added ${i}`,
      oldLineno: null,
      newLineno: i + 1,
    })),
    ...Array.from({ length: removed }, (_, i) => ({
      origin: "-" as const,
      content: `removed ${i}`,
      oldLineno: i + 1,
      newLineno: null,
    })),
  ];
  return {
    path,
    status,
    staged: false,
    hunks: lines.length > 0 ? [{ header: "@@ -1 +1 @@", lines }] : [],
  };
}

const LEFT_FILES = [file("src/shared.ts", "M", 1, 2), file("src/left.ts", "M", 3, 0)];
const RIGHT_FILES = [file("src/shared.ts", "M", 3, 0), file("src/right.ts", "A", 2, 0)];

const PROPS = {
  leftWorkspaceId: "w1",
  rightWorkspaceId: "w2",
  onClose: vi.fn(),
  onPickLeft: vi.fn(),
  onPickRight: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.workspaces = [
    workspace("w1", "Left repo", "/repo-left"),
    workspace("w2", "Right repo", "/repo-right"),
    workspace("w3", "Third repo", "/repo-third"),
  ];
  mockStore.projects = [{ id: "p1", name: "Atelier" }];
  mockReadGitDiff.mockResolvedValue([]);
  mockReadRemoteGitDiff.mockResolvedValue([]);
});

describe("WorkspaceCompare", () => {
  it("renders both workspaces' file lists and marks files present on only one side", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      Promise.resolve(folder === "/repo-left" ? LEFT_FILES : RIGHT_FILES),
    );

    render(<WorkspaceCompare {...PROPS} />);

    const leftList = await screen.findByRole("list", { name: "Left workspace files" });
    const rightList = await screen.findByRole("list", { name: "Right workspace files" });

    expect(within(leftList).getByText("src/shared.ts")).toBeInTheDocument();
    expect(within(leftList).getByText("src/left.ts")).toBeInTheDocument();
    expect(within(leftList).getByText("only left")).toBeInTheDocument();
    expect(within(leftList).queryByText("only right")).not.toBeInTheDocument();

    expect(within(rightList).getByText("src/right.ts")).toBeInTheDocument();
    expect(within(rightList).getByText("only right")).toBeInTheDocument();
    expect(within(rightList).queryByText("only left")).not.toBeInTheDocument();

    expect(screen.getByTestId("compare-summary-left")).toHaveTextContent("2 files");
    expect(screen.getByTestId("compare-summary-left")).toHaveTextContent("+4");
    expect(screen.getByTestId("compare-summary-left")).toHaveTextContent("-2");
    expect(screen.getByTestId("compare-summary-right")).toHaveTextContent("2 files");
    expect(screen.getByTestId("compare-summary-right")).toHaveTextContent("+5");
    expect(screen.getByTestId("compare-summary-right")).toHaveTextContent("-0");
  });

  it("highlights shared files whose stats differ with a signed delta", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      Promise.resolve(folder === "/repo-left" ? LEFT_FILES : RIGHT_FILES),
    );

    render(<WorkspaceCompare {...PROPS} />);

    const delta = await screen.findByTestId("compare-delta-src/shared.ts");
    expect(delta).toHaveTextContent("± +2 / -2");
    expect(screen.getByTestId("compare-left-stat-src/shared.ts")).toHaveTextContent("+1 -2");
    expect(screen.getByTestId("compare-right-stat-src/shared.ts")).toHaveTextContent("+3 -0");
    expect(screen.getByTestId("compare-shared-count")).toHaveTextContent("1 shared · 1 changed");
  });

  it("calls onPickLeft and onPickRight with the selected workspace id", async () => {
    render(<WorkspaceCompare {...PROPS} />);

    await userEvent.selectOptions(screen.getByLabelText("Left workspace"), "w3");
    expect(PROPS.onPickLeft).toHaveBeenCalledWith("w3");

    await userEvent.selectOptions(screen.getByLabelText("Right workspace"), "w1");
    expect(PROPS.onPickRight).toHaveBeenCalledWith("w1");
  });

  it("shows a per-side empty state when a workspace has no changes", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      Promise.resolve(folder === "/repo-left" ? [] : RIGHT_FILES),
    );

    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByText("No changes in this workspace.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Left workspace files" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Right workspace files" })).toBeInTheDocument();
  });

  it("shows a loading state for each side while diffs are pending", async () => {
    mockReadGitDiff.mockImplementation(() => new Promise<FileDiff[]>(() => {}));

    render(<WorkspaceCompare {...PROPS} />);

    await waitFor(() => expect(screen.getAllByText("Loading diff…")).toHaveLength(2));
  });

  it("shows a per-side error with a retry action", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      folder === "/repo-left" ? Promise.reject(new Error("boom")) : Promise.resolve(RIGHT_FILES),
    );

    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByText(/Couldn't load diff — boom/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
  });

  it("reads remote workspaces through readRemoteGitDiff", async () => {
    mockStore.workspaces = [workspace("w1", "Left repo", "/repo-left", "buildbox"), workspace("w2", "Right repo", "/repo-right")];
    mockReadGitDiff.mockResolvedValue(RIGHT_FILES);
    mockReadRemoteGitDiff.mockResolvedValue(LEFT_FILES);

    render(<WorkspaceCompare {...PROPS} />);

    await screen.findByRole("list", { name: "Left workspace files" });
    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("buildbox", "/repo-left", "all");
    expect(mockReadGitDiff).toHaveBeenCalledWith("/repo-right", "all");
  });

  it("reports a missing workspace instead of fetching it", async () => {
    render(<WorkspaceCompare {...PROPS} leftWorkspaceId="ghost" />);

    expect(await screen.findByText("Workspace not found.")).toBeInTheDocument();
    expect(mockReadGitDiff).toHaveBeenCalledTimes(1);
    expect(mockReadGitDiff).toHaveBeenCalledWith("/repo-right", "all");
  });

  it("says that a side's untracked files are missing instead of calling it unchanged", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      Promise.resolve(folder === "/repo-left" ? Object.assign([], { untrackedError: "bash: not found" }) : RIGHT_FILES),
    );
    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByText("Couldn't load untracked files — bash: not found")).toBeInTheDocument();
    expect(await screen.findByText("src/right.ts")).toBeInTheDocument();
    expect(screen.queryByText("No changes in this workspace.")).not.toBeInTheDocument();
    expect(screen.queryByText("only right")).not.toBeInTheDocument();
  });
});
