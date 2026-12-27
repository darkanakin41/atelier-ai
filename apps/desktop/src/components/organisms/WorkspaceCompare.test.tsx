import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { DiffLine, FileDiff } from "@/lib/gitDiff";
import type { Workspace } from "@/store/workspaces";

const { mockReadGitDiff, mockReadRemoteGitDiff, mockReadGitRepoInfo, mockReadSharedChanges } = vi.hoisted(() => ({
  mockReadSharedChanges: vi.fn(),
  mockReadGitDiff: vi.fn(),
  mockReadRemoteGitDiff: vi.fn(),
  mockReadGitRepoInfo: vi.fn(),
}));

vi.mock("@/lib/gitDiff", async () => {
  const actual = await vi.importActual<typeof import("@/lib/gitDiff")>("@/lib/gitDiff");
  return { ...actual, readGitDiff: mockReadGitDiff, readRemoteGitDiff: mockReadRemoteGitDiff };
});

vi.mock("@/lib/sharedChanges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sharedChanges")>()),
  readSharedChanges: mockReadSharedChanges,
}));

vi.mock("@/lib/gitRepoInfo", () => ({ readGitRepoInfo: mockReadGitRepoInfo }));

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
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

import { folderPair, type SharedFile } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { WorkspaceCompare } from "./WorkspaceCompare";

function workspace(id: string, name: string, folder: string, remoteHost?: string): Workspace {
  return { id, name, folder, remoteHost, projectId: "p1", agentId: "claude", type: "workbench", createdAt: 0, sessionCount: 0 };
}

function file(path: string, status: string, added: number, removed: number, contentId?: string | null): FileDiff {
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
    contentId,
    hunks: lines.length > 0 ? [{ header: "@@ -1 +1 @@", lines }] : [],
  };
}

const LEFT_FILES = [file("src/shared.ts", "M", 1, 2, "aaa"), file("src/left.ts", "M", 3, 0)];
const RIGHT_FILES = [file("src/shared.ts", "M", 3, 0, "bbb"), file("src/right.ts", "A", 2, 0)];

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
  mockReadGitRepoInfo.mockResolvedValue({ isRepo: true });
  mockReadSharedChanges.mockResolvedValue(null);
  useSharedChanges.setState({ byPair: {} });
});

function mockSides(left: FileDiff[], right: FileDiff[]) {
  mockReadGitDiff.mockImplementation((folder: string) => Promise.resolve(folder === "/repo-left" ? left : right));
}

