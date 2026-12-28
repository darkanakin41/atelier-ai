import { isInTurn } from "@/lib/sessionStatus";
import type { Session } from "@/lib/workspaceTypes";

export function hasTurn(session: Session): boolean {
  return Boolean(session.turnStarted || session.initialPrompt);
}

const isTakingTurn = (session: Session) => hasTurn(session) && isInTurn(session.status);

export function startsTurn(session: Session, previous: Session | undefined): boolean {
  return session.kind === "agent" && isTakingTurn(session) && !(previous && isTakingTurn(previous));
}

/** False for a turn that ended before a restart: its pane has no previous state. */
export function endsTurn(session: Session, previous: Session | undefined): boolean {
  return !!previous && session.kind === "agent" && session.finishedAt !== undefined && session.finishedAt !== previous.finishedAt;
}
