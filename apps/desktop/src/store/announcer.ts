import { create } from "zustand";

type State = {
  message: string;
  // Bumped on every announce(), even for repeated identical text — an
  // aria-live region only re-announces on an actual DOM mutation, and two
  // consecutive identical messages ("Needs you" twice, "Session closed"
  // twice) wouldn't otherwise produce one. App.tsx keys the region's text
  // node on this so React always remounts it.
  id: number;
  announce: (text: string) => void;
};

const JOIN_WITHIN_MS = 500;
let lastAnnouncedAt = -Infinity;

// Backs the app-level aria-live region in App.tsx (see WCAG 4.1.3 Status
// Messages). Kept separate from the notifications store: that one is a
// persistent, user-facing log gated by mute/shouldNotify, while this is a
// screen-reader-only, ungated broadcast of the same and other transitions.
export const useAnnouncer = create<State>((set) => ({
  message: "",
  id: 0,
  // One event can have two messages ("Session closed", then the count that fell):
  // the region holds one text, so the second would replace the first unheard.
  announce: (text) => {
    const now = performance.now();
    const joins = now - lastAnnouncedAt < JOIN_WITHIN_MS;
    // Counted from the first message, so that a long run does not repeat all of it each time.
    if (!joins) lastAnnouncedAt = now;
    set((s) => ({ message: joins && s.message ? `${s.message} · ${text}` : text, id: s.id + 1 }));
  },
}));
