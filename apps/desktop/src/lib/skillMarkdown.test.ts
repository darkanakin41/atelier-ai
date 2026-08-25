import { describe, it, expect } from "vitest";
import { stripFrontmatter } from "./skillMarkdown";

describe("stripFrontmatter", () => {
  it("removes YAML frontmatter and leaves the body", () => {
    const md = "---\nname: pdf-tools\ndescription: Extract & fill PDF forms\n---\n# PDF Tools\n\nBody.";
    expect(stripFrontmatter(md)).toBe("# PDF Tools\n\nBody.");
  });

  it("handles CRLF line endings", () => {
    const md = "---\r\nname: pdf-tools\r\n---\r\n# PDF Tools\r\n";
    expect(stripFrontmatter(md)).toBe("# PDF Tools\r\n");
  });

  it("leaves content without frontmatter untouched", () => {
    expect(stripFrontmatter("# No frontmatter\n\nJust body text.")).toBe("# No frontmatter\n\nJust body text.");
  });

  it("does not touch a '---' that appears mid-document (not at the start)", () => {
    const md = "# Heading\n\n---\n\nAfter a divider.";
    expect(stripFrontmatter(md)).toBe(md);
  });

  it("returns an empty string unchanged", () => {
    expect(stripFrontmatter("")).toBe("");
  });
});
