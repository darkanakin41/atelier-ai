import type { SessionStatus } from "@/lib/sessionStatus";
import type { LaunchOptions } from "@/lib/agents";

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal" | "watch";
  status: SessionStatus;
  flagged?: boolean; // persisted to the restore blueprint; cleared as undefined (not false) to keep blueprints clean
  unread?: boolean;
  name?: string;
  epoch?: number;
  launchOptions?: LaunchOptions;
  // Injected on first launch only; intentionally NOT persisted to the restore blueprint.
  initialPrompt?: string;
  // The backend session id being mirrored; only set when kind === "watch".
  watchSessionId?: string;
};

export type SplitDirection = "horizontal" | "vertical";

export type DropZone = "top" | "bottom" | "left" | "right" | "center";

export type LeafNode = {
  id: string;
  type: "leaf";
  session: Session;
};

export type SplitNode = {
  id: string;
  type: "split";
  direction: SplitDirection;
  // children.length >= 2; sizes is parallel to children and sums to 1.
  children: PaneNode[];
  sizes: number[];
};

export type PaneNode = LeafNode | SplitNode;

export type WorkspaceLayout = {
  root: PaneNode | null;
  activeSessionId: string;
};
