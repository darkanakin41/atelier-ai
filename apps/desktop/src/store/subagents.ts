import { create } from "zustand";
import { subagentTreesEqual, type SubagentNode } from "@/lib/subagentTree";

type State = {
  bySession: Record<string, SubagentNode[]>;
  setTree: (sessionId: string, nodes: SubagentNode[]) => void;
};

// Runtime-only, like session status — rebuilt from the rendered terminal
// screen on each debounced classify tick (see usePtySession.ts), never
// persisted. `setTree` is a full-replace, not an event merge: the parser
// (lib/subagentTree.ts) already derives the whole tree from the current
// screen, so the store just mirrors it.
export const useSubagents = create<State>((set) => ({
  bySession: {},

  setTree: (sessionId, nodes) => {
    set((s) => {
      const existing = s.bySession[sessionId] ?? [];
      if (subagentTreesEqual(existing, nodes)) return s;
      return { bySession: { ...s.bySession, [sessionId]: nodes } };
    });
  },
}));
