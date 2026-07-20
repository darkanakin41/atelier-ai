import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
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

vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const sendDialogMock = vi.hoisted(() => vi.fn());
vi.mock("@/components/organisms/SendToAgentDialog", () => ({
  // Renders a role="dialog" element so tests that only assert the dialog opened
  // still pass, while exposing received props via the mock's call args.
  SendToAgentDialog: (props: Record<string, unknown>) => {
    sendDialogMock(props);
    return <div role="dialog" />;
  },
}));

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
  comments: [],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  mockClient.listTickets.mockReset().mockResolvedValue({ tickets: [ticket()], isLast: true, nextPageToken: undefined });
  mockClient.getTicket.mockReset().mockResolvedValue(ticket());
  mockClient.getConnections.mockReset().mockResolvedValue([{ id: "conn9", provider: "gitlab", name: "Test", baseUrl: "http://x.com", createdAt: "", updatedAt: "" }]);
  mockWorkspaces.state.createBoard.mockReset().mockResolvedValue("new-board-id");
  mockWorkspaces.state.open.mockReset();
  mockWorkspaces.state.updateBoardQuery.mockReset().mockResolvedValue(undefined);
  mockWorkspaces.state.sendTicketToAgent.mockReset().mockResolvedValue(undefined);
  sendDialogMock.mockClear();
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
    expect(calls[calls.length - 1]).toEqual(["conn1", { projectId: "9" }, undefined]);
    // initial fetch + one debounced fetch (not three)
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  it("renders results as cards and shows detail on select", async () => {
    mockClient.listTickets.mockResolvedValue({ tickets: [ticket({ title: "Card title" })], isLast: true, nextPageToken: undefined });
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getByText("Card title")).toBeInTheDocument();

    mockClient.getTicket.mockResolvedValue(ticket({ title: "Detail title", children: [{ id: "1/3", key: "g#3", title: "Child" }] }));
    fireEvent.click(screen.getByText("Card title"));
    await flush();
    expect(screen.getByText("Detail title")).toBeInTheDocument();
    expect(mockClient.getTicket).toHaveBeenCalledWith("conn1", "1/2");
  });

  it("opens the Send to agent dialog from the drawer", async () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /send to agent/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("passes the board's connectionId, provider and ticket to SendToAgentDialog", async () => {
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /send to agent/i }));
    expect(sendDialogMock).toHaveBeenCalled();
    expect(sendDialogMock.mock.calls[sendDialogMock.mock.calls.length - 1][0]).toEqual(
      expect.objectContaining({
        connectionId: "conn1",
        provider: "gitlab",
        ticket: expect.objectContaining({ id: "1/2" }),
      }),
    );
  });

  it("passes the jira provider to SendToAgentDialog for a jira board", async () => {
    mockWorkspaces.state.workspaces = [
      { id: "ws-jira", type: "board", name: "Jira Board", board: { connectionId: "conn-j", provider: "jira", query: { project: "FOO" } } },
    ];
    render(<BoardView workspaceId="ws-jira" mode="saved" />);
    await flush();
    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /send to agent/i }));
    expect(sendDialogMock.mock.calls[sendDialogMock.mock.calls.length - 1][0]).toEqual(
      expect.objectContaining({ connectionId: "conn-j", provider: "jira" }),
    );
  });

  it("refetches when a child ref is clicked", async () => {
    mockClient.listTickets.mockResolvedValue({ tickets: [ticket()], isLast: true, nextPageToken: undefined });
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
  it("shows column skeletons while the fetch is pending", () => {
    mockClient.listTickets.mockReturnValue(new Promise(() => {}));
    const { container } = render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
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

  it("shows an empty column hint when no tickets resolve", async () => {
    mockClient.listTickets.mockResolvedValue({ tickets: [], isLast: true, nextPageToken: undefined });
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();
    expect(screen.getAllByText("No tickets").length).toBe(5);
  });

  it("shows the no-connection state when there is no connection", () => {
    mockWorkspaces.state.workspaces = [{ id: "ws1" }];
    render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(screen.getByText("No connection.")).toBeInTheDocument();
  });
});

describe("BoardView — pagination", () => {
  it("fetches subsequent pages automatically and aggregates all tickets", async () => {
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ id: "1", key: "t1", title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockResolvedValueOnce({ tickets: [ticket({ id: "2", key: "t2", title: "T2" })], isLast: true });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(screen.getByText("T2")).toBeInTheDocument();
    expect(mockClient.listTickets).toHaveBeenCalledTimes(2);
    expect(mockClient.listTickets).toHaveBeenLastCalledWith("conn1", { projectId: "7" }, "tok1");
  });

  it("stops at the page cap and marks the count as truncated", async () => {
    mockClient.listTickets.mockImplementation((_conn, _query, pageToken) => {
      const n = pageToken ? Number(pageToken) : 0;
      return Promise.resolve({ tickets: [ticket({ id: String(n), key: `t${n}`, title: `T${n}` })], isLast: false, nextPageToken: String(n + 1) });
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    expect(mockClient.listTickets).toHaveBeenCalledTimes(20);
    expect(screen.getByText("20+")).toBeInTheDocument();
  });

  it("discards a stale page response after the query changes", async () => {
    let resolvePage2!: (r: unknown) => void;
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockReturnValueOnce(new Promise((r) => (resolvePage2 = r)))
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T3" })], isLast: true });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "99" } });
    await flush();

    act(() => {
      resolvePage2({ tickets: [ticket({ title: "T2-stale" })], isLast: true });
    });
    await flush();

    expect(screen.getByText("T3")).toBeInTheDocument();
    expect(screen.queryByText("T2-stale")).not.toBeInTheDocument();
    expect(screen.queryByText("T1")).not.toBeInTheDocument();
  });

  it("keeps already-loaded tickets and toasts on a later-page failure", async () => {
    const { toast } = await import("sonner");
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockRejectedValueOnce(new Error("network fail"));

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(screen.queryByText("Failed to load tickets.")).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith("Failed to load the rest of the tickets.");
  });
});

describe("BoardView — drag to move", () => {
  it("moves a ticket's displayed status and shows a preview-only toast", async () => {
    const { toast } = await import("sonner");
    mockClient.listTickets.mockResolvedValue({ tickets: [ticket({ id: "1", title: "Movable", status: "opened" })], isLast: true, nextPageToken: undefined });
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    const doneBody = screen.getByText("Done").closest("div")!.nextElementSibling as HTMLElement;
    fireEvent.drop(doneBody, { dataTransfer: { getData: () => "1" } });

    expect(toast.info).toHaveBeenCalledWith("Moved g#2 to Done", expect.objectContaining({ description: expect.stringContaining("Preview only") }));
  });

  it("re-renders the moved ticket under the destination column and removes it from the source", async () => {
    mockClient.listTickets.mockResolvedValue({ tickets: [ticket({ id: "1", title: "Movable", status: "opened" })], isLast: true, nextPageToken: undefined });
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    const openBody = screen.getByText("Open").closest("div")!.nextElementSibling as HTMLElement;
    expect(within(openBody).getByText("Movable")).toBeInTheDocument();

    const doneBody = screen.getByText("Done").closest("div")!.nextElementSibling as HTMLElement;
    fireEvent.drop(doneBody, { dataTransfer: { getData: () => "1" } });
    await flush();

    expect(within(doneBody).getByText("Movable")).toBeInTheDocument();
    expect(within(openBody).queryByText("Movable")).not.toBeInTheDocument();
  });
});

describe("BoardView — drawer", () => {
  it("clears the selected ticket when the drawer is closed", async () => {
    mockClient.getTicket.mockResolvedValue(ticket({ title: "Detail title" }));
    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    fireEvent.click(screen.getByText("A ticket"));
    await flush();
    expect(screen.getByText("Detail title")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    await flush();
    expect(screen.queryByText("Detail title")).not.toBeInTheDocument();
  });
});
