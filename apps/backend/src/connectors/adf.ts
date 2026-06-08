interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

function applyMarks(text: string, marks: Array<{ type: string }> | undefined): string {
  if (!marks?.length) return text;
  let out = text;
  for (const m of marks) {
    if (m.type === "strong") out = `**${out}**`;
    else if (m.type === "em") out = `_${out}_`;
    else if (m.type === "code") out = `\`${out}\``;
    else if (m.type === "strike") out = `~~${out}~~`;
  }
  return out;
}

function walkNode(node: AdfNode): string {
  switch (node.type) {
    case "doc":
      return (node.content ?? []).map(walkNode).filter(Boolean).join("\n\n").trim();
    case "paragraph":
      return (node.content ?? []).map(walkNode).join("");
    case "text":
      return applyMarks(node.text ?? "", node.marks);
    case "heading": {
      const level = (node.attrs?.level as number) ?? 1;
      return `${"#".repeat(level)} ${(node.content ?? []).map(walkNode).join("")}`;
    }
    case "bulletList":
      return (node.content ?? []).map((item) => `- ${walkNode(item)}`).join("\n");
    case "orderedList":
      return (node.content ?? []).map((item, i) => `${i + 1}. ${walkNode(item)}`).join("\n");
    case "listItem":
      return (node.content ?? []).map(walkNode).join("").trim();
    case "codeBlock": {
      const lang = (node.attrs?.language as string) ?? "";
      const code = (node.content ?? []).map(walkNode).join("");
      return `\`\`\`${lang}\n${code}\n\`\`\``;
    }
    case "blockquote":
      return (node.content ?? [])
        .map(walkNode)
        .join("\n\n")
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
    case "hardBreak":
      return "\n";
    case "mention":
      return `@${(node.attrs?.displayName as string) ?? (node.attrs?.text as string) ?? ""}`;
    case "inlineCard":
      return (node.attrs?.url as string) ?? "";
    default:
      return (node.content ?? []).map(walkNode).join("");
  }
}

export function adfToMarkdown(adf: unknown): string {
  if (!adf || typeof adf !== "object") return "";
  return walkNode(adf as AdfNode);
}
