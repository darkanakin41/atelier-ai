import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SessionList } from "./SessionList";

const mockGetSessions = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({ backendClient: { getSessions: mockGetSessions } }));

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  homeMachineId: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};
const LIVE = {
  id: "s1",
  workspaceId: "w1",
  ownerMachineId: null,
  controllerMachineId: null,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
};
const EXITED = {
  id: "s2",
  workspaceId: "w1",
  ownerMachineId: null,
  controllerMachineId: null,
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

describe("SessionList", () => {
  beforeEach(() => {
    mockGetSessions.mockReset();
  });

  it("fetches sessions for the given workspace", async () => {
    mockGetSessions.mockResolvedValue([]);
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    expect(mockGetSessions).toHaveBeenCalledWith("w1");
  });

  it("sorts live sessions before exited ones", async () => {
    mockGetSessions.mockResolvedValue([EXITED, LIVE]);
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    await screen.findByText("s1");
    const items = screen.getAllByRole("button");
    expect(items[1]).toHaveTextContent("s1");
    expect(items[2]).toHaveTextContent("s2");
  });

  it("shows an empty state when there are no sessions", async () => {
    mockGetSessions.mockResolvedValue([]);
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    expect(await screen.findByText("No sessions")).toBeInTheDocument();
  });

  it("calls onSelect with the clicked session", async () => {
    mockGetSessions.mockResolvedValue([LIVE]);
    const onSelect = vi.fn();
    render(<SessionList workspace={WORKSPACE} onSelect={onSelect} onBack={() => {}} />);
    await userEvent.click(await screen.findByText("s1"));
    expect(onSelect).toHaveBeenCalledWith(LIVE);
  });

  it("calls onBack when the back button is clicked", async () => {
    mockGetSessions.mockResolvedValue([]);
    const onBack = vi.fn();
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={onBack} />);
    await userEvent.click(screen.getByText("← Workspaces"));
    expect(onBack).toHaveBeenCalled();
  });

  it("shows an error state when getSessions rejects", async () => {
    mockGetSessions.mockRejectedValue(new Error("network error"));
    render(<SessionList workspace={WORKSPACE} onSelect={() => {}} onBack={() => {}} />);
    expect(await screen.findByText("Failed to load sessions")).toBeInTheDocument();
  });
});
