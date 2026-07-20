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
    expect(calls[calls.length - 1]).toEqual(["conn1", { projectId: "9" }]);
    // initial fetch + one debounced fetch (not three)
    expect(calls.length).toBeLessThanOrEqual(2);
  });

  it("renders results as rows and shows detail on select", async () => {
    mockClient.listTickets.mockResolvedValue({ tickets: [ticket({ title: "Row title" })], isLast: true, nextPageToken: undefined });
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
  it("shows the loading state while the fetch is pending", () => {
    mockClient.listTickets.mockReturnValue(new Promise(() => {}));
    render(<BoardView workspaceId="ws1" mode="saved" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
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
    mockClient.listTickets.mockResolvedValue({ tickets: [], isLast: true, nextPageToken: undefined });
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

function mockIntersectionObserver(onConstruct: (cb: IntersectionObserverCallback, observe: ReturnType<typeof vi.fn>, disconnect: ReturnType<typeof vi.fn>) => void) {
  const originalIO = (globalThis as unknown as Record<string, unknown>).IntersectionObserver;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as unknown as Record<string, unknown>).IntersectionObserver = function (cb: IntersectionObserverCallback) {
    const observe = vi.fn();
    const disconnect = vi.fn();
    onConstruct(cb, observe, disconnect);
    return { observe, disconnect };
  };
  return () => {
    (globalThis as unknown as Record<string, unknown>).IntersectionObserver = originalIO;
  };
}

describe("BoardView — infinite scroll", () => {
  it("auto-triggers loadMore when sentinel is immediately intersecting after page 1 loads", async () => {
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockResolvedValueOnce({ tickets: [ticket({ id: "2", key: "t2", title: "T2" })], isLast: true });

    let observerCallback!: IntersectionObserverCallback;
    const restore = mockIntersectionObserver((cb, observe) => {
      observerCallback = cb;
      // Immediately fire the callback as if sentinel is in view on first observation
      observe.mockImplementation(() => {
        act(() => {
          observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
        });
      });
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    // Both T1 and T2 should be visible (auto-triggered on sentinel appearance)
    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(screen.getByText("T2")).toBeInTheDocument();
    expect(mockClient.listTickets).toHaveBeenCalledTimes(2);
    restore();
  });

  it("loads page 2 when IntersectionObserver sentinel fires", async () => {
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ id: "1", key: "t1", title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockResolvedValueOnce({ tickets: [ticket({ id: "2", key: "t2", title: "T2" })], isLast: true });

    let observerCallback!: IntersectionObserverCallback;
    let observeSpy!: ReturnType<typeof vi.fn>;
    const restore = mockIntersectionObserver((cb, observe) => {
      observerCallback = cb;
      observeSpy = observe;
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    expect(screen.getByText("T1")).toBeInTheDocument();
    expect(observeSpy).toHaveBeenCalled();

    act(() => {
      observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    });
    await flush();

    expect(screen.getByText("T2")).toBeInTheDocument();
    expect(mockClient.listTickets).toHaveBeenLastCalledWith("conn1", { projectId: "7" }, "tok1");
    restore();
  });

  it("does not create an observer when isLast is true on page 1", async () => {
    mockClient.listTickets.mockResolvedValueOnce({ tickets: [ticket()], isLast: true });
    let observeSpy!: ReturnType<typeof vi.fn>;
    const restore = mockIntersectionObserver((_cb, observe) => {
      observeSpy = observe;
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    expect(observeSpy).toBeUndefined();
    restore();
  });

  it("ignores a second sentinel fire while page 2 is already loading", async () => {
    let resolvePage2!: (r: unknown) => void;
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockReturnValueOnce(new Promise((r) => (resolvePage2 = r)));

    let observerCallback!: IntersectionObserverCallback;
    const restore = mockIntersectionObserver((cb) => {
      observerCallback = cb;
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    // Fire the observer twice in rapid succession
    act(() => {
      observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    });
    act(() => {
      observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    });

    // Resolve the (only) page-2 call
    act(() => {
      resolvePage2({ tickets: [ticket({ id: "2", key: "t2", title: "T2" })], isLast: true });
    });
    await flush();

    // Only 2 total calls: page 1 + exactly one page 2
    expect(mockClient.listTickets).toHaveBeenCalledTimes(2);
    expect(screen.getByText("T2")).toBeInTheDocument();
    restore();
  });

  it("shows retry button on errorMore and retries on click", async () => {
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockRejectedValueOnce(new Error("network fail"))
      .mockResolvedValueOnce({ tickets: [ticket({ id: "2", key: "t2", title: "T2" })], isLast: true });

    let observerCallback!: IntersectionObserverCallback;
    const restore = mockIntersectionObserver((cb) => {
      observerCallback = cb;
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    act(() => {
      observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    });
    await flush();

    expect(screen.getByText("Failed to load more.")).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: /retry/i });
    expect(retryBtn).toBeInTheDocument();

    fireEvent.click(retryBtn);
    await flush();

    expect(screen.getByText("T2")).toBeInTheDocument();
    expect(screen.queryByText("Failed to load more.")).not.toBeInTheDocument();
    restore();
  });

  it("discards a stale loadMore response after query reset", async () => {
    let resolvePage2!: (r: unknown) => void;
    mockClient.listTickets
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T1" })], isLast: false, nextPageToken: "tok1" })
      .mockReturnValueOnce(new Promise((r) => (resolvePage2 = r)))
      .mockResolvedValueOnce({ tickets: [ticket({ title: "T3" })], isLast: true });

    let observerCallback!: IntersectionObserverCallback;
    const restore = mockIntersectionObserver((cb) => {
      observerCallback = cb;
    });

    render(<BoardView workspaceId="ws1" mode="saved" />);
    await flush();

    act(() => {
      observerCallback([{ isIntersecting: true }] as IntersectionObserverEntry[], {} as IntersectionObserver);
    });

    fireEvent.change(screen.getByLabelText("Project ID"), { target: { value: "99" } });
    await flush();

    act(() => {
      resolvePage2({ tickets: [ticket({ title: "T2-stale" })], isLast: true });
    });
    await flush();

    expect(screen.getByText("T3")).toBeInTheDocument();
    expect(screen.queryByText("T2-stale")).not.toBeInTheDocument();
    expect(screen.queryByText("T1")).not.toBeInTheDocument();
    restore();
  });
});
