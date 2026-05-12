import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { marked } from "marked";

let _hljs: typeof import("highlight.js/lib/core")["default"] | null = null;

async function getHljs() {
  if (_hljs) return _hljs;
  const [
    core, ts, js, rs, py, sh, jsonLang, yamlLang, tomlLang, cssLang, xmlLang, goLang,
    phpLang, mdLang, cLang, cppLang, javaLang, csLang, rubyLang, sqlLang, dockerLang,
    swiftLang, kotlinLang, makeLang,
  ] = await Promise.all([
    import("highlight.js/lib/core"),
    import("highlight.js/lib/languages/typescript"),
    import("highlight.js/lib/languages/javascript"),
    import("highlight.js/lib/languages/rust"),
    import("highlight.js/lib/languages/python"),
    import("highlight.js/lib/languages/bash"),
    import("highlight.js/lib/languages/json"),
    import("highlight.js/lib/languages/yaml"),
    import("highlight.js/lib/languages/ini"),
    import("highlight.js/lib/languages/css"),
    import("highlight.js/lib/languages/xml"),
    import("highlight.js/lib/languages/go"),
    import("highlight.js/lib/languages/php"),
    import("highlight.js/lib/languages/markdown"),
    import("highlight.js/lib/languages/c"),
    import("highlight.js/lib/languages/cpp"),
    import("highlight.js/lib/languages/java"),
    import("highlight.js/lib/languages/csharp"),
    import("highlight.js/lib/languages/ruby"),
    import("highlight.js/lib/languages/sql"),
    import("highlight.js/lib/languages/dockerfile"),
    import("highlight.js/lib/languages/swift"),
    import("highlight.js/lib/languages/kotlin"),
    import("highlight.js/lib/languages/cmake"),
  ]);
  const hljs = core.default;
  hljs.registerLanguage("typescript", ts.default);
  hljs.registerLanguage("javascript", js.default);
  hljs.registerLanguage("rust", rs.default);
  hljs.registerLanguage("python", py.default);
  hljs.registerLanguage("bash", sh.default);
  hljs.registerLanguage("json", jsonLang.default);
  hljs.registerLanguage("yaml", yamlLang.default);
  hljs.registerLanguage("toml", tomlLang.default);
  hljs.registerLanguage("css", cssLang.default);
  hljs.registerLanguage("xml", xmlLang.default);
  hljs.registerLanguage("go", goLang.default);
  hljs.registerLanguage("php", phpLang.default);
  hljs.registerLanguage("markdown", mdLang.default);
  hljs.registerLanguage("c", cLang.default);
  hljs.registerLanguage("cpp", cppLang.default);
  hljs.registerLanguage("java", javaLang.default);
  hljs.registerLanguage("csharp", csLang.default);
  hljs.registerLanguage("ruby", rubyLang.default);
  hljs.registerLanguage("sql", sqlLang.default);
  hljs.registerLanguage("dockerfile", dockerLang.default);
  hljs.registerLanguage("swift", swiftLang.default);
  hljs.registerLanguage("kotlin", kotlinLang.default);
  hljs.registerLanguage("cmake", makeLang.default);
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
  _hljs = hljs;
  return hljs;
}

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

function highlightCode(hljs: NonNullable<typeof _hljs>, content: string, filename: string): string {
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

    const [cmd, args] = remoteHost
      ? (["remote_read_file", { host: remoteHost, path }] as const)
      : (["local_read_file", { path }] as const);

    invoke<string>(cmd, args)
      .then(async (c) => {
        if (cancelled) return;
        const hljs = await getHljs();
        if (cancelled) return;
        if (isMarkdown(filename)) {
          setMdHtml(String(marked.parse(c)));
        } else {
          setHighlighted(highlightCode(hljs, c, filename).split("\n"));
        }
        setLoading(false);
      })
      .catch((e) => {
        if (!cancelled) { setError(String(e)); setLoading(false); }
      });

    return () => { cancelled = true; };
  }, [path, remoteHost, filename]);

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
