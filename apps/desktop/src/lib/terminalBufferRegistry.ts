function createRegistry<T>() {
  const entries = new Map<string, T>();
  return {
    get: (sessionId: string) => entries.get(sessionId),
    /** Returns the matching unregister, which leaves a newer entry in place. */
    register: (sessionId: string, entry: T) => {
      entries.set(sessionId, entry);
      return () => {
        if (entries.get(sessionId) === entry) entries.delete(sessionId);
      };
    },
  };
}

const readers = createRegistry<(maxLines: number) => string[]>();
const lastTranscript = new Map<string, string[]>();

export const registerTerminalBuffer = readers.register;

export function readTerminalTranscript(sessionId: string, maxLines = 40): string[] | undefined {
  const reader = readers.get(sessionId);
  if (reader) {
    const lines = reader(maxLines);
    lastTranscript.set(sessionId, lines);
    return lines;
  }
  return lastTranscript.get(sessionId);
}

const writers = createRegistry<(text: string) => void>();

export const registerTerminalInput = writers.register;

export function sendTerminalInput(sessionId: string, text: string): boolean {
  const writer = writers.get(sessionId);
  if (!writer) return false;
  writer(text);
  return true;
}

export type AnswerOutcome = "sent" | "changed" | "unavailable";

const answerers = createRegistry<(promptId: string, keystroke: string) => Promise<AnswerOutcome>>();

export const registerPromptAnswer = answerers.register;

/** Types `keystroke` only if the pane still shows the prompt `promptId`. */
export function answerPrompt(sessionId: string, promptId: string, keystroke: string): Promise<AnswerOutcome> {
  return answerers.get(sessionId)?.(promptId, keystroke) ?? Promise.resolve("unavailable");
}

export type GuardedWriteOutcome = "sent" | "prompt" | "unavailable";
/** `pasteMode`: whether the program in the pane has asked for bracketed pastes. */
export type GuardedWrite = (pasteMode: boolean) => Promise<void>;

const promptGuards = createRegistry<(write: GuardedWrite) => Promise<GuardedWriteOutcome>>();

export const registerPromptGuard = promptGuards.register;

/** Runs `write` only if the pane is mounted and shows no prompt. */
export function writeUnlessPrompt(sessionId: string, write: GuardedWrite): Promise<GuardedWriteOutcome> {
  return promptGuards.get(sessionId)?.(write) ?? Promise.resolve("unavailable");
}
