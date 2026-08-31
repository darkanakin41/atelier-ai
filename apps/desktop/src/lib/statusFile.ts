// A ptyId (`sessionId:epoch`) has a colon, which isn't a valid filename
// character — both remote marker paths below key off this sanitized form.
function sanitizePtyId(ptyId: string): string {
  return ptyId.replace(/:/g, "_");
}

/** Remote ($HOME-relative) status file path; colon-free so it is a valid filename. */
export function remoteStatusFilePath(ptyId: string): string {
  return `$HOME/.atelier/status/${sanitizePtyId(ptyId)}.jsonl`;
}

/** Remote ($HOME-relative) marker file the launch script writes its own pid
 * into (as `$$`, see agents.ts's buildCommand/buildTerminalCommand) — the
 * root commands::remote_process_tree's background-shell poll walks the ppid
 * chain from. */
export function remoteRootPidFilePath(ptyId: string): string {
  return `$HOME/.atelier/pid/${sanitizePtyId(ptyId)}.pid`;
}
