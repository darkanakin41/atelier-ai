import { writePtyAwaited } from "@/lib/SessionManager";
import { sendTerminalInput, writeUnlessPrompt } from "@/lib/terminalBufferRegistry";
import { toPastedLine } from "@/lib/terminalInput";
import { ptyIdFor, type Session } from "@/lib/workspaceTypes";
import { findSessionByPtyId } from "@/lib/paneTree";
import { useWorkspaces } from "@/store/workspaces";
import { useChats } from "@/store/chat";
import { isChatSession } from "@/lib/chat";
import { interruptChat } from "@/lib/chatSession";
import { stripHiddenCharacters } from "@/lib/hiddenCharacters";

const ESCAPE = "\x1b";

const WAITING_FOR_ANSWER = "This agent needs you. Answer it, then send again.";

// Types into a session: through its mounted terminal when there is one, else
// straight to its PTY, so a pane in a background workspace still receives it.
export function sendToSession(session: Pick<Session, "sessionId" | "epoch">, data: string): Promise<void> {
  return sendTerminalInput(session.sessionId, data) ? Promise.resolve() : writePtyAwaited(ptyIdFor(session), data);
}

export async function interruptSession(session: Pick<Session, "sessionId" | "epoch" | "kind" | "launchOptions">): Promise<void> {
  if (isChatSession(session)) await interruptChat(ptyIdFor(session));
  else await sendToSession(session, ESCAPE);
}

// Inserts text without submitting it, for text Atelier composes itself. It can
// hold text from a web page or a repository, and the pane may have dropped back to
// a shell, where a line break runs a command: so it is always one line. Always
// marked as a paste too, since some agents take single letters as answers: xterm can
// lose track of the pane's paste mode, and bash and zsh accept the marks without it.
// Some other shells (dash, PowerShell) garble or drop the line, but run nothing.
export async function pasteIntoSession(session: Pick<Session, "sessionId" | "epoch">, text: string): Promise<void> {
  const ptyId = ptyIdFor(session);
  const target = findSessionByPtyId(useWorkspaces.getState().layouts, ptyId);
  if (target && isChatSession(target)) {
    useChats.getState().appendDraft(ptyId, stripHiddenCharacters(text));
    return;
  }
  const write = async () => {
    const status = findSessionByPtyId(useWorkspaces.getState().layouts, ptyId)?.status;
    if (status === "blocked") throw new Error(WAITING_FOR_ANSWER);
    await writePtyAwaited(ptyId, toPastedLine(text));
  };
  const outcome = await writeUnlessPrompt(session.sessionId, write);
  if (outcome === "prompt") throw new Error(WAITING_FOR_ANSWER);
  if (outcome === "unavailable") await write();
}
