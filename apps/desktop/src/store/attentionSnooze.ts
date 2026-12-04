import { create } from "zustand";

export type AttentionKey = `${string}:${string}`;

// In-memory only by design: a snooze is a view-level convenience for the
// current app run, not user data worth persisting across restarts.
type State = {
  snoozedUntil: Record<string, number>;
  snooze: (workspaceId: string, sessionId: string, minutes: number, now?: number) => void;
  clear: (workspaceId: string, sessionId: string) => void;
  prune: (now?: number) => void;
  isSnoozed: (workspaceId: string, sessionId: string, now?: number) => boolean;
  snoozedCount: (now?: number) => number;
};

export function attentionKey(workspaceId: string, sessionId: string): AttentionKey {
  return `${workspaceId}:${sessionId}`;
}

function withoutKey(snoozedUntil: Record<string, number>, key: string): Record<string, number> {
  if (!(key in snoozedUntil)) return snoozedUntil;
  const next = { ...snoozedUntil };
  delete next[key];
  return next;
}

export const useAttentionSnooze = create<State>((set, get) => ({
  snoozedUntil: {},

  snooze: (workspaceId, sessionId, minutes, now = Date.now()) => {
    const key = attentionKey(workspaceId, sessionId);
    if (!Number.isFinite(minutes) || minutes <= 0) {
      set((s) => ({ snoozedUntil: withoutKey(s.snoozedUntil, key) }));
      return;
    }
    set((s) => ({ snoozedUntil: { ...s.snoozedUntil, [key]: now + minutes * 60_000 } }));
  },

  clear: (workspaceId, sessionId) => {
    const key = attentionKey(workspaceId, sessionId);
    set((s) => ({ snoozedUntil: withoutKey(s.snoozedUntil, key) }));
  },

  prune: (now = Date.now()) => {
    set((s) => {
      const snoozedUntil = Object.fromEntries(
        Object.entries(s.snoozedUntil).filter(([, until]) => until > now),
      );
      const unchanged = Object.keys(snoozedUntil).length === Object.keys(s.snoozedUntil).length;
      return unchanged ? s : { snoozedUntil };
    });
  },

  isSnoozed: (workspaceId, sessionId, now = Date.now()) => {
    const until = get().snoozedUntil[attentionKey(workspaceId, sessionId)];
    return until !== undefined && until > now;
  },

  snoozedCount: (now = Date.now()) =>
    Object.values(get().snoozedUntil).filter((until) => until > now).length,
}));
