type TerminalReader = (maxLines: number) => string[];

const readers = new Map<string, TerminalReader>();
const lastTranscript = new Map<string, string[]>();

export function registerTerminalBuffer(sessionId: string, reader: TerminalReader): () => void {
  readers.set(sessionId, reader);
  return () => {
    if (readers.get(sessionId) === reader) readers.delete(sessionId);
  };
}

export function readTerminalTranscript(sessionId: string, maxLines = 40): string[] | undefined {
  const reader = readers.get(sessionId);
  if (reader) {
    const lines = reader(maxLines);
    lastTranscript.set(sessionId, lines);
    return lines;
  }
  return lastTranscript.get(sessionId);
}

type TerminalWriter = (text: string) => void;

const writers = new Map<string, TerminalWriter>();

export function registerTerminalInput(sessionId: string, writer: TerminalWriter): () => void {
  writers.set(sessionId, writer);
  return () => {
    if (writers.get(sessionId) === writer) writers.delete(sessionId);
  };
}

export function sendTerminalInput(sessionId: string, text: string): boolean {
  const writer = writers.get(sessionId);
  if (!writer) return false;
  writer(text);
  return true;
}

export type AnswerOutcome = "sent" | "changed" | "unavailable";
type PromptAnswerer = (promptId: string, keystroke: string) => Promise<AnswerOutcome>;

const answerers = new Map<string, PromptAnswerer>();

export function registerPromptAnswer(sessionId: string, answerer: PromptAnswerer): () => void {
  answerers.set(sessionId, answerer);
  return () => {
    if (answerers.get(sessionId) === answerer) answerers.delete(sessionId);
  };
}

/** Types `keystroke` only if the pane still shows the prompt `promptId`. */
export function answerPrompt(sessionId: string, promptId: string, keystroke: string): Promise<AnswerOutcome> {
  return answerers.get(sessionId)?.(promptId, keystroke) ?? Promise.resolve("unavailable");
}

export type GuardedWriteOutcome = "sent" | "prompt" | "unavailable";
type PromptGuard = (write: () => Promise<void>) => Promise<GuardedWriteOutcome>;

const promptGuards = new Map<string, PromptGuard>();

export function registerPromptGuard(sessionId: string, guard: PromptGuard): () => void {
  promptGuards.set(sessionId, guard);
  return () => {
    if (promptGuards.get(sessionId) === guard) promptGuards.delete(sessionId);
  };
}

/** Runs `write` only if the pane is mounted and shows no prompt. */
export function writeUnlessPrompt(sessionId: string, write: () => Promise<void>): Promise<GuardedWriteOutcome> {
  return promptGuards.get(sessionId)?.(write) ?? Promise.resolve("unavailable");
}
