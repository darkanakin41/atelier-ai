import { describe, it, expect } from "vitest";
import { getHljs } from "./highlight";

describe("getHljs", () => {
  it("resolves to an hljs instance with a highlight function", async () => {
    const hljs = await getHljs();
    expect(typeof hljs.highlight).toBe("function");
  });

  it("returns the same instance on subsequent calls (singleton)", async () => {
    const a = await getHljs();
    const b = await getHljs();
    expect(a).toBe(b);
  });

  it.each([
    "typescript", "javascript", "rust", "python", "bash",
    "json", "yaml", "go", "css", "xml", "sql",
  ])("registers the %s language", async (lang) => {
    const hljs = await getHljs();
    expect(hljs.getLanguage(lang)).toBeDefined();
  });

  it("highlights typescript code", async () => {
    const hljs = await getHljs();
    const result = hljs.highlight("const x: number = 42;", { language: "typescript" });
    expect(result.value).toContain("42");
  });

  it("highlights json code", async () => {
    const hljs = await getHljs();
    const result = hljs.highlight('{"key":"value"}', { language: "json" });
    expect(result.value).toContain("key");
  });
});
