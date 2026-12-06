import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { NotificationEvent } from "@/store/notifications";

const mockToast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: mockToast }));

const mockNotifications = vi.hoisted(() => ({
  state: {
    events: [] as NotificationEvent[],
    markAllRead: vi.fn(),
    markRead: vi.fn(),
    dismiss: vi.fn(),
    clear: vi.fn(),
    restore: vi.fn(),
  },
}));

vi.mock("@/store/notifications", () => ({
  useNotifications: Object.assign(
    (sel: (s: typeof mockNotifications.state) => unknown) => sel(mockNotifications.state),
    { getState: () => mockNotifications.state },
  ),
  useUnreadNotificationCount: () =>
    new Set(
      mockNotifications.state.events
        .filter((e) => !e.read)
        .map((e) => (e.paneId ? `${e.workspaceId}:${e.paneId}` : e.id)),
    ).size,
  countUnread: (events: NotificationEvent[]) =>
    new Set(events.filter((e) => !e.read).map((e) => (e.paneId ? `${e.workspaceId}:${e.paneId}` : e.id))).size,
  isEventUnread: (e: NotificationEvent) => !e.read,
  isEventStale: (e: NotificationEvent) => e.type === "stale-marker",
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [
      { id: "w1", name: "Atelier AI" },
      { id: "w2", name: "DocBrain" },
    ],
    layouts: {},
    open: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
  // NotificationCenter's own isEventUnread/isEventStale calls are mocked
  // above to ignore their statusMap/unreadMap args, so these can stay empty.
  useSessionStatusMap: () => ({}),
  useSessionUnreadMap: () => ({}),
}));

const mockJumpAndFocusSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/jumpAndFocusSession", () => ({ jumpAndFocusSession: mockJumpAndFocusSession }));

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
  mockNotifications.state.dismiss.mockClear();
  mockNotifications.state.clear.mockClear();
  mockNotifications.state.restore.mockClear();
  mockWorkspaces.state.open.mockClear();
  mockToast.mockClear();
  mockJumpAndFocusSession.mockReset();
  mockJumpAndFocusSession.mockReturnValue(true);
});

function openPanel() {
  fireEvent.click(screen.getByLabelText("Notifications"));
}

