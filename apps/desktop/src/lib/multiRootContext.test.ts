import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { buildMultiRootContext, isMultiRoot } from "./multiRootContext";

const notFound = { code: "not_found", message: "file not found" };

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("isMultiRoot", () => {
  it("is false when folders is undefined", () => {
    expect(isMultiRoot(undefined)).toBe(false);
  });

  it("is false when folders is empty", () => {
    expect(isMultiRoot([])).toBe(false);
  });

  it("is false for a single secondary folder", () => {
    expect(isMultiRoot(["/repo/backend"])).toBe(false);
  });

  it("is true for two or more secondary folders", () => {
    expect(isMultiRoot(["/repo/backend", "/repo/shared"])).toBe(true);
  });
});

describe("buildMultiRootContext", () => {
  it("returns the primary folder's CLAUDE.md content alone when folders is undefined", async () => {
    mockInvoke.mockResolvedValue("# Primary rules");
    const result = await buildMultiRootContext("/repo/frontend", undefined);
    expect(result).toBe("# Primary rules");
    expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/repo/frontend/CLAUDE.md" });
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("returns the primary folder's CLAUDE.md content alone when folders is empty", async () => {
    mockInvoke.mockResolvedValue("# Primary rules");
    const result = await buildMultiRootContext("/repo/frontend", []);
    expect(result).toBe("# Primary rules");
  });

  it("returns an empty string when folders is undefined and the primary CLAUDE.md is missing", async () => {
    mockInvoke.mockRejectedValue(notFound);
    const result = await buildMultiRootContext("/repo/frontend", undefined);
    expect(result).toBe("");
  });

  it("concatenates every root's CLAUDE.md with a header naming its source folder", async () => {
    mockInvoke.mockImplementation((_cmd: string, { path }: { path: string }) => {
      if (path === "/repo/frontend/CLAUDE.md") return Promise.resolve("frontend rules");
      if (path === "/repo/backend/CLAUDE.md") return Promise.resolve("backend rules");
      return Promise.reject(notFound);
    });
    const result = await buildMultiRootContext("/repo/frontend", ["/repo/backend", "/repo/shared"]);
    expect(result).toBe(
      "## Context from /repo/frontend\n\nfrontend rules\n\n## Context from /repo/backend\n\nbackend rules",
    );
  });

  it("skips a secondary folder with a missing CLAUDE.md silently, without an error", async () => {
    mockInvoke.mockImplementation((_cmd: string, { path }: { path: string }) => {
      if (path === "/repo/frontend/CLAUDE.md") return Promise.resolve("frontend rules");
      return Promise.reject(notFound);
    });
    const result = await buildMultiRootContext("/repo/frontend", ["/repo/backend"]);
    expect(result).toBe("## Context from /repo/frontend\n\nfrontend rules");
  });

  it("returns an empty string when every root's CLAUDE.md is missing", async () => {
    mockInvoke.mockRejectedValue(notFound);
    const result = await buildMultiRootContext("/repo/frontend", ["/repo/backend"]);
    expect(result).toBe("");
  });

  it("propagates a non-not-found error", async () => {
    mockInvoke.mockRejectedValue({ code: "parse_error", message: "not a valid UTF-8 text file" });
    await expect(buildMultiRootContext("/repo/frontend", undefined)).rejects.toEqual({
      code: "parse_error",
      message: "not a valid UTF-8 text file",
    });
  });
});
