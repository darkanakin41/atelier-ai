import type { MarkedExtension } from "marked";
import { escapeHtml } from "@/lib/highlight";
import { basename } from "@/lib/basename";

const WIKILINK_START = /\[\[/;
const WIKILINK_TOKEN = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/;

type WikilinkToken = { type: "wikilink"; raw: string; path: string; label: string };

// Obsidian-style [[path]] / [[path|label]] references. Resolved to an actual
// file relative to the workspace root by resolveWikilinkPath, and only made
// clickable where a navigation target exists (CodeViewer) — see MarkdownHtml's
// onWikilinkClick prop.
export const wikilinkExtension: MarkedExtension = {
  extensions: [
    {
      name: "wikilink",
      level: "inline",
      start(src: string) {
        return src.match(WIKILINK_START)?.index;
      },
      tokenizer(src: string): WikilinkToken | undefined {
        const match = WIKILINK_TOKEN.exec(src);
        if (!match) return undefined;
        const path = match[1].trim();
        return { type: "wikilink", raw: match[0], path, label: (match[2] ?? path).trim() };
      },
      renderer(token) {
        const { path, label } = token as WikilinkToken;
        return `<a href="#" class="wikilink" data-wikilink-path="${escapeHtml(path)}">${escapeHtml(label)}</a>`;
      },
    },
  ],
};

// Rejects anything that could escape the workspace root once joined onto
// `folder` — local_read_file/remote_read_file have no containment guard of
// their own, so this is the only boundary check for a path sourced from
// untrusted markdown content (ticket descriptions, synced docs, etc).
function pathEscapesRoot(relPath: string): boolean {
  if (relPath === "" || /^[a-zA-Z]:/.test(relPath) || relPath.includes("\\")) return true;
  return relPath.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
}

// Resolves a wikilink's path relative to the workspace root, appending .md
// when the target has no extension (Obsidian convention). Returns null for a
// path that would escape the workspace root (e.g. containing ".."), or that
// is a Windows drive-absolute / backslash path.
export function resolveWikilinkPath(folder: string, wikilinkPath: string): { name: string; path: string } | null {
  const trimmed = wikilinkPath.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (pathEscapesRoot(trimmed)) return null;
  const relPath = /\.[a-zA-Z0-9]+$/.test(basename(trimmed)) ? trimmed : `${trimmed}.md`;
  return { name: basename(relPath), path: `${folder}/${relPath}` };
}
