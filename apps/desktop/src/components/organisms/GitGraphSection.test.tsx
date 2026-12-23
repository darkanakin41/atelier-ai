import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { GitGraphSection } from "./GitGraphSection";
import { GRAPH_COMMIT_LIMIT } from "@/lib/gitGraph";

const COMMITS = [
  {
    hash: "aaaaaaa1111111111111111111111111111111",
    parents: ["bbbbbbb2222222222222222222222222222222"],
    refs: ["main"],
    author: "Jane Doe",
    date: "2024-01-02T00:00:00+00:00",
    message: "merge feature",
  },
  {
    hash: "bbbbbbb2222222222222222222222222222222",
    parents: [],
    refs: [],
    author: "John Roe",
    date: "2024-01-01T00:00:00+00:00",
    message: "initial commit",
  },
];

function mockInvokeByCommand(handlers: Record<string, unknown>) {
  mockInvoke.mockImplementation((cmd: string) => Promise.resolve(handlers[cmd] ?? []));
}

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("GitGraphSection", () => {
  it("renders each commit's short hash, message, and refs", async () => {
    mockInvokeByCommand({ read_git_commit_graph: COMMITS });
    renderWithTooltip(<GitGraphSection folder="/repo" />);

    await waitFor(() => expect(screen.getByText("merge feature")).toBeInTheDocument());
    expect(screen.getByText("aaaaaaa")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("initial commit")).toBeInTheDocument();
  });

  it("keeps each commit on one line, with the author and exact date in the row's title", async () => {
    mockInvokeByCommand({ read_git_commit_graph: COMMITS });
    renderWithTooltip(<GitGraphSection folder="/repo" />);

    const row = (await screen.findByText("merge feature")).closest("[title]")!;
    expect(row).not.toHaveClass("flex-col");
    expect(row).toHaveTextContent(/aaaaaaa.*main.*merge feature.*ago/);
    expect(row).toHaveAttribute("title", `merge feature\nmain\nJane Doe, ${new Date(COMMITS[0].date).toLocaleString()}`);
    expect(screen.getByText("initial commit").closest("[title]")).toHaveAttribute(
      "title",
      `initial commit\nJohn Roe, ${new Date(COMMITS[1].date).toLocaleString()}`,
    );
  });

  it("renders a placeholder when there is no history", async () => {
    mockInvokeByCommand({ read_git_commit_graph: [] });
    renderWithTooltip(<GitGraphSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("shows an error with a retry, not the empty placeholder, when the fetch fails", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("ssh timed out")).mockResolvedValue(COMMITS);
    renderWithTooltip(<GitGraphSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Couldn't load — ssh timed out")).toBeInTheDocument());
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("merge feature")).toBeInTheDocument());
  });

  it("renders one graph node and one connector per commit/parent-edge", async () => {
    mockInvokeByCommand({ read_git_commit_graph: COMMITS });
    const { container } = renderWithTooltip(<GitGraphSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("merge feature")).toBeInTheDocument());

    expect(container.querySelectorAll("circle")).toHaveLength(COMMITS.length);
    const totalParentEdges = COMMITS.reduce((sum, c) => sum + c.parents.length, 0);
    expect(container.querySelectorAll("path")).toHaveLength(totalParentEdges);
  });

  it("renders a fallback connector without crashing when a commit's parent is outside the fetched window", async () => {
    const truncated = [
      {
        hash: "ccccccc3333333333333333333333333333333",
        parents: ["outsidewindow0000000000000000000000000"],
        refs: [],
        author: "Jane Doe",
        date: "2024-01-01T00:00:00+00:00",
        message: "oldest fetched commit",
      },
    ];
    mockInvokeByCommand({ read_git_commit_graph: truncated });
    const { container } = renderWithTooltip(<GitGraphSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("oldest fetched commit")).toBeInTheDocument());

    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(container.querySelectorAll("path")).toHaveLength(1);
  });

  it("passes the host through for a remote workspace", async () => {
    mockInvokeByCommand({ read_remote_git_commit_graph: COMMITS });
    renderWithTooltip(<GitGraphSection folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_commit_graph", {
        folder: "/repo",
        limit: GRAPH_COMMIT_LIMIT,
        host: "dev.example.com",
      }),
    );
  });
});
