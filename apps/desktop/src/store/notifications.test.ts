import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useNotifications, useUnreadNotificationCount, buildNotificationEvent } from "./notifications";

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
