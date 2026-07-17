// Matches CSI (`\x1b[...`) and OSC (`\x1b]...` terminated by BEL or ST) escape
// sequences. A code split across two PTY frames (rare) may leave a stray
// escape byte in search_text — acceptable for a search index, not worth the
// complexity of cross-frame state to close entirely.
const ANSI_PATTERN = /\x1b(?:\[[0-9;?<=>]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, "");
}
