import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import hljs from "highlight.js/lib/core";
import typescript from "highlight.js/lib/languages/typescript";
import javascript from "highlight.js/lib/languages/javascript";
import rust from "highlight.js/lib/languages/rust";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import toml from "highlight.js/lib/languages/ini";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import go from "highlight.js/lib/languages/go";
import { marked } from "marked";

hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("python", python);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("json", json);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("toml", toml);
hljs.registerLanguage("css", css);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("go", go);

marked.use({
  renderer: {
    code({ text, lang }) {
      const language = lang && hljs.getLanguage(lang) ? lang : undefined;
      const body = language
        ? hljs.highlight(text, { language }).value
        : text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return `<pre><code class="hljs">${body}</code></pre>`;
    },
  },
});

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
};

function highlightCode(content: string, filename: string): string {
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
  onClose: () => void;
};

export function CodeViewer({ filename, path, remoteHost, onClose }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setContent(null);
    setLoading(true);
    setError(null);

    const [cmd, args] = remoteHost
      ? (["remote_read_file", { host: remoteHost, path }] as const)
      : (["local_read_file", { path }] as const);

    invoke<string>(cmd, args)
      .then((c) => { setContent(c); setLoading(false); })
      .catch((e) => { setError(String(e)); setLoading(false); });
  }, [path, remoteHost]);

  const md = isMarkdown(filename);
  const lines = !md && content !== null ? highlightCode(content, filename).split("\n") : [];
  const mdHtml = md && content !== null ? String(marked.parse(content)) : null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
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
        <div
          className="md-preview flex-1 overflow-auto px-4 py-3 text-sm"
          dangerouslySetInnerHTML={{ __html: mdHtml }}
        />
      ) : (
        <div className="flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, i) => (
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
