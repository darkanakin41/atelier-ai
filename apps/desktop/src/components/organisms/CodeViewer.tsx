import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Check, Copy, Search, X } from "lucide-react";
import { getHljs } from "@/lib/highlight";
import { renderMarkdown } from "@/lib/markdown";
import { parseError, isBinaryFileError } from "@/lib/error";
import { localOrRemote } from "@/lib/workspaceIpc";
import { getFileExtension } from "@/lib/fileExtension";
import { findMatchingLines } from "@/lib/codeSearch";
import { MarkdownHtml } from "@/components/molecules/MarkdownHtml";
import { CodeSearchBar } from "@/components/molecules/CodeSearchBar";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const EXT_LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  rs: "rust",
  py: "python",
  sh: "bash", bash: "bash", zsh: "bash",
  json: "json", jsonc: "json",
  yaml: "yaml", yml: "yaml",
  toml: "toml",
  css: "css", scss: "css",
  html: "xml", htm: "xml", xml: "xml", svg: "xml",
  go: "go",
  php: "php", phtml: "php",
  md: "markdown", mdx: "markdown",
  c: "c", h: "c",
  cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp",
  java: "java",
  cs: "csharp",
  rb: "ruby", rake: "ruby",
  sql: "sql",
  dockerfile: "dockerfile",
  swift: "swift",
  kt: "kotlin", kts: "kotlin",
  cmake: "cmake",
};

// Filenames with no extension that still map to a known language.
const NAME_LANG: Record<string, string> = {
  dockerfile: "dockerfile",
};

type Hljs = Awaited<ReturnType<typeof getHljs>>;

function detectLanguage(filename: string): string | undefined {
  const named = NAME_LANG[filename.toLowerCase()];
  if (named) return named;
  const ext = getFileExtension(filename);
  return ext ? EXT_LANG[ext] : undefined;
}

