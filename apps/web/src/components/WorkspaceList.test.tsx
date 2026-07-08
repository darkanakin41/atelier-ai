import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WorkspaceList } from "./WorkspaceList";

const mockGetWorkspaces = vi.hoisted(() => vi.fn());
vi.mock("../lib/backendClient", () => ({ backendClient: { getWorkspaces: mockGetWorkspaces } }));

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("WorkspaceList", () => {
  beforeEach(() => {
    mockGetWorkspaces.mockReset();
  });

  it("renders each workspace once loaded", async () => {
    mockGetWorkspaces.mockResolvedValue([WORKSPACE]);
    render(<WorkspaceList onSelect={() => {}} />);
    expect(await screen.findByText("demo")).toBeInTheDocument();
  });

  it("shows an empty state when there are no workspaces", async () => {
    mockGetWorkspaces.mockResolvedValue([]);
    render(<WorkspaceList onSelect={() => {}} />);
    expect(await screen.findByText("No workspaces")).toBeInTheDocument();
  });

  it("calls onSelect with the clicked workspace", async () => {
    mockGetWorkspaces.mockResolvedValue([WORKSPACE]);
    const onSelect = vi.fn();
    render(<WorkspaceList onSelect={onSelect} />);
    await userEvent.click(await screen.findByText("demo"));
    expect(onSelect).toHaveBeenCalledWith(WORKSPACE);
  });

  it("shows an error state when getWorkspaces rejects", async () => {
    mockGetWorkspaces.mockRejectedValue(new Error("network error"));
    render(<WorkspaceList onSelect={() => {}} />);
    expect(await screen.findByText("Failed to load workspaces")).toBeInTheDocument();
  });
});
