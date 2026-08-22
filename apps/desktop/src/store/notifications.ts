import { create } from "zustand";
import { findLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { useWorkspaces } from "./workspaces";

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
}));

// event.read is the floor: once an event is marked read it stays read even if
// its session goes unread again later (a fresh transition pushes its own new,
// unread event — reusing this one would overcount stale log entries). While an
// event is unread, though, it also follows the session's own unread state (see
// Session.unread in workspaceTypes.ts) so that opening the workspace directly —
// which clears session.unread without going through the bell — clears the
// badge too, instead of leaving a bell event stuck unread forever. An event
// with no resolvable session (dismissed pane, no paneId) falls back to its own
// `read` flag alone.
export function isEventUnread(event: NotificationEvent, layouts: Record<string, WorkspaceLayout>): boolean {
  if (event.read) return false;
  const leaf = event.paneId ? findLeaf(layouts[event.workspaceId]?.root ?? null, event.paneId) : undefined;
  return leaf ? Boolean(leaf.session.unread) : true;
}

export const useUnreadNotificationCount = () => {
  const events = useNotifications((s) => s.events);
  const layouts = useWorkspaces((s) => s.layouts);
  return events.reduce((n, e) => n + (isEventUnread(e, layouts) ? 1 : 0), 0);
};
