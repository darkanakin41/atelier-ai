import { writePtyAwaited } from "@/lib/SessionManager";
import { acceptsBracketedPaste, sendTerminalInput } from "@/lib/terminalBufferRegistry";
import { toBracketedPaste, toSingleLine } from "@/lib/terminalInput";
import { ptyIdFor, type Session } from "@/lib/workspaceTypes";
import { findLeaf, findLeafByPtyId } from "@/lib/paneTree";
import { useWorkspaces } from "@/store/workspaces";

// Types into a session: through its mounted terminal when there is one, else
// straight to its PTY, so a pane in a background workspace still receives it.
export function sendToSession(session: Pick<Session, "sessionId" | "epoch">, data: string): Promise<void> {
  return sendTerminalInput(session.sessionId, data) ? Promise.resolve() : writePtyAwaited(ptyIdFor(session), data);
}

// Inserts text without submitting it, for text Atelier composes itself. A pane
// not in bracketed paste mode may be a plain shell (a remote agent pane drops
// back to one when its agent exits), where each line break would run a command.
// A permission prompt would swallow the text, or take part of it as an answer.
export async function pasteIntoSession(session: Pick<Session, "sessionId" | "epoch">, text: string): Promise<void> {
  const ptyId = ptyIdFor(session);
  const { layouts } = useWorkspaces.getState();
  const owner = findLeafByPtyId(layouts, ptyId);
  const status = owner && findLeaf(layouts[owner.workspaceId].root, owner.sessionId)?.session.status;
  if (status === "blocked") throw new Error("This agent is waiting for your answer. Answer it, then send again.");
  const data = acceptsBracketedPaste(session.sessionId) ? toBracketedPaste(text) : toSingleLine(text);
  return writePtyAwaited(ptyId, data);
}
