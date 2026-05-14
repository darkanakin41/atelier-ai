export type LineKind = "context" | "added" | "removed";
export type DiffLine = { kind: LineKind; content: string };
export type DiffHunk = { header: string; lines: DiffLine[] };
export type DiffFile = {
  path: string;
  fileStatus: "modified" | "added" | "deleted" | "renamed";
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  binary: boolean;
};

export function parseDiff(raw: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;

  for (const line of raw.split("\n")) {
    if (line.startsWith("diff --git ")) {
      if (file) files.push(file);
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      file = {
        path: match ? match[2] : line.slice(11),
        fileStatus: "modified",
        hunks: [],
        additions: 0,
        deletions: 0,
        binary: false,
      };
      hunk = null;
    } else if (!file) {
      continue;
    } else if (line.startsWith("new file")) {
      file.fileStatus = "added";
    } else if (line.startsWith("deleted file")) {
      file.fileStatus = "deleted";
    } else if (line.startsWith("rename ")) {
      file.fileStatus = "renamed";
    } else if (line.startsWith("Binary files")) {
      file.binary = true;
    } else if (line.startsWith("@@ ")) {
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
    } else if (hunk) {
      if (line.startsWith("+")) {
        hunk.lines.push({ kind: "added", content: line.slice(1) });
        file.additions++;
      } else if (line.startsWith("-")) {
        hunk.lines.push({ kind: "removed", content: line.slice(1) });
        file.deletions++;
      } else if (line.startsWith(" ")) {
        hunk.lines.push({ kind: "context", content: line.slice(1) });
      }
    }
  }
  if (file) files.push(file);
  return files;
}
