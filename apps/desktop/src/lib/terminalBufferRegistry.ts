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
