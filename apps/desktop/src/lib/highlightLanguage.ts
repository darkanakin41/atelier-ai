import { getFileExtension } from "@/lib/fileExtension";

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

export function detectLanguage(filename: string): string | undefined {
  const basename = filename.split(/[\\/]/).pop() ?? filename;
  const named = NAME_LANG[basename.toLowerCase()];
  if (named) return named;
  const ext = getFileExtension(basename);
  return ext ? EXT_LANG[ext] : undefined;
}