async function openRow(side: "Left" | "Right", path: string) {
  const list = await screen.findByRole("list", { name: `${side} workspace files` });
  const row = within(list).getByRole("button", { name: new RegExp(path) });
  row.focus();
  await userEvent.keyboard("{Enter}");
  return { row, dialog: await screen.findByRole("dialog", { name: path }) };
}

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
    expect(screen.getByTestId("compare-shared-count")).toHaveTextContent("1 shared · 0 identical · 1 different");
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
    expect(mockReadRemoteGitDiff).toHaveBeenCalledWith("buildbox", "/repo-left", "all", undefined);
    expect(mockReadGitDiff).toHaveBeenCalledWith("/repo-right", "all", undefined);
  });

  it("reports a missing workspace instead of fetching it", async () => {
    render(<WorkspaceCompare {...PROPS} leftWorkspaceId="ghost" />);

    expect(await screen.findByText("Workspace not found.")).toBeInTheDocument();
    expect(mockReadGitDiff).toHaveBeenCalledTimes(1);
    expect(mockReadGitDiff).toHaveBeenCalledWith("/repo-right", "all", undefined);
  });

  it("lists a shared file with equal line counts but other content as different", async () => {
    mockSides([file("a.ts", "M", 12, 4, "aaa")], [file("a.ts", "M", 12, 4, "bbb")]);
    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByTestId("compare-delta-a.ts")).toHaveTextContent("same line counts");
    expect(screen.getByTestId("compare-shared-count")).toHaveTextContent("1 shared · 0 identical · 1 different");
    expect(screen.getAllByText("different")).toHaveLength(2);
  });

  it("calls files identical only when their content is", async () => {
    mockSides(
      [file("a.ts", "M", 1, 0, "aaa"), file("logo.png", "M", 0, 0, null)],
      [file("a.ts", "M", 5, 2, "aaa"), file("logo.png", "M", 0, 0, null)],
    );
    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByTestId("compare-delta-logo.png")).toHaveTextContent("not compared");
    expect(screen.queryByTestId("compare-delta-a.ts")).not.toBeInTheDocument();
    expect(screen.getByTestId("compare-shared-count")).toHaveTextContent(
      "1 identical · 0 different · 1 not compared",
    );
    expect(screen.getAllByText("identical")).toHaveLength(2);
  });

  it("opens both sides' code from the keyboard and returns to the row on Escape", async () => {
    mockSides(LEFT_FILES, RIGHT_FILES);
    render(<WorkspaceCompare {...PROPS} />);

    const { row, dialog } = await openRow("Left", "src/shared.ts");
    expect(dialog).toHaveAccessibleDescription(/^Different:/);
    const left = within(dialog).getByRole("region", { name: "Left · Left repo changes" });
    const right = within(dialog).getByRole("region", { name: "Right · Right repo changes" });
    expect(within(left).getAllByTestId("diff-line-unified")).toHaveLength(3);
    expect(within(right).getAllByText(/^added/)).toHaveLength(3);
    expect(left).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(row).toHaveFocus());
    expect(PROPS.onClose).not.toHaveBeenCalled();
  });

  it("opens a file that only one side changed", async () => {
    mockSides(LEFT_FILES, RIGHT_FILES);
    render(<WorkspaceCompare {...PROPS} />);

    const { dialog } = await openRow("Right", "src/right.ts");
    expect(dialog).toHaveAccessibleDescription(/^Changed only in the right workspace\./);
    expect(within(dialog).getByText("This workspace has no uncommitted change to this file.")).toBeInTheDocument();
    expect(within(dialog).getAllByTestId("diff-line-unified")).toHaveLength(2);
  });

  it("says on which side a file is shown in part", async () => {
    mockSides([{ ...file("big.txt", "?", 2, 0), truncatedFrom: 9000 }], [file("big.txt", "?", 2, 0)]);
    render(<WorkspaceCompare {...PROPS} />);

    const { dialog } = await openRow("Left", "big.txt");
    expect(within(dialog).getAllByText("Only the first 256 KB of this new file is shown.")).toHaveLength(1);
    expect(within(dialog).getByText("+9000")).toBeInTheDocument();
  });

  it("shows an open count for a file too large to count, in rows, totals and dialog", async () => {
    mockSides([{ ...file("big.txt", "?", 2, 0), truncatedFrom: 4000, truncatedFromAtLeast: true }], [file("big.txt", "?", 2, 0)]);
    render(<WorkspaceCompare {...PROPS} />);

    const { row, dialog } = await openRow("Left", "big.txt");
    expect(row).toHaveTextContent("+4000 or more");
    expect(screen.getByTestId("compare-summary-left")).toHaveTextContent("+4000 or more");
    expect(screen.getByTestId("compare-left-stat-big.txt")).toHaveTextContent("+4000 or more -0");
    expect(screen.getByTestId("compare-right-stat-big.txt")).toHaveTextContent("+2 -0");
    expect(within(dialog).getByText("+4000 or more")).toBeInTheDocument();
  });

  it("says so when a file has no text changes to show", async () => {
    mockSides([file("logo.png", "M", 0, 0)], [file("logo.png", "M", 0, 0)]);
    render(<WorkspaceCompare {...PROPS} />);

    const { dialog } = await openRow("Left", "logo.png");
    expect(dialog).toHaveAccessibleDescription(/^Not compared:/);
    expect(within(dialog).getAllByText(/No text changes to show/)).toHaveLength(2);
  });

  it("compares nothing when a side failed to load", async () => {
    mockReadGitDiff.mockImplementation((folder: string) =>
      folder === "/repo-left" ? Promise.reject(new Error("boom")) : Promise.resolve(RIGHT_FILES),
    );
    render(<WorkspaceCompare {...PROPS} />);

    const { dialog } = await openRow("Right", "src/shared.ts");
    expect(dialog).toHaveAccessibleDescription(/^Nothing compared: the left diff could not load\./);
    expect(within(dialog).getByText(/Couldn't load diff — boom/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/no uncommitted change to this file/)).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}{Escape}");
    expect(screen.getByTestId("compare-summary")).toHaveTextContent("Nothing compared: the left diff could not load.");
    expect(screen.getByTestId("compare-shared-count")).toHaveTextContent("Nothing compared");
    expect(screen.queryByText("only right")).not.toBeInTheDocument();
  });

  it("reports a folder that is not a repository as an error, not as unchanged", async () => {
    mockReadGitRepoInfo.mockImplementation((folder: string) => Promise.resolve({ isRepo: folder !== "/repo-left" }));
    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByText(/Couldn't load diff — Not a git repository/)).toBeInTheDocument();
    expect(screen.getAllByText("No changes in this workspace.")).toHaveLength(1);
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
    expect(screen.getByText(/some untracked files could not be read/)).toBeInTheDocument();

    const { dialog } = await openRow("Right", "src/right.ts");
    expect(dialog).toHaveAccessibleDescription(/^Not compared:/);
    expect(within(dialog).getByText("Couldn't load untracked files — bash: not found")).toBeInTheDocument();
    expect(within(dialog).queryByText(/no uncommitted change to this file/)).not.toBeInTheDocument();
  });

  it("reports a remote folder that is not a repository as an error too", async () => {
    mockReadRemoteGitDiff.mockResolvedValue([]);
    mockReadGitRepoInfo.mockImplementation((_folder: string, host?: string) => Promise.resolve({ isRepo: !host }));
    mockStore.workspaces[1] = workspace("w2", "Right repo", "/repo-right", "devbox");
    mockReadGitDiff.mockResolvedValue(LEFT_FILES);
    render(<WorkspaceCompare {...PROPS} />);

    expect(await screen.findByText(/Couldn't load diff — Not a git repository/)).toBeInTheDocument();
  });
});

describe("WorkspaceCompare from the commit both branches share", () => {
  const base = "a".repeat(40);
  const pair = folderPair("/repo-left", "/repo-right");
  const sharedFrom = (commit: string, files: SharedFile[] = []) => ({ base: commit, leftBranch: null, rightBranch: null, files });
  const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve)); });

  it("reads remote sides from that commit too", async () => {
    mockStore.workspaces = [workspace("w1", "Left repo", "/repo-left", "buildbox"), workspace("w2", "Right repo", "/repo-right", "buildbox")];
    render(<WorkspaceCompare {...PROPS} base={base} />);
    await settled();
    expect(mockReadRemoteGitDiff.mock.calls).toEqual([["buildbox", "/repo-left", "all", base], ["buildbox", "/repo-right", "all", base]]);
    expect(mockReadSharedChanges.mock.calls).toEqual([[folderPair("/repo-left", "/repo-right", "buildbox")]]);
  });

  it("checks the pair once, and reads both sides again when the shared commit moved", async () => {
    const moved = "b".repeat(40);
    mockReadSharedChanges.mockResolvedValue(sharedFrom(moved));
    render(<WorkspaceCompare {...PROPS} base={base} />);
    await settled();
    expect(mockReadGitDiff.mock.calls.map(([, , from]) => from)).toEqual([base, base, moved, moved]);
    act(() => useSharedChanges.setState({ byPair: { [pair.key]: sharedFrom("c".repeat(40)) } }));
    await settled();
    expect(mockReadSharedChanges).toHaveBeenCalledOnce();
    expect(mockReadGitDiff).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["the pair is no longer comparable", () => Promise.resolve(null)],
    ["the check fails", () => Promise.reject(new Error("offline"))],
  ])("keeps its commit when %s", async (_when, answer) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    useSharedChanges.setState({ byPair: { [pair.key]: sharedFrom(base) } });
    mockReadSharedChanges.mockImplementation(answer);
    render(<WorkspaceCompare {...PROPS} base={base} />);
    await settled();
    expect(mockReadSharedChanges).toHaveBeenCalledOnce();
    expect(mockReadGitDiff.mock.calls.map(([, , from]) => from)).toEqual([base, base]);
    warn.mockRestore();
  });

  it("checks nothing when it was opened in the ordinary way", async () => {
    render(<WorkspaceCompare {...PROPS} />);
    await settled();
    expect(mockReadSharedChanges).not.toHaveBeenCalled();
  });

  it("reads both sides from that commit and says so", async () => {
    mockSides(LEFT_FILES, RIGHT_FILES);
    render(<WorkspaceCompare {...PROPS} base={base} />);
    expect(screen.getByText("Changes since the commit both branches share")).toBeInTheDocument();
    const { dialog } = await openRow("Left", "src/shared.ts");
    expect(mockReadGitDiff.mock.calls).toEqual([["/repo-left", "all", base], ["/repo-right", "all", base]]);
    expect(dialog).toHaveAccessibleDescription(/since the commit both branches share\.$/);
  });

  it("keeps the last commit of each side without one", async () => {
    render(<WorkspaceCompare {...PROPS} />);
    expect(screen.getByText("Left vs right · same project · uncommitted changes")).toBeInTheDocument();
    await waitFor(() => expect(mockReadGitDiff).toHaveBeenCalledWith("/repo-left", "all", undefined));
  });

  it.each([["Left", "old.ts"], ["Right", "new.ts"]] as const)("opens both sides of a renamed file from the %s list", async (side, path) => {
    // As after a restart: nothing is known about the pair until it is checked.
    mockReadSharedChanges.mockResolvedValue(sharedFrom(base, [{ leftPath: "old.ts", rightPath: "new.ts", overlaps: true }]));
    mockSides([file("old.ts", "M", 1, 0, "aaa")], [file("new.ts", "R", 2, 0, "bbb")]);
    render(<WorkspaceCompare {...PROPS} base={base} />);
    await waitFor(() => expect(screen.getByTestId("compare-summary-shared")).toHaveTextContent("1 shared"));
    const { dialog } = await openRow(side, path);
    expect(within(dialog).queryByText(/no change to this file/)).not.toBeInTheDocument();
    expect(within(dialog).getAllByTestId("diff-line-unified")).toHaveLength(3);
  });

  describe("chosen on the page", () => {
    const chooseBranch = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Branch" }));
      await settled();
    };

    it("compares two sides that committed everything", async () => {
      mockReadSharedChanges.mockResolvedValue(sharedFrom(base));
      mockReadGitDiff.mockImplementation(async (folder: string, _scope: string, from?: string) =>
        !from ? [] : folder === "/repo-left" ? LEFT_FILES : RIGHT_FILES);
      render(<WorkspaceCompare {...PROPS} />);
      await settled();
      expect(screen.getAllByText("No changes in this workspace.")).toHaveLength(2);
      await chooseBranch();
      expect(mockReadGitDiff.mock.calls.slice(2)).toEqual([["/repo-left", "all", base], ["/repo-right", "all", base]]);
      expect(screen.getByTestId("compare-summary-shared")).toHaveTextContent("1 shared");
      await userEvent.click(screen.getByRole("button", { name: "All" }));
      await settled();
      expect(screen.getAllByText("No changes in this workspace.")).toHaveLength(2);
      expect(mockReadGitDiff.mock.calls.slice(4).map(([, , from]) => from)).toEqual([undefined, undefined]);
    });

    it("shows no uncommitted work as the branch's while the commit is being read", async () => {
      mockReadSharedChanges.mockReturnValue(new Promise(() => {}));
      mockSides(LEFT_FILES, RIGHT_FILES);
      render(<WorkspaceCompare {...PROPS} />);
      await settled();
      await chooseBranch();
      expect(screen.queryByText("src/left.ts")).not.toBeInTheDocument();
      expect(screen.getAllByText("Loading diff…")).toHaveLength(2);
    });

    it("counts from each side's last commit again on All", async () => {
      render(<WorkspaceCompare {...PROPS} base={base} />);
      await settled();
      await userEvent.click(screen.getByRole("button", { name: "All" }));
      await settled();
      expect(mockReadGitDiff.mock.calls.map(([, , from]) => from)).toEqual([base, base, undefined, undefined]);
    });

    it("says that no commit is shared, and compares nothing", async () => {
      render(<WorkspaceCompare {...PROPS} />);
      await settled();
      mockReadGitDiff.mockClear();
      await chooseBranch();
      expect(screen.getByText("These workspaces share no commit.")).toBeInTheDocument();
      expect(screen.queryByText("No changes in this workspace.")).not.toBeInTheDocument();
      expect(mockReadGitDiff).not.toHaveBeenCalled();
    });

    it("does not look for the folder of one machine on another", async () => {
      mockStore.workspaces = [workspace("w1", "Left repo", "/repo-left", "buildbox"), workspace("w2", "Right repo", "/repo-right")];
      render(<WorkspaceCompare {...PROPS} />);
      await chooseBranch();
      expect(screen.getByText("These workspaces share no commit.")).toBeInTheDocument();
      expect(mockReadSharedChanges).not.toHaveBeenCalled();
    });

    it("says why the shared commit could not be read, and tries again", async () => {
      mockReadSharedChanges.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(sharedFrom(base));
      render(<WorkspaceCompare {...PROPS} />);
      await chooseBranch();
      expect(screen.getByText(/offline/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Retry" }));
      await settled();
      expect(mockReadGitDiff.mock.lastCall).toEqual(["/repo-right", "all", base]);
    });

    it("finds the commit of a new pair after another workspace is picked", async () => {
      const other = "d".repeat(40);
      mockReadSharedChanges.mockResolvedValue(sharedFrom(base));
      const { rerender } = render(<WorkspaceCompare {...PROPS} base={base} />);
      await settled();
      mockReadSharedChanges.mockResolvedValue(sharedFrom(other));
      rerender(<WorkspaceCompare {...PROPS} rightWorkspaceId="w3" />);
      await settled();
      expect(mockReadGitDiff.mock.calls.slice(-2)).toEqual([["/repo-left", "all", other], ["/repo-third", "all", other]]);
    });
  });
});
