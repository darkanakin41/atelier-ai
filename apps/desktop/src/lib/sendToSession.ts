import { writePtyAwaited } from "@/lib/SessionManager";
import { sendTerminalInput } from "@/lib/terminalBufferRegistry";
import { ptyIdFor, type Session } from "@/lib/workspaceTypes";

// Types into a session: through its mounted terminal when there is one, else
// straight to its PTY, so a pane in a background workspace still receives it.
export function sendToSession(session: Pick<Session, "sessionId" | "epoch">, data: string): Promise<void> {
  return sendTerminalInput(session.sessionId, data) ? Promise.resolve() : writePtyAwaited(ptyIdFor(session), data);
}
