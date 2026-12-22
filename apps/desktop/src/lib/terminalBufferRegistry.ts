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
const pasteModes = new Map<string, () => boolean>();

export function registerTerminalInput(sessionId: string, writer: TerminalWriter, isPasteMode: () => boolean = () => false): () => void {
  writers.set(sessionId, writer);
  pasteModes.set(sessionId, isPasteMode);
  return () => {
    if (writers.get(sessionId) !== writer) return;
    writers.delete(sessionId);
    pasteModes.delete(sessionId);
  };
}

export function sendTerminalInput(sessionId: string, text: string): boolean {
  const writer = writers.get(sessionId);
  if (!writer) return false;
  writer(text);
  return true;
}

export function acceptsBracketedPaste(sessionId: string): boolean {
  return pasteModes.get(sessionId)?.() ?? false;
}
