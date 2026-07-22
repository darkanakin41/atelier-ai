import { create } from "zustand";

type State = {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
};

// Mirrors CommandPalette's `open` prop so useGlobalShortcuts can guard
// against firing shortcuts while the palette is open, without those two
// modules needing a prop/callback wired through App.
export const useCommandPaletteStore = create<State>((set) => ({
  isOpen: false,
  setOpen: (open) => set({ isOpen: open }),
}));
