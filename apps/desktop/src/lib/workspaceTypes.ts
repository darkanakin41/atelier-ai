import type { SessionStatus } from "@/lib/sessionStatus";

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal";
  status: SessionStatus;
  name?: string;
  epoch?: number;
};

export type SplitDirection = "horizontal" | "vertical";

export type WorkspaceLayout = {
  sessions: Session[];
  direction: SplitDirection;
  activeSessionId: string;
  // Per-pane size fractions (sum 1), positional and parallel to `sessions`.
  // Optional for back-compat with layouts persisted before resizable dividers;
  // normalize via `@/lib/paneSizes` at the point of use.
  sizes?: number[];
};
