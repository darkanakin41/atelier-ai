/** Remote ($HOME-relative) status file path; colon-free so it is a valid filename. */
export function remoteStatusFilePath(ptyId: string): string {
  return `$HOME/.atelier/status/${ptyId.replace(/:/g, "_")}.jsonl`;
}
