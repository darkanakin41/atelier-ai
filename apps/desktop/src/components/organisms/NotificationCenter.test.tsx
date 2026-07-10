import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { NotificationEvent } from "@/store/notifications";

const mockNotifications = vi.hoisted(() => ({
  state: {
    events: [] as NotificationEvent[],
    markAllRead: vi.fn(),
    markRead: vi.fn(),
  },
}));

vi.mock("@/store/notifications", () => ({
  useNotifications: Object.assign(
    (sel: (s: typeof mockNotifications.state) => unknown) => sel(mockNotifications.state),
    { getState: () => mockNotifications.state },
  ),
  useUnreadNotificationCount: () => mockNotifications.state.events.filter((e) => !e.read).length,
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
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

import { NotificationCenter } from "./NotificationCenter";

function makeEvent(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    id: "e1",
    type: "blocked",
    workspaceId: "w1",
    paneId: "s1",
    message: "Needs your input",
    timestamp: 1_700_000_000_000,
    read: false,
    ...overrides,
  };
}

beforeEach(() => {
  mockNotifications.state.events = [];
  mockNotifications.state.markAllRead.mockClear();
  mockNotifications.state.markRead.mockClear();
  mockWorkspaces.state.open.mockClear();
  mockWorkspaces.state.focusSession.mockClear();
});

describe("NotificationCenter", () => {
  it("shows an unread-count badge on the bell", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", read: false }), makeEvent({ id: "e2", read: false })];
    render(<NotificationCenter />);
    expect(screen.getByLabelText("2 unread notifications")).toBeInTheDocument();
  });

  it("hides the badge when there are no unread events", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", read: true })];
    render(<NotificationCenter />);
    expect(screen.queryByLabelText(/unread notifications/)).not.toBeInTheDocument();
  });

  it("lists events newest-first and marks all read on open", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", message: "First" }),
      makeEvent({ id: "e2", message: "Second" }),
    ];
    render(<NotificationCenter />);
    fireEvent.click(screen.getByLabelText("Notifications"));

    const items = screen.getAllByRole("button").filter((b) => b.textContent?.includes("First") || b.textContent?.includes("Second"));
    expect(items[0]).toHaveTextContent("First");
    expect(items[1]).toHaveTextContent("Second");
    expect(mockNotifications.state.markAllRead).toHaveBeenCalledTimes(1);
  });

  it("shows an empty state when there are no events", () => {
    render(<NotificationCenter />);
    fireEvent.click(screen.getByLabelText("Notifications"));
    expect(screen.getByText("No notifications yet")).toBeInTheDocument();
  });

  it("clicking an entry jumps to its workspace/pane and marks it read", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: "s5", message: "Finished" })];
    render(<NotificationCenter />);
    fireEvent.click(screen.getByLabelText("Notifications"));
    fireEvent.click(screen.getByText("Finished"));

    expect(mockNotifications.state.markRead).toHaveBeenCalledWith("e1");
    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w2");
    expect(mockWorkspaces.state.focusSession).toHaveBeenCalledWith("w2", "s5");
  });

  it("does not focus a pane when the event has no paneId", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: undefined, message: "Workspace-level event" })];
    render(<NotificationCenter />);
    fireEvent.click(screen.getByLabelText("Notifications"));
    fireEvent.click(screen.getByText("Workspace-level event"));

    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w2");
    expect(mockWorkspaces.state.focusSession).not.toHaveBeenCalled();
  });
});
