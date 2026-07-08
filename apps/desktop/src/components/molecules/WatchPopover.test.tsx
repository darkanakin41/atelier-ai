import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { WatchPopover } from "./WatchPopover";

const mockGetSessions = vi.hoisted(() => vi.fn());
vi.mock("@/store/backend", () => ({
  useBackend: (selector: (s: { client: { getSessions: typeof mockGetSessions } }) => unknown) =>
    selector({ client: { getSessions: mockGetSessions } }),
}));

vi.mock("@/lib/ptyStreaming", () => ({ localStreamSessionIds: new Set(["local-1"]) }));

describe("WatchPopover", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists live sessions excluding locally-owned ones, and calls onWatch when clicked", async () => {
    mockGetSessions.mockResolvedValue([
      { id: "local-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:00.000Z", exitedAt: null, exitCode: null },
      { id: "remote-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:01.000Z", exitedAt: null, exitCode: null },
      { id: "exited-1", workspaceId: "ws1", startedAt: "2024-01-01T00:00:02.000Z", exitedAt: "2024-01-01T00:01:00.000Z", exitCode: 0 },
    ]);
    const onWatch = vi.fn();

    render(<WatchPopover workspaceId="ws1" onWatch={onWatch} />);
    fireEvent.click(screen.getByTitle("Watch a live session"));

    await waitFor(() => expect(screen.getByText(/remote-1/)).toBeInTheDocument());
    expect(screen.queryByText(/local-1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/exited-1/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/remote-1/));
    expect(onWatch).toHaveBeenCalledWith("remote-1");
  });

  it("shows an empty state when there is nothing to watch", async () => {
    mockGetSessions.mockResolvedValue([]);

    render(<WatchPopover workspaceId="ws1" onWatch={vi.fn()} />);
    fireEvent.click(screen.getByTitle("Watch a live session"));

    await waitFor(() => expect(screen.getByText(/no live sessions/i)).toBeInTheDocument());
  });

  it("shows the empty state instead of crashing when getSessions rejects", async () => {
    mockGetSessions.mockRejectedValue(new Error("network error"));

    render(<WatchPopover workspaceId="ws1" onWatch={vi.fn()} />);
    fireEvent.click(screen.getByTitle("Watch a live session"));

    await waitFor(() => expect(screen.getByText(/no live sessions/i)).toBeInTheDocument());
  });
});
