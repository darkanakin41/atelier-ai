import type { MarkedExtension } from "marked";

export type Hljs = typeof import("highlight.js/lib/core")["default"];

let _hljs: Hljs | null = null;
let _pending: Promise<Hljs> | null = null;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Applied eagerly by markdown.ts (not gated on hljs finishing its lazy
// language load) so ```mermaid fences render as diagram containers from the
// very first paint.
export const highlightExtension: MarkedExtension = {
  renderer: {
    code({ text, lang }) {
      if (lang === "mermaid") return `<pre class="mermaid">${escapeHtml(text)}</pre>`;
      const language = lang && _hljs?.getLanguage(lang) ? lang : undefined;
      const body = language ? _hljs!.highlight(text, { language }).value : escapeHtml(text);
      return `<pre><code class="hljs">${body}</code></pre>`;
    },
  },
};

// Not `async` on purpose: concurrent callers before the load resolves must
// get back the exact same in-flight Promise so N mounts share one load
// instead of racing N independent Promise.all/registerLanguage passes.
export function getHljs(): Promise<Hljs> {
  if (_hljs) return Promise.resolve(_hljs);
  if (!_pending) {
    _pending = loadHljs().finally(() => { _pending = null; });
  }
  return _pending;
}

async function loadHljs(): Promise<Hljs> {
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
  _hljs = hljs;
  return hljs;
}
