import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Connection } from "@atelier/shared";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockClient = vi.hoisted(() => ({
  getConnections: vi.fn(),
  listTickets: vi.fn(),
  getTicket: vi.fn(),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { client: typeof mockClient }) => unknown) => sel({ client: mockClient }),
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [] as Array<{ id: string }>,
    createBoard: vi.fn(),
    open: vi.fn(),
    updateBoardQuery: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { BoardDraftPanel } from "./BoardDraftPanel";

const conn = (over: Partial<Connection> = {}): Connection => ({
  id: "conn1",
  name: "My GitLab",
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  createdAt: "2024-01-01",
  updatedAt: "2024-01-01",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockClient.getConnections.mockResolvedValue([conn()]);
  mockClient.listTickets.mockResolvedValue({ tickets: [], isLast: true, nextPageToken: undefined });
  mockClient.getTicket.mockResolvedValue(null);
});

describe("BoardDraftPanel", () => {
  it("shows the connection picker and renders the board draft on pick", async () => {
    const user = userEvent.setup();
    render(<BoardDraftPanel />);

    await waitFor(() =>
      expect(screen.getByLabelText(/connection/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "My GitLab" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Board name")).toBeInTheDocument(),
    );
    expect(screen.getByText("Scope")).toBeInTheDocument();
  });

  it("shows the add-connection hint when there are no connections", async () => {
    mockClient.getConnections.mockResolvedValue([]);
    render(<BoardDraftPanel />);

    await waitFor(() =>
      expect(screen.getByText(/add one in Settings/i)).toBeInTheDocument(),
    );
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows an error banner (not the empty hint) when getConnections rejects", async () => {
    mockClient.getConnections.mockRejectedValue(new Error("offline"));
    render(<BoardDraftPanel />);

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/failed to load connections/i),
    );
    expect(screen.queryByText(/add one in Settings/i)).not.toBeInTheDocument();
  });

  it("retries the fetch when the error banner is dismissed", async () => {
    const user = userEvent.setup();
    mockClient.getConnections.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([conn()]);
    render(<BoardDraftPanel />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Dismiss error" }));

    await waitFor(() => expect(screen.getByRole("combobox")).toBeInTheDocument());
    expect(mockClient.getConnections).toHaveBeenCalledTimes(2);
  });

  it("keeps a selection that survives the connection load and renders the board", async () => {
    const user = userEvent.setup();
    render(<BoardDraftPanel />);

    await waitFor(() => expect(screen.getByRole("combobox")).toBeInTheDocument());
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "My GitLab" }));

    // conn1 is in the loaded list, so the reconcile guard preserves it and BoardView renders.
    await waitFor(() =>
      expect(screen.getByLabelText("Board name")).toBeInTheDocument(),
    );
  });
});
