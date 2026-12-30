import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { agentSessionId, type AgentId } from "@/lib/agents";
import { discoverPiSession } from "@/lib/piSession";
import { isChatSession, type ChatAnswer, type ChatDelivery, type ChatEvent, type ChatSetting, type ChatStart, type ChatState } from "@/lib/chat";
import { shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";
import { hostKeyFor } from "@/lib/claudeProfiles";
import { parseError } from "@/lib/error";
import { findLeafByPtyId, findSessionByPtyId } from "@/lib/paneTree";
import type { SessionEvent } from "@/lib/sessionStatus";
import { deriveSessionTitle } from "@/lib/sessionTitle";
import { ptyIdFor, type Session } from "@/lib/workspaceTypes";
import { useChats } from "@/store/chat";
import { useSettings } from "@/store/settings";
import { useWorkspaces } from "@/store/workspaces";

export type ChatLaunch = {
  session: Session;
  agentId: AgentId;
  /** On `host` when there is one. */
  cwd: string;
  host?: string;
  env?: Record<string, string>;
  configDir?: string;
  firstMessage?: string;
};

/** What a chat event means for the pane's status. `chat` is the state after the event. */
export function sessionEventOf(event: ChatEvent, chat: ChatState): SessionEvent | undefined {
  switch (event.type) {
    case "turnStarted":
      return "submitted";
    case "approvalRequested":
    case "questionRequested":
      return "blocked";
    case "requestClosed":
      return chat.working && chat.requests.length === 0 ? "submitted" : undefined;
    case "turnEnded":
      // The next queued message starts at once: the work is not finished.
      return event.outcome === "completed" && chat.queue.length > 0 ? undefined : "done";
    case "exited":
      return "exited";
    default:
      return undefined;
  }
}

export function handleChatEvent(id: string, event: ChatEvent): void {
  useChats.getState().apply(id, [event]);
  const chat = useChats.getState().chats[id];
  const workspaces = useWorkspaces.getState();
  const target = findLeafByPtyId(workspaces.layouts, id);
  const session = findSessionByPtyId(workspaces.layouts, id);
  if (!chat || !target || !session) return;
  const { workspaceId, sessionId } = target;
  // From here on there is a conversation to resume.
  if (event.type === "userMessageRead" && shouldMarkClaudeSessionStarted(session)) {
    workspaces.markClaudeSessionStarted(workspaceId, sessionId);
  }
  if (event.type === "conversationStarted") workspaces.adoptConversation(workspaceId, sessionId, event.id);
  // Not the mode: one that never asks must not come back by itself.
  if (event.type === "settingChanged" && event.setting.type !== "mode") {
    workspaces.keepLaunchOption(workspaceId, sessionId, { [event.setting.type]: event.setting.value });
  }
  if (event.type === "userMessage" && !session.name) {
    const title = deriveSessionTitle(event.text);
    if (title) workspaces.applyDerivedTitle(workspaceId, sessionId, title);
  }
  const sessionEvent = sessionEventOf(event, chat);
  if (!sessionEvent) return;
  const exitCode = event.type === "exited" ? (event.code ?? undefined) : undefined;
  workspaces.applySessionEvent(workspaceId, sessionId, sessionEvent, exitCode);
}

// Mounted once from App, like the PTY listeners: a chat goes on while its pane is not mounted.
export function useChatListener() {
  useEffect(() => {
    const unlisten = listen<{ id: string; event: ChatEvent }>("chat-event", (e) => handleChatEvent(e.payload.id, e.payload.event));
    return () => void unlisten.then((stop) => stop());
  }, []);
}

/** Does nothing when the chat already runs, as when its pane mounts again. */
export async function startChat(launch: ChatLaunch): Promise<void> {
  if (!useChats.getState().chats[ptyIdFor(launch.session)]) await launchChat(launch);
}

/** The user's answer to "Trust this folder?". */
export async function trustAndStartChat(launch: ChatLaunch, folder: string): Promise<void> {
  const key = hostKeyFor(launch.host);
  const { trustedChatFolders: trusted, update } = useSettings.getState();
  void update({ trustedChatFolders: { ...trusted, [key]: [...new Set([...(trusted[key] ?? []), folder])] } });
  await launchChat(launch);
}

async function launchChat({ session, agentId, cwd, host, env, configDir, firstMessage }: ChatLaunch): Promise<void> {
  const id = ptyIdFor(session);
  const { open, apply, markReady, askTrust } = useChats.getState();
  open(id);
  const resume = !!session.claudeSessionStarted;
  try {
    const start = await invoke<ChatStart>("chat_start", {
      args: {
        id,
        agent: agentId,
        sessionId: agentSessionId(agentId, session.claudeSessionId ?? ""),
        resume,
        cwd,
        remoteHost: host,
        env: env ?? {},
        configDir,
        model: session.launchOptions?.model,
        effort: session.launchOptions?.effort,
        planMode: session.launchOptions?.planMode ?? false,
        extraArgs: session.launchOptions?.extraArgs ?? "",
        trustedFolders: useSettings.getState().trustedChatFolders[hostKeyFor(host)] ?? [],
      },
    });
    const target = findLeafByPtyId(useWorkspaces.getState().layouts, id);
    if (target) useWorkspaces.getState().markShellReady(target.workspaceId, target.sessionId);
    if (start.type === "untrusted") return askTrust(id, start.folder);
    const { history } = start;
    apply(id, history);
    markReady(id);
    // A terminal can become a chat in its first turn, before its pane knows of a conversation.
    const goesOn = resume || history.length > 0;
    if (target && goesOn && !resume) useWorkspaces.getState().markClaudeSessionStarted(target.workspaceId, target.sessionId);
    if (firstMessage && !goesOn) await sendChatMessage(id, firstMessage, "now");
  } catch (err) {
    handleChatEvent(id, { type: "exited", code: null, message: parseError(err) });
  }
}

async function run(command: string, args: Record<string, unknown>, failure: string): Promise<boolean> {
  try {
    await invoke(command, args);
    return true;
  } catch (err) {
    toast.error(failure, { description: parseError(err) });
    return false;
  }
}

/** Resolves to false when the message did not reach the agent, so the caller keeps it. */
export function sendChatMessage(id: string, text: string, delivery: ChatDelivery): Promise<boolean> {
  return run("chat_send", { id, messageId: crypto.randomUUID(), text, delivery }, "Couldn't send the message");
}

export function sendQueuedNow(id: string, messageId: string): Promise<boolean> {
  return run("chat_send_queued", { id, messageId }, "Couldn't send the message");
}

export function removeQueued(id: string, messageId: string): Promise<boolean> {
  return run("chat_remove_queued", { id, messageId }, "Couldn't remove the message");
}

export function interruptChat(id: string): Promise<boolean> {
  return run("chat_interrupt", { id }, "Couldn't stop the agent");
}

export function answerChat(id: string, requestId: string, answer: ChatAnswer): Promise<boolean> {
  return run("chat_answer", { id, requestId, answer }, "Nothing was sent");
}

export function changeChatSetting(id: string, setting: ChatSetting): Promise<boolean> {
  return run("chat_set", { id, setting }, "Couldn't change the setting");
}

/** Starts the pane's agent again on the same conversation, as a chat or in its own terminal. */
export async function relaunchChat(workspaceId: string, session: Session, chat: boolean, host?: string, folder?: string): Promise<void> {
  // Two processes on one conversation would both write to its transcript.
  const id = ptyIdFor(session);
  await invoke(isChatSession(session) ? "chat_stop" : "pty_stop", { id }).catch(() => {});
  // A chat waits for this itself when it starts.
  if (host && !chat) {
    try {
      await invoke("chat_wait", { host, sessionId: session.claudeSessionId });
    } catch (err) {
      handleChatEvent(id, { type: "exited", code: null, message: parseError(err) });
      return;
    }
  }
  // This pane shows a conversation whose id it does not know.
  const found = session.agentSessionStarted && folder && !host ? await discoverPiSession(folder).catch(() => undefined) : undefined;
  if (found) useWorkspaces.getState().adoptConversation(workspaceId, session.sessionId, found);
  useChats.getState().handOver(id, ptyIdFor({ ...session, epoch: (session.epoch ?? 0) + 1 }));
  useWorkspaces.getState().relaunchSession(workspaceId, session.sessionId, chat);
}
