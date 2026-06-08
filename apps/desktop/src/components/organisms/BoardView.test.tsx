import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { act } from "react";
import type { Ticket } from "@atelier/shared";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockClient = vi.hoisted(() => ({
  listTickets: vi.fn(),
  getTicket: vi.fn(),
  getConnections: vi.fn(),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { client: typeof mockClient }) => unknown) => sel({ client: mockClient }),
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [] as Array<{ id: string; type?: string; name?: string; board?: { connectionId: string; provider: string; query: Record<string, unknown> } }>,
    createBoard: vi.fn(),
    open: vi.fn(),
    updateBoardQuery: vi.fn(),
    sendTicketToAgent: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { BoardView } from "./BoardView";

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "1/2",
  key: "g#2",
  title: "A ticket",
  description: "desc",
  status: "opened",
  url: "https://x/2",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  mockClient.listTickets.mockReset().mockResolvedValue([ticket()]);
  mockClient.getTicket.mockReset().mockResolvedValue(ticket());
  mockClient.getConnections.mockReset().mockResolvedValue([{ id: "conn9", provider: "gitlab", name: "Test", baseUrl: "http://x.com", createdAt: "", updatedAt: "" }]);
  mockWorkspaces.state.createBoard.mockReset().mockResolvedValue("new-board-id");
  mockWorkspaces.state.open.mockReset();
  mockWorkspaces.state.updateBoardQuery.mockReset().mockResolvedValue(undefined);
  mockWorkspaces.state.sendTicketToAgent.mockReset().mockResolvedValue(undefined);
  mockWorkspaces.state.workspaces = [
    { id: "ws1", type: "board", name: "Board", board: { connectionId: "conn1", provider: "gitlab", query: { projectId: "7" } } },
  ];
});

afterEach(() => vi.useRealTimers());

async function flush() {
  await act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });
}

describe("BoardView — saved mode", () => {
  it("debounces and fetches tickets once after rapid query changes", async () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "9" } });
    await flush();
    const calls = mockClient.listTickets.mock.calls;
    expect(calls[calls.length - 1]).toEqual(["conn1", { projectId: "9" }]);
    // initial fetch + one debounced fetch (not three)
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  it("renders results as rows and shows detail on select", async () => {
    mockClient.listTickets.mockResolvedValue([ticket({ title: "Row title" })]);
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getByText("Row title")).toBeInTheDocument();

    mockClient.getTicket.mockResolvedValue(ticket({ title: "Detail title", children: [{ id: "1/3", key: "g#3", title: "Child" }] }));
    fireEvent.click(screen.getByText("Row title"));
    await flush();
    expect(screen.getByText("Detail title")).toBeInTheDocument();
    expect(mockClient.getTicket).toHaveBeenCalledWith("conn1", "1/2");
  });

  it("opens the Send to agent dialog from the detail pane", async () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /send to agent/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("refetches when a child ref is clicked", async () => {
    mockClient.listTickets.mockResolvedValue([ticket()]);
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    mockClient.getTicket.mockResolvedValue(ticket({ children: [{ id: "1/3", key: "g#3", title: "Child" }] }));
    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    fireEvent.click(screen.getByText("Child"));
    await flush();
    expect(mockClient.getTicket).toHaveBeenLastCalledWith("conn1", "1/3");
  });

  it("saves via updateBoardQuery", async () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockWorkspaces.state.updateBoardQuery).toHaveBeenCalledWith("ws1", { projectId: "8" });
  });

  it("renders JiraBoardForm for a saved board with provider jira", async () => {
    mockWorkspaces.state.workspaces = [
      { id: "ws-jira", type: "board", name: "Jira Board", board: { connectionId: "conn1", provider: "jira", query: { project: "FOO" } } },
    ];
    render(<BoardView workspaceId="ws-jira" mode="saved" />);
    await flush();
    expect(screen.getByLabelText("Project")).toBeInTheDocument();
  });
});

