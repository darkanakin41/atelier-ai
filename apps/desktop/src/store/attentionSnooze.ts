import { create } from "zustand";

export type AttentionKey = `${string}:${string}`;

export const ATTENTION_SNOOZE_MINUTES = [5, 15, 30, 60] as const;
export const DEFAULT_ATTENTION_SNOOZE_MINUTES = 30;

type SnoozeOptions = { capturedAt?: number; now?: number };

// In-memory only by design: a snooze is a view-level convenience for the
// current app run, not user data worth persisting across restarts.
type State = {
  snoozedUntil: Record<string, number>;
  // The prompt the snooze was set on. A new `capturedAt` means the agent asked
  // something else, which must return to the queue instead of staying hidden
  // under the previous prompt's snooze.
  snoozedCapturedAt: Record<string, number>;
  snooze: (workspaceId: string, sessionId: string, minutes: number, opts?: SnoozeOptions) => void;
  clear: (workspaceId: string, sessionId: string) => void;
  prune: (now?: number) => void;
  isSnoozed: (workspaceId: string, sessionId: string, now?: number, capturedAt?: number) => boolean;
  snoozedCount: (now?: number) => number;
};

export function attentionKey(workspaceId: string, sessionId: string): AttentionKey {
  return `${workspaceId}:${sessionId}`;
}

type SnoozeState = {
  until?: number;
  snoozedCapturedAt?: number;
  capturedAt?: number;
  now: number;
};

/** A snooze only hides the prompt it was set on, until it expires. */
export function isSnoozeActive({ until, snoozedCapturedAt, capturedAt, now }: SnoozeState): boolean {
  if (until === undefined || until <= now) return false;
  if (capturedAt !== undefined && snoozedCapturedAt !== undefined) {
    return capturedAt === snoozedCapturedAt;
  }
  return true;
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

export const useAttentionSnooze = create<State>((set, get) => ({
  snoozedUntil: {},
  snoozedCapturedAt: {},

  snooze: (workspaceId, sessionId, minutes, opts = {}) => {
    const key = attentionKey(workspaceId, sessionId);
    const now = opts.now ?? Date.now();
    if (!Number.isFinite(minutes) || minutes <= 0) {
      set((s) => ({
        snoozedUntil: withoutKey(s.snoozedUntil, key),
        snoozedCapturedAt: withoutKey(s.snoozedCapturedAt, key),
      }));
      return;
    }
    set((s) => ({
      snoozedUntil: { ...s.snoozedUntil, [key]: now + minutes * 60_000 },
      snoozedCapturedAt:
        opts.capturedAt === undefined
          ? withoutKey(s.snoozedCapturedAt, key)
          : { ...s.snoozedCapturedAt, [key]: opts.capturedAt },
    }));
  },

  clear: (workspaceId, sessionId) => {
    const key = attentionKey(workspaceId, sessionId);
    set((s) => ({
      snoozedUntil: withoutKey(s.snoozedUntil, key),
      snoozedCapturedAt: withoutKey(s.snoozedCapturedAt, key),
    }));
  },

  prune: (now = Date.now()) => {
    set((s) => {
      const snoozedUntil = Object.fromEntries(
        Object.entries(s.snoozedUntil).filter(([, until]) => until > now),
      );
      const liveKeys = new Set(Object.keys(snoozedUntil));
      const snoozedCapturedAt = Object.fromEntries(
        Object.entries(s.snoozedCapturedAt).filter(([key]) => liveKeys.has(key)),
      );
      const unchanged =
        Object.keys(snoozedUntil).length === Object.keys(s.snoozedUntil).length &&
        Object.keys(snoozedCapturedAt).length === Object.keys(s.snoozedCapturedAt).length;
      return unchanged ? s : { snoozedUntil, snoozedCapturedAt };
    });
  },

  isSnoozed: (workspaceId, sessionId, now = Date.now(), capturedAt) => {
    const key = attentionKey(workspaceId, sessionId);
    const state = get();
    return isSnoozeActive({
      until: state.snoozedUntil[key],
      snoozedCapturedAt: state.snoozedCapturedAt[key],
      capturedAt,
      now,
    });
  },

  snoozedCount: (now = Date.now()) =>
    Object.values(get().snoozedUntil).filter((until) => until > now).length,
}));
