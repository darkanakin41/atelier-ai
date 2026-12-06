import { create } from "zustand";
import type { SessionStatus } from "@/lib/sessionStatus";
import { useWorkspaces, useSessionStatusMap, useSessionUnreadMap } from "./workspaces";

// type is a free-form string (not a union) so any producer — session state
// transitions today, other event sources later — can push without this
// store needing to know about them.
export type NotificationEvent = {
  id: string;
  type: string;
  workspaceId: string;
  paneId?: string;
  message: string;
  timestamp: number;
  read: boolean;
};

export type PushableEvent = {
  type: string;
  workspaceId: string;
  paneId?: string;
  message: string;
  timestamp?: number;
  // Defaults to false (unread). A producer passes true for a transition that
  // never marked its session unread in the first place (e.g. the focused
  // pane — see applySessionEvent) — such an event has nothing to ever flip it
  // from unread to read, so it must be born read or it resurrects the next
  // time that session goes unread for an unrelated later transition.
  read?: boolean;
};

// Shared by every producer (session-status watcher, exit handler, …) so the
// notification-center log always reads with the same shape: workspace name,
// optional pane label, then status — never silently dropping the workspace name.
export function buildNotificationEvent(params: {
  type: string;
  workspaceId: string;
  paneId?: string;
  workspaceName: string;
  label: string;
  status: string;
}): PushableEvent {
  const message = params.label
    ? `${params.workspaceName} — ${params.label} — ${params.status}`
    : `${params.workspaceName} — ${params.status}`;
  return { type: params.type, workspaceId: params.workspaceId, paneId: params.paneId, message };
}

// Unbounded growth would slow rendering and bloat memory over a long-running
// session — keep only the most recent events.
const MAX_EVENTS = 100;

type State = {
  events: NotificationEvent[];
  push: (event: PushableEvent) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  markSessionRead: (workspaceId: string, sessionId: string) => void;
  dismiss: (id: string) => void;
  clear: () => void;
  restore: (events: NotificationEvent[]) => void;
};

export const useNotifications = create<State>((set, get) => ({
  events: [],

  push: (event) => {
    const entry: NotificationEvent = {
      id: crypto.randomUUID(),
      type: event.type,
      workspaceId: event.workspaceId,
      paneId: event.paneId,
      message: event.message,
      timestamp: event.timestamp ?? Date.now(),
      read: event.read ?? false,
    };
    set((s) => ({ events: [entry, ...s.events].slice(0, MAX_EVENTS) }));
  },

  // The cross-store call is made after set() commits (not inside the updater)
  // so it can't be discarded by a concurrent notifications-state write.
  markRead: (id) => {
    const event = get().events.find((e) => e.id === id);
    set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, read: true } : e)) }));
    if (event?.paneId) useWorkspaces.getState().clearSessionUnread(event.workspaceId, event.paneId);
  },

  markAllRead: () => {
    const pairs = get()
      .events.filter((e) => !e.read && e.paneId)
      .map((e) => ({ workspaceId: e.workspaceId, sessionId: e.paneId! }));
    set((s) => ({ events: s.events.map((e) => (e.read ? e : { ...e, read: true })) }));
    if (pairs.length > 0) useWorkspaces.getState().clearSessionsUnread(pairs);
  },

  // Called by useNotificationWatcher whenever it observes a session's own
  // unread flag clear — including implicitly, e.g. opening the workspace
  // directly rather than through the bell. Without this, an event cleared
  // that way keeps `read: false` forever and resurrects the next time its
  // session goes unread again for an unrelated later transition.
  markSessionRead: (workspaceId, sessionId) => {
    set((s) => {
      if (!s.events.some((e) => !e.read && e.workspaceId === workspaceId && e.paneId === sessionId)) return s;
      return {
        events: s.events.map((e) =>
          !e.read && e.workspaceId === workspaceId && e.paneId === sessionId ? { ...e, read: true } : e,
        ),
      };
    });
  },

  // Dismissing/clearing the log drops the events but must still clear the
  // sidebar dot for their sessions — otherwise the dot (and the tray/taskbar
  // badge, which reads session.unread directly) is left lit with nothing left
  // in the bell to explain it, the exact divergence this store exists to close.
  dismiss: (id) => {
    const event = get().events.find((e) => e.id === id);
    set((s) => ({ events: s.events.filter((e) => e.id !== id) }));
    if (event?.paneId) useWorkspaces.getState().clearSessionUnread(event.workspaceId, event.paneId);
  },

  clear: () => {
    const pairs = get()
      .events.filter((e) => e.paneId)
      .map((e) => ({ workspaceId: e.workspaceId, sessionId: e.paneId! }));
    set({ events: [] });
    if (pairs.length > 0) useWorkspaces.getState().clearSessionsUnread(pairs);
  },

  // The undo side of Clear all. Symmetric with clear(): that empties the log
  // and clears the unread dot for every session it pointed at, so this puts
  // the events back and re-lights the dot for the still-unread ones —
  // otherwise every restored row would come back looking already read.
  restore: (events) => {
    set((s) => {
      const existingIds = new Set(s.events.map((e) => e.id));
      const merged = [...s.events, ...events.filter((e) => !existingIds.has(e.id))];
      merged.sort((a, b) => b.timestamp - a.timestamp);
      return { events: merged.slice(0, MAX_EVENTS) };
    });
    const pairs = events.filter((e) => !e.read && e.paneId).map((e) => ({ workspaceId: e.workspaceId, sessionId: e.paneId! }));
    if (pairs.length > 0) useWorkspaces.getState().restoreSessionsUnread(pairs);
  },
}));

