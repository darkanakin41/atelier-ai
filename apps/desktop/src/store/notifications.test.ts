import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));

const { useNotifications, useUnreadNotificationCount, countUnread, isEventUnread, isEventStale, buildNotificationEvent } =
  await import("./notifications");
const { useWorkspaces, sessionStatusMapOf, sessionUnreadMapOf } = await import("./workspaces");

// isEventUnread/isEventStale now take the flat sessionId-keyed maps
// (#493) rather than the raw layouts tree — build them fresh from whatever
// layouts the test just set up.
function statusMap() {
  return sessionStatusMapOf(useWorkspaces.getState().layouts);
}
function unreadMap() {
  return sessionUnreadMapOf(useWorkspaces.getState().layouts);
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: "s1", kind: "agent", status: "idle", unread: false, ...overrides } as Session;
}

describe("useNotifications", () => {
  beforeEach(() => {
    useNotifications.setState({ events: [] });
  });

  it("push adds an event, newest first, defaulting read to false", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "Needs input" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s2", message: "Finished" });

    const events = useNotifications.getState().events;
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ type: "done", workspaceId: "w1", paneId: "s2", message: "Finished", read: false });
    expect(events[1]).toMatchObject({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "Needs input", read: false });
    expect(events[0].id).not.toBe(events[1].id);
  });

  it("push respects an explicit timestamp and defaults to Date.now() otherwise", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(12345);
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    expect(useNotifications.getState().events[0].timestamp).toBe(12345);
    now.mockRestore();

    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "b", timestamp: 999 });
    expect(useNotifications.getState().events[0].timestamp).toBe(999);
  });

  it("caps the event list at 100 entries, dropping the oldest", () => {
    for (let i = 0; i < 105; i++) {
      useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: `m${i}` });
    }
    const events = useNotifications.getState().events;
    expect(events).toHaveLength(100);
    expect(events[0].message).toBe("m104");
    expect(events[events.length - 1].message).toBe("m5");
  });

  it("markRead flips only the targeted event", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "b" });
    const [second, first] = useNotifications.getState().events;
    useNotifications.getState().markRead(first.id);
    const events = useNotifications.getState().events;
    expect(events.find((e) => e.id === first.id)?.read).toBe(true);
    expect(events.find((e) => e.id === second.id)?.read).toBe(false);
  });

  it("markAllRead flips every event to read", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    useNotifications.getState().markAllRead();
    expect(useNotifications.getState().events.every((e) => e.read)).toBe(true);
  });

  it("dismiss removes only the targeted event", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    const [second, first] = useNotifications.getState().events;
    useNotifications.getState().dismiss(first.id);
    const events = useNotifications.getState().events;
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(second.id);
  });

  it("clear removes every event", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    useNotifications.getState().clear();
    expect(useNotifications.getState().events).toEqual([]);
  });

  it("restore hands a cleared log back", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    const cleared = useNotifications.getState().events;
    useNotifications.getState().clear();
    expect(useNotifications.getState().events).toEqual([]);

    useNotifications.getState().restore(cleared);
    expect(useNotifications.getState().events).toEqual(cleared);
  });

  it("restore re-lights the session's unread flag for restored events that were still unread", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: true })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "a" });
    const cleared = useNotifications.getState().events;
    useNotifications.getState().clear();
    expect((useWorkspaces.getState().layouts.w1.root as { session: Session }).session.unread).toBe(false);

    useNotifications.getState().restore(cleared);

    expect((useWorkspaces.getState().layouts.w1.root as { session: Session }).session.unread).toBe(true);
  });

  it("restore does not re-light the session's unread flag for a restored event that was already read", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: true })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "a" });
    const [event] = useNotifications.getState().events;
    useNotifications.getState().markRead(event.id);
    const cleared = useNotifications.getState().events;
    useNotifications.getState().clear();

    useNotifications.getState().restore(cleared);

    expect((useWorkspaces.getState().layouts.w1.root as { session: Session }).session.unread).toBe(false);
  });

  it("restore merges the restored events with any pushed in the meantime, newest first, without duplicating", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a", timestamp: 1_000 });
    const cleared = useNotifications.getState().events;
    useNotifications.getState().clear();
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b", timestamp: 2_000 });
    const [newer] = useNotifications.getState().events;

    useNotifications.getState().restore(cleared);

    const events = useNotifications.getState().events;
    expect(events).toHaveLength(2);
    expect(events[0].id).toBe(newer.id);
    expect(events[1].id).toBe(cleared[0].id);
  });

});

