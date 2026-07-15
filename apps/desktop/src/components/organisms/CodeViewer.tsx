import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { getHljs } from "@/lib/highlight";
import { renderMarkdown } from "@/lib/markdown";
import { parseError } from "@/lib/error";
import { localOrRemote } from "@/lib/workspaceIpc";
import { MarkdownHtml } from "@/components/molecules/MarkdownHtml";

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

type Hljs = Awaited<ReturnType<typeof getHljs>>;

function highlightCode(hljs: Hljs, content: string, filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const lang = EXT_LANG[ext];
  try {
    if (lang) return hljs.highlight(content, { language: lang }).value;
    return hljs.highlightAuto(content).value;
  } catch {
    return content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
}

function isMarkdown(filename: string): boolean {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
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
  const [highlighted, setHighlighted] = useState<string[] | null>(null);
  const [mdHtml, setMdHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHighlighted(null);
    setMdHtml(null);
    setLoading(true);
    setError(null);

    const [cmd, args] = localOrRemote(remoteHost, "local_read_file", "remote_read_file", { path });

    invoke<string>(cmd, args)
      .then(async (c) => {
        if (cancelled) return;
        const hljs = await getHljs();
        if (cancelled) return;
        if (isMarkdown(filename)) {
          setMdHtml(renderMarkdown(c));
        } else {
          setHighlighted(highlightCode(hljs, c, filename).split("\n"));
        }
        setLoading(false);
      })
      .catch((e) => {
        if (!cancelled) { setError(parseError(e)); setLoading(false); }
      });

    return () => { cancelled = true; };
  }, [path, remoteHost, filename]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      {!hideHeader && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
          <span
            className="min-w-0 flex-1 truncate font-mono text-[9px] text-muted-foreground/60"
            title={path}
          >
            {filename}
          </span>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="shrink-0 rounded p-0.5 text-muted-foreground/40 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <X className="size-2.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <svg className="size-3 animate-spin text-muted-foreground/30" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
        </div>
      ) : error ? (
        <p className="px-3 py-2 font-mono text-[10px] text-destructive/60" title={error}>
          {error}
        </p>
      ) : mdHtml !== null ? (
        <MarkdownHtml
          className="md-preview flex-1 overflow-auto px-4 py-3 text-sm"
          html={mdHtml}
          onWikilinkClick={onWikilinkClick}
        />
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <tbody>
              {(highlighted ?? []).map((line, i) => (
                <tr key={i} className="hover:bg-muted/20">
                  <td className="w-8 select-none py-0 pl-2 pr-3 text-right font-mono text-[9px] leading-5 text-muted-foreground/25">
                    {i + 1}
                  </td>
                  <td
                    className="py-0 pr-4 font-mono text-[10px] leading-5 whitespace-pre"
                    dangerouslySetInnerHTML={{ __html: line || " " }}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