function highlightCode(hljs: Hljs, content: string, filename: string): string {
  const lang = detectLanguage(filename);
  try {
    if (lang) return hljs.highlight(content, { language: lang }).value;
    return hljs.highlightAuto(content).value;
  } catch {
    return content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
}

function isMarkdown(filename: string): boolean {
  const ext = getFileExtension(filename);
  return ext === "md" || ext === "mdx";
}

type Props = {
  filename: string;
  path: string;
  remoteHost?: string;
  hideHeader?: boolean;
  onClose?: () => void;
  onWikilinkClick?: (path: string) => void;
};

export function CodeViewer({ filename, path, remoteHost, hideHeader, onClose, onWikilinkClick }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<string[] | null>(null);
  const [mdHtml, setMdHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBinary, setIsBinary] = useState(false);
  const [copied, setCopied] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const parentRef = useRef<HTMLDivElement>(null);

  const lines = highlighted ?? [];
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 20,
    overscan: 16,
  });

  const contentLines = useMemo(() => content?.split("\n") ?? [], [content]);
  const matches = useMemo(() => findMatchingLines(contentLines, searchQuery), [contentLines, searchQuery]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const currentMatch = matches.length > 0 ? matches[Math.min(matchIndex, matches.length - 1)] : undefined;

  useEffect(() => {
    if (currentMatch !== undefined) virtualizer.scrollToIndex(currentMatch, { align: "center" });
  }, [currentMatch, virtualizer]);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setHighlighted(null);
    setMdHtml(null);
    setLoading(true);
    setError(null);
    setIsBinary(false);
    setSearchOpen(false);
    setSearchQuery("");
    setMatchIndex(0);

    const [cmd, args] = localOrRemote(remoteHost, "local_read_file", "remote_read_file", { path });

    invoke<string>(cmd, args)
      .then(async (c) => {
        if (cancelled) return;
        const hljs = await getHljs();
        if (cancelled) return;
        setContent(c);
        if (isMarkdown(filename)) {
          setMdHtml(renderMarkdown(c));
        } else {
          setHighlighted(highlightCode(hljs, c, filename).split("\n"));
        }
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        if (isBinaryFileError(e)) {
          setIsBinary(true);
        } else {
          setError(parseError(e));
        }
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [path, remoteHost, filename]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  function handleCopy() {
    if (content === null) return;
    writeText(content)
      .then(() => setCopied(true))
      .catch(() => {});
  }

  const canSearch = highlighted !== null;

  function nextMatch() {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i + 1) % matches.length);
  }

  function prevMatch() {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i - 1 + matches.length) % matches.length);
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
    setMatchIndex(0);
    // The closed search bar's input/close button is unmounted, so the browser
    // would otherwise drop focus to <body> — return it to the code pane so
    // Ctrl+F can reopen search immediately without an extra click first.
    parentRef.current?.focus();
  }

  function handleRootKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (canSearch && e.ctrlKey && e.key === "f") {
      e.preventDefault();
      setSearchOpen(true);
    }
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden" onKeyDown={handleRootKeyDown}>
      {!hideHeader && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                tabIndex={0}
                className="min-w-0 flex-1 truncate font-mono text-micro text-muted-foreground"
              >
                {filename}
              </span>
            </TooltipTrigger>
            <TooltipContent>{path}</TooltipContent>
          </Tooltip>
          {canSearch && (
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton icon={Search} onClick={() => setSearchOpen(true)} label="Search in file" />
              </TooltipTrigger>
              <TooltipContent>Search in file</TooltipContent>
            </Tooltip>
          )}
          {!loading && !error && !isBinary && content !== null && (
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton icon={copied ? Check : Copy} onClick={handleCopy} label="Copy" />
              </TooltipTrigger>
              <TooltipContent>Copy</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton icon={X} onClick={onClose} label="Close" />
            </TooltipTrigger>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
        </div>
      )}

      {searchOpen && canSearch && (
        <CodeSearchBar
          query={searchQuery}
          onQueryChange={(q) => { setSearchQuery(q); setMatchIndex(0); }}
          matchCount={matches.length}
          currentIndex={Math.min(matchIndex, Math.max(matches.length - 1, 0))}
          onNext={nextMatch}
          onPrev={prevMatch}
          onClose={closeSearch}
        />
      )}

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <svg className="size-3 animate-spin text-subtle-foreground" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
        </div>
      ) : isBinary ? (
        <p className="px-3 py-2 font-mono text-micro text-muted-foreground">
          Binary file — preview not available
        </p>
      ) : error ? (
        <p className="px-3 py-2 font-mono text-micro text-destructive" title={error}>
          {error}
        </p>
      ) : mdHtml !== null ? (
        <MarkdownHtml
          className="md-preview flex-1 overflow-auto px-4 py-3 text-sm"
          html={mdHtml}
          onWikilinkClick={onWikilinkClick}
        />
      ) : (
        <div ref={parentRef} className="flex-1 overflow-auto outline-none" tabIndex={0}>
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((vItem) => (
              <div
                key={vItem.key}
                className={`flex hover:bg-muted/20 ${
                  vItem.index === currentMatch
                    ? "bg-[var(--primary)]/25"
                    : matchSet.has(vItem.index)
                      ? "bg-[var(--primary)]/10"
                      : ""
                }`}
                // min-width fills short lines to the pane's width for the hover
                // highlight; width: max-content lets long lines grow past it so
                // the scroll container picks up horizontal scroll, same as the
                // table this replaced.
                style={{
                  position: "absolute",
                  top: vItem.start,
                  minWidth: "100%",
                  width: "max-content",
                  height: vItem.size,
                }}
              >
                <span className="w-8 shrink-0 select-none pl-2 pr-3 text-right font-mono text-micro leading-5 text-subtle-foreground">
                  {vItem.index + 1}
                </span>
                <span
                  className="pr-4 font-mono text-micro leading-5 whitespace-pre"
                  dangerouslySetInnerHTML={{ __html: lines[vItem.index] || " " }}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