describe("buildNotificationEvent", () => {
  it("includes the workspace name and label", () => {
    const event = buildNotificationEvent({
      type: "blocked",
      workspaceId: "w1",
      paneId: "s1",
      workspaceName: "My Workspace",
      label: "agent",
      status: "Needs your input",
    });
    expect(event).toEqual({
      type: "blocked",
      workspaceId: "w1",
      paneId: "s1",
      message: "My Workspace — agent — Needs your input",
    });
  });

  it("omits the label segment when there is no label", () => {
    const event = buildNotificationEvent({
      type: "done",
      workspaceId: "w1",
      workspaceName: "My Workspace",
      label: "",
      status: "Finished",
    });
    expect(event.message).toBe("My Workspace — Finished");
    expect(event.paneId).toBeUndefined();
  });
});

describe("useUnreadNotificationCount", () => {
  beforeEach(() => {
    useNotifications.setState({ events: [] });
  });

  it("is zero with no events", () => {
    const { result } = renderHook(() => useUnreadNotificationCount());
    expect(result.current).toBe(0);
  });

  it("counts only unread events", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    const { result } = renderHook(() => useUnreadNotificationCount());
    expect(result.current).toBe(2);
  });

  it("coalesces several unread events from the same session into one", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w-coalesce", paneId: "ca", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w-coalesce", paneId: "ca", message: "b" });
    useNotifications.getState().push({ type: "done", workspaceId: "w-coalesce", paneId: "cb", message: "c" });
    const { result } = renderHook(() => useUnreadNotificationCount());
    expect(result.current).toBe(2);
  });

  it("countUnread counts distinct sessions and keeps unaddressable events apart", () => {
    const events = [
      { id: "e1", type: "blocked", workspaceId: "w1", paneId: "s1", message: "a", timestamp: 1, read: false },
      { id: "e2", type: "done", workspaceId: "w1", paneId: "s1", message: "b", timestamp: 2, read: false },
      { id: "e3", type: "done", workspaceId: "w2", paneId: "s1", message: "c", timestamp: 3, read: false },
      { id: "e4", type: "done", workspaceId: "w2", message: "d", timestamp: 4, read: false },
      { id: "e5", type: "done", workspaceId: "w2", message: "e", timestamp: 5, read: true },
    ];
    expect(countUnread(events, {}, {})).toBe(3);
  });

  it("marking one event read reduces the count", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    const { result } = renderHook(() => useUnreadNotificationCount());
    const [second] = useNotifications.getState().events;
    act(() => { useNotifications.getState().markRead(second.id); });
    expect(result.current).toBe(1);
  });

  it("markAllRead zeroes the count", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", message: "b" });
    const { result } = renderHook(() => useUnreadNotificationCount());
    act(() => { useNotifications.getState().markAllRead(); });
    expect(result.current).toBe(0);
  });
});

