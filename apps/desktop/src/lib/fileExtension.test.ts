import { describe, it, expect } from "vitest";
import { getFileExtension } from "./fileExtension";

describe("getFileExtension", () => {
  it("returns the lowercased extension", () => {
    expect(getFileExtension("App.TSX")).toBe("tsx");
  });

  it("returns the last extension for a multi-dot filename", () => {
    expect(getFileExtension("archive.tar.gz")).toBe("gz");
  });

  it("returns null for a name with no extension", () => {
    expect(getFileExtension("Dockerfile")).toBeNull();
  });

  it("returns null for a dotfile with no further extension", () => {
    expect(getFileExtension(".gitignore")).toBeNull();
  });

  it("returns an extension for a dotfile that also has one", () => {
    expect(getFileExtension(".env.local")).toBe("local");
  });

  it("returns null for an empty filename", () => {
    expect(getFileExtension("")).toBeNull();
  });
});
