const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b[()][0-9A-Za-z]/g;

const WAITING_PATTERNS = [
  /\[y\/n/i,        // [y/n], [Y/n], [y/N] style yes/no prompts
  /\[1\].*\[2\]/s,  // numbered choice menus: [1] ... [2] ...
  /❯/,              // Claude Code's selection cursor (TUI dialogs use cursor-positioning, not newlines)
];

export function isWaitingForInput(chunk: string): boolean {
  const stripped = chunk.replace(ANSI_RE, "");
  return WAITING_PATTERNS.some((p) => p.test(stripped));
}
