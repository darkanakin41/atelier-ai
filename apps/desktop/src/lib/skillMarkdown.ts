// A SKILL.md always opens with `---\n...\n---\n` YAML frontmatter (name,
// description) that the Rust side parses separately (parse_skill_description
// in skills.rs) — it isn't meant to be part of the rendered document. Left
// in, the closing `---` reads to a markdown parser as a setext-h2 underline,
// so the frontmatter renders as an oversized heading above the real content.
export function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}
