import type { Session, WorkspaceLayout, SplitDirection } from "@/lib/workspaceTypes";

export type RestorableLayout = {
  sessions: { kind: Session["kind"]; name?: string }[];
  direction: SplitDirection;
  activeIndex: number;
};

export function toBlueprint(layout: WorkspaceLayout): RestorableLayout {
  return {
    sessions: layout.sessions.map((s) => ({ kind: s.kind, name: s.name })),
    direction: layout.direction,
    activeIndex: layout.sessions.findIndex((s) => s.sessionId === layout.activeSessionId),
  };
}

export function rehydrate(bp: RestorableLayout): { sessions: Session[]; activeSessionId: string } {
  const sessions: Session[] = bp.sessions.map((s) => ({
    sessionId: crypto.randomUUID(),
    kind: s.kind,
    status: "working",
    name: s.name,
    epoch: 0,
  }));
  const i = bp.activeIndex;
  const activeSessionId = i >= 0 && i < sessions.length ? sessions[i].sessionId : "";
  return { sessions, activeSessionId };
}
