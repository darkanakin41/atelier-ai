import { Marked } from "marked";
import DOMPurify from "dompurify";
import { highlightExtension } from "@/lib/highlight";
import { wikilinkExtension } from "@/lib/wikilinks";

// Owns the single Marked instance for the app: created and configured here,
// not mutated as a side effect of importing highlight.ts / wikilinks.ts, so
// rendering behavior doesn't depend on module import order.
const markedInstance = new Marked(highlightExtension, wikilinkExtension);

// Markdown links should open in the external browser, not navigate the WebView.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noreferrer");
  }
});

// Render markdown to sanitized HTML (no scripts / event-handler attributes).
// Shared by the ticket detail and the file/CLAUDE.md preview.
export function renderMarkdown(md: string): string {
  return DOMPurify.sanitize(String(markedInstance.parse(md)));
}
