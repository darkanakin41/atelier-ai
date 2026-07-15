import { describe, it, expect } from "vitest";
import { File, FileCode, FileJson, Atom, Coffee, Gem, Container } from "lucide-react";
import { getFileIcon } from "./fileIcons";

describe("getFileIcon", () => {
  it("maps TypeScript files to FileCode", () => {
    expect(getFileIcon("index.ts").Icon).toBe(FileCode);
  });

  it("maps TSX files to Atom", () => {
    expect(getFileIcon("App.tsx").Icon).toBe(Atom);
  });

  it("maps JSON files to FileJson", () => {
    expect(getFileIcon("package.json").Icon).toBe(FileJson);
  });

  it("maps Java files to Coffee", () => {
    expect(getFileIcon("Main.java").Icon).toBe(Coffee);
  });

  it("maps Ruby files to Gem", () => {
    expect(getFileIcon("app.rb").Icon).toBe(Gem);
  });

  it("is case-insensitive on extension", () => {
    expect(getFileIcon("INDEX.TS").Icon).toBe(FileCode);
  });

  it("assigns a distinct color per language group", () => {
    const rust = getFileIcon("main.rs");
    const python = getFileIcon("main.py");
    expect(rust.color).not.toBe(python.color);
  });

  it("falls back to the default File icon for unrecognized extensions", () => {
    const result = getFileIcon("archive.xyz123");
    expect(result.Icon).toBe(File);
    expect(result.color).toBe("var(--muted-foreground)");
  });

  it("falls back to the default File icon when there is no extension", () => {
    const result = getFileIcon("Makefile");
    expect(result.Icon).toBe(File);
  });

  it("special-cases Dockerfile by exact name", () => {
    expect(getFileIcon("Dockerfile").Icon).toBe(Container);
  });

  it("falls back to default for dotfiles with no recognized extension", () => {
    const result = getFileIcon(".gitignore");
    expect(result.Icon).toBe(File);
  });
});
