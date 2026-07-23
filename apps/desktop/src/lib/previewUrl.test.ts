import { describe, it, expect } from "vitest";
import { extractPreviewPort, rewritePreviewUrl } from "./previewUrl";

describe("extractPreviewPort", () => {
  it("extracts the port from a localhost URL", () => {
    expect(extractPreviewPort("http://localhost:5173")).toBe(5173);
  });

  it("extracts the port from a 127.0.0.1 URL", () => {
    expect(extractPreviewPort("http://127.0.0.1:3000")).toBe(3000);
  });

  it("extracts the port from an https URL", () => {
    expect(extractPreviewPort("https://localhost:8443")).toBe(8443);
  });

  it("extracts the port when a path is present", () => {
    expect(extractPreviewPort("http://localhost:5173/some/path?x=1")).toBe(5173);
  });

  it("is case-insensitive on scheme and host", () => {
    expect(extractPreviewPort("HTTP://LOCALHOST:5173")).toBe(5173);
  });

  it("trims surrounding whitespace", () => {
    expect(extractPreviewPort("  http://localhost:5173  ")).toBe(5173);
  });

  it("returns null for a non-local host", () => {
    expect(extractPreviewPort("http://example.com:5173")).toBeNull();
  });

  it("returns null when no port is present", () => {
    expect(extractPreviewPort("http://localhost")).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(extractPreviewPort("")).toBeNull();
  });
});

describe("rewritePreviewUrl", () => {
  it("rewrites the host and port to 127.0.0.1:localPort", () => {
    expect(rewritePreviewUrl("http://localhost:5173", 15000)).toBe("http://127.0.0.1:15000");
  });

  it("preserves the scheme", () => {
    expect(rewritePreviewUrl("https://localhost:5173", 15000)).toBe("https://127.0.0.1:15000");
  });

  it("preserves the path and query", () => {
    expect(rewritePreviewUrl("http://localhost:5173/app?x=1", 15000)).toBe(
      "http://127.0.0.1:15000/app?x=1",
    );
  });

  it("rewrites a 127.0.0.1 source URL the same as localhost", () => {
    expect(rewritePreviewUrl("http://127.0.0.1:5173", 15000)).toBe("http://127.0.0.1:15000");
  });

  it("returns null for a non-local host", () => {
    expect(rewritePreviewUrl("http://example.com:5173", 15000)).toBeNull();
  });

  it("returns null when no port is present", () => {
    expect(rewritePreviewUrl("http://localhost", 15000)).toBeNull();
  });
});
