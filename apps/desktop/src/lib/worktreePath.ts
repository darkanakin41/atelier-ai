import { basename } from "@/lib/basename";

// A sibling of the repo, named "<repo>-<branch>" with the branch's slashes
// and other path-hostile characters folded into dashes — so "feature/login"
// in "atelier" suggests "../atelier-feature-login".
export function deriveWorktreePath(folder: string, branch: string): string {
  const slug = branch
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  if (!slug) return "";
  return `../${basename(folder)}-${slug}`;
}

// Git (and git2) report worktree paths with forward slashes, while a workspace
// opened from a Windows folder picker stores backslashes; compare the two
// ignoring separator style, a trailing slash, and drive-letter case.
export function isSameFolderPath(a: string, b: string): boolean {
  const normalize = (p: string) => {
    const forward = p.replace(/\\/g, "/").replace(/\/+$/, "");
    return /^[A-Za-z]:/.test(forward) ? forward.toLowerCase() : forward;
  };
  return normalize(a) === normalize(b);
}
