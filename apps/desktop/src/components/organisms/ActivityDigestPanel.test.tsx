import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ActivityDigestEntry } from "@atelier/shared";

const mockDigest = vi.hoisted(() => ({
  state: {
    entries: [] as ActivityDigestEntry[],
    dismissed: false,
    fetch: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/store/activityDigest", () => ({
  useActivityDigest: Object.assign(
    (sel: (s: typeof mockDigest.state) => unknown) => sel(mockDigest.state),
    { getState: () => mockDigest.state },
  ),
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [{ id: "w1", name: "Atelier AI" }],
    layouts: {
      w1: { root: { id: "leaf-s1", type: "leaf", session: { sessionId: "s1" } }, activeSessionId: "s1" },
    } as Record<string, { root: unknown; activeSessionId?: string }>,
    open: vi.fn(),
    focusSession: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
}));

import { ActivityDigestPanel } from "./ActivityDigestPanel";

function makeEntry(overrides: Partial<ActivityDigestEntry> = {}): ActivityDigestEntry {
  return {
    sessionId: "s1",
    workspaceId: "w1",
    workspaceName: "atelier-ai",
    machineId: "m1",
    machineName: "Work laptop",
    category: "finished",
    startedAt: "2024-01-01T00:00:00.000Z",
    exitedAt: "2024-01-01T01:00:00.000Z",
    exitCode: 0,
    lastEventAt: "2024-01-01T00:59:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  mockDigest.state.entries = [];
  mockDigest.state.dismissed = false;
  mockDigest.state.fetch.mockClear();
  mockDigest.state.dismiss.mockClear();
  mockWorkspaces.state.open.mockClear();
  mockWorkspaces.state.focusSession.mockClear();
});

describe("ActivityDigestPanel", () => {
  it("triggers a fetch on mount", () => {
    render(<ActivityDigestPanel />);
    expect(mockDigest.state.fetch).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when there are no entries", () => {
    const { container } = render(<ActivityDigestPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when dismissed, even with entries", () => {
    mockDigest.state.entries = [makeEntry()];
    mockDigest.state.dismissed = true;
    const { container } = render(<ActivityDigestPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a workspace/machine row per entry with its category label", () => {
    mockDigest.state.entries = [makeEntry({ category: "errored", machineName: "Work laptop" })];
    render(<ActivityDigestPanel />);

    expect(screen.getByText("Atelier AI — Work laptop")).toBeInTheDocument();
    expect(screen.getByText(/Errored/)).toBeInTheDocument();
  });

  it("falls back to the entry's own workspaceName when the workspace isn't in the local store", () => {
    mockDigest.state.entries = [makeEntry({ workspaceId: "w-unknown", workspaceName: "remote-only" })];
    render(<ActivityDigestPanel />);

    expect(screen.getByText(/remote-only/)).toBeInTheDocument();
  });

  it("jumps to the session and dismisses on row click", () => {
    mockDigest.state.entries = [makeEntry({ workspaceId: "w1", sessionId: "s1" })];
    render(<ActivityDigestPanel />);

    fireEvent.click(screen.getByText("Atelier AI — Work laptop"));

    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w1");
    expect(mockWorkspaces.state.focusSession).toHaveBeenCalledWith("w1", "s1");
    expect(mockDigest.state.dismiss).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the entry's workspace isn't resolvable in the local store", () => {
    mockDigest.state.entries = [makeEntry({ workspaceId: "w-unknown", workspaceName: "remote-only", sessionId: "s9" })];
    render(<ActivityDigestPanel />);

    fireEvent.click(screen.getByText(/remote-only/));

    expect(mockWorkspaces.state.open).not.toHaveBeenCalled();
    expect(mockWorkspaces.state.focusSession).not.toHaveBeenCalled();
    expect(mockDigest.state.dismiss).not.toHaveBeenCalled();
  });

  it("opens the workspace but does not focus a session that isn't in the local layout", () => {
    mockDigest.state.entries = [makeEntry({ workspaceId: "w1", sessionId: "s-not-local" })];
    render(<ActivityDigestPanel />);

    fireEvent.click(screen.getByText("Atelier AI — Work laptop"));

    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w1");
    expect(mockWorkspaces.state.focusSession).not.toHaveBeenCalled();
    expect(mockDigest.state.dismiss).toHaveBeenCalledTimes(1);
  });

  it("dismisses via the close button without jumping", () => {
    mockDigest.state.entries = [makeEntry()];
    render(<ActivityDigestPanel />);

    fireEvent.click(screen.getByLabelText("Dismiss activity digest"));

    expect(mockDigest.state.dismiss).toHaveBeenCalledTimes(1);
    expect(mockWorkspaces.state.open).not.toHaveBeenCalled();
  });
});
