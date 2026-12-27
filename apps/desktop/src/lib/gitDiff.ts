import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type DiffLine = {
  origin: "+" | "-" | " ";
  content: string;
  oldLineno: number | null;
  newLineno: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type FileDiff = {
  path: string;
  status: string;
  hunks: DiffHunk[];
  staged: boolean;
  /** Set in every scope, while `staged` is forced by the "staged" and "unstaged" ones. */
  partlyStaged?: boolean;
  /** Git blob id of the whole file, all zeros once deleted. Null when the backend did not read it in full. */
  contentId?: string | null;
  /** Line count of the whole file, set when `hunks` holds only its first part. */
  truncatedFrom?: number | null;
  /** Set when the file is too large to count, so `truncatedFrom` is only the lines shown. */
  truncatedFromAtLeast?: boolean;
  /** Changes with any other field. Empty in a commit's diff. */
  version?: string;
};

export const TRUNCATED_NOTE = "Only the first 256 KB of this new file is shown.";

/** A diff's files. `untrackedError` is set when its untracked files are missing or incomplete. */
export type GitDiff = FileDiff[] & { untrackedError?: string };

export type DiffScope = "staged" | "unstaged" | "all";

/** What a review shows. "branch" is the "all" scope from the commit where the branch left its base. */
export type ReviewScope = DiffScope | "branch";

export type StageState = "staged" | "partly-staged" | "unstaged";

export const STAGE_STATE_LABEL: Record<StageState, string> = {
  staged: "Staged",
  "partly-staged": "Partly staged",
  unstaged: "Not staged",
};

export function stageStateOf(file: FileDiff): StageState {
  if (file.partlyStaged) return "partly-staged";
  return file.staged ? "staged" : "unstaged";
}

export type StageAction = "stage" | "stage-rest" | "unstage";

export const STAGE_ACTION_LABEL: Record<StageAction, string> = {
  stage: "Stage",
  "stage-rest": "Stage the rest",
  unstage: "Unstage",
};

/** What the per-file toggle does: it acts on the changes on screen, so a partly staged file is only unstaged from the "staged" scope. */
export function stageActionOf(file: FileDiff, scope: DiffScope): StageAction {
  if (file.partlyStaged && scope !== "staged") return "stage-rest";
  return file.staged ? "unstage" : "stage";
}

/** `atLeast` is set when `added` leaves out lines that were not counted. */
export type DiffStat = { added: number; removed: number; atLeast?: true };

export function computeDiffStat(file: FileDiff): DiffStat {
  if (file.truncatedFrom != null) {
    return { added: file.truncatedFrom, removed: 0, ...(file.truncatedFromAtLeast && { atLeast: true }) };
  }
  let added = 0;
  let removed = 0;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.origin === "+") added += 1;
      else if (line.origin === "-") removed += 1;
    }
  }
  return { added, removed };
}

export function sumDiffStats(stats: DiffStat[]): DiffStat {
  return {
    added: stats.reduce((n, stat) => n + stat.added, 0),
    removed: stats.reduce((n, stat) => n + stat.removed, 0),
    ...(stats.some((stat) => stat.atLeast) && { atLeast: true }),
  };
}

export function formatAdded({ added, atLeast }: Pick<DiffStat, "added" | "atLeast">): string {
  return atLeast ? `+${added} or more` : `+${added}`;
}

/** `next` with the objects of `previous` for each file that did not change, or `previous` itself when nothing did. */
export function reuseUnchangedFiles(previous: GitDiff | null, next: GitDiff): GitDiff {
  if (!previous) return next;
  const known = new Map(previous.map((file) => [file.version, file]));
  const files = next.map((file) => (file.version && known.get(file.version)) || file);
  const unchanged =
    files.length === previous.length &&
    next.untrackedError === previous.untrackedError &&
    files.every((file, i) => file === previous[i]);
  return unchanged ? previous : Object.assign(files, { untrackedError: next.untrackedError });
}

async function invokeDiff(cmd: string, args: Record<string, unknown>): Promise<GitDiff> {
  const diff = await invoke<{ files: FileDiff[]; untrackedError: string | null } | null>(cmd, args);
  return Object.assign(diff?.files ?? [], diff?.untrackedError ? { untrackedError: diff.untrackedError } : {});
}

/** `base` is a full commit id that takes the place of HEAD, in the "all" scope only. The files then have no stage state. */
export function readGitDiff(folder: string, scope: DiffScope = "all", base?: string): Promise<GitDiff> {
  return invokeDiff("read_git_diff", { folder, scope, ...(base && { base }) });
}

export function readRemoteGitDiff(host: string, folder: string, scope: DiffScope = "all", base?: string): Promise<GitDiff> {
  return invokeDiff("read_remote_git_diff", { host, folder, scope, ...(base && { base }) });
}

export function stageGitFile(folder: string, path: string): Promise<void> {
  return invoke<void>("stage_git_file", { folder, path });
}

export function unstageGitFile(folder: string, path: string): Promise<void> {
  return invoke<void>("unstage_git_file", { folder, path });
}

export function stageRemoteGitFile(host: string, folder: string, path: string): Promise<void> {
  return invoke<void>("stage_remote_git_file", { host, folder, path });
}

export function unstageRemoteGitFile(host: string, folder: string, path: string): Promise<void> {
  return invoke<void>("unstage_remote_git_file", { host, folder, path });
}

export function commitGitChanges(folder: string, summary: string, body?: string): Promise<void> {
  return invoke<void>("commit_git_changes", { folder, summary, body: body ?? null });
}

export function commitRemoteGitChanges(host: string, folder: string, summary: string, body?: string): Promise<void> {
  return invoke<void>("commit_remote_git_changes", { host, folder, summary, body: body ?? null });
}

export function stageAllGitChanges(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "stage_all_git_changes", "stage_all_remote_git_changes", { folder });
  return invoke<void>(cmd, args);
}

export function unstageAllGitChanges(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "unstage_all_git_changes", "unstage_all_remote_git_changes", { folder });
  return invoke<void>(cmd, args);
}

/** Restores `path` to HEAD (staged and unstaged changes alike); deletes it when HEAD doesn't track it. */
export function discardGitFile(folder: string, path: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "discard_git_file", "discard_remote_git_file", { folder, path });
  return invoke<void>(cmd, args);
}
