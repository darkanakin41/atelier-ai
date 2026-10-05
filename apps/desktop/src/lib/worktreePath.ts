import { basename } from "@/lib/basename";

// A sibling of the repo, named "<repo>-<branch>" with the branch's slashes
// and other path-hostile characters folded into dashes — so "feature/login"
// in "atelier" suggests "../atelier-feature-login".
export function deriveWorktreePath(folder: string, branch: string): string {
  const slug = branch
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "");
  if (!slug) return "";
  return `../${basename(folder)}-${slug}`;
}
