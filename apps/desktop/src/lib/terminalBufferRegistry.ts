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
