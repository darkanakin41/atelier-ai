import { marked } from "marked";

type Hljs = typeof import("highlight.js/lib/core")["default"];

let _hljs: Hljs | null = null;

export async function getHljs(): Promise<Hljs> {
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
