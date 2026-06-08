import { describe, it, expect } from "vitest";
import { adfToMarkdown } from "./adf.js";

describe("adfToMarkdown", () => {
  it("returns empty string for null", () => {
    expect(adfToMarkdown(null)).toBe("");
  });

  it("returns empty string for non-object", () => {
    expect(adfToMarkdown("plain string")).toBe("");
  });

  it("converts a simple paragraph", () => {
    const adf = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hello world" }] },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("Hello world");
  });

  it("applies strong mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "bold", marks: [{ type: "strong" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("**bold**");
  });

  it("applies em mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "italic", marks: [{ type: "em" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("_italic_");
  });

  it("applies code mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "code", marks: [{ type: "code" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("`code`");
  });

  it("applies strike mark", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "old", marks: [{ type: "strike" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("~~old~~");
  });

  it("converts heading level 2", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "My Heading" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("## My Heading");
  });

  it("converts bullet list", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "two" }] }] },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("- one\n- two");
  });

  it("converts ordered list", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "orderedList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "first" }] }] },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "second" }] }] },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("1. first\n2. second");
  });

  it("converts code block with language", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "typescript" },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("```typescript\nconst x = 1;\n```");
  });

  it("converts blockquote", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "quoted" }] }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("> quoted");
  });

  it("handles hardBreak", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "line1" },
            { type: "hardBreak" },
            { type: "text", text: "line2" },
          ],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("line1\nline2");
  });

  it("converts mention node", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mention", attrs: { displayName: "Alice" } }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("@Alice");
  });

  it("converts inlineCard to URL", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "inlineCard", attrs: { url: "https://example.com" } }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("https://example.com");
  });

  it("extracts text from unknown node types", () => {
    const adf = {
      type: "doc",
      content: [
        {
          type: "unknownWidget",
          content: [{ type: "text", text: "fallback text" }],
        },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("fallback text");
  });

  it("joins multiple paragraphs with blank lines", () => {
    const adf = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Para one" }] },
        { type: "paragraph", content: [{ type: "text", text: "Para two" }] },
      ],
    };
    expect(adfToMarkdown(adf)).toBe("Para one\n\nPara two");
  });
});
