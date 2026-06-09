import { describe, it, expect } from "vitest";
import { detectDevServer } from "./devServerDetector";

describe("detectDevServer", () => {
  it("detects Vite format", () => {
    expect(detectDevServer("  ➜  Local: http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("detects Next.js format", () => {
    expect(detectDevServer("ready - started server on 0.0.0.0:3000, url: http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("detects CRA format", () => {
    expect(detectDevServer("Local:            http://localhost:3000/")).toBe("http://localhost:3000");
  });

  it("detects 127.0.0.1 variant", () => {
    expect(detectDevServer("Server running at http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
  });

  it("returns null for plain output", () => {
    expect(detectDevServer("compiling... done in 1.2s")).toBeNull();
  });

  it("returns null for partial URL that does not match pattern", () => {
    expect(detectDevServer("Local: http://localh")).toBeNull();
  });
});
