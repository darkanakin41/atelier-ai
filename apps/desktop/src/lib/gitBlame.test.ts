import { describe, it, expect, vi } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { readGitBlame, relativeBlamePath } from "@/lib/gitBlame";

describe("readGitBlame", () => {
  it("calls read_git_blame without a host when remoteHost is not provided", () => {
    mockInvoke.mockResolvedValue([]);
    readGitBlame("/repo", "src/a.ts");
    expect(mockInvoke).toHaveBeenCalledWith("read_git_blame", { folder: "/repo", path: "src/a.ts" });
  });

  it("calls read_remote_git_blame with the host when remoteHost is provided", () => {
    mockInvoke.mockResolvedValue([]);
    readGitBlame("/repo", "src/a.ts", "dev.example.com");
    expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_blame", {
      folder: "/repo",
      path: "src/a.ts",
      host: "dev.example.com",
    });
  });
});

describe("relativeBlamePath", () => {
  it("strips the folder prefix from an absolute path", () => {
    expect(relativeBlamePath("/workspace", "/workspace/src/a.ts")).toBe("src/a.ts");
  });

  it("keeps the path folder-relative in a subfolder workspace, leaving the repo prefix to the backend", () => {
    expect(relativeBlamePath("/repo/apps/web", "/repo/apps/web/src/a.ts")).toBe("src/a.ts");
  });

  it("strips a trailing slash on the folder before matching", () => {
    expect(relativeBlamePath("/workspace/", "/workspace/src/a.ts")).toBe("src/a.ts");
  });

  it("returns the path unchanged when it does not start with the folder", () => {
    expect(relativeBlamePath("/workspace", "/other/src/a.ts")).toBe("/other/src/a.ts");
  });

  it("returns the path unchanged when it equals the folder exactly (no trailing separator)", () => {
    expect(relativeBlamePath("/workspace", "/workspace")).toBe("/workspace");
  });
});