// A row is a point-in-time snapshot of a status transition (event.type). A
// "blocked"/"done" row goes stale once its session resumes active work — a
// fresh "working" transition (answering the prompt, or submitting a new one)
// is the only thing that means "you've moved past this," per reduceStatus in
// sessionStatus.ts. Comparing against status equality directly would be wrong:
// a "done" session naturally settles to "idle" the moment it's merely viewed
// (see the focused case in reduceStatus), with no new work having happened —
// that must not read as stale. "exited" rows are never stale (a session can't
// leave "exited"), and an event with no resolvable session (dismissed pane,
// no paneId) can't have moved on either.
export function isEventStale(event: NotificationEvent, statusMap: Record<string, SessionStatus>): boolean {
  if (!event.paneId) return false;
  if (event.type !== "blocked" && event.type !== "done") return false;
  return statusMap[event.paneId] === "working";
}

// event.read is the floor: once an event is marked read it stays read even if
// its session goes unread again later (a fresh transition pushes its own new,
// unread event — reusing this one would overcount stale log entries). While an
// event is unread, though, it also follows the session's own unread state (see
// Session.unread in workspaceTypes.ts) so that opening the workspace directly —
// which clears session.unread without going through the bell — clears the
// badge too, instead of leaving a bell event stuck unread forever. An event
// with no resolvable session (dismissed pane, no paneId) falls back to its own
// `read` flag alone. A stale event never counts as unread — it renders struck
// through precisely because it no longer describes the session's live state,
// so it must not still light the badge it would otherwise contribute to.
export function isEventUnread(
  event: NotificationEvent,
  statusMap: Record<string, SessionStatus>,
  unreadMap: Record<string, boolean>,
): boolean {
  if (event.read) return false;
  if (isEventStale(event, statusMap)) return false;
  if (!event.paneId) return true;
  return event.paneId in unreadMap ? unreadMap[event.paneId] : true;
}

// One notification per session is the unit the rest of the app counts in
// (blocked sessions, not transitions) — a session that emitted several unread
// events (e.g. blocked, then finished) must not inflate the bell beyond the
// number of sessions the header and sidebar are describing. Events with no
// resolvable pane can't be coalesced with anything, so each counts once.
export function countUnread(
  events: NotificationEvent[],
  statusMap: Record<string, SessionStatus>,
  unreadMap: Record<string, boolean>,
): number {
  const keys = new Set<string>();
  for (const event of events) {
    if (!isEventUnread(event, statusMap, unreadMap)) continue;
    keys.add(event.paneId ? `${event.workspaceId}:${event.paneId}` : event.id);
  }
  return keys.size;
}

export const useUnreadNotificationCount = () => {
  const events = useNotifications((s) => s.events);
  const statusMap = useSessionStatusMap();
  const unreadMap = useSessionUnreadMap();
  return countUnread(events, statusMap, unreadMap);
};
