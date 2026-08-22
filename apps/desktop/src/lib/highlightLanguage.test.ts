import { describe, it, expect } from "vitest";
import { detectLanguage } from "./highlightLanguage";

describe("detectLanguage", () => {
  it("maps common extensions to their language", () => {
    expect(detectLanguage("foo.ts")).toBe("typescript");
    expect(detectLanguage("foo.tsx")).toBe("typescript");
    expect(detectLanguage("foo.rs")).toBe("rust");
    expect(detectLanguage("foo.py")).toBe("python");
    expect(detectLanguage("foo.md")).toBe("markdown");
  });

  it("is case-insensitive on both extension and filename", () => {
    expect(detectLanguage("Foo.RS")).toBe("rust");
    expect(detectLanguage("DOCKERFILE")).toBe("dockerfile");
  });

  it("maps a bare Dockerfile filename with no extension", () => {
    expect(detectLanguage("Dockerfile")).toBe("dockerfile");
  });

  it("maps a Dockerfile nested in a directory path", () => {
    expect(detectLanguage("docker/Dockerfile")).toBe("dockerfile");
    expect(detectLanguage("a/b/c/dockerfile")).toBe("dockerfile");
  });

  it("maps a repo-relative path by its extension", () => {
    expect(detectLanguage("apps/desktop/src/lib/foo.rs")).toBe("rust");
  });

  it("returns undefined for an unknown extension", () => {
    expect(detectLanguage("foo.xyz")).toBeUndefined();
  });

  it("returns undefined for a filename with no extension and no name mapping", () => {
    expect(detectLanguage("Makefile")).toBeUndefined();
  });

  it("returns undefined for a dotfile", () => {
    expect(detectLanguage(".gitignore")).toBeUndefined();
  });
});