describe("NotificationCenter", () => {
  it("shows an unread-count badge on the bell", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", paneId: "s1", read: false }),
      makeEvent({ id: "e2", paneId: "s2", read: false }),
    ];
    render(<NotificationCenter />);
    expect(screen.getByLabelText("2 unread sessions")).toBeInTheDocument();
  });

  it("coalesces multiple unread events from one session into one badge count", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", paneId: "s1", type: "blocked", read: false }),
      makeEvent({ id: "e2", paneId: "s1", type: "done", read: false }),
    ];
    render(<NotificationCenter />);
    expect(screen.getByLabelText("1 unread session")).toBeInTheDocument();
  });

  it("hides the badge when there are no unread events", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", read: true })];
    render(<NotificationCenter />);
    expect(screen.queryByLabelText(/unread sessions/)).not.toBeInTheDocument();
  });

  it("groups events under their workspace name, newest first within the group", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", workspaceId: "w1", message: "First" }),
      makeEvent({ id: "e2", workspaceId: "w1", message: "Second" }),
    ];
    render(<NotificationCenter />);
    openPanel();

    expect(screen.getByText("Atelier AI")).toBeInTheDocument();
    const items = screen.getAllByRole("button").filter((b) => b.textContent?.includes("First") || b.textContent?.includes("Second"));
    expect(items[0]).toHaveTextContent("First");
    expect(items[1]).toHaveTextContent("Second");
  });

  it("does not mark events read while the panel is open", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1" })];
    render(<NotificationCenter />);
    openPanel();
    expect(mockNotifications.state.markAllRead).not.toHaveBeenCalled();
  });

  it("does not mark events read when the panel closes", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByLabelText("Notifications"));
    expect(mockNotifications.state.markAllRead).not.toHaveBeenCalled();
  });

  it("shows an empty state when there are no events", () => {
    render(<NotificationCenter />);
    openPanel();
    expect(screen.getByText("No notifications")).toBeInTheDocument();
    expect(screen.getByText("You're all caught up")).toBeInTheDocument();
  });

  it("clicking an entry jumps to its workspace/pane and marks it read", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: "s5", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Finished"));

    expect(mockNotifications.state.markRead).toHaveBeenCalledWith("e1");
    expect(mockJumpAndFocusSession).toHaveBeenCalledWith("w2", "s5");
    expect(mockWorkspaces.state.open).not.toHaveBeenCalled();
  });

  it("does not focus a pane when the event has no paneId", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: undefined, message: "Workspace-level event" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Workspace-level event"));

    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w2");
    expect(mockJumpAndFocusSession).not.toHaveBeenCalled();
  });

  it("falls back to opening the workspace when the event's pane no longer exists", () => {
    mockJumpAndFocusSession.mockReturnValue(false);
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: "gone", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Finished"));
    expect(mockJumpAndFocusSession).toHaveBeenCalledWith("w2", "gone");
    expect(mockWorkspaces.state.open).toHaveBeenCalledWith("w2");
  });

  it("prevents the popover's default focus-restoration when the close follows a jump", async () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: "s5", message: "Finished" })];
    const user = userEvent.setup();
    render(<NotificationCenter />);
    const trigger = screen.getByLabelText("Notifications");
    await user.click(trigger);
    await user.click(screen.getByText("Finished"));

    expect(mockJumpAndFocusSession).toHaveBeenCalledWith("w2", "s5");
    expect(document.activeElement).not.toBe(trigger);
  });

  it("restores focus to the trigger when the popover closes without a jump", async () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w1", message: "Finished" })];
    const user = userEvent.setup();
    render(<NotificationCenter />);
    const trigger = screen.getByLabelText("Notifications");
    await user.click(trigger);
    await user.keyboard("{Escape}");

    expect(document.activeElement).toBe(trigger);
  });

  it("does not suppress focus-restoration on a later close after an earlier jump has already consumed it", async () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w2", paneId: "s5", message: "Finished" })];
    const user = userEvent.setup();
    render(<NotificationCenter />);
    const trigger = screen.getByLabelText("Notifications");

    await user.click(trigger);
    await user.click(screen.getByText("Finished"));
    expect(document.activeElement).not.toBe(trigger);

    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(trigger);
  });

  it("dismisses a single event without jumping to its workspace", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByLabelText("Dismiss notification"));

    expect(mockNotifications.state.dismiss).toHaveBeenCalledWith("e1");
    expect(mockWorkspaces.state.open).not.toHaveBeenCalled();
  });

  it("clears all events via the clear-all action and offers an undo toast", () => {
    const cleared = [makeEvent({ id: "e1" })];
    mockNotifications.state.events = cleared;
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Clear all"));

    expect(mockNotifications.state.clear).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      "Notifications cleared",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }), duration: 8000 }),
    );

    const [, options] = mockToast.mock.calls[0];
    options.action.onClick();
    expect(mockNotifications.state.restore).toHaveBeenCalledWith(cleared);
  });

  it("marks every notification read from the Mark all read action", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", read: false })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(mockNotifications.state.markAllRead).toHaveBeenCalledTimes(1);
  });

  it("hides Mark all read when nothing is unread", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", read: true })];
    render(<NotificationCenter />);
    openPanel();
    expect(screen.queryByRole("button", { name: "Mark all read" })).not.toBeInTheDocument();
  });

  it("renders one dot + word per row and does not repeat the group's workspace name", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", workspaceId: "w1", paneId: "s1", type: "blocked", message: "Atelier AI — agent — Needs you" }),
    ];
    render(<NotificationCenter />);
    openPanel();
    const row = screen.getByText("agent").closest("button")!;
    expect(row).toHaveTextContent("Needs you");
    expect(row).toHaveTextContent("Unread");
    expect(row).not.toHaveTextContent("Atelier AI");
  });

  it("announces needs-approval in a polite region even before the panel opens", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", paneId: "s1", type: "blocked", read: false })];
    render(<NotificationCenter />);
    expect(screen.getByRole("status")).toHaveTextContent("1 needs approval");
  });

  it("moves focus to the panel heading when it opens", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1" })];
    render(<NotificationCenter />);
    openPanel();
    expect(screen.getByRole("heading", { name: "Notifications" })).toHaveFocus();
  });

  it("strikes through a stale row whose session has left the status that produced it", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", type: "stale-marker", message: "Needs your input" })];
    render(<NotificationCenter />);
    openPanel();

    expect(screen.getByText("Needs your input")).toHaveClass("line-through");
  });

  it("filters events by type", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", type: "blocked", message: "Blocked one" }),
      makeEvent({ id: "e2", type: "done", message: "Done one" }),
    ];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Done"));

    expect(screen.queryByText("Blocked one")).not.toBeInTheDocument();
    expect(screen.getByText("Done one")).toBeInTheDocument();
  });

  it("exposes the selected filter chip via aria-pressed", () => {
    render(<NotificationCenter />);
    openPanel();
    expect(screen.getByRole("button", { name: "All", pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Done", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "All", pressed: false })).toBeInTheDocument();
  });

  it("keeps the timestamp inside the jump button out of the tab order", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", type: "done", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    const jump = screen.getByText("Finished").closest("button")!;
    expect(jump.querySelector("[tabindex]")).toBeNull();
  });

  it("gives the jump button the absolute timestamp as its description", () => {
    const event = makeEvent({ id: "e1", type: "done", message: "Finished" });
    mockNotifications.state.events = [event];
    render(<NotificationCenter />);
    openPanel();
    const jump = screen.getByText("Finished").closest("button")!;
    expect(jump).toHaveAccessibleDescription(new Date(event.timestamp).toLocaleString());
    expect(jump.querySelector("time")).toHaveAttribute("dateTime", new Date(event.timestamp).toISOString());
  });

  it("shows a filtered-empty state when events exist but none match the filter", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", type: "blocked", message: "Blocked one" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Done"));

    expect(screen.getByText("Nothing matches this filter")).toBeInTheDocument();
  });

  it("renders an exited event with the exited status dot", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", type: "exited", message: "Session exited" })];
    render(<NotificationCenter />);
    openPanel();
    expect(screen.getByRole("img", { name: "exited" })).toBeInTheDocument();
  });

  it("falls back to an idle status dot for an unrecognized event type", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", type: "custom", message: "Something else" })];
    render(<NotificationCenter />);
    openPanel();
    expect(screen.getByRole("img", { name: "idle" })).toBeInTheDocument();
  });

  it("shows an unread-count badge on the workspace group header", () => {
    mockNotifications.state.events = [
      makeEvent({ id: "e1", workspaceId: "w1", read: false }),
      makeEvent({ id: "e2", workspaceId: "w1", read: true }),
    ];
    render(<NotificationCenter />);
    openPanel();
    const header = screen.getByText("Atelier AI").closest("button");
    expect(header).toHaveTextContent("1");
  });

  it("collapses a workspace group to hide its events", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w1", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Atelier AI"));

    expect(screen.queryByText("Finished")).not.toBeInTheDocument();
  });

  it("re-expands a collapsed workspace group on a second click", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w1", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();
    fireEvent.click(screen.getByText("Atelier AI"));
    fireEvent.click(screen.getByText("Atelier AI"));

    expect(screen.getByText("Finished")).toBeInTheDocument();
  });

  it("falls back to a generic group name for an unknown workspaceId", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w-unknown", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();

    expect(screen.getByText("Workspace")).toBeInTheDocument();
  });

  it("group toggle exposes aria-expanded and aria-controls pointing at the events list's id", () => {
    mockNotifications.state.events = [makeEvent({ id: "e1", workspaceId: "w1", message: "Finished" })];
    render(<NotificationCenter />);
    openPanel();

    const toggle = screen.getByText("Atelier AI").closest("button")!;
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panelId = toggle.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");
    expect(document.getElementById(panelId!)).not.toBeInTheDocument();
  });
});