describe("bell/session unread reconciliation (#257)", () => {
  beforeEach(() => {
    useNotifications.setState({ events: [] });
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: true })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  });

  it("isEventUnread follows the session's unread flag while the event is itself unread", () => {
    const event = { id: "e1", type: "done", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventUnread(event, statusMap(), unreadMap())).toBe(true);

    // Opening the workspace directly (not through the bell) clears session.unread
    // without ever touching this event's `read` flag — the badge must follow.
    useWorkspaces.getState().clearSessionUnread("w1", "s1");
    expect(isEventUnread(event, statusMap(), unreadMap())).toBe(false);
  });

  it("isEventUnread never resurrects an already-read event when its session goes unread again", () => {
    const event = { id: "e1", type: "done", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: true };
    expect(isEventUnread(event, statusMap(), unreadMap())).toBe(false);
  });

  it("isEventUnread falls back to event.read when the session can't be resolved", () => {
    const event = { id: "e1", type: "done", workspaceId: "w1", paneId: "no-such-session", message: "m", timestamp: 1, read: false };
    expect(isEventUnread(event, statusMap(), unreadMap())).toBe(true);
  });

  it("isEventUnread never counts a stale event, even though it's unread and its session is unread", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", status: "working", unread: true })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    // The session has since resumed work (status "working"), so this "blocked" row is stale.
    const event = { id: "e1", type: "blocked", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventUnread(event, statusMap(), unreadMap())).toBe(false);
  });

  it("isEventStale is false while the session hasn't resumed work (blocked event, session still idle/blocked)", () => {
    const event = { id: "e1", type: "blocked", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventStale(event, statusMap())).toBe(false);
  });

  it("isEventStale is false for a done event merely viewed (session settles to idle, not working)", () => {
    const event = { id: "e1", type: "done", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventStale(event, statusMap())).toBe(false);
  });

  it("isEventStale is true once the session has resumed active work", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", status: "working" })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const blocked = { id: "e1", type: "blocked", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    const done = { id: "e2", type: "done", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventStale(blocked, statusMap())).toBe(true);
    expect(isEventStale(done, statusMap())).toBe(true);
  });

  it("isEventStale is always false for an exited event — a session can never leave exited", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", status: "exited" })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const event = { id: "e1", type: "exited", workspaceId: "w1", paneId: "s1", message: "m", timestamp: 1, read: false };
    expect(isEventStale(event, statusMap())).toBe(false);
  });

  it("isEventStale is false when the event has no resolvable session", () => {
    const event = { id: "e1", type: "blocked", workspaceId: "w1", paneId: "no-such-session", message: "m", timestamp: 1, read: false };
    expect(isEventStale(event, statusMap())).toBe(false);

    const workspaceLevel = { id: "e2", type: "blocked", workspaceId: "w1", message: "m", timestamp: 1, read: false };
    expect(isEventStale(workspaceLevel, statusMap())).toBe(false);
  });

  it("the bell badge reflects the session's unread flag even though the event was never marked read", () => {
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s1", message: "a" });
    const { result } = renderHook(() => useUnreadNotificationCount());
    expect(result.current).toBe(1);

    act(() => { useWorkspaces.getState().clearSessionUnread("w1", "s1"); });
    expect(result.current).toBe(0);
  });

  it("a blocked/exited transition in a background workspace lights the bell too (not just done)", () => {
    useWorkspaces.setState({
      activeId: "other-ws",
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: false })), activeSessionId: "s1" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "Needs input" });

    useWorkspaces.getState().applySessionEvent("w1", "s1", "blocked");

    const { result } = renderHook(() => useUnreadNotificationCount());
    expect(result.current).toBe(1);
  });

  it("markRead clears the corresponding session's unread flag", () => {
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s1", message: "a" });
    const [event] = useNotifications.getState().events;

    useNotifications.getState().markRead(event.id);

    const root = useWorkspaces.getState().layouts.w1.root;
    expect(root?.type === "leaf" && root.session.unread).toBe(false);
  });

  it("markAllRead clears every unread event's corresponding session", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: true })), activeSessionId: "s1" },
        w2: { root: makeLeaf(makeSession({ sessionId: "s2", unread: true })), activeSessionId: "s2" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s1", message: "a" });
    useNotifications.getState().push({ type: "blocked", workspaceId: "w2", paneId: "s2", message: "b" });

    useNotifications.getState().markAllRead();

    const root1 = useWorkspaces.getState().layouts.w1.root;
    const root2 = useWorkspaces.getState().layouts.w2.root;
    expect(root1?.type === "leaf" && root1.session.unread).toBe(false);
    expect(root2?.type === "leaf" && root2.session.unread).toBe(false);
  });

  it("dismiss clears the corresponding session's unread flag", () => {
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s1", message: "a" });
    const [event] = useNotifications.getState().events;

    useNotifications.getState().dismiss(event.id);

    const root = useWorkspaces.getState().layouts.w1.root;
    expect(root?.type === "leaf" && root.session.unread).toBe(false);
  });

  it("clear clears every dismissed event's corresponding session", () => {
    useWorkspaces.setState({
      layouts: {
        w1: { root: makeLeaf(makeSession({ sessionId: "s1", unread: true })), activeSessionId: "s1" },
        w2: { root: makeLeaf(makeSession({ sessionId: "s2", unread: true })), activeSessionId: "s2" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "s1", message: "a" });
    useNotifications.getState().push({ type: "blocked", workspaceId: "w2", paneId: "s2", message: "b" });

    useNotifications.getState().clear();

    const root1 = useWorkspaces.getState().layouts.w1.root;
    const root2 = useWorkspaces.getState().layouts.w2.root;
    expect(root1?.type === "leaf" && root1.session.unread).toBe(false);
    expect(root2?.type === "leaf" && root2.session.unread).toBe(false);
  });

  it("markSessionRead marks only the matching workspace+session's unread events read", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "a" });
    useNotifications.getState().push({ type: "done", workspaceId: "w1", paneId: "other-session", message: "b" });
    useNotifications.getState().push({ type: "done", workspaceId: "other-workspace", paneId: "s1", message: "c" });
    const [forOtherWorkspace, forOtherSession, target] = useNotifications.getState().events;

    useNotifications.getState().markSessionRead("w1", "s1");

    const events = useNotifications.getState().events;
    expect(events.find((e) => e.id === target.id)?.read).toBe(true);
    expect(events.find((e) => e.id === forOtherSession.id)?.read).toBe(false);
    expect(events.find((e) => e.id === forOtherWorkspace.id)?.read).toBe(false);
  });

  it("markSessionRead leaves an already-read event's read flag untouched and is a no-op", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "a" });
    const [event] = useNotifications.getState().events;
    useNotifications.getState().markRead(event.id);
    const eventsBefore = useNotifications.getState().events;

    useNotifications.getState().markSessionRead("w1", "s1");

    expect(useNotifications.getState().events).toBe(eventsBefore);
  });

  it("markSessionRead is a no-op when no event matches", () => {
    useNotifications.getState().push({ type: "blocked", workspaceId: "w1", paneId: "s1", message: "a" });
    const eventsBefore = useNotifications.getState().events;

    useNotifications.getState().markSessionRead("no-such-workspace", "no-such-session");

    expect(useNotifications.getState().events).toBe(eventsBefore);
  });
});
