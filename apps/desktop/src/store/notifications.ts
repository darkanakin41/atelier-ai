import { create } from "zustand";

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
};

// Unbounded growth would slow rendering and bloat memory over a long-running
// session — keep only the most recent events.
const MAX_EVENTS = 100;

type State = {
  events: NotificationEvent[];
  push: (event: PushableEvent) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
};

export const useNotifications = create<State>((set) => ({
  events: [],

  push: (event) => {
    const entry: NotificationEvent = {
      id: crypto.randomUUID(),
      type: event.type,
      workspaceId: event.workspaceId,
      paneId: event.paneId,
      message: event.message,
      timestamp: event.timestamp ?? Date.now(),
      read: false,
    };
    set((s) => ({ events: [entry, ...s.events].slice(0, MAX_EVENTS) }));
  },

  markRead: (id) => {
    set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, read: true } : e)) }));
  },

  markAllRead: () => {
    set((s) => ({ events: s.events.map((e) => (e.read ? e : { ...e, read: true })) }));
  },
}));

export const useUnreadNotificationCount = () =>
  useNotifications((s) => s.events.reduce((n, e) => n + (e.read ? 0 : 1), 0));
