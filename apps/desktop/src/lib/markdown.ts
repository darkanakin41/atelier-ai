import { marked } from "marked";
import DOMPurify from "dompurify";
import "@/lib/highlight";
import "@/lib/wikilinks";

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
  return DOMPurify.sanitize(String(marked.parse(md)));
}
