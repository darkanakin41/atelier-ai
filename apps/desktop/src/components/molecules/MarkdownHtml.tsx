import { useEffect, useRef } from "react";

// `html` must already be DOMPurify-sanitized (see lib/markdown.ts) — this
// component assigns it to innerHTML unconditionally, with no sanitization
// of its own.
type Props = { html: string; className?: string };

let mermaidInitialized = false;
// mermaid.run() scopes its diagram-id generator to a single call, so two
// concurrent calls (e.g. two ChangelogEntry instances mounting together)
// can generate the same id and clobber each other's in-flight DOM nodes.
// Chaining every call onto this queue guarantees only one runs at a time.
let mermaidQueue: Promise<unknown> = Promise.resolve();

// Shared across instances so mounting several markdown blocks at once
// triggers a single dynamic import of the mermaid chunk, not one each.
let mermaidModulePromise: Promise<typeof import("mermaid")> | null = null;
function loadMermaid() {
  if (!mermaidModulePromise) mermaidModulePromise = import("mermaid");
  return mermaidModulePromise;
}

export function MarkdownHtml({ html, className }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    // Set imperatively rather than via the dangerouslySetInnerHTML prop, so this
    // subtree has no JSX children for React to reconcile — an unrelated re-render
    // (e.g. a sibling click bubbling a store update) can never reset it back to
    // raw source after mermaid has replaced a `pre.mermaid` node with its SVG.
    container.innerHTML = html;

    const nodes = container.querySelectorAll<HTMLElement>("pre.mermaid");
    if (nodes.length === 0) return;

    let cancelled = false;
    loadMermaid().then(({ default: mermaid }) => {
      if (cancelled) return;
      mermaidQueue = mermaidQueue
        .catch(() => {})
        .then(() => {
          if (cancelled) return;
          if (!mermaidInitialized) {
            mermaid.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });
            mermaidInitialized = true;
          }
          return mermaid.run({ nodes: Array.from(nodes) }).catch((err) => {
            console.error("mermaid render failed", err);
          });
        });
    });
    return () => { cancelled = true; };
  }, [html]);

  return <div ref={ref} className={className} />;
}