describe("BoardView — draft mode", () => {
  it("saves via createBoard then opens the new board", async () => {
    render(<BoardView workspaceId="draft" mode="draft" initialConnectionId="conn9" />);
    await flush();
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "My board" } });
    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockWorkspaces.state.createBoard).toHaveBeenCalledTimes(1);
    expect(mockWorkspaces.state.createBoard).toHaveBeenCalledWith({
      name: "My board",
      connectionId: "conn9",
      provider: "gitlab",
      query: { projectId: "5" },
    });
    await flush();
    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("new-board-id");
  });

  it("shows JiraBoardForm for a jira connection in draft mode", async () => {
    mockClient.getConnections.mockResolvedValue([
      { id: "conn-jira", provider: "jira", name: "Jira", baseUrl: "https://myorg.atlassian.net", createdAt: "", updatedAt: "" },
    ]);
    render(<BoardView workspaceId="draft" mode="draft" initialConnectionId="conn-jira" />);
    await flush();
    expect(screen.getByLabelText("Project")).toBeInTheDocument();
  });

  it("keeps gitlab as provider when getConnections rejects", async () => {
    mockClient.getConnections.mockRejectedValue(new Error("offline"));
    render(<BoardView workspaceId="draft" mode="draft" initialConnectionId="conn9" />);
    await flush();
    // Should still show GitLabBoardForm (Project ID field)
    expect(screen.getByLabelText("Project ID")).toBeInTheDocument();
  });

  it("keeps gitlab as provider when initialConnectionId is not in the list", async () => {
    mockClient.getConnections.mockResolvedValue([]);
    render(<BoardView workspaceId="draft" mode="draft" initialConnectionId="unknown" />);
    await flush();
    // Should show GitLabBoardForm (Project ID field) since connection not found
    expect(screen.getByLabelText("Project ID")).toBeInTheDocument();
  });

  it("disables Save when the name is empty", () => {
    render(<BoardView workspaceId="draft" mode="draft" initialConnectionId="conn9" />);
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("disables Save when there is no connection", () => {
    render(<BoardView workspaceId="draft" mode="draft" />);
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "My board" } });
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });
});

describe("BoardView — filters sidebar toggle", () => {
  it("starts open with the filter form fields visible", () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(screen.getByLabelText("Project ID")).toBeInTheDocument();
  });

  it("collapses the sidebar when the toggle is clicked", () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    fireEvent.click(screen.getByTitle("Hide filters"));
    expect(screen.queryByLabelText("Project ID")).not.toBeInTheDocument();
  });

  it("re-expands the sidebar when the toggle is clicked again", () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    fireEvent.click(screen.getByTitle("Hide filters"));
    expect(screen.queryByLabelText("Project ID")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Show filters"));
    expect(screen.getByLabelText("Project ID")).toBeInTheDocument();
  });
});

describe("BoardView — list states", () => {
  it("shows the loading state while the fetch is pending", () => {
    let resolve!: (rows: Ticket[]) => void;
    mockClient.listTickets.mockReturnValue(new Promise<Ticket[]>((r) => (resolve = r)));
    render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    resolve([]);
  });

  it("shows the error state on a non-400 rejection", async () => {
    mockClient.listTickets.mockRejectedValue(new Error("boom"));
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getByText("Failed to load tickets.")).toBeInTheDocument();
  });

  it("shows the incomplete hint on a 400 rejection", async () => {
    const err = Object.assign(new Error("bad query"), { status: 400 });
    mockClient.listTickets.mockRejectedValue(err);
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getByText("Set a project or group to load tickets.")).toBeInTheDocument();
    expect(screen.queryByText("Failed to load tickets.")).not.toBeInTheDocument();
  });

  it("shows the empty state when no tickets resolve", async () => {
    mockClient.listTickets.mockResolvedValue([]);
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getByText("No tickets.")).toBeInTheDocument();
  });

  it("shows the no-connection state when there is no connection", () => {
    mockWorkspaces.state.workspaces = [{ id: "ws1" }];
    render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(screen.getByText("No connection.")).toBeInTheDocument();
  });
});
