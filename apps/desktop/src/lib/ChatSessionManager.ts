import { invoke } from "@tauri-apps/api/core";
import { createFanoutSubscriber } from "./SessionManager";

export type ChatStartParams = {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Opt-in only: opens a visible OS console tailing the turn's own
   * `--debug-file` log as `claude` writes it — see chat_debug_log.rs's
   * maybe_create_debug_log/inject_debug_file_arg for why. Off by default
   * (undefined/false), never on unless the caller explicitly asks. */
  debugConsole?: boolean;
};

export interface ChatTransport {
  /** One `claude -p` invocation per turn — see chat.rs and useChatSession.ts. */
  start(params: ChatStartParams): Promise<void>;
  kill(id: string): void;
  /** One parsed stream-json event, per line of the subprocess's stdout. */
  onEvent(handler: (id: string, event: unknown) => void): () => void;
  /** Raw (unstructured) stderr lines — auth errors, warnings, not stream-json. */
  onStderr(handler: (id: string, line: string) => void): () => void;
  onExit(handler: (id: string, code: number | null) => void): () => void;
  /** This session's full transcript from `~/.claude/projects/**\/<id>.jsonl` —
   * the same file `claude --resume` reads. Empty array if no transcript file
   * exists yet (a session that's never actually run). */
  readTranscript(sessionId: string): Promise<unknown[]>;
}

type ChatEventPayload = { id: string; event: unknown };
type ChatStderrPayload = { id: string; line: string };
type ChatExitPayload = { id: string; exit_code: number | null };

const subscribeEvent = createFanoutSubscriber<ChatEventPayload>("chat-event");
const subscribeStderr = createFanoutSubscriber<ChatStderrPayload>("chat-stderr");
const subscribeExit = createFanoutSubscriber<ChatExitPayload>("chat-exit");

class TauriChatTransport implements ChatTransport {
  async start(params: ChatStartParams): Promise<void> {
    await invoke("chat_start", { args: params });
  }

  kill(id: string): void {
    invoke("chat_kill", { id }).catch(() => {});
  }

  onEvent(handler: (id: string, event: unknown) => void): () => void {
    return subscribeEvent((p) => handler(p.id, p.event));
  }

  onStderr(handler: (id: string, line: string) => void): () => void {
    return subscribeStderr((p) => handler(p.id, p.line));
  }

  onExit(handler: (id: string, code: number | null) => void): () => void {
    return subscribeExit((p) => handler(p.id, p.exit_code));
  }

  async readTranscript(sessionId: string): Promise<unknown[]> {
    return invoke<unknown[]>("read_session_transcript", { sessionId });
  }
}

const chatTransport: ChatTransport = new TauriChatTransport();

export default chatTransport;
