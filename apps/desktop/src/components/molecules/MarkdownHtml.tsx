import { useEffect, useRef } from "react";
import { useResolvedTheme } from "@/lib/useResolvedTheme";
import { isLightTheme } from "@/lib/terminalThemes";

// `html` must already be DOMPurify-sanitized (see lib/markdown.ts) — this
// component assigns it to innerHTML unconditionally, with no sanitization
// of its own.
type Props = {
  html: string;
  className?: string;
  // Called with a wikilink's raw path (e.g. "designs/foo") when a [[wikilink]]
  // is clicked. Omit to render wikilinks as inert text — see Markdown.tsx.
  onWikilinkClick?: (path: string) => void;
};

// mermaid.initialize is global, so re-run it only when the theme actually changes.
let mermaidTheme: "dark" | "default" | null = null;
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

export function MarkdownHtml({ html, className, onWikilinkClick }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = isLightTheme(useResolvedTheme()) ? "default" : "dark";

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    // Always prevent the default `href="#"` navigation, even with no
    // onWikilinkClick — wikilinks are inert everywhere but CodeViewer, not
    // real links, and shouldn't jump/scroll on click.
    const handleClick = (e: MouseEvent) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>("a.wikilink");
      if (!link) return;
      e.preventDefault();
      const path = link.dataset.wikilinkPath;
      if (path) onWikilinkClick?.(path);
    };
    container.addEventListener("click", handleClick);
    return () => container.removeEventListener("click", handleClick);
  }, [onWikilinkClick]);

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
          if (mermaidTheme !== theme) {
            mermaid.initialize({ startOnLoad: false, theme, securityLevel: "strict" });
            mermaidTheme = theme;
          }
          return mermaid.run({ nodes: Array.from(nodes) }).catch((err) => {
            console.error("mermaid render failed", err);
          });
        });
    });
    return () => { cancelled = true; };
  }, [html, theme]);

  return <div ref={ref} className={className} />;
}
