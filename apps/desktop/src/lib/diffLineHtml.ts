import { escapeHtml, type Hljs } from "@/lib/highlight";
import type { CharRange } from "@/lib/diffLineDiff";

// Highlights the whole line once (hljs is a stateful line-scanner — feeding
// it fragments corrupts tokenization of strings/comments/template literals),
// then wraps the diff ranges in <mark> after the fact by walking the
// resulting markup's text nodes, so highlighting and intra-line diff marks
// never fight over the same string.
function highlightLine(hljs: Hljs | null, language: string | undefined, content: string): string {
  if (!hljs || !language) return escapeHtml(content);
  try {
    return hljs.highlight(content, { language }).value;
  } catch {
    return escapeHtml(content);
  }
}

function markRange(container: HTMLElement, start: number, end: number, markClassName: string): void {
  // Collect the overlapping text nodes and their local offsets in one pass
  // BEFORE mutating anything — splitting a node while the TreeWalker is
  // still traversing it inserts a new sibling that the same walker would
  // then revisit as if it were unprocessed content.
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let node: Node | null;
  const segments: { node: Text; localStart: number; localEnd: number }[] = [];
  while ((node = walker.nextNode())) {
    const text = node as Text;
    const nodeStart = pos;
    const nodeEnd = pos + text.data.length;
    pos = nodeEnd;
    if (nodeEnd <= start || nodeStart >= end) continue;
    segments.push({
      node: text,
      localStart: Math.max(start, nodeStart) - nodeStart,
      localEnd: Math.min(end, nodeEnd) - nodeStart,
    });
  }

  for (const { node: text, localStart, localEnd } of segments) {
    let target = text;
    if (localEnd < target.data.length) target.splitText(localEnd);
    if (localStart > 0) target = target.splitText(localStart);
    const mark = document.createElement("mark");
    mark.className = markClassName;
    target.parentNode!.insertBefore(mark, target);
    mark.appendChild(target);
  }
}

// Wraps character ranges of an already-highlighted HTML string in <mark>
// tags — shared by the diff viewer (this file's buildLineHtml) and the code
// viewer's search-match highlighting (CodeViewer.tsx), so both surfaces mark
// ranges inside hljs output the same way.
export function injectMarks(html: string, ranges: CharRange[], markClassName: string): string {
  if (ranges.length === 0) return html;
  const container = document.createElement("span");
  container.innerHTML = html;
  for (const [start, end] of ranges) markRange(container, start, end, markClassName);
  return container.innerHTML;
}

export function buildLineHtml(
  hljs: Hljs | null,
  language: string | undefined,
  content: string,
  ranges: CharRange[],
  markClassName: string,
): string {
  const highlighted = highlightLine(hljs, language, content);
  return injectMarks(highlighted, ranges, markClassName);
}
