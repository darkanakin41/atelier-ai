import { basename } from "@/lib/basename";
import { repoPrefixDepth } from "@/lib/gitRepoInfo";

// A sibling of the repo root, named "<repo>-<branch>" with the branch's
// slashes and other path-hostile characters folded into dashes — so
// "feature/login" in "atelier" suggests "../atelier-feature-login".
export function deriveWorktreePath(repoRoot: string, branch: string): string {
  const slug = branch
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  if (!slug) return "";
  return `../${basename(repoRoot)}-${slug}`;
}

// Git (and git2) report worktree paths with forward slashes, while a workspace
// opened from a Windows folder picker stores backslashes; compare the two
// ignoring separator style, a trailing slash, and drive-letter case.
function comparablePath(p: string): string {
  const forward = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(forward) ? forward.toLowerCase() : forward;
}

export function isSameFolderPath(a: string, b: string): boolean {
  return comparablePath(a) === comparablePath(b);
}

/** True for `root` itself and anything under it. */
export function isFolderWithin(folder: string, root: string): boolean {
  return `${comparablePath(folder)}/`.startsWith(`${comparablePath(root)}/`);
}

// remote_path_arg (ssh.rs) only expands "~" and "~/…", not "~\…".
const HOME_PATH = /^~(?:\/|$)/;

// "~" only means home on a remote host (the ssh shell expands it); locally
// git2 would create a literal "~" folder, and "~user" is quoted verbatim
// remotely, so both are refused rather than silently misplaced.
export function worktreePathError(path: string, remoteHost?: string): string | null {
  if (!path.startsWith("~")) return null;
  if (!remoteHost) return "A ~ path only works on a remote host";
  return HOME_PATH.test(path) ? null : "Only ~ or ~/… is supported";
}

// Turns the form's folder-relative worktree path ("../repo-feature") into the
// concrete one the new workspace opens on, keeping the folder's separator
// style. Absolute paths (POSIX, "~/…", drive letter, UNC) are kept as typed;
// ".." never climbs past the folder's root (drive, UNC share, "/" or "~").
export function resolveWorktreePath(folder: string, path: string): string {
  if (/^([A-Za-z]:|[/\\])/.test(path) || HOME_PATH.test(path)) return path;
  const sep = folder.includes("\\") ? "\\" : "/";
  const parts = folder.replace(/[/\\]+$/, "").split(/[/\\]/);
  const rootLength = /^[/\\]{2}/.test(folder) ? 4 : 1;
  for (const segment of path.split(/[/\\]/)) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") parts.push(segment);
    else if (parts.length > rootLength) parts.pop();
  }
  return parts.join(sep);
}

// Worktrees go beside the repo root, never inside the main checkout.
export function repoRootOf(folder: string, repoPrefix: string): string {
  const depth = repoPrefixDepth(repoPrefix);
  return depth ? resolveWorktreePath(folder, "../".repeat(depth)) : folder;
}
