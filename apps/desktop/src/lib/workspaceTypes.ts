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
};
