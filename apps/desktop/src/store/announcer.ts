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

// Backs the app-level aria-live region in App.tsx (see WCAG 4.1.3 Status
// Messages). Kept separate from the notifications store: that one is a
// persistent, user-facing log gated by mute/shouldNotify, while this is a
// screen-reader-only, ungated broadcast of the same and other transitions.
export const useAnnouncer = create<State>((set) => ({
  message: "",
  id: 0,
  announce: (text) => set((s) => ({ message: text, id: s.id + 1 })),
}));
